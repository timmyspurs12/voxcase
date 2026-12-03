/**
 * Schema version 2: the append-only case_events table, its explicit global
 * event_id sequence, the seven triggers, WITHOUT ROWID, verification of
 * tampered databases, the v1 -> v2 migration, backups and restore.
 *
 * Statements are run directly in SQL against real database files in
 * temporary folders outside the repository, so the database itself (not the
 * application code) is shown to refuse each change.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runBackup } from "../src/cli/backup.js";
import { resolveDatabaseLocation } from "../src/storage/dbPath.js";
import type { SqliteConnection } from "../src/storage/sqlite/database.js";
import { StorageStartupError } from "../src/storage/sqlite/errors.js";
import { EXPECTED_COLUMNS, EXPECTED_TRIGGERS, MIGRATIONS, type Migration } from "../src/storage/sqlite/migrations.js";
import { REQUIRED_TRIGGERS, verifyInvariants, verifySchema } from "../src/storage/sqlite/schema.js";
import { openStore } from "../src/storage/sqlite/store.js";
import { createVerifiedBackup } from "../src/storage/sqlite/backup.js";
import { TRANSITIONS, type StatusChangeRequest } from "../src/review/transitions.js";
import { fakeInstall, makeTempDir, openTempStore, rawConnection, removeTempDirs, sha256, sid, tempLocation, validCase } from "./sqliteHelpers.js";

afterEach(() => removeTempDirs());

const AT = "2026-12-03T10:00:00.000Z";
const INSERT =
  "INSERT INTO case_events (event_id, case_number, revision, from_status, to_status, reason, statement_version, authority, recorded_at) " +
  "VALUES (?, ?, ?, ?, ?, ?, ?, 'case_review_token', ?)";
const REPLACE = INSERT.replace("INSERT INTO", "INSERT OR REPLACE INTO");

type Row = [eventId: number, caseNumber: number, revision: number, from: string, to: string, reason: string, version: number | null];

function insert(c: SqliteConnection, row: Row, sql = INSERT): void {
  c.prepare(sql).run(...row, AT);
}

function scalar(c: SqliteConnection, sql: string): unknown {
  const row = c.prepare(sql).get();
  return row ? Object.values(row)[0] : undefined;
}

function events(c: SqliteConnection): unknown[] {
  return c.prepare("SELECT event_id, case_number, revision, from_status, to_status, reason, statement_version FROM case_events ORDER BY event_id").all();
}

/** Three cases; case 3001 has three events, the last one reviewed against statement version 3. */
const SEED: readonly Row[] = [
  [1, 3001, 1, "Active", "Ready", "draft_reviewed", 2],
  [2, 3001, 2, "Ready", "Active", "returned_for_review", null],
  [3, 3001, 3, "Active", "Ready", "draft_reviewed", 3],
];

/** A schema version 2 database file built from (optionally modified) migration SQL, with three cases and the seed events. */
function buildV2(file: string, transform: (sql: string) => string = (sql) => sql, seed: readonly Row[] = SEED): SqliteConnection {
  const c = rawConnection(file);
  c.prepare("PRAGMA journal_mode = WAL").get();
  c.immediate(() => {
    c.exec(MIGRATIONS[0]?.sql ?? "");
    c.exec(transform(MIGRATIONS[1]?.sql ?? ""));
    const insertCase = c.prepare(
      "INSERT INTO cases (case_number, call_sid, confirmed_version, confirmed_at, category, state, area, description, confirmed_lines) " +
        "VALUES (?, ?, 1, '2026-12-02T09:30:00.000Z', 'No supply', 'Lagos', 'Ikeja', 'No power', " +
        "'[\"Type of problem: No supply\",\"State: Lagos\",\"Area: Ikeja\",\"What happened: No power\"]')",
    );
    for (const n of [1, 2, 3]) insertCase.run(3000 + n, `CAseed${n}`);
    for (const row of seed) insert(c, row);
    return undefined;
  });
  return c;
}

