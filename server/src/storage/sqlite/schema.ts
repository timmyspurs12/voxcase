/**
 * Schema and integrity verification for a VoxCase database.
 *
 * Matching application_id, user_version, column names and STRICT flags is not
 * enough: a file can keep all of those and still have been rebuilt without
 * AUTOINCREMENT, a UNIQUE constraint, the composite foreign key or a CHECK
 * constraint, and then it no longer gives the guarantees the store relies on.
 * So a database is accepted only if both checks below pass.
 *
 * 1. Exact match with a reference schema. The migrations up to the file's
 *    version are applied to a private, empty in-memory database (never a
 *    data store), and both schemas are compared: every sqlite_schema row
 *    (type, name, table, and the exact CREATE statement, which holds every
 *    constraint including CHECKs), plus table metadata, columns, indexes and
 *    their key columns, and foreign keys from SQLite's pragma functions. Any
 *    missing, changed or extra table, index, view or trigger is refused.
 *    SQLite's own statistics tables (sqlite_stat1..4, created by ANALYZE)
 *    are ignored: they hold no data or rules.
 *
 * 2. Explicit invariants, written out here independently of the migration
 *    SQL, so a future migration cannot silently drop a guarantee: STRICT
 *    tables; case_number an INTEGER PRIMARY KEY AUTOINCREMENT whose
 *    sqlite_sequence row is at least 3000 and at least the highest case
 *    number; UNIQUE (call_sid) and UNIQUE (case_number, call_sid) on cases;
 *    call_sid the primary key of call_outcomes; the composite foreign key
 *    (case_number, call_sid) -> cases (case_number, call_sid); and every
 *    required CHECK constraint.
 *
 *    From schema version 2 (verifyInvariants is version-aware): case_events
 *    is STRICT and WITHOUT ROWID (no implicit rowid exists to rely on); its
 *    columns, primary key (case_number, revision), UNIQUE (event_id), single
 *    foreign key to cases, every required CHECK, and exactly the seven
 *    triggers with their key conditions. The stored events are checked too,
 *    ordered only by the explicit event_id: identifiers exactly 1..N,
 *    per-case revisions 1..k in event_id order, an unbroken status chain from
 *    'Active', and statement versions that never decrease.
 *
 * Integrity: PRAGMA integrity_check (not quick_check, which skips UNIQUE
 * constraints and does not compare index content with table content), plus
 * PRAGMA foreign_key_check, which integrity_check does not cover.
 * verifyDatabase() runs all three in a safe order.
 *
 * Everything here only reads the database being checked.
 */
import { FIELD_KEYS, MAX_FIELD_LENGTH, REQUIRED_FIELDS } from "../../intake/fields.js";
import { ACTIVE_STATES, FAILURE_REASONS, FIRST_CASE_NUMBER, MAX_CALL_SID_LENGTH, TERMINAL_STATES } from "../validation.js";
import { SqliteConnection } from "./database.js";
import { VOXCASE_APPLICATION_ID } from "./constants.js";
import { StorageStartupError, toStartupError } from "./errors.js";
import { FIELD_COLUMNS } from "./repository.js";

export interface Migration {
  readonly version: number;
  readonly name: string;
  /** Static SQL. Must set PRAGMA user_version to `version` and must not contain BEGIN or COMMIT. */
  readonly sql: string;
}

function mismatch(part: string): StorageStartupError {
  // `part` names a schema element (e.g. "table:cases"); never a path or a value.
  return new StorageStartupError("schema_mismatch", part);
}

function scalar(connection: SqliteConnection, sql: string, ...params: string[]): unknown {
  const row = connection.prepare(sql).get(...params);
  return row ? Object.values(row)[0] : undefined;
}

function rows(connection: SqliteConnection, sql: string, ...params: string[]): unknown[][] {
  return connection.prepare(sql).all(...params).map((row) => Object.values(row));
}

