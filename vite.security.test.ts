/**
 * Regression tests for the development-server file protection in
 * vite.security.ts. Every check sends a real HTTP request to a running Vite
 * development server; paths are sent byte for byte (node:http, not fetch,
 * which would normalise "..", "//" and backslashes before sending).
 *
 * No database is created: the "database" files in the temporary fixtures are
 * plain-text sentinels, and the repository's server/data/ is never written.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, loadConfigFromFile, normalizePath, type InlineConfig, type ViteDevServer } from "vite";
import {
  SQLITE_FS_DENY,
  VITE_DEFAULT_FS_DENY,
  backendFsDeny,
  backendRequestGuard,
  isBackendRequest,
} from "./vite.security.ts";

const repoRoot = dirname(fileURLToPath(import.meta.url));
const configFile = join(repoRoot, "vite.config.ts");
const SENTINEL = "SENTINEL-NOT-FOR-THE-BROWSER";

interface HttpResult {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

function get(port: number, rawPath: string, headers: Record<string, string> = {}): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: rawPath, method: "GET", headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }),
      );
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

function portOf(server: ViteDevServer | Server): number {
  const httpServer = "httpServer" in server ? server.httpServer : server;
  const address = httpServer?.address();
  if (address === null || address === undefined || typeof address === "string") throw new Error("Server is not listening");
  return (address as AddressInfo).port;
}

/** Test-only overrides: loopback, a free port, no file watching or HMR, and a private cache directory. */
function testServerOptions(cacheDir: string): InlineConfig {
  return {
    logLevel: "silent",
    cacheDir,
    server: { host: "127.0.0.1", port: 0, strictPort: false, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  };
}

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

describe("repository development server (real vite.config.ts)", () => {
  let vite: ViteDevServer;
  let api: Server;
  let port: number;
  let cacheDir: string;
  const apiRequests: Array<{ url: string | undefined; authorization: string | undefined }> = [];
  const previousTarget = process.env.VOXCASE_API_TARGET;

  beforeAll(async () => {
    // Stand-in for the VoxCase API so the /api proxy can be exercised without the real server.
    api = createHttpServer((req, res) => {
      apiRequests.push({ url: req.url, authorization: req.headers.authorization });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ cases: [], from: "stub-api" }));
    });
    await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
    // vite.config.ts reads VOXCASE_API_TARGET when the config is loaded.
    process.env.VOXCASE_API_TARGET = `http://127.0.0.1:${portOf(api)}`;

    cacheDir = mkdtempSync(join(tmpdir(), "voxcase-vite-cache-"));
    vite = await createServer({ configFile, root: repoRoot, ...testServerOptions(cacheDir) });
    await vite.listen();
    port = portOf(vite);
  });

  afterAll(async () => {
    await vite?.close();
    await new Promise<void>((resolve) => (api ? api.close(() => resolve()) : resolve()));
    if (previousTarget === undefined) delete process.env.VOXCASE_API_TARGET;
    else process.env.VOXCASE_API_TARGET = previousTarget;
    if (cacheDir) rmSync(cacheDir, { recursive: true, force: true });
  });

  const root = normalizePath(repoRoot);
  const backendPaths = [
    "/server/package.json",
    "/server/src/config.ts",
    "/server/dist/server/src/index.js",
    "/server/README.md",
    "/server/.env.example",
    "/server",
    "/server/",
    "/server/data",
    "/server/data/",
    "/server/data/voxcase.db",
    "/server/data/voxcase.db-wal",
    "/server/data/voxcase.db-shm",
    "/server/data/voxcase.db-journal",
    "/server/data/backups/",
    "/server/data/backups/voxcase-20261202T000000Z.db",
    "/server/does-not-exist.txt",
    // Alternative spellings of the same files.
    "/SERVER/package.json",
    "/%73erver/package.json",
    "/server%2Fpackage.json",
    "/src/../server/package.json",
    "/./server/package.json",
    "//server/package.json",
    "/server\\package.json",
    "/server/package.json?raw",
    "/server/package.json?import",
    "/server/src/config.ts?url",
    `/@fs${root.startsWith("/") ? "" : "/"}${root}/server/package.json`,
    `/@fs${root.startsWith("/") ? "" : "/"}${root}/server/src/config.ts?import`,
    // Database file names anywhere.
    "/voxcase.db",
    "/data/voxcase.sqlite3",
    "/src/local.sqlite-wal",
  ];

  it.each(backendPaths)("GET %s -> 403 with no file content", async (path) => {
    const res = await get(port, path);
    expect(res.status).toBe(403);
    expect(res.body).not.toContain("voxcase-server");
    expect(res.body).not.toContain("DASHBOARD_TOKEN");
    expect(res.body).not.toContain("TWILIO_");
  });

  it("still serves the frontend: index.html, SPA routes, app modules and the Vite client", async () => {
    const index = await get(port, "/");
    expect(index.status).toBe(200);
    expect(index.headers["content-type"]).toMatch(/text\/html/);
    expect(index.body).toContain('<div id="root"></div>');

    const route = await get(port, "/cases/VC-3001");
    expect(route.status).toBe(200);
    expect(route.body).toContain('<div id="root"></div>');

    for (const path of ["/src/main.tsx", "/src/api/phoneCases.ts", "/src/types/case.ts", "/@vite/client"]) {
      const res = await get(port, path);
      expect(res.status, path).toBe(200);
      expect(res.headers["content-type"], path).toMatch(/javascript/);
    }
  });

  it("still proxies /api to the API target and forwards only what the browser sent", async () => {
    const token = "test-dashboard-token-0123456789abcdef";
    const withToken = await get(port, "/api/cases", { authorization: `Bearer ${token}` });
    expect(withToken.status).toBe(200);
    expect(JSON.parse(withToken.body)).toEqual({ cases: [], from: "stub-api" });

    const withoutToken = await get(port, "/api/cases");
    expect(withoutToken.status).toBe(200);

    expect(apiRequests).toEqual([
      { url: "/api/cases", authorization: `Bearer ${token}` },
      { url: "/api/cases", authorization: undefined },
    ]);
  });

  it("keeps public/ separate from the backend and its data directory", () => {
    const publicDir = vite.config.publicDir;
    const backendDir = join(repoRoot, "server");
    const inside = (child: string, parent: string): boolean => {
      const rel = relative(parent, child);
      return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
    };
    expect(normalizePath(publicDir)).toBe(`${root}/public`);
    expect(inside(join(backendDir, "data"), publicDir)).toBe(false);
    expect(inside(publicDir, backendDir)).toBe(false);
  });
});

