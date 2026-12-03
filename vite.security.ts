/**
 * Keeps backend files out of the Vite development server.
 *
 * The dev server listens on 0.0.0.0 and is reachable through the preview
 * tunnel. By default Vite serves any readable file under the project root, so
 * /server/package.json, server source and server build output were
 * downloadable, and a future database in server/data/ would have been too.
 *
 * Two layers, both needed:
 *
 * 1. `server.fs.deny` (backendFsDeny). This is Vite's own check and covers
 *    every way Vite can load a file: plain paths, /@fs/ absolute paths,
 *    ?raw, ?import and ?url, encoded and dot-segment variants. Setting fs.deny
 *    REPLACES Vite's default list, so the defaults are repeated here.
 *    Backend patterns are anchored to this repository's directory rather than
 *    written as an unanchored "any directory named server" glob: Vite matches
 *    deny globs against absolute paths, so an unanchored glob would deny the
 *    whole frontend whenever the checkout itself sits under a directory
 *    called "server" (e.g. D:\server\voxcase).
 *
 * 2. A request guard (backendRequestGuard). fs.deny only applies to files
 *    that exist and only outside public/. For a missing file or a directory
 *    Vite falls back to index.html (200), which tells a prober which backend
 *    files exist; and files in public/ are served without any fs.deny check.
 *    The guard answers 403 for the whole /server URL space and for any
 *    SQLite file name before Vite looks at the request.
 *
 * Neither layer changes host binding, allowedHosts, the /api proxy or
 * `vite preview` (which serves only the dist/ build output).
 */
import { posix } from "node:path";
import { normalizePath, type Plugin } from "vite";

/**
 * Vite 8.4's default server.fs.deny. Repeated because setting fs.deny
 * replaces the default list instead of extending it.
 */
export const VITE_DEFAULT_FS_DENY = [
  ".env",
  ".env.*",
  "*.{crt,pem,key,p12,pfx,cer,der}",
  ".npmrc",
  ".yarnrc.yml",
  "**/.git/**",
] as const;

/** SQLite databases and their WAL, shared-memory and rollback-journal companions, anywhere. */
export const SQLITE_FS_DENY = ["*.{db,sqlite,sqlite3}", "*.{db,sqlite,sqlite3}-{wal,shm,journal}"] as const;

/** The backend package directory, relative to the repository root. */
export const BACKEND_DIR = "server";

const SQLITE_FILE_NAME = /\.(?:db|sqlite3?)(?:-(?:wal|shm|journal))?$/i;

/** Absolute path with forward slashes and no trailing slash (also on Windows). */
function slashPath(path: string): string {
  // normalizePath converts backslashes only when running on Windows.
  const normalised = normalizePath(path.replaceAll("\\", "/"));
  return normalised.length > 1 ? normalised.replace(/\/+$/, "") : normalised;
}

/**
 * Turns an absolute path into a glob that matches it literally. Glob
 * metacharacters become `?` (any one character): backslash escaping is not
 * portable because picomatch treats backslashes as separators on Windows. The
 * result can only match more paths, never fewer, so a deny rule stays safe.
 */
function literalGlob(path: string): string {
  return slashPath(path).replace(/[*?[\]{}()!+@|^$]/g, "?");
}

/** Complete server.fs.deny list: Vite's defaults, SQLite files, and the backend directory. */
export function backendFsDeny(projectRoot: string): string[] {
  const backend = `${literalGlob(projectRoot)}/${BACKEND_DIR}`;
  return [
    ...VITE_DEFAULT_FS_DENY,
    ...SQLITE_FS_DENY,
    backend,
    `${backend}/**`,
    // Covered by the rule above; listed so they stay denied if it is ever narrowed.
    `${backend}/data/**`,
    `${backend}/data/backups/**`,
  ];
}

function isSameOrInside(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}/`);
}

/**
 * True when a request URL addresses the backend directory (directly or via
 * /@fs/) or names a SQLite file. Case-insensitive, because Windows file
 * systems are. URLs that cannot be decoded are treated as backend requests.
 */
export function isBackendRequest(url: string, projectRoot: string): boolean {
  let pathname: string;
  try {
    // Split off the query by hand: URL parsing would read "//server/x" as a host.
    pathname = decodeURIComponent(url.split(/[?#]/, 1)[0] ?? "");
  } catch {
    return true;
  }
  // normalize() collapses "//", "/./" and "/../" the way a file lookup would.
  const path = posix.normalize(`/${pathname.replaceAll("\\", "/")}`).toLowerCase();
  const root = slashPath(projectRoot).toLowerCase();
  const fsPrefix = root.startsWith("/") ? "/@fs" : "/@fs/";
  return (
    isSameOrInside(path, `/${BACKEND_DIR}`) ||
    isSameOrInside(path, `${fsPrefix}${root}/${BACKEND_DIR}`) ||
    SQLITE_FILE_NAME.test(path)
  );
}

/** Development-server middleware that answers 403 for backend and database requests. */
export function backendRequestGuard(projectRoot: string): Plugin {
  return {
    name: "voxcase:backend-request-guard",
    apply: "serve",
    configureServer(server) {
      // Registered directly (not returned), so it runs before Vite's own
      // middleware, including the public/ directory handler.
      server.middlewares.use((req, res, next) => {
        if (req.url !== undefined && isBackendRequest(req.url, projectRoot)) {
          res.statusCode = 403;
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end("Forbidden");
          return;
        }
        next();
      });
    },
  };
}