/** sqlite_stat1..4 are written by ANALYZE and hold only query-planner statistics. */
const IGNORED_OBJECTS = "name NOT GLOB 'sqlite_stat[1-4]'";

interface SchemaSnapshot {
  readonly objects: string;
  readonly tables: ReadonlyMap<string, string>;
}

/** Everything SQLite reports about the main schema, as comparable strings. */
export function schemaSnapshot(connection: SqliteConnection): SchemaSnapshot {
  const objects = rows(connection, `SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE ${IGNORED_OBJECTS} ORDER BY type, name`);
  const tables = new Map<string, string>();
  for (const [type, name] of objects) {
    if (type !== "table" || typeof name !== "string") continue;
    const indexes = rows(connection, 'SELECT name, "unique", origin, partial FROM pragma_index_list(?) ORDER BY name', name).map(
      (index) => [index, rows(connection, 'SELECT seqno, cid, name, "desc", coll, "key" FROM pragma_index_xinfo(?) ORDER BY seqno', String(index[0]))],
    );
    tables.set(
      name,
      JSON.stringify({
        table: rows(connection, "SELECT type, ncol, wr, strict FROM pragma_table_list WHERE schema = 'main' AND name = ?", name),
        columns: rows(connection, 'SELECT cid, name, type, "notnull", dflt_value, pk, hidden FROM pragma_table_xinfo(?) ORDER BY cid', name),
        indexes,
        foreignKeys: rows(
          connection,
          'SELECT id, seq, "table", "from", "to", on_update, on_delete, "match" FROM pragma_foreign_key_list(?) ORDER BY id, seq',
          name,
        ),
      }),
    );
  }
  return { objects: JSON.stringify(objects), tables };
}

/** The schema the migrations produce at `version`, built in a private in-memory database. */
export function referenceSnapshot(migrations: readonly Migration[], version: number): SchemaSnapshot {
  const steps = migrations.filter((migration) => migration.version <= version);
  if (steps.length !== version || steps.some((migration, index) => migration.version !== index + 1)) {
    throw mismatch("unknown_version");
  }
  const scratch = SqliteConnection.open(":memory:", { exclusive: false });
  try {
    for (const migration of steps) {
      scratch.immediate(() => {
        scratch.exec(migration.sql);
        return undefined;
      });
    }
    return schemaSnapshot(scratch);
  } finally {
    scratch.close();
  }
}

/** Collapse whitespace so CREATE statements can be searched for constraint text. */
function normaliseSql(sql: unknown): string {
  return typeof sql === "string" ? sql.replace(/\s+/g, " ").trim() : "";
}

const TIMESTAMP_GLOB = "'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'";
const CALL_SID_CHECK = `CHECK (length(call_sid) BETWEEN 1 AND ${MAX_CALL_SID_LENGTH} AND call_sid NOT GLOB '*[^!-~]*')`;
const quoted = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(", ");