describe("vite.config.ts settings", () => {
  it("keeps every Vite default deny pattern and adds the SQLite and backend rules", async () => {
    const loaded = await loadConfigFromFile({ command: "serve", mode: "development" }, configFile, repoRoot, "silent");
    const deny = loaded?.config.server?.fs?.deny ?? [];
    expect(deny.slice(0, VITE_DEFAULT_FS_DENY.length)).toEqual([...VITE_DEFAULT_FS_DENY]);
    for (const pattern of SQLITE_FS_DENY) expect(deny).toContain(pattern);
    expect(deny).toEqual(backendFsDeny(repoRoot));
  });

  it("leaves host binding, allowedHosts, ports and the /api proxy unchanged", async () => {
    const loaded = await loadConfigFromFile({ command: "serve", mode: "development" }, configFile, repoRoot, "silent");
    const { server, preview } = loaded?.config ?? {};
    for (const options of [server, preview]) {
      expect(options?.host).toBe("0.0.0.0");
      expect(options?.port).toBe(5173);
      expect(options?.allowedHosts).toBe(true);
      expect(Object.keys(options?.proxy ?? {})).toEqual(["/api"]);
    }
  });
});

describe("each protection layer on its own (temporary fixture)", () => {
  // The checkout sits under a directory called "server" and its name contains
  // glob characters: the backend rules must still be anchored to this checkout
  // only, and must not deny the frontend.
  let base: string;
  let root: string;
  let cacheDir: string;

  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), "voxcase-vite-fixture-"));
    root = join(base, "server", "my (checkout) [1]");
    cacheDir = join(base, "cache");
    writeFile(join(root, "index.html"), '<!doctype html><div id="root"></div>');
    writeFile(join(root, "src", "ok.js"), "export const ok = true;\n");
    for (const file of [
      "server/package.json",
      "server/data/voxcase.db",
      "server/data/voxcase.db-wal",
      "server/data/voxcase.db-shm",
      "server/data/backups/voxcase-20261202T000000Z.db",
      "src/stray.sqlite",
      "src/stray.db-journal",
      "public/leak.db",
    ]) {
      writeFile(join(root, file), SENTINEL);
    }
    writeFile(join(root, "public", "ok.txt"), "public file\n");
  });

  afterAll(() => {
    if (base) rmSync(base, { recursive: true, force: true });
  });

  async function withServer(config: InlineConfig, run: (port: number) => Promise<void>): Promise<void> {
    const vite = await createServer({ configFile: false, root, publicDir: join(root, "public"), ...testServerOptions(cacheDir), ...config });
    try {
      await vite.listen();
      await run(portOf(vite));
    } finally {
      await vite.close();
    }
  }

  const existingFiles = [
    "/server/package.json",
    "/server/data/voxcase.db",
    "/server/data/voxcase.db-wal",
    "/server/data/voxcase.db-shm",
    "/server/data/backups/voxcase-20261202T000000Z.db",
    "/src/stray.sqlite",
    "/src/stray.db-journal",
  ];

  it("server.fs.deny alone refuses existing backend and database files without denying the frontend", async () => {
    await withServer({ server: { ...testServerOptions(cacheDir).server, fs: { deny: backendFsDeny(root) } } }, async (port) => {
      expect((await get(port, "/src/ok.js")).status).toBe(200);
      expect((await get(port, "/ok.txt")).status).toBe(200);
      for (const path of existingFiles) {
        const res = await get(port, path);
        expect(res.status, path).toBe(403);
        expect(res.body, path).not.toContain(SENTINEL);
      }
      const fsPath = `/@fs${normalizePath(root).startsWith("/") ? "" : "/"}${normalizePath(root)}/server/data/voxcase.db`;
      expect((await get(port, encodeURI(fsPath))).status).toBe(403);
      // Why the request guard exists: Vite serves public/ without consulting fs.deny.
      const fromPublic = await get(port, "/leak.db");
      expect(fromPublic.status).toBe(200);
      expect(fromPublic.body).toContain(SENTINEL);
    });
  });

  it("the request guard refuses backend URLs and database names, even inside public/", async () => {
    await withServer({ plugins: [backendRequestGuard(root)] }, async (port) => {
      expect((await get(port, "/src/ok.js")).status).toBe(200);
      expect((await get(port, "/ok.txt")).status).toBe(200);
      for (const path of [...existingFiles, "/server/data/", "/server/missing.txt", "/leak.db"]) {
        const res = await get(port, path);
        expect(res.status, path).toBe(403);
        expect(res.body, path).not.toContain(SENTINEL);
      }
    });
  });
});

