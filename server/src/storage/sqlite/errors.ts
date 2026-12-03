/**
 * Startup and maintenance errors for the SQLite store.
 *
 * Messages explain what is wrong and what to do. They never contain database
 * paths, file names outside the backups folder, SQL, or stored values, so
 * they are safe to log and to print.
 */
import { SQLITE_BUSY, SQLITE_CORRUPT, SQLITE_LOCKED, SQLITE_NOTADB, sqliteResultCode } from "./database.js";

export type StorageProblem =
  | "cannot_create_directory"
  | "not_a_file"
  | "locked"
  | "not_a_database"
  | "corrupt"
  | "recovery_needed"
  | "foreign_database"
  | "inconsistent_header"
  | "newer_schema"
  | "integrity_check_failed"
  | "migration_failed"
  | "schema_mismatch"
  | "unsafe_settings"
  | "backup_failed"
  | "no_database"
  | "storage_unavailable";

const MESSAGES: Record<StorageProblem, string> = {
  cannot_create_directory: "The database directory could not be created or is not accessible.",
  not_a_file: "The configured database path is not a regular file.",
  locked: "The database is in use by another process (probably a running VoxCase server). One database file serves one server process.",
  not_a_database: "The database file is not an SQLite database. It was left unchanged.",
  corrupt: "The database file is damaged. It was left unchanged; restore it from a backup.",
  recovery_needed:
    "The database has an interrupted write that SQLite can only recover by changing the file. It was left unchanged; see docs/storage.md.",
  foreign_database: "The database file belongs to another application. It was left unchanged.",
  inconsistent_header: "The database file has a VoxCase identifier but no schema version. It was left unchanged.",
  newer_schema: "The database was created by a newer version of VoxCase. It was left unchanged; upgrade VoxCase.",
  integrity_check_failed: "The database failed its integrity check. It was left unchanged; restore it from a backup.",
  migration_failed: "A database migration failed and was rolled back. The database is unchanged.",
  schema_mismatch: "The database schema does not match what this version of VoxCase expects.",
  unsafe_settings: "The database connection could not be configured with the required safety settings.",
  backup_failed: "The database backup failed and was not kept.",
  no_database: "No VoxCase database exists at the configured location.",
  storage_unavailable: "The database could not be opened.",
};

export class StorageStartupError extends Error {
  readonly problem: StorageProblem;
  /**
   * Primary SQLite result code, filesystem error code, or the name of the
   * failed check or schema element (e.g. "table:cases"), when there is one.
   * Never a path or a stored value.
   */
  readonly detail: string | null;

  constructor(problem: StorageProblem, detail: string | null = null) {
    super(MESSAGES[problem]);
    this.name = "StorageStartupError";
    this.problem = problem;
    this.detail = detail;
  }
}

/** Map an error from node:sqlite or the filesystem to a StorageStartupError without keeping its message. */
export function toStartupError(error: unknown, fallback: StorageProblem): StorageStartupError {
  if (error instanceof StorageStartupError) return error;
  const code = sqliteResultCode(error);
  if (code === SQLITE_BUSY || code === SQLITE_LOCKED) return new StorageStartupError("locked", `sqlite:${code}`);
  if (code === SQLITE_NOTADB) return new StorageStartupError("not_a_database", `sqlite:${code}`);
  if (code === SQLITE_CORRUPT) return new StorageStartupError("corrupt", `sqlite:${code}`);
  if (code !== undefined) return new StorageStartupError(fallback, `sqlite:${code}`);
  const fsCode = (error as { code?: unknown } | null)?.code;
  return new StorageStartupError(fallback, typeof fsCode === "string" && /^E[A-Z]+$/.test(fsCode) ? fsCode : null);
}