/** Constraint text each table's CREATE statement must contain (after whitespace is collapsed). */
export const REQUIRED_CONSTRAINTS: Readonly<Record<"cases" | "call_outcomes", readonly string[]>> = Object.freeze({
  cases: [
    `case_number INTEGER PRIMARY KEY AUTOINCREMENT CHECK (case_number >= ${FIRST_CASE_NUMBER})`,
    `call_sid TEXT NOT NULL UNIQUE ${CALL_SID_CHECK}`,
    "confirmed_version INTEGER NOT NULL CHECK (confirmed_version >= 1)",
    `confirmed_at TEXT NOT NULL CHECK (confirmed_at GLOB ${TIMESTAMP_GLOB})`,
    ...FIELD_KEYS.map((key) => {
      const column = FIELD_COLUMNS[key];
      const length = `length(${column}) BETWEEN 1 AND ${MAX_FIELD_LENGTH[key]}`;
      return REQUIRED_FIELDS.includes(key)
        ? `${column} TEXT NOT NULL CHECK (${length})`
        : `${column} TEXT CHECK (${column} IS NULL OR ${length})`;
    }),
    "confirmed_lines TEXT NOT NULL CHECK (json_valid(confirmed_lines) AND json_type(confirmed_lines) = 'array' AND json_array_length(confirmed_lines) BETWEEN 4 AND 8)",
    "UNIQUE (case_number, call_sid)",
  ],
  call_outcomes: [
    `call_sid TEXT PRIMARY KEY ${CALL_SID_CHECK}`,
    `outcome TEXT NOT NULL CHECK (outcome IN (${quoted(TERMINAL_STATES)}))`,
    `last_active_state TEXT NOT NULL CHECK (last_active_state IN (${quoted(ACTIVE_STATES)}))`,
    "draft_version INTEGER NOT NULL CHECK (draft_version >= 0)",
    "case_number INTEGER,",
    `failure_reason TEXT CHECK (failure_reason IS NULL OR failure_reason IN (${quoted(FAILURE_REASONS)}))`,
    `ended_at TEXT NOT NULL CHECK (ended_at GLOB ${TIMESTAMP_GLOB})`,
    "CHECK ((outcome = 'Confirmed') = (case_number IS NOT NULL))",
    "CHECK ((outcome = 'Failed') = (failure_reason IS NOT NULL))",
    "FOREIGN KEY (case_number, call_sid) REFERENCES cases (case_number, call_sid)",
  ],
});

/** Constraint text case_events' CREATE statement must contain (schema version 2 and later). */
export const CASE_EVENTS_REQUIRED_CONSTRAINTS: readonly string[] = Object.freeze([
  "event_id INTEGER NOT NULL UNIQUE CHECK (event_id >= 1)",
  "case_number INTEGER NOT NULL REFERENCES cases (case_number)",
  "revision INTEGER NOT NULL CHECK (revision >= 1)",
  "from_status TEXT NOT NULL CHECK (from_status IN ('Active', 'Awaiting', 'Ready', 'Documented'))",
  "to_status TEXT NOT NULL CHECK (to_status IN ('Active', 'Awaiting', 'Ready', 'Documented'))",
  "statement_version INTEGER CHECK (statement_version IS NULL OR statement_version >= 1)",
  "authority TEXT NOT NULL CHECK (authority = 'case_review_token')",
  `recorded_at TEXT NOT NULL CHECK (recorded_at GLOB ${TIMESTAMP_GLOB})`,
  "PRIMARY KEY (case_number, revision)",
  "CHECK (revision > 1 OR from_status = 'Active')",
  "CHECK ((reason = 'draft_reviewed') = (statement_version IS NOT NULL))",
  "OR (from_status = 'Documented' AND to_status = 'Active' AND reason = 'reopened'))",
]);

/** Each required trigger and text its CREATE statement must contain (after whitespace is collapsed). */
export const REQUIRED_TRIGGERS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  case_events_revision_sequence: [
    "BEFORE INSERT ON case_events",
    "NEW.revision IS NOT (SELECT coalesce(max(revision), 0) + 1 FROM case_events WHERE case_number = NEW.case_number)",
    "NEW.from_status IS NOT coalesce(",
    "RAISE(ABORT,",
  ],
  case_events_event_id_sequence: [
    "BEFORE INSERT ON case_events",
    "WHEN NEW.event_id IS NOT (SELECT coalesce(max(event_id), 0) + 1 FROM case_events)",
    "RAISE(ABORT,",
  ],
  case_events_statement_version_monotonic: [
    "BEFORE INSERT ON case_events",
    "WHEN NEW.statement_version IS NOT NULL",
    "EXISTS (SELECT 1 FROM case_events WHERE event_id >= NEW.event_id)",
    "OR EXISTS (SELECT 1 FROM case_events WHERE statement_version > NEW.statement_version)",
    "RAISE(ABORT,",
  ],
  case_events_no_update: ["BEFORE UPDATE ON case_events", "RAISE(ABORT,"],
  case_events_no_delete: ["BEFORE DELETE ON case_events", "RAISE(ABORT,"],
  cases_no_update: ["BEFORE UPDATE ON cases", "RAISE(ABORT,"],
  cases_no_delete: ["BEFORE DELETE ON cases", "RAISE(ABORT,"],
});