/** Remove one CREATE TRIGGER statement from migration 2. */
function withoutTrigger(name: string): (sql: string) => string {
  return (sql) => {
    const start = sql.indexOf(`CREATE TRIGGER ${name} `);
    const end = sql.indexOf("END;", start);
    if (start < 0 || end < 0) throw new Error(`trigger ${name} not found`);
    return sql.slice(0, start) + sql.slice(end + "END;".length);
  };
}

describe("case_events structure", () => {
  it("is STRICT and WITHOUT ROWID: there is no rowid to read, order by or supply", async () => {
    const store = await openTempStore();
    const c = store.connection;
    expect(c.prepare("SELECT strict, wr FROM pragma_table_list WHERE name = 'case_events'").get()).toEqual({ strict: 1, wr: 1 });
    expect(() => c.prepare("SELECT rowid FROM case_events").all()).toThrow(/no such column: rowid/);
    expect(() => c.prepare("SELECT 1 FROM case_events ORDER BY rowid").all()).toThrow(/no such column: rowid/);
    expect(() => c.prepare("INSERT INTO case_events (rowid, event_id) VALUES (1, 1)").run()).toThrow(/no column named rowid/);
    c.close();
  });

  it("has exactly the expected columns, keys, foreign key, unique event_id index and seven triggers", async () => {
    const store = await openTempStore();
    const c = store.connection;
    expect(c.prepare("SELECT name FROM pragma_table_info('case_events') ORDER BY cid").all().map((r) => r.name)).toEqual(EXPECTED_COLUMNS.case_events);
    expect(c.prepare("SELECT name FROM pragma_table_info('case_events') WHERE pk > 0 ORDER BY pk").all().map((r) => r.name)).toEqual([
      "case_number",
      "revision",
    ]);
    const uniqueIndexes = c
      .prepare("SELECT l.origin, group_concat(x.name) AS cols FROM pragma_index_list('case_events') l, pragma_index_xinfo(l.name) x WHERE l.\"unique\" = 1 AND x.\"key\" = 1 GROUP BY l.name ORDER BY l.origin")
      .all();
    expect(uniqueIndexes).toEqual([
      { origin: "pk", cols: "case_number,revision" },
      { origin: "u", cols: "event_id" },
    ]);
    expect(c.prepare('SELECT "table", "from", "to" FROM pragma_foreign_key_list(\'case_events\')').all()).toEqual([
      { table: "cases", from: "case_number", to: "case_number" },
    ]);
    const triggers = c.prepare("SELECT name, tbl_name FROM sqlite_schema WHERE type = 'trigger' ORDER BY name").all();
    expect(triggers.map((t) => t.name)).toEqual([...EXPECTED_TRIGGERS]);
    expect(Object.keys(REQUIRED_TRIGGERS).sort()).toEqual([...EXPECTED_TRIGGERS]);
    expect(triggers.filter((t) => t.tbl_name === "cases").map((t) => t.name)).toEqual(["cases_no_delete", "cases_no_update"]);
    // The full inventory of schema objects for case_events.
    expect(c.prepare("SELECT type, name FROM sqlite_schema WHERE tbl_name = 'case_events' ORDER BY type, name").all()).toEqual([
      { type: "index", name: "sqlite_autoindex_case_events_1" },
      { type: "table", name: "case_events" },
      ...EXPECTED_TRIGGERS.filter((n) => n.startsWith("case_events")).map((name) => ({ type: "trigger", name })),
    ]);
    c.close();
  });

  it("the transition CHECK lists exactly the seven permitted changes in review/transitions.ts", () => {
    const sql = MIGRATIONS[1]?.sql ?? "";
    const listed = [...sql.matchAll(/\(from_status = '(\w+)' AND to_status = '(\w+)' AND reason = '(\w+)'\)/g)].map((m) => `${m[1]}>${m[2]}:${m[3]}`);
    expect(listed.sort()).toEqual(TRANSITIONS.map((t) => `${t.from}>${t.to}:${t.reason}`).sort());
    expect(listed).toHaveLength(7);
  });
});

