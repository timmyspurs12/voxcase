/**
 * Verified backups with SQLite's online backup API.
 *
 * A backup is written under a temporary ".partial" name, switched from WAL to
 * a single self-contained file (journal_mode=DELETE), reopened read-only and
 * checked: integrity_check, foreign_key_check, application id, schema version
 * and the full schema contract (schema.ts). Only then does it get
 * its final name, voxcase-<UTC timestamp>.db. If anything fails, the partial
 * file is removed and the error is raised: a failed backup is never reported
 * or kept as a good one. Finished backups are never deleted by VoxCase.
 *
 * Backups live on the same disk as the database. They protect against a bad
 * migration, a damaged file or a mistaken change, not against losing the disk.
 */
import fs from "node:fs";
import path from "node:path";
import { SqliteConnection } from "./database.js";
import { StorageStartupError, toStartupError } from "./errors.js";
import { VOXCASE_APPLICATION_ID } from "./constants.js";
import { verifyDatabase, type Migration } from "./schema.js";

export interface BackupResult {
  /** File name only (no directory), safe to log. */
  readonly fileName: string;
  readonly pages: number;
  readonly bytes: number;
  readonly schemaVersion: number;
}

export interface BackupOptions {
  readonly expectedSchemaVersion: number;
  /** The migrations that define the schema contract the backup must match. */
  readonly migrations: readonly Migration[];
  readonly now?: () => Date;
  /** Tests only: called after the copy, before verification. */
  readonly afterCopy?: (partialPath: string) => void;
}

/** "voxcase-20261202T093000123Z" for 2026-12-02T09:30:00.123Z. */
export function backupBaseName(date: Date): string {
  return `voxcase-${date.toISOString().replace(/[-:.]/g, "")}`;
}

function reserveName(directory: string, date: Date): { finalPath: string; partialPath: string } {
  const base = backupBaseName(date);
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const name = attempt === 0 ? `${base}.db` : `${base}-${attempt}.db`;
    const finalPath = path.join(directory, name);
    const partialPath = `${finalPath}.partial`;
    if (fs.existsSync(finalPath)) continue;
    try {
      // Exclusive create: two backups can never write the same file.
      fs.closeSync(fs.openSync(partialPath, "wx", 0o600));
      return { finalPath, partialPath };
    } catch (error) {
      if ((error as { code?: unknown }).code === "EEXIST") continue;
      throw error;
    }
  }
  throw new StorageStartupError("backup_failed");
}

function removeQuietly(file: string): void {
  for (const candidate of [file, `${file}-journal`, `${file}-wal`, `${file}-shm`]) {
    try {
      fs.rmSync(candidate, { force: true });
    } catch {
      // Best effort; the error that caused the cleanup is what gets reported.
    }
  }
}

/** Open a backup read-only and check it is a sound VoxCase database with the expected schema. */
export function verifyBackupFile(
  file: string,
  expectedSchemaVersion: number,
  applicationId: number,
  migrations: readonly Migration[],
): void {
  const connection = SqliteConnection.open(file, { readOnly: true, exclusive: false });
  try {
    const value = (sql: string): unknown => {
      const row = connection.prepare(sql).get();
      return row ? Object.values(row)[0] : undefined;
    };
    if (value("PRAGMA journal_mode") !== "delete") throw new StorageStartupError("backup_failed", "journal_mode");
    if (value("PRAGMA application_id") !== applicationId) throw new StorageStartupError("backup_failed", "application_id");
    if (value("PRAGMA user_version") !== expectedSchemaVersion) throw new StorageStartupError("backup_failed", "user_version");
    if (value("PRAGMA recursive_triggers") !== 1) throw new StorageStartupError("backup_failed", "recursive_triggers");
    try {
      verifyDatabase(connection, migrations, expectedSchemaVersion);
    } catch (error) {
      throw new StorageStartupError("backup_failed", error instanceof StorageStartupError ? error.problem : null);
    }
  } finally {
    connection.close();
  }
}

/**
 * Back up the database behind `source` into `directory` and verify the copy.
 * `source` may hold the exclusive lock (the server's own connection).
 */
export async function createVerifiedBackup(
  source: SqliteConnection,
  directory: string,
  options: BackupOptions,
): Promise<BackupResult> {
  let reserved: { finalPath: string; partialPath: string };
  try {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    reserved = reserveName(directory, (options.now ?? (() => new Date()))());
  } catch (error) {
    throw new StorageStartupError("backup_failed", toStartupError(error, "backup_failed").detail);
  }
  const { finalPath, partialPath } = reserved;
  try {
    const pages = await source.backupTo(partialPath);
    options.afterCopy?.(partialPath);

    // Make the copy one self-contained file: no -wal or -shm side files.
    const writable = SqliteConnection.open(partialPath, { exclusive: false });
    try {
      writable.exec("PRAGMA journal_mode = DELETE");
    } finally {
      writable.close();
    }
    verifyBackupFile(partialPath, options.expectedSchemaVersion, VOXCASE_APPLICATION_ID, options.migrations);
    if (process.platform !== "win32") fs.chmodSync(partialPath, 0o600);

    // link() fails if the final name appeared meanwhile, so nothing is overwritten.
    fs.linkSync(partialPath, finalPath);
    fs.rmSync(partialPath);
    return {
      fileName: path.basename(finalPath),
      pages,
      bytes: fs.statSync(finalPath).size,
      schemaVersion: options.expectedSchemaVersion,
    };
  } catch (error) {
    removeQuietly(partialPath);
    if (error instanceof StorageStartupError && error.problem === "backup_failed") throw error;
    throw new StorageStartupError("backup_failed", toStartupError(error, "backup_failed").detail);
  }
}
