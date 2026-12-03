/**
 * Versioned, forward-only schema migrations.
 *
 * - PRAGMA application_id marks the file as a VoxCase database.
 * - PRAGMA user_version is the schema version.
 * - Each migration runs in one BEGIN IMMEDIATE transaction and sets
 *   user_version in that same transaction, so a failure rolls back both the
 *   schema change and the version.
 * - An applied migration is never edited. A schema change is a new migration.
 * - Before migrating an existing VoxCase database, a verified backup is made.
 *
 * All SQL here is static. The value lists in the CHECK constraints are
 * written out (DDL must not change after it has been applied); tests compare
 * them with INTAKE_STATES, TerminalState and FailureReason so they cannot
 * drift silently.
 */
import type { SqliteConnection } from "./database.js";
import { StorageStartupError, toStartupError } from "./errors.js";
import { createVerifiedBackup, type BackupResult } from "./backup.js";
import { VOXCASE_APPLICATION_ID } from "./constants.js";

export { VOXCASE_APPLICATION_ID };

export interface Migration {
  readonly version: number;
  readonly name: string;
  /** Static SQL. Must set PRAGMA user_version to `version` and must not contain BEGIN or COMMIT. */
  readonly sql: string;
}

const MIGRATION_1_SQL = `
CREATE TABLE cases (
  case_number        INTEGER PRIMARY KEY AUTOINCREMENT CHECK (case_number >= 3001),
  call_sid           TEXT    NOT NULL UNIQUE
                     CHECK (length(call_sid) BETWEEN 1 AND 64 AND call_sid NOT GLOB '*[^!-~]*'),
  confirmed_version  INTEGER NOT NULL CHECK (confirmed_version >= 1),
  confirmed_at       TEXT    NOT NULL
                     CHECK (confirmed_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  category           TEXT    NOT NULL CHECK (length(category) BETWEEN 1 AND 80),
  state              TEXT    NOT NULL CHECK (length(state) BETWEEN 1 AND 60),
  area               TEXT    NOT NULL CHECK (length(area) BETWEEN 1 AND 80),
  description        TEXT    NOT NULL CHECK (length(description) BETWEEN 1 AND 800),
  disco_as_reported  TEXT    CHECK (disco_as_reported IS NULL OR length(disco_as_reported) BETWEEN 1 AND 80),
  relevant_dates     TEXT    CHECK (relevant_dates IS NULL OR length(relevant_dates) BETWEEN 1 AND 200),
  previous_complaint TEXT    CHECK (previous_complaint IS NULL OR length(previous_complaint) BETWEEN 1 AND 300),
  evidence           TEXT    CHECK (evidence IS NULL OR length(evidence) BETWEEN 1 AND 300),
  confirmed_lines    TEXT    NOT NULL
                     CHECK (json_valid(confirmed_lines) AND json_type(confirmed_lines) = 'array'
                            AND json_array_length(confirmed_lines) BETWEEN 4 AND 8),
  UNIQUE (case_number, call_sid)
) STRICT;

INSERT INTO sqlite_sequence (name, seq) VALUES ('cases', 3000);

CREATE TABLE call_outcomes (
  call_sid          TEXT    PRIMARY KEY
                    CHECK (length(call_sid) BETWEEN 1 AND 64 AND call_sid NOT GLOB '*[^!-~]*'),
  outcome           TEXT    NOT NULL CHECK (outcome IN ('Confirmed', 'Declined', 'Abandoned', 'Failed')),
  last_active_state TEXT    NOT NULL
                    CHECK (last_active_state IN ('AwaitingConsent', 'Collecting', 'Reviewing', 'AwaitingConfirmation')),
  draft_version     INTEGER NOT NULL CHECK (draft_version >= 0),
  case_number       INTEGER,
  failure_reason    TEXT    CHECK (failure_reason IS NULL OR failure_reason IN ('engine_error', 'storage_error')),
  ended_at          TEXT    NOT NULL
                    CHECK (ended_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  CHECK ((outcome = 'Confirmed') = (case_number IS NOT NULL)),
  CHECK ((outcome = 'Failed') = (failure_reason IS NOT NULL)),
  FOREIGN KEY (case_number, call_sid) REFERENCES cases (case_number, call_sid)
) STRICT;

PRAGMA application_id = 1450145859;
PRAGMA user_version = 1;
`;

export const MIGRATIONS: readonly Migration[] = Object.freeze([
  { version: 1, name: "Confirmed cases and call outcomes", sql: MIGRATION_1_SQL },
]);

export const LATEST_SCHEMA_VERSION = 1;

/** Columns each table must have after all migrations, in order. */
export const EXPECTED_COLUMNS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  cases: [
    "case_number",
    "call_sid",
    "confirmed_version",
    "confirmed_at",
    "category",
    "state",
    "area",
    "description",
    "disco_as_reported",
    "relevant_dates",
    "previous_complaint",
    "evidence",
    "confirmed_lines",
  ],
  call_outcomes: [
    "call_sid",
    "outcome",
    "last_active_state",
    "draft_version",
    "case_number",
    "failure_reason",
    "ended_at",
  ],
});

export type DatabaseStatus =
  | { readonly kind: "fresh"; readonly schemaVersion: 0 }
  | { readonly kind: "managed"; readonly schemaVersion: number };

function readInteger(connection: SqliteConnection, sql: string): number {
  const row = connection.prepare(sql).get();
  const value = row ? Object.values(row)[0] : undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new StorageStartupError("schema_mismatch");
  return value;
}

/**
 * Identify the file without changing it: an empty new file, a VoxCase
 * database this code can use, or something to refuse.
 */