describe("the database enforces the event sequence (direct SQL)", () => {
  it("refuses a lower statement version with an artificially low event_id, and every other out-of-sequence identifier", () => {
    const dir = makeTempDir();
    const c = buildV2(path.join(dir, "v.db"));
    const before = events(c);
    const attempts: Array<[string, Row]> = [
      ["event_id 1 (existing, lower) with a lower version", [1, 3002, 1, "Active", "Ready", "draft_reviewed", 1]],
      ["event_id 2 (existing, lower) with a lower version", [2, 3002, 1, "Active", "Ready", "draft_reviewed", 1]],
      ["event_id 0 with a lower version", [0, 3002, 1, "Active", "Ready", "draft_reviewed", 1]],
      ["negative event_id with a lower version", [-5, 3002, 1, "Active", "Ready", "draft_reviewed", 1]],
      ["the next event_id with a lower version", [4, 3002, 1, "Active", "Ready", "draft_reviewed", 2]],
      ["a gap in the sequence", [10, 3002, 1, "Active", "Awaiting", "caller_input_needed", null]],
      ["a duplicate event_id without a version", [3, 3002, 1, "Active", "Awaiting", "caller_input_needed", null]],
      ["a lower event_id without a version", [1, 3002, 1, "Active", "Awaiting", "caller_input_needed", null]],
    ];
    for (const [name, row] of attempts) {
      expect(() => insert(c, row), name).toThrow(/case_events: (event_id out of sequence|statement version not monotonic)/);
    }
    expect(events(c)).toEqual(before);
    // Positive control: the next identifier with a version at least as high is accepted.
    insert(c, [4, 3002, 1, "Active", "Ready", "draft_reviewed", 3]);
    expect(scalar(c, "SELECT max(event_id) FROM case_events")).toBe(4);
    c.close();
  });

  it("INSERT OR REPLACE cannot replace an existing event through the unique event_id or the (case_number, revision) key", () => {
    const dir = makeTempDir();
    const c = buildV2(path.join(dir, "v.db"));
    const before = events(c);
    // Conflicts with event_id 1 (case 3001, revision 1).
    expect(() => insert(c, [1, 3002, 1, "Active", "Awaiting", "caller_input_needed", null], REPLACE)).toThrow(/case_events: /);
    // Conflicts with the primary key (3001, 1), using the next event_id.
    expect(() => insert(c, [4, 3001, 1, "Active", "Awaiting", "caller_input_needed", null], REPLACE)).toThrow(/case_events: /);
    // Conflicts with both at once.
    expect(() => insert(c, [3, 3001, 3, "Ready", "Active", "returned_for_review", null], REPLACE)).toThrow(/case_events: /);
    // UPSERT is an update, refused too.
    expect(() =>
      c.prepare(`${INSERT} ON CONFLICT (case_number, revision) DO UPDATE SET reason = excluded.reason`).run(4, 3001, 1, "Active", "Awaiting", "caller_input_needed", null, AT),
    ).toThrow(/case_events: /);
    expect(events(c)).toEqual(before);
    c.close();
  });

  it("with both sequence triggers removed, REPLACE is still refused by the append-only DELETE trigger, because recursive_triggers is ON", () => {
    const dir = makeTempDir();
    const transform = (sql: string) =>
      withoutTrigger("case_events_statement_version_monotonic")(withoutTrigger("case_events_event_id_sequence")(withoutTrigger("case_events_revision_sequence")(sql)));
    const c = buildV2(path.join(dir, "v.db"), transform);
    expect(scalar(c, "PRAGMA recursive_triggers")).toBe(1);
    const before = events(c);
    expect(() => insert(c, [1, 3002, 1, "Active", "Awaiting", "caller_input_needed", null], REPLACE)).toThrow(/case_events: append-only/);
    expect(() => insert(c, [9, 3001, 1, "Active", "Awaiting", "caller_input_needed", null], REPLACE)).toThrow(/case_events: append-only/);
    expect(events(c)).toEqual(before);
    // Control: on a connection with recursive_triggers OFF the same REPLACE silently deletes the old event.
    c.exec("PRAGMA recursive_triggers = OFF");
    insert(c, [9, 3001, 1, "Active", "Awaiting", "caller_input_needed", null], REPLACE);
    expect(events(c)).not.toEqual(before);
    c.close();
  });

  it("existing events and cases cannot be updated or deleted, and INSERT OR REPLACE cannot replace a case", () => {
    const dir = makeTempDir();
    const c = buildV2(path.join(dir, "v.db"));
    const before = events(c);
    expect(() => c.prepare("UPDATE case_events SET statement_version = 1 WHERE event_id = 3").run()).toThrow(/case_events: append-only/);
    expect(() => c.prepare("UPDATE case_events SET event_id = 99 WHERE event_id = 1").run()).toThrow(/case_events: append-only/);
    expect(() => c.prepare("DELETE FROM case_events WHERE event_id = 3").run()).toThrow(/case_events: append-only/);
    expect(() => c.prepare("DELETE FROM case_events").run()).toThrow(/case_events: append-only/);
    expect(() => c.prepare("UPDATE cases SET description = 'changed' WHERE case_number = 3001").run()).toThrow(/cases: append-only/);
    expect(() => c.prepare("DELETE FROM cases WHERE case_number = 3003").run()).toThrow(/cases: append-only/);
    expect(() =>
      c
        .prepare(
          "INSERT OR REPLACE INTO cases (case_number, call_sid, confirmed_version, confirmed_at, category, state, area, description, confirmed_lines) " +
            "VALUES (3003, 'CAseed3', 1, '2026-12-02T09:30:00.000Z', 'Other', 'Lagos', 'Ikeja', 'Replaced', '[\"a\",\"b\",\"c\",\"d\"]')",
        )
        .run(),
    ).toThrow(/cases: append-only/);
    expect(events(c)).toEqual(before);
    expect(scalar(c, "SELECT description FROM cases WHERE case_number = 3003")).toBe("No power");
    c.close();
  });

  it("CHECK constraints refuse transitions outside the seven, a missing or extra version, and another authority", () => {
    const dir = makeTempDir();
    const c = buildV2(path.join(dir, "v.db"), (sql) => sql, []);
    const bad: Array<[string, Row]> = [
      ["Active to Documented", [1, 3001, 1, "Active", "Documented", "caller_reported_sending", null]],
      ["reopened from Active", [1, 3001, 1, "Active", "Active", "reopened", null]],
      ["draft_reviewed without a version", [1, 3001, 1, "Active", "Ready", "draft_reviewed", null]],
      ["a version on another reason", [1, 3001, 1, "Active", "Awaiting", "caller_input_needed", 1]],
      ["version 0", [1, 3001, 1, "Active", "Ready", "draft_reviewed", 0]],
      ["unknown reason", [1, 3001, 1, "Active", "Awaiting", "caller_did_not_send", null]],
    ];
    for (const [name, row] of bad) expect(() => insert(c, row), name).toThrow(/CHECK/);
    expect(() => c.prepare(INSERT.replace("'case_review_token'", "'someone'")).run(1, 3001, 1, "Active", "Awaiting", "caller_input_needed", null, AT)).toThrow(/CHECK/);
    expect(() => insert(c, [1, 9999, 1, "Active", "Awaiting", "caller_input_needed", null])).toThrow(/FOREIGN KEY/);
    expect(scalar(c, "SELECT count(*) FROM case_events")).toBe(0);
    c.close();
  });
});

