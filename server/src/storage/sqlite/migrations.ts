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
 * - An existing database is checked (integrity_check, foreign_key_check and
 *   the full schema contract in schema.ts) read-only before any writable
 *   connection is opened (preflight.ts), again under the writable lock, and
 *   again after migrating.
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
import { checkIntegrity, verifyDatabase, verifySchema, type Migration } from "./schema.js";

export { VOXCASE_APPLICATION_ID, checkIntegrity, verifyDatabase, verifySchema, type Migration };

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

/**
 * Schema version 2: phone case review.
 *
 * case_events is an append-only log of status changes. It is STRICT and
 * WITHOUT ROWID, so it has no implicit rowid at all: nothing can order events
 * by a rowid, and a rowid cannot be supplied in an INSERT. Ordering comes only
 * from the explicit event_id, a global sequence 1, 2, 3, ... enforced here.
 *
 * Seven triggers. Each enforces one rule on its own; none depends on the
 * order in which SQLite fires triggers (which is not documented).
 * - case_events_revision_sequence: per case, revision is the previous
 *   revision + 1 and from_status is the previous to_status ('Active' first).
 * - case_events_event_id_sequence: event_id is exactly max(event_id) + 1, so a
 *   lower, duplicate, zero, negative or gapped identifier is refused.
 * - case_events_statement_version_monotonic: a versioned event must come after
 *   every existing event (by event_id) and must not carry a lower statement
 *   version than any recorded one, so an older release cannot downgrade it.
 * - case_events_no_update, case_events_no_delete, cases_no_update,
 *   cases_no_delete: append-only. With PRAGMA recursive_triggers = ON (set and
 *   verified on every connection, database.ts) the delete triggers also fire
 *   for the implicit deletes of INSERT OR REPLACE.
 *
 * The transition CHECK lists the seven permitted changes written out (CHECK
 * constraints cannot use subqueries); a test compares it with
 * review/transitions.ts.
 */
const MIGRATION_2_SQL = `
CREATE TABLE case_events (
  event_id          INTEGER NOT NULL UNIQUE CHECK (event_id >= 1),
  case_number       INTEGER NOT NULL REFERENCES cases (case_number),
  revision          INTEGER NOT NULL CHECK (revision >= 1),
  from_status       TEXT    NOT NULL CHECK (from_status IN ('Active', 'Awaiting', 'Ready', 'Documented')),
  to_status         TEXT    NOT NULL CHECK (to_status IN ('Active', 'Awaiting', 'Ready', 'Documented')),
  reason            TEXT    NOT NULL
                    CHECK (reason IN ('draft_reviewed', 'caller_input_needed', 'caller_got_in_touch',
                                      'returned_for_review', 'caller_reported_sending', 'reopened')),
  statement_version INTEGER CHECK (statement_version IS NULL OR statement_version >= 1),
  authority         TEXT    NOT NULL CHECK (authority = 'case_review_token'),
  recorded_at       TEXT    NOT NULL
                    CHECK (recorded_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  PRIMARY KEY (case_number, revision),
  CHECK (revision > 1 OR from_status = 'Active'),
  CHECK ((from_status = 'Active' AND to_status = 'Ready' AND reason = 'draft_reviewed')
      OR (from_status = 'Active' AND to_status = 'Awaiting' AND reason = 'caller_input_needed')
      OR (from_status = 'Ready' AND to_status = 'Awaiting' AND reason = 'caller_input_needed')
      OR (from_status = 'Awaiting' AND to_status = 'Active' AND reason = 'caller_got_in_touch')
      OR (from_status = 'Ready' AND to_status = 'Active' AND reason = 'returned_for_review')
      OR (from_status = 'Ready' AND to_status = 'Documented' AND reason = 'caller_reported_sending')
      OR (from_status = 'Documented' AND to_status = 'Active' AND reason = 'reopened')),
  CHECK ((reason = 'draft_reviewed') = (statement_version IS NOT NULL))
) STRICT, WITHOUT ROWID;

CREATE TRIGGER case_events_revision_sequence BEFORE INSERT ON case_events
WHEN NEW.revision IS NOT (SELECT coalesce(max(revision), 0) + 1 FROM case_events WHERE case_number = NEW.case_number)
  OR NEW.from_status IS NOT coalesce(
       (SELECT to_status FROM case_events WHERE case_number = NEW.case_number ORDER BY revision DESC LIMIT 1), 'Active')
BEGIN
  SELECT RAISE(ABORT, 'case_events: revision or status out of sequence');
END;

CREATE TRIGGER case_events_event_id_sequence BEFORE INSERT ON case_events
WHEN NEW.event_id IS NOT (SELECT coalesce(max(event_id), 0) + 1 FROM case_events)
BEGIN
  SELECT RAISE(ABORT, 'case_events: event_id out of sequence');
END;

CREATE TRIGGER case_events_statement_version_monotonic BEFORE INSERT ON case_events
WHEN NEW.statement_version IS NOT NULL
 AND (EXISTS (SELECT 1 FROM case_events WHERE event_id >= NEW.event_id)
      OR EXISTS (SELECT 1 FROM case_events WHERE statement_version > NEW.statement_version))
BEGIN
  SELECT RAISE(ABORT, 'case_events: statement version not monotonic');
END;

CREATE TRIGGER case_events_no_update BEFORE UPDATE ON case_events
BEGIN
  SELECT RAISE(ABORT, 'case_events: append-only');
END;

CREATE TRIGGER case_events_no_delete BEFORE DELETE ON case_events
BEGIN
  SELECT RAISE(ABORT, 'case_events: append-only');
END;

CREATE TRIGGER cases_no_update BEFORE UPDATE ON cases
BEGIN
  SELECT RAISE(ABORT, 'cases: append-only');
END;

CREATE TRIGGER cases_no_delete BEFORE DELETE ON cases
BEGIN
  SELECT RAISE(ABORT, 'cases: append-only');
END;

PRAGMA user_version = 2;
`;