export function identifyDatabase(connection: SqliteConnection, latestVersion = LATEST_SCHEMA_VERSION): DatabaseStatus {
  try {
    const applicationId = readInteger(connection, "PRAGMA application_id");
    const userVersion = readInteger(connection, "PRAGMA user_version");
    const objects = readInteger(connection, "SELECT count(*) FROM sqlite_schema");
    if (applicationId === 0 && userVersion === 0 && objects === 0) return { kind: "fresh", schemaVersion: 0 };
    if (applicationId !== VOXCASE_APPLICATION_ID) throw new StorageStartupError("foreign_database");
    if (userVersion < 1) throw new StorageStartupError("inconsistent_header");
    if (userVersion > latestVersion) throw new StorageStartupError("newer_schema");
    return { kind: "managed", schemaVersion: userVersion };
  } catch (error) {
    throw toStartupError(error, "storage_unavailable");
  }
}

/** PRAGMA quick_check must report exactly "ok". */
export function checkIntegrity(connection: SqliteConnection): void {
  let rows;
  try {
    rows = connection.prepare("PRAGMA quick_check").all();
  } catch (error) {
    const startupError = toStartupError(error, "integrity_check_failed");
    throw startupError.problem === "locked" ? startupError : new StorageStartupError("integrity_check_failed", startupError.detail);
  }
  if (rows.length !== 1 || rows[0]?.quick_check !== "ok") throw new StorageStartupError("integrity_check_failed");
}

function applyMigration(connection: SqliteConnection, migration: Migration): void {
  try {
    connection.immediate(() => {
      connection.exec(migration.sql);
      if (readInteger(connection, "PRAGMA user_version") !== migration.version) {
        throw new Error("Migration did not set its schema version.");
      }
      if (readInteger(connection, "PRAGMA application_id") !== VOXCASE_APPLICATION_ID) {
        throw new Error("Migration left the wrong application id.");
      }
      return undefined;
    });
  } catch (error) {
    const startupError = toStartupError(error, "migration_failed");
    throw startupError.problem === "locked" ? startupError : new StorageStartupError("migration_failed", startupError.detail);
  }
}

/** Check the finished schema before the server accepts requests. */
export function verifySchema(connection: SqliteConnection, expectedVersion: number): void {
  if (readInteger(connection, "PRAGMA application_id") !== VOXCASE_APPLICATION_ID) throw new StorageStartupError("schema_mismatch");
  if (readInteger(connection, "PRAGMA user_version") !== expectedVersion) throw new StorageStartupError("schema_mismatch");
  for (const [table, columns] of Object.entries(EXPECTED_COLUMNS)) {
    const info = connection.prepare("SELECT strict FROM pragma_table_list WHERE schema = 'main' AND name = ?").get(table);
    if (info?.strict !== 1) throw new StorageStartupError("schema_mismatch");
    const actual = connection
      .prepare("SELECT name FROM pragma_table_info(?) ORDER BY cid")
      .all(table)
      .map((row) => row.name);
    if (actual.length !== columns.length || actual.some((name, index) => name !== columns[index])) {
      throw new StorageStartupError("schema_mismatch");
    }
  }
  if (connection.prepare("PRAGMA foreign_key_check").all().length > 0) throw new StorageStartupError("integrity_check_failed");
}

/** Confirm the connection runs with every safety setting the store relies on. */
export function verifyConnectionSettings(connection: SqliteConnection): void {
  const s = connection.settings();
  const safe =
    s.journalMode === "wal" &&
    s.synchronous === 2 &&
    s.foreignKeys &&
    !s.trustedSchema &&
    s.secureDelete &&
    s.busyTimeoutMs > 0 &&
    s.lockingMode === "exclusive" &&
    s.extensionLoadingDisabled;
  if (!safe) throw new StorageStartupError("unsafe_settings");
}

export interface PrepareOptions {
  /** Where the automatic pre-migration backup is written. */
  readonly backupDirectory: string;
  readonly now?: () => Date;
  /** Tests only: a different migration list. */
  readonly migrations?: readonly Migration[];
}

export interface PrepareResult {
  readonly status: DatabaseStatus["kind"];
  readonly schemaVersion: number;
  readonly appliedMigrations: readonly number[];
  readonly backup: BackupResult | null;
}

/**
 * Bring an opened (writable, exclusive) connection to the latest schema:
 * identify, switch to WAL, lock, check integrity, back up, migrate, verify.
 * Throws StorageStartupError; never deletes, resets or recreates a file.
 */
export async function prepareDatabase(connection: SqliteConnection, options: PrepareOptions): Promise<PrepareResult> {
  const migrations = options.migrations ?? MIGRATIONS;
  const latest = migrations.reduce((max, migration) => Math.max(max, migration.version), 0);
  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) throw new Error("Migrations must be numbered 1, 2, 3, ... in order.");
  });

  const status = identifyDatabase(connection, latest);
  try {
    // Only now, for an empty file or a VoxCase database, change anything.
    connection.enableWal();
    connection.acquireLock();
  } catch (error) {
    throw toStartupError(error, "unsafe_settings");
  }
  if (status.kind === "managed") checkIntegrity(connection);

  const pending = migrations.filter((migration) => migration.version > status.schemaVersion);
  let backup: BackupResult | null = null;
  if (status.kind === "managed" && pending.length > 0) {
    backup = await createVerifiedBackup(connection, options.backupDirectory, {
      expectedSchemaVersion: status.schemaVersion,
      ...(options.now ? { now: options.now } : {}),
    });
  }
  for (const migration of pending) applyMigration(connection, migration);

  try {
    verifySchema(connection, latest);
    checkIntegrity(connection);
    verifyConnectionSettings(connection);
  } catch (error) {
    throw toStartupError(error, "schema_mismatch");
  }
  return {
    status: status.kind,
    schemaVersion: latest,
    appliedMigrations: pending.map((migration) => migration.version),
    backup,
  };
}