describe("each trigger enforces its rule on its own", () => {
  // [trigger, a statement that breaks only that trigger's rule, expected message]
  const cases: Array<[string, (c: SqliteConnection) => void, RegExp]> = [
    ["case_events_revision_sequence", (c) => insert(c, [4, 3002, 2, "Active", "Awaiting", "caller_input_needed", null]), /revision or status out of sequence/],
    ["case_events_event_id_sequence", (c) => insert(c, [7, 3002, 1, "Active", "Awaiting", "caller_input_needed", null]), /event_id out of sequence/],
    ["case_events_statement_version_monotonic", (c) => insert(c, [4, 3002, 1, "Active", "Ready", "draft_reviewed", 2]), /statement version not monotonic/],
    ["case_events_no_update", (c) => c.prepare("UPDATE case_events SET recorded_at = recorded_at WHERE event_id = 1").run(), /case_events: append-only/],
    ["case_events_no_delete", (c) => c.prepare("DELETE FROM case_events WHERE event_id = 3").run(), /case_events: append-only/],
    ["cases_no_update", (c) => c.prepare("UPDATE cases SET area = area WHERE case_number = 3001").run(), /cases: append-only/],
    ["cases_no_delete", (c) => c.prepare("DELETE FROM cases WHERE case_number = 3003").run(), /cases: append-only/],
  ];

  for (const [trigger, breakRule, message] of cases) {
    it(`${trigger}: refused with it, accepted without it (no other rule covers it)`, () => {
      const dir = makeTempDir();
      const full = buildV2(path.join(dir, "full.db"));
      expect(() => breakRule(full)).toThrow(message);
      full.close();
      const without = buildV2(path.join(dir, "without.db"), withoutTrigger(trigger));
      expect(() => breakRule(without)).not.toThrow();
      without.close();
    });
  }

  it("a status chain that skips the previous status is refused (from_status must be the last to_status)", () => {
    const dir = makeTempDir();
    const c = buildV2(path.join(dir, "v.db"));
    // Case 3001 is Ready; Active -> Awaiting is a permitted transition, but not from Ready.
    expect(() => insert(c, [4, 3001, 4, "Active", "Awaiting", "caller_input_needed", null])).toThrow(/revision or status out of sequence/);
    c.close();
  });

  it("the monotonic trigger alone refuses a lower, non-colliding event_id even at an equal version", () => {
    const dir = makeTempDir();
    // Without the event_id sequence trigger, a gap can exist; then a lower event_id must still be refused.
    const c = buildV2(path.join(dir, "v.db"), withoutTrigger("case_events_event_id_sequence"), []);
    insert(c, [10, 3001, 1, "Active", "Ready", "draft_reviewed", 3]);
    expect(() => insert(c, [5, 3002, 1, "Active", "Ready", "draft_reviewed", 3])).toThrow(/statement version not monotonic/);
    expect(() => insert(c, [5, 3002, 1, "Active", "Ready", "draft_reviewed", 1])).toThrow(/statement version not monotonic/);
    c.close();
  });
});