describe("isBackendRequest", () => {
  const root = "/home/dev/voxcase";

  it.each([
    "/server",
    "/server/",
    "/server/data/",
    "/Server/Data/voxcase.db",
    "//server/package.json",
    "/src/../server/package.json",
    "/server%2fpackage.json",
    "/server\\package.json",
    "/server/package.json?raw",
    "/@fs/home/dev/voxcase/server/package.json",
    "/anything/voxcase.db",
    "/x.sqlite3-shm",
    "/%E0%A4%A",
  ])("treats %s as a backend request", (url) => {
    expect(isBackendRequest(url, root)).toBe(true);
  });

  it.each(["/", "/cases/VC-3001", "/api/cases", "/src/main.tsx", "/servers/x", "/src/server.ts", "/@fs/home/dev/other/server/x.js", "/db.ts"])(
    "lets %s through",
    (url) => {
      expect(isBackendRequest(url, root)).toBe(false);
    },
  );

  it("handles Windows project roots", () => {
    const windowsRoot = "C:\\Users\\dev\\voxcase";
    expect(isBackendRequest("/@fs/C:/Users/dev/voxcase/server/package.json", windowsRoot)).toBe(true);
    expect(isBackendRequest("/@fs/c:/users/dev/voxcase/SERVER/src/config.ts", windowsRoot)).toBe(true);
    expect(isBackendRequest("/@fs/C:/Users/dev/voxcase/src/main.tsx", windowsRoot)).toBe(false);
    expect(backendFsDeny(windowsRoot)).toContain("C:/Users/dev/voxcase/server/**");
  });
});