const CASE_EVENTS_COLUMNS = [
  "event_id",
  "case_number",
  "revision",
  "from_status",
  "to_status",
  "reason",
  "statement_version",
  "authority",
  "recorded_at",
];

/** Column lists of a table's unique, non-partial indexes with plain (BINARY, ascending) keys. */
function uniqueKeys(connection: SqliteConnection, table: string): string[] {
  const keys: string[] = [];
  for (const [name, unique, , partial] of rows(connection, 'SELECT name, "unique", origin, partial FROM pragma_index_list(?)', table)) {
    if (unique !== 1 || partial !== 0) continue;
    const columns = rows(connection, 'SELECT name, "desc", coll FROM pragma_index_xinfo(?) WHERE "key" = 1 ORDER BY seqno', String(name));
    if (columns.every(([, desc, coll]) => desc === 0 && coll === "BINARY")) keys.push(columns.map(([column]) => column).join(","));
  }
  return keys;
}

/**
 * The schema version 2 guarantees for case_events and the append-only
 * triggers, plus the stored events themselves. Every ordering uses the
 * explicit event_id; case_events has no rowid (WITHOUT ROWID).
 */
function verifyCaseEventInvariants(connection: SqliteConnection, require: (ok: boolean, part: string) => void): void {
  const table = "case_events";
  const meta = rows(connection, "SELECT strict, wr FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name = ?", table);
  require(meta.length === 1 && meta[0]?.[0] === 1, "case_events_strict");
  require(meta[0]?.[1] === 1, "case_events_without_rowid");
  const sql = normaliseSql(scalar(connection, "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?", table));
  require(sql.endsWith(") STRICT, WITHOUT ROWID"), "case_events_without_rowid");
  for (const constraint of CASE_EVENTS_REQUIRED_CONSTRAINTS) require(sql.includes(constraint), "case_events_constraints");

  const columns = rows(connection, "SELECT name FROM pragma_table_info(?) ORDER BY cid", table).map(([name]) => name);
  require(JSON.stringify(columns) === JSON.stringify(CASE_EVENTS_COLUMNS), "case_events_columns");

  const key = rows(connection, "SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk", table).map(([name]) => name);
  require(JSON.stringify(key) === JSON.stringify(["case_number", "revision"]), "case_events_primary_key");
  const keys = uniqueKeys(connection, table);
  require(keys.includes("event_id"), "case_events_unique_event_id");
  require(keys.includes("case_number,revision"), "case_events_primary_key");

  const foreignKeys = rows(connection, 'SELECT id, seq, "table", "from", "to" FROM pragma_foreign_key_list(?) ORDER BY id, seq', table);
  require(JSON.stringify(foreignKeys) === JSON.stringify([[0, 0, "cases", "case_number", "case_number"]]), "case_events_foreign_key");

  // Exactly the seven triggers, each with its key condition.
  const triggers = rows(connection, "SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' ORDER BY name");
  require(
    JSON.stringify(triggers.map(([name]) => name)) === JSON.stringify(Object.keys(REQUIRED_TRIGGERS).sort()),
    "trigger_inventory",
  );
  for (const [name, triggerSql] of triggers) {
    const text = normaliseSql(triggerSql);
    for (const fragment of REQUIRED_TRIGGERS[String(name)] ?? []) require(text.includes(fragment), `trigger:${String(name)}`);
  }

  // Stored events, ordered by event_id only.
  const count = scalar(connection, "SELECT count(*) FROM case_events");
  const bounds = rows(connection, "SELECT coalesce(min(event_id), 1), coalesce(max(event_id), 0) FROM case_events")[0];
  require(bounds?.[0] === 1 && bounds?.[1] === count, "case_events_event_id_sequence");
  const revisionGaps = scalar(
    connection,
    `SELECT count(*) FROM (
       SELECT revision, row_number() OVER (PARTITION BY case_number ORDER BY event_id) AS expected FROM case_events
     ) WHERE revision IS NOT expected`,
  );
  require(revisionGaps === 0, "case_events_revision_sequence");
  const brokenChain = scalar(
    connection,
    `SELECT count(*) FROM (
       SELECT from_status, coalesce(lag(to_status) OVER (PARTITION BY case_number ORDER BY event_id), 'Active') AS expected
       FROM case_events
     ) WHERE from_status IS NOT expected`,
  );
  require(brokenChain === 0, "case_events_status_chain");
  const lowerVersions = scalar(
    connection,
    `SELECT count(*) FROM (
       SELECT statement_version,
              max(statement_version) OVER (ORDER BY event_id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS earlier
       FROM case_events
     ) WHERE statement_version IS NOT NULL AND earlier IS NOT NULL AND statement_version < earlier`,
  );
  require(lowerVersions === 0, "case_events_statement_version_monotonic");
}