describe("schema verification of tampered databases", () => {
  /** Build a valid database, then break it with the triggers removed, then put the identical triggers back. */
  function tampered(file: string, tamper: (c: SqliteConnection) => void): void {
    const c = buildV2(file);
    c.exec("PRAGMA application_id = 1450145859; PRAGMA user_version = 2;");
    const triggers = c.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'trigger'").all();
    c.immediate(() => {
      for (const t of triggers) c.exec(`DROP TRIGGER ${String(t.name)}`);
      tamper(c);
      for (const t of triggers) c.exec(`${String(t.sql)};`);
      return undefined;
    });
    c.close();
  }

  const tampers: Array<[string, (c: SqliteConnection) => void, string]> = [
    ["a gap in event_id", (c) => insert(c, [9, 3002, 1, "Active", "Awaiting", "caller_input_needed", null]), "invariant:case_events_event_id_sequence"],
    [
      "a lower statement version at a higher event_id",
      (c) => insert(c, [4, 3002, 1, "Active", "Ready", "draft_reviewed", 1]),
      "invariant:case_events_statement_version_monotonic",
    ],
    [
      "revisions out of event_id order",
      (c) => {
        insert(c, [4, 3002, 2, "Awaiting", "Active", "caller_got_in_touch", null]);
        insert(c, [5, 3002, 1, "Active", "Awaiting", "caller_input_needed", null]);
      },
      "invariant:case_events_revision_sequence",
    ],
    ["a broken status chain", (c) => insert(c, [4, 3001, 4, "Active", "Awaiting", "caller_input_needed", null]), "invariant:case_events_status_chain"],
    ["a deleted event", (c) => c.exec("DELETE FROM case_events WHERE event_id = 2"), "invariant:case_events_event_id_sequence"],
  ];

  for (const [name, tamper, detail] of tampers) {
    it(`refuses ${name}, leaving the file unchanged`, async () => {
      const location = tempLocation();
      tampered(location.databasePath, tamper);
      const check = rawConnection(location.databasePath, true);
      expect(scalar(check, "PRAGMA integrity_check")).toBe("ok");
      expect(() => verifyInvariants(check, 2)).toThrow(StorageStartupError);
      check.close();
      const hash = sha256(location.databasePath);
      const error = (await openStore(location).catch((e: unknown) => e)) as StorageStartupError;
      expect(error).toBeInstanceOf(StorageStartupError);
      expect(error.problem).toBe("schema_mismatch");
      expect(error.detail).toBe(detail);
      expect(sha256(location.databasePath)).toBe(hash);
    });
  }

  const structural: Array<[string, (sql: string) => string]> = [
    ["a missing trigger", withoutTrigger("case_events_event_id_sequence")],
    ["a trigger with a weakened condition", (sql) => sql.replace("WHERE event_id >= NEW.event_id", "WHERE event_id > NEW.event_id")],
    ["case_events with a rowid", (sql) => sql.replace(") STRICT, WITHOUT ROWID;", ") STRICT;")],
    ["case_events without UNIQUE event_id", (sql) => sql.replace("event_id          INTEGER NOT NULL UNIQUE CHECK", "event_id          INTEGER NOT NULL CHECK")],
    ["an extra trigger", (sql) => `${sql}\nCREATE TRIGGER case_events_extra AFTER INSERT ON case_events BEGIN SELECT 1; END;`],
  ];
  for (const [name, transform] of structural) {
    it(`refuses ${name}`, async () => {
      const location = tempLocation();
      const c = buildV2(location.databasePath, transform, []);
      expect(() => verifySchema(c, MIGRATIONS, 2)).toThrow(StorageStartupError);
      c.close();
      const hash = sha256(location.databasePath);
      const error = (await openStore(location).catch((e: unknown) => e)) as StorageStartupError;
      expect(error.problem).toBe("schema_mismatch");
      expect(sha256(location.databasePath)).toBe(hash);
    });
  }

  it("accepts the untampered database (control)", async () => {
    const location = tempLocation();
    buildV2(location.databasePath).close();
    const store = await openStore(location);
    expect(store.result).toMatchObject({ status: "managed", schemaVersion: 2, appliedMigrations: [] });
    store.connection.close();
  });
});

