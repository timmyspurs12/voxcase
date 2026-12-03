/**
 * npm run db:backup — make a verified backup of the VoxCase database.
 *
 * Run it while the server is stopped. The server holds the database file
 * exclusively, so if it is running this command cannot open the file and
 * refuses with a clear message instead of copying a live database.
 *
 * Steps: check the database read-only (same path rules and the same
 * preflight as the server: a VoxCase database that passes integrity_check,
 * foreign_key_check and the full schema contract; a refused file is never
 * opened for writing and is left unchanged), open it exclusively and check it
 * again under the lock, copy it with SQLite's backup API to
 * server/data/backups/voxcase-<UTC timestamp>.db, reopen the copy read-only
 * and check it again. Backups are never deleted automatically.
 *
 * Output names the backup file only, never a full path or any stored value.
 * See docs/storage.md for restoring a backup.
 */
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { DatabasePathError, resolveDatabaseLocation, type InstallLayout } from "../storage/dbPath.js";
import { SqliteConnection } from "../storage/sqlite/database.js";
import { StorageStartupError, toStartupError } from "../storage/sqlite/errors.js";
import { MIGRATIONS, identifyDatabase, verifyDatabase } from "../storage/sqlite/migrations.js";
import { createVerifiedBackup, type BackupResult } from "../storage/sqlite/backup.js";
import { preflightDatabase } from "../storage/sqlite/preflight.js";

export interface RunBackupOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly layout?: InstallLayout;
  readonly now?: () => Date;
  /** Tests only: called after the copy, before verification. */
  readonly afterCopy?: (partialPath: string) => void;
}

export async function runBackup(options: RunBackupOptions = {}): Promise<BackupResult> {
  const location = resolveDatabaseLocation(options.env ?? process.env, options.layout);
  if (!fs.existsSync(location.databasePath)) throw new StorageStartupError("no_database");

  // Read-only; throws (file unchanged) if a server holds the file or the file must be refused.
  const preflight = preflightDatabase(location.databasePath, MIGRATIONS);
  if (preflight.status.kind === "fresh") {
    preflight.release();
    throw new StorageStartupError("no_database");
  }
  let connection: SqliteConnection;
  try {
    connection = SqliteConnection.open(location.databasePath, { exclusive: true });
  } catch (error) {
    preflight.release();
    throw toStartupError(error, "storage_unavailable");
  }
  try {
    // Checked again under this connection's lock, which its first read takes.
    const status = identifyDatabase(connection);
    if (status.kind === "fresh") throw new StorageStartupError("no_database");
    try {
      // Fails with SQLITE_BUSY if a server (or another backup) holds the file.
      connection.acquireLock();
    } catch (error) {
      throw toStartupError(error, "storage_unavailable");
    }
    preflight.release();
    verifyDatabase(connection, MIGRATIONS, status.schemaVersion);
    return await createVerifiedBackup(connection, location.backupDirectory, {
      expectedSchemaVersion: status.schemaVersion,
      migrations: MIGRATIONS,
      ...(options.now ? { now: options.now } : {}),
      ...(options.afterCopy ? { afterCopy: options.afterCopy } : {}),
    });
  } finally {
    preflight.release();
    connection.close();
  }
}

/** One line for the terminal. Never includes a path or stored values. */
export function describeFailure(error: unknown): string {
  if (error instanceof DatabasePathError || error instanceof StorageStartupError) return error.message;
  return "The backup failed for an unexpected reason.";
}

async function main(): Promise<void> {
  try {
    const result = await runBackup();
    process.stdout.write(
      `Backup verified: ${result.fileName} in server/data/backups/ ` +
        `(${result.pages} pages, ${result.bytes} bytes, schema version ${result.schemaVersion}).\n`,
    );
  } catch (error) {
    process.stderr.write(`Backup not created. ${describeFailure(error)}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