/**
 * The storage guarantees, checked directly with SQLite's introspection.
 * `version` is the schema version being verified (default: version 1 only).
 */
export function verifyInvariants(connection: SqliteConnection, version = 1): void {
  const require = (ok: boolean, part: string): void => {
    if (!ok) throw mismatch(`invariant:${part}`);
  };
  const tableSql = (table: string): string =>
    normaliseSql(scalar(connection, "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?", table));

  for (const table of ["cases", "call_outcomes"] as const) {
    require(scalar(connection, "SELECT strict FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name = ?", table) === 1, `${table}_strict`);
    const sql = tableSql(table);
    require(sql.endsWith(") STRICT"), `${table}_strict`);
    for (const constraint of REQUIRED_CONSTRAINTS[table]) require(sql.includes(constraint), `${table}_constraints`);
  }

  // cases.case_number: the INTEGER PRIMARY KEY (rowid alias) with AUTOINCREMENT, so numbers are never reused.
  const casesKey = rows(connection, "SELECT name, type FROM pragma_table_xinfo('cases') WHERE pk > 0 ORDER BY pk");
  require(casesKey.length === 1 && casesKey[0]?.[0] === "case_number" && casesKey[0]?.[1] === "INTEGER", "cases_primary_key");
  require(scalar(connection, "SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = 'sqlite_sequence'") === 1, "cases_autoincrement");
  const sequence = scalar(connection, "SELECT seq FROM sqlite_sequence WHERE name = 'cases'");
  const highest = scalar(connection, "SELECT coalesce(max(case_number), 0) FROM cases");
  require(
    typeof sequence === "number" && typeof highest === "number" && sequence >= FIRST_CASE_NUMBER - 1 && sequence >= highest,
    "cases_sequence",
  );

  const caseKeys = uniqueKeys(connection, "cases");
  require(caseKeys.includes("call_sid"), "cases_unique_call_sid");
  require(caseKeys.includes("case_number,call_sid"), "cases_unique_case_number_call_sid");

  // call_outcomes.call_sid is the primary key (one outcome per call).
  const outcomeKey = rows(connection, "SELECT name FROM pragma_table_xinfo('call_outcomes') WHERE pk > 0");
  require(outcomeKey.length === 1 && outcomeKey[0]?.[0] === "call_sid", "call_outcomes_primary_key");
  const pkIndex = rows(connection, "SELECT name FROM pragma_index_list('call_outcomes') WHERE origin = 'pk' AND \"unique\" = 1");
  require(pkIndex.length === 1 && uniqueKeys(connection, "call_outcomes").includes("call_sid"), "call_outcomes_primary_key");

  // Exactly one foreign key: (case_number, call_sid) -> cases (case_number, call_sid).
  const foreignKeys = rows(connection, 'SELECT id, seq, "table", "from", "to" FROM pragma_foreign_key_list(\'call_outcomes\') ORDER BY id, seq');
  require(
    JSON.stringify(foreignKeys) ===
      JSON.stringify([
        [0, 0, "cases", "case_number", "case_number"],
        [0, 1, "cases", "call_sid", "call_sid"],
      ]),
    "call_outcomes_foreign_key",
  );
  require(rows(connection, "SELECT id FROM pragma_foreign_key_list('cases')").length === 0, "cases_foreign_keys");

  if (version >= 2) {
    verifyCaseEventInvariants(connection, require);
  } else {
    require(scalar(connection, "SELECT count(*) FROM sqlite_schema WHERE type = 'trigger'") === 0, "trigger_inventory");
  }
}