const REQUEST: StatusChangeRequest = { expectedRevision: 0, toStatus: "Awaiting", reason: "caller_input_needed", statementVersion: null, callerReference: null };

describe("migration, refusal by an older release, backup and restore", () => {
  it("migrates a version-1 database to version 2 with a verified backup first; the first event gets event_id 1", async () => {
    const location = tempLocation();
    const v1 = await openStore(location, { migrations: [MIGRATIONS[0] as Migration] });
    await v1.repository.createConfirmedCase(validCase(sid()));
    v1.connection.close();

    const v2 = await openStore(location, { now: () => new Date("2026-12-03T08:00:00.000Z") });
    expect(v2.result).toMatchObject({ status: "managed", schemaVersion: 2, appliedMigrations: [2] });
    expect(v2.result.backup).toMatchObject({ fileName: "voxcase-20261203T080000000Z.db", schemaVersion: 1 });
    const backup = rawConnection(path.join(location.backupDirectory, "voxcase-20261203T080000000Z.db"), true);
    expect(scalar(backup, "PRAGMA user_version")).toBe(1);
    expect(scalar(backup, "SELECT count(*) FROM sqlite_schema WHERE name = 'case_events'")).toBe(0);
    backup.close();

    const result = await v2.repository.recordStatusChange({ caseId: "VC-3001", request: REQUEST, supportedStatementVersion: 1, recordedAt: AT });
    expect(result).toMatchObject({ ok: true, revision: 1, status: "Awaiting" });
    expect(scalar(v2.connection, "SELECT event_id FROM case_events")).toBe(1);
    v2.connection.close();
  });

  it("a version-1 release refuses a version-2 database and leaves it unchanged", async () => {
    const location = tempLocation();
    const v2 = await openStore(location);
    await v2.repository.createConfirmedCase(validCase(sid()));
    await v2.repository.recordStatusChange({ caseId: "VC-3001", request: REQUEST, supportedStatementVersion: 1, recordedAt: AT });
    v2.connection.close();
    const hash = sha256(location.databasePath);
    const error = (await openStore(location, { migrations: [MIGRATIONS[0] as Migration] }).catch((e: unknown) => e)) as StorageStartupError;
    expect(error.problem).toBe("newer_schema");
    expect(sha256(location.databasePath)).toBe(hash);
  });

  it("a verified backup restores with its events; the sequence continues and the restored copy still refuses a lower event_id", async () => {
    const install = fakeInstall();
    const location = resolveDatabaseLocation({}, install);
    const store = await openStore(location);
    await store.repository.createConfirmedCase(validCase(sid()));
    await store.repository.createConfirmedCase(validCase(sid()));
    await store.repository.recordStatusChange({ caseId: "VC-3001", request: REQUEST, supportedStatementVersion: 1, recordedAt: AT });
    await store.repository.recordStatusChange({
      caseId: "VC-3002",
      request: { ...REQUEST, toStatus: "Ready", reason: "draft_reviewed", statementVersion: 1 },
      supportedStatementVersion: 1,
      recordedAt: AT,
    });
    const snapshot = await store.repository.dashboardSnapshot();
    store.connection.close();

    const { fileName, schemaVersion } = await runBackup({ env: {}, layout: install, now: () => new Date("2026-12-03T09:00:00.000Z") });
    expect(schemaVersion).toBe(2);
    const backupFile = path.join(install.backupDirectory, fileName);
    const b = rawConnection(backupFile, true);
    expect(scalar(b, "PRAGMA recursive_triggers")).toBe(1);
    expect(scalar(b, "SELECT count(*) FROM case_events")).toBe(2);
    expect(() => verifySchema(b, MIGRATIONS, 2)).not.toThrow();
    b.close();

    // Restore (server stopped): replace the database file with the backup.
    fs.copyFileSync(backupFile, location.databasePath);
    const restored = await openStore(location);
    expect(restored.result).toMatchObject({ status: "managed", schemaVersion: 2, appliedMigrations: [] });
    expect(await restored.repository.dashboardSnapshot()).toEqual(snapshot);
    const next = await restored.repository.recordStatusChange({
      caseId: "VC-3001",
      request: { ...REQUEST, expectedRevision: 1, toStatus: "Active", reason: "caller_got_in_touch", callerReference: "VC-3001" },
      supportedStatementVersion: 1,
      recordedAt: AT,
    });
    expect(next).toMatchObject({ ok: true, revision: 2 });
    expect(scalar(restored.connection, "SELECT max(event_id) FROM case_events")).toBe(3);
    expect(() => insert(restored.connection, [1, 3002, 2, "Ready", "Active", "returned_for_review", null])).toThrow(/case_events: /);
    restored.connection.close();
  });

  it("a backup whose copy was tampered with is refused and not kept", async () => {
    const location = tempLocation();
    const store = await openStore(location);
    await store.repository.createConfirmedCase(validCase(sid()));
    const error = (await createVerifiedBackup(store.connection, location.backupDirectory, {
      expectedSchemaVersion: 2,
      migrations: MIGRATIONS,
      afterCopy: (partial) => {
        const c = rawConnection(partial);
        c.exec("DROP TRIGGER case_events_statement_version_monotonic");
        c.close();
      },
    }).catch((e: unknown) => e)) as StorageStartupError;
    expect(error.problem).toBe("backup_failed");
    expect(fs.readdirSync(location.backupDirectory)).toEqual([]);
    store.connection.close();
  });
});
