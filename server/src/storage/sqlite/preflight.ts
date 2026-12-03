/**
 * Read-only preflight: decide whether a database file may be opened for
 * writing, without changing any of its files.
 *
 * Why a separate step: a writable SQLite connection on a WAL database
 * checkpoints when it closes (VoxCase's close() asks for it explicitly, and
 * SQLite also does it on its own when the last writable connection closes).
 * After an abrupt stop, committed transactions can still be in the -wal file;
 * opening such a file for writing just to refuse it would copy them into the
 * main file and delete the -wal. So every check that can refuse a file runs
 * here first, on a connection that cannot write. The files next to the
 * database decide how it is read:
 *
 * - Main file empty, with a -wal or -journal next to it: refused
 *   ("recovery_needed") before SQLite sees it; SQLite would delete those
 *   files on open, even read-only.
 * - A -journal exists: refused ("recovery_needed"). It is the trace of an
 *   interrupted write in rollback mode, and SQLite can only read the file by
 *   rolling the journal back, which writes. (VoxCase databases use WAL; this
 *   only happens if the very first start was interrupted, or for other files.)
 * - A -wal exists (after an abrupt stop, or while a server is running): read
 *   with mode=ro and readonly_shm=1, so the main file, -wal and -shm are all
 *   opened read-only and nothing can be checkpointed. SQLite reads committed
 *   transactions from the WAL itself when it cannot trust the -shm. It takes
 *   the normal locks, so a running server is reported as "locked".
 * - No -wal and no -journal (a database that was closed normally): the main
 *   file holds every committed transaction. Read with mode=ro and immutable=1:
 *   no locks, no files created. (A running VoxCase server always has a -wal.)
 *
 * On that connection: identifyDatabase() and, for a VoxCase database,
 * verifyDatabase(): application id, schema version, integrity_check, the
 * exact schema, the explicit invariants and foreign_key_check.
 *
 * The one file preflight may create: on Linux and macOS SQLite cannot read a
 * -wal read-only without a -shm, and a stopped VoxCase server leaves a -wal
 * but no -shm (it keeps the WAL index in memory). Then preflight creates an
 * empty -shm (a cache with no data that SQLite rebuilds from the WAL; here it
 * is only read) and removes it again: right after a refusal, or via release()
 * once the caller holds the database lock. The main file and -wal are never
 * written.
 *
 * Only after preflight passes does the caller open the writable, exclusive
 * connection, and it repeats the identification and verification under that
 * connection's lock, so a file that changed in between is never used
 * unverified. See docs/storage.md for the remaining limitation.
 */
import fs from "node:fs";
import { SqliteConnection, SQLITE_READONLY, sqliteResultCode } from "./database.js";
import { StorageStartupError, toStartupError } from "./errors.js";
import { identifyDatabase, LATEST_SCHEMA_VERSION, MIGRATIONS, type DatabaseStatus } from "./migrations.js";
import { verifyDatabase, type Migration } from "./schema.js";

export interface PreflightResult {
  readonly status: DatabaseStatus;
  /**
   * Remove the empty -shm this preflight created, if any. Call it once the
   * writable connection holds the database lock (no other connection can be
   * using the file then), and on every exit path; later calls do nothing.
   */
  release(): void;
}

/** Whether SQLite's file next to the database exists. Anything but a regular file is refused. */
function exists(file: string): boolean {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return false;
    throw toStartupError(error, "storage_unavailable");
  }
  if (!stat.isFile()) throw new StorageStartupError("storage_unavailable", "sidecar");
  return true;
}

/** Remove the -shm preflight created, but only while it is still the empty file it made. */
function removeCreatedShm(shmPath: string): void {
  try {
    const stat = fs.lstatSync(shmPath);
    if (stat.isFile() && stat.size === 0) fs.unlinkSync(shmPath);
  } catch {
    // Already gone, or in use: leave it. It holds no data.
  }
}

function inspect(databasePath: string, mode: "wal" | "immutable", migrations: readonly Migration[], latest: number): DatabaseStatus {
  let connection: SqliteConnection;
  try {
    connection = SqliteConnection.openForInspection(databasePath, mode);
  } catch (error) {
    throw toStartupError(error, "storage_unavailable");
  }
  try {
    const status = identifyDatabase(connection, latest);
    if (status.kind === "managed") verifyDatabase(connection, migrations, status.schemaVersion);
    return status;
  } catch (error) {
    // A read-only connection reports READONLY only when reading would need a write first.
    const startupError = toStartupError(error, "storage_unavailable");
    if (startupError.detail === `sqlite:${SQLITE_READONLY}` || sqliteResultCode(error) === SQLITE_READONLY) {
      throw new StorageStartupError("recovery_needed", "readonly");
    }
    throw startupError;
  } finally {
    connection.close();
  }
}

/**
 * Check a database file without changing it. Throws StorageStartupError if it
 * must be refused; the main file, -wal, -shm and -journal are then exactly as
 * they were. On success, call release() as described above.
 */
export function preflightDatabase(databasePath: string, migrations: readonly Migration[] = MIGRATIONS): PreflightResult {
  const latest = migrations.reduce((max, migration) => Math.max(max, migration.version), 0) || LATEST_SCHEMA_VERSION;
  const shmPath = `${databasePath}-shm`;

  let mainSize: number;
  try {
    const stat = fs.lstatSync(databasePath);
    if (!stat.isFile()) throw new StorageStartupError("not_a_file");
    mainSize = stat.size;
  } catch (error) {
    throw toStartupError(error, "storage_unavailable");
  }
  const wal = exists(`${databasePath}-wal`);
  const journal = exists(`${databasePath}-journal`);
  const shm = exists(shmPath);
  if (journal) throw new StorageStartupError("recovery_needed", "journal");
  if (mainSize === 0 && wal) throw new StorageStartupError("recovery_needed", "empty_with_wal");

  if (!wal) return { status: inspect(databasePath, "immutable", migrations, latest), release: () => undefined };

  let createdShm = false;
  if (!shm) {
    try {
      fs.closeSync(fs.openSync(shmPath, "wx", 0o600));
      createdShm = true;
    } catch (error) {
      throw toStartupError(error, "storage_unavailable");
    }
  }
  let status: DatabaseStatus;
  try {
    status = inspect(databasePath, "wal", migrations, latest);
  } catch (error) {
    if (createdShm) removeCreatedShm(shmPath);
    throw error;
  }
  let released = !createdShm;
  return {
    status,
    release: () => {
      if (released) return;
      released = true;
      removeCreatedShm(shmPath);
    },
  };
}
