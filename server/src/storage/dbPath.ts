/**
 * Where the SQLite database lives, and which locations are refused.
 *
 * - Default: server/data/voxcase.db, found from this module's own location
 *   (not the working directory), so it is the same when running from src
 *   (tests, tsx) or dist (npm start).
 * - VOXCASE_DB_PATH may name another file. It must be an absolute file path:
 *   no ":memory:", no "file:" or other URIs. Symbolic links are resolved
 *   first, and the real location is checked. Outside the repository any
 *   location is allowed; inside it only server/data/ is, so a database can
 *   never land in public/, a build output, or a source directory (where the
 *   dev server or Git could expose it).
 * - Backups always go to server/data/backups/.
 *
 * Errors name the rule that was broken, never the path.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DB_PATH_ENV = "VOXCASE_DB_PATH";
export const DEFAULT_DB_FILE_NAME = "voxcase.db";
const SERVER_PACKAGE_NAME = "voxcase-server";

export class DatabasePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabasePathError";
  }
}

export interface InstallLayout {
  /** The server package directory (contains package.json). */
  readonly serverRoot: string;
  /** The repository root: the parent of the server directory. */
  readonly repoRoot: string;
  /** server/data */
  readonly dataDirectory: string;
  /** server/data/backups */
  readonly backupDirectory: string;
}

export interface DatabaseLocation {
  /** Absolute path of the database file, with symbolic links resolved. Never log it. */
  readonly databasePath: string;
  /** Directory that holds the database file (created at startup if missing). */
  readonly directory: string;
  readonly backupDirectory: string;
  /** True when VOXCASE_DB_PATH was not set. */
  readonly isDefault: boolean;
}

function isServerRoot(directory: string): boolean {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf8")) as { name?: unknown };
    return manifest.name === SERVER_PACKAGE_NAME;
  } catch {
    return false;
  }
}

/** Find the server package by walking up from `startDirectory` (this module's directory by default). */
export function findInstallLayout(startDirectory = path.dirname(fileURLToPath(import.meta.url))): InstallLayout {
  let directory = path.resolve(startDirectory);
  for (;;) {
    if (isServerRoot(directory)) {
      const dataDirectory = path.join(directory, "data");
      return {
        serverRoot: directory,
        repoRoot: path.dirname(directory),
        dataDirectory,
        backupDirectory: path.join(dataDirectory, "backups"),
      };
    }
    const parent = path.dirname(directory);
    if (parent === directory) throw new DatabasePathError("The VoxCase server directory could not be located.");
    directory = parent;
  }
}

/**
 * Resolve symbolic links in an absolute path whose last parts may not exist
 * yet: the longest existing prefix is resolved with realpath and the rest is
 * appended.
 */
export function realpathAllowingMissing(absolutePath: string): string {
  const missing: string[] = [];
  let current = path.resolve(absolutePath);
  for (;;) {
    try {
      const real = fs.realpathSync.native(current);
      return missing.length === 0 ? real : path.join(real, ...missing.reverse());
    } catch (error) {
      if ((error as { code?: unknown }).code !== "ENOENT") throw error;
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(absolutePath);
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

function normaliseForCompare(value: string): string {
  // Windows and macOS file systems are usually case-insensitive.
  return process.platform === "win32" || process.platform === "darwin" ? value.toLowerCase() : value;
}

/** True when `child` is `parent` or inside it. Both must already be real, absolute paths. */
export function isWithin(parent: string, child: string): boolean {
  const relative = path.relative(normaliseForCompare(parent), normaliseForCompare(child));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** Validate the text of VOXCASE_DB_PATH before touching the file system. */
function checkPathText(value: string): void {
  if (value.includes("\0")) throw new DatabasePathError(`${DB_PATH_ENV} contains a NUL character.`);
  if (value.trim() !== value) throw new DatabasePathError(`${DB_PATH_ENV} has leading or trailing spaces.`);
  if (value === ":memory:" || value.startsWith(":memory:")) {
    throw new DatabasePathError(`${DB_PATH_ENV} must name a file; an in-memory database is not allowed.`);
  }
  // URI forms ("file:", "file://", "http://", ...). A Windows drive letter
  // ("C:\...") has a one-letter prefix and is not matched.
  if (/^[a-z][a-z0-9+.-]+:/i.test(value)) {
    throw new DatabasePathError(`${DB_PATH_ENV} must be a plain file path, not a URI.`);
  }
  if (/^[\\/]{2}[?.][\\/]/.test(value)) {
    throw new DatabasePathError(`${DB_PATH_ENV} must not be a device path.`);
  }
  if (!path.isAbsolute(value)) throw new DatabasePathError(`${DB_PATH_ENV} must be an absolute path.`);
  if (/[\\/]$/.test(value)) throw new DatabasePathError(`${DB_PATH_ENV} must name a file, not a directory.`);
}

/**
 * Work out the database location from the environment and check it. Does not
 * create anything.
 */
export function resolveDatabaseLocation(
  env: NodeJS.ProcessEnv = process.env,
  layout: InstallLayout = findInstallLayout(),
): DatabaseLocation {
  const raw = env[DB_PATH_ENV];
  const isDefault = raw === undefined || raw === "";
  const requested = isDefault ? path.join(layout.dataDirectory, DEFAULT_DB_FILE_NAME) : raw;
  if (!isDefault) checkPathText(requested);

  let databasePath: string;
  let repoRoot: string;
  let dataDirectory: string;
  let backupDirectory: string;
  try {
    databasePath = realpathAllowingMissing(requested);
    repoRoot = realpathAllowingMissing(layout.repoRoot);
    dataDirectory = realpathAllowingMissing(layout.dataDirectory);
    backupDirectory = realpathAllowingMissing(layout.backupDirectory);
  } catch {
    throw new DatabasePathError(`${DB_PATH_ENV} could not be resolved.`);
  }

  if (isWithin(repoRoot, databasePath)) {
    if (!isWithin(dataDirectory, databasePath) || databasePath === dataDirectory) {
      throw new DatabasePathError(
        `${DB_PATH_ENV} points inside the repository but outside server/data/. Use server/data/ or a directory outside the repository.`,
      );
    }
    if (isWithin(backupDirectory, databasePath)) {
      throw new DatabasePathError(`${DB_PATH_ENV} must not point into the backups directory.`);
    }
  }

  let stat: fs.Stats | undefined;
  try {
    stat = fs.statSync(databasePath);
  } catch (error) {
    if ((error as { code?: unknown }).code !== "ENOENT") throw new DatabasePathError(`${DB_PATH_ENV} is not accessible.`);
  }
  if (stat && !stat.isFile()) throw new DatabasePathError(`${DB_PATH_ENV} must name a regular file.`);

  return { databasePath, directory: path.dirname(databasePath), backupDirectory: layout.backupDirectory, isDefault };
}
