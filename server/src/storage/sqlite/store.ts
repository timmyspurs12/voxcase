/**
 * Open the VoxCase database for the server: create the directory, open one
 * exclusive connection, check and migrate the file, and hand back a
 * repository. Any failure closes the connection and throws a
 * StorageStartupError; nothing is deleted, reset or recreated, and there is
 * no fallback to memory.
 *
 * Permissions: on Linux and macOS a new data directory is created 0700 and the
 * database file 0600 (an existing VoxCase file and its WAL are tightened to 0600 once identified). SQLite gives its
 * -wal file the database file's permissions. On Windows, files inherit the
 * ACL of their directory; the default location inside the user's profile is
 * readable only by that user and administrators. A custom location must be
 * protected the same way.
 */
import fs from "node:fs";
import type { DatabaseLocation } from "../dbPath.js";
import { SqliteConnection } from "./database.js";
import { StorageStartupError, toStartupError } from "./errors.js";
import { prepareDatabase, type Migration, type PrepareResult } from "./migrations.js";
import { SqliteRepository } from "./repository.js";

export interface OpenedStore {
  readonly connection: SqliteConnection;
  readonly repository: SqliteRepository;
  readonly result: PrepareResult;
}

export interface OpenStoreOptions {
  readonly now?: () => Date;
  /** Tests only. */
  readonly migrations?: readonly Migration[];
}

const POSIX = process.platform !== "win32";

/** On POSIX, remove group and other permissions from the database and its WAL. Only for a verified VoxCase file. */
function tightenPermissions(databasePath: string): void {
  if (!POSIX) return;
  for (const file of [databasePath, `${databasePath}-wal`]) {
    try {
      const stat = fs.lstatSync(file);
      if (stat.isFile() && (stat.mode & 0o077) !== 0) fs.chmodSync(file, 0o600);
    } catch (error) {
      if ((error as { code?: unknown }).code !== "ENOENT") throw toStartupError(error, "storage_unavailable");
    }
  }
}

/** Create the directory and the database file (empty) with restrictive permissions. */
export function prepareFiles(location: DatabaseLocation): void {
  try {
    fs.mkdirSync(location.directory, { recursive: true, mode: 0o700 });
  } catch (error) {
    throw new StorageStartupError("cannot_create_directory", toStartupError(error, "cannot_create_directory").detail);
  }
  try {
    // Exclusive create; an existing file is left as it is.
    fs.closeSync(fs.openSync(location.databasePath, "wx", 0o600));
  } catch (error) {
    if ((error as { code?: unknown }).code !== "EEXIST") throw toStartupError(error, "storage_unavailable");
  }
  try {
    const stat = fs.lstatSync(location.databasePath);
    if (!stat.isFile()) throw new StorageStartupError("not_a_file");
  } catch (error) {
    throw toStartupError(error, "storage_unavailable");
  }
}

export async function openStore(location: DatabaseLocation, options: OpenStoreOptions = {}): Promise<OpenedStore> {
  prepareFiles(location);
  let connection: SqliteConnection;
  try {
    connection = SqliteConnection.open(location.databasePath, { exclusive: true });
  } catch (error) {
    throw toStartupError(error, "storage_unavailable");
  }
  try {
    const result = await prepareDatabase(connection, {
      backupDirectory: location.backupDirectory,
      ...(options.now ? { now: options.now } : {}),
      ...(options.migrations ? { migrations: options.migrations } : {}),
    });
    tightenPermissions(location.databasePath);
    const repository = new SqliteRepository(connection);
    return { connection, repository, result };
  } catch (error) {
    connection.close();
    throw toStartupError(error, "storage_unavailable");
  }
}