export const MIGRATIONS: readonly Migration[] = Object.freeze([
  { version: 1, name: "Confirmed cases and call outcomes", sql: MIGRATION_1_SQL },
  { version: 2, name: "Phone case review events", sql: MIGRATION_2_SQL },
]);

export const LATEST_SCHEMA_VERSION = 2;

/** The seven triggers schema version 2 must have, by name. */
export const EXPECTED_TRIGGERS: readonly string[] = Object.freeze([
  "case_events_event_id_sequence",
  "case_events_no_delete",
  "case_events_no_update",
  "case_events_revision_sequence",
  "case_events_statement_version_monotonic",
  "cases_no_delete",
  "cases_no_update",
]);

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
  case_events: [
    "event_id",
    "case_number",
    "revision",
    "from_status",
    "to_status",
    "reason",
    "statement_version",
    "authority",
    "recorded_at",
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

/** Confirm the connection runs with every safety setting the store relies on. */
export function verifyConnectionSettings(connection: SqliteConnection): void {
  const s = connection.settings();
  const safe =
    s.journalMode === "wal" &&
    s.synchronous === 2 &&
    s.foreignKeys &&
    !s.trustedSchema &&
    s.secureDelete &&
    s.recursiveTriggers &&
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
 * identify and verify again under this connection's lock, switch to WAL,
 * lock, back up, migrate, verify again.
 *
 * Call this only for a file that passed preflightDatabase() (preflight.ts):
 * closing a writable connection can checkpoint the WAL, so the checks that
 * leave a refused file unchanged happen there, read-only. The repeat here
 * makes sure a file that changed after preflight is never used unverified.
 * Throws StorageStartupError; never deletes, resets, repairs or recreates a file.
 */
export async function prepareDatabase(connection: SqliteConnection, options: PrepareOptions): Promise<PrepareResult> {
  const migrations = options.migrations ?? MIGRATIONS;
  const latest = migrations.reduce((max, migration) => Math.max(max, migration.version), 0);
  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) throw new Error("Migrations must be numbered 1, 2, 3, ... in order.");
  });

  // The first read takes the lock (locking_mode=EXCLUSIVE), so what is verified here is what gets used.
  const status = identifyDatabase(connection, latest);
  if (status.kind === "managed") verifyDatabase(connection, migrations, status.schemaVersion);
  try {
    // Only now, for an empty file or a verified VoxCase database, change anything.
    connection.enableWal();
    connection.acquireLock();
  } catch (error) {
    throw toStartupError(error, "unsafe_settings");
  }

  const pending = migrations.filter((migration) => migration.version > status.schemaVersion);
  let backup: BackupResult | null = null;
  if (status.kind === "managed" && pending.length > 0) {
    backup = await createVerifiedBackup(connection, options.backupDirectory, {
      expectedSchemaVersion: status.schemaVersion,
      migrations,
      ...(options.now ? { now: options.now } : {}),
    });
  }
  for (const migration of pending) applyMigration(connection, migration);

  try {
    verifyDatabase(connection, migrations, latest);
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