/**
 * Refuse the database unless its schema is exactly what the migrations
 * produce at `version` and every storage invariant holds. Read-only.
 */
export function verifySchema(connection: SqliteConnection, migrations: readonly Migration[], version: number): void {
  try {
    if (scalar(connection, "PRAGMA application_id") !== VOXCASE_APPLICATION_ID) throw mismatch("application_id");
    if (scalar(connection, "PRAGMA user_version") !== version) throw mismatch("user_version");
    const expected = referenceSnapshot(migrations, version);
    const actual = schemaSnapshot(connection);
    if (actual.objects !== expected.objects) throw mismatch("objects");
    for (const [table, description] of expected.tables) {
      if (actual.tables.get(table) !== description) throw mismatch(`table:${table}`);
    }
    if (actual.tables.size !== expected.tables.size) throw mismatch("objects");
    verifyInvariants(connection, version);
  } catch (error) {
    if (error instanceof StorageStartupError) throw error;
    const mapped = toStartupError(error, "schema_mismatch");
    throw mapped.problem === "locked" || mapped.problem === "corrupt" ? mapped : mismatch(mapped.detail ?? "unreadable");
  }
}

function integrityFailure(error: unknown): StorageStartupError {
  const startupError = toStartupError(error, "integrity_check_failed");
  return startupError.problem === "locked" ? startupError : new StorageStartupError("integrity_check_failed", startupError.detail);
}

/**
 * PRAGMA integrity_check must report exactly "ok": page structure, record
 * format, STRICT types, NOT NULL, CHECK and UNIQUE constraints, and index
 * content matching table content. (quick_check skips the last two.)
 * Read-only; can take a while on a very large file.
 */
export function checkStructure(connection: SqliteConnection): void {
  let report: unknown[][];
  try {
    report = rows(connection, "PRAGMA integrity_check");
  } catch (error) {
    throw integrityFailure(error);
  }
  if (report.length !== 1 || report[0]?.[0] !== "ok") throw new StorageStartupError("integrity_check_failed", "integrity_check");
}

/** PRAGMA foreign_key_check must find nothing (integrity_check does not check foreign keys). Read-only. */
export function checkForeignKeys(connection: SqliteConnection): void {
  let problems: unknown[][];
  try {
    problems = rows(connection, "PRAGMA foreign_key_check");
  } catch (error) {
    throw integrityFailure(error);
  }
  if (problems.length > 0) throw new StorageStartupError("integrity_check_failed", "foreign_key_check");
}

/** integrity_check and foreign_key_check. */
export function checkIntegrity(connection: SqliteConnection): void {
  checkStructure(connection);
  checkForeignKeys(connection);
}

/**
 * Everything a VoxCase database must pass before it is used or backed up:
 * integrity_check, then the schema contract, then foreign_key_check (which
 * only means something once the foreign key itself is known to be correct).
 * Read-only.
 */
export function verifyDatabase(connection: SqliteConnection, migrations: readonly Migration[], version: number): void {
  checkStructure(connection);
  verifySchema(connection, migrations, version);
  checkForeignKeys(connection);
}
