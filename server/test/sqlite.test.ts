/**
 * SqliteRepository and the database lifecycle: connection settings, schema,
 * constraints, transactions, persistence across restarts, migrations and
 * startup checks, cross-process locking and an abrupt kill.
 *
 * Every database is in a temporary directory outside the repository.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_FIELD_LENGTH, FIELD_KEYS } from "../src/intake/fields.js";
import { SqliteConnection, BUSY_TIMEOUT_MS } from "../src/storage/sqlite/database.js";
import { StorageStartupError } from "../src/storage/sqlite/errors.js";
import {
  EXPECTED_COLUMNS,
  LATEST_SCHEMA_VERSION,
  MIGRATIONS,
  VOXCASE_APPLICATION_ID,
  type Migration,
} from "../src/storage/sqlite/migrations.js";
import { FIELD_COLUMNS } from "../src/storage/sqlite/repository.js";
import { openStore } from "../src/storage/sqlite/store.js";
import { ACTIVE_STATES, FAILURE_REASONS, TERMINAL_STATES } from "../src/storage/validation.js";
import {
  ALL_FIELDS,
  makeTempDir,
  openTempStore,
  outcomeFor,
  rawConnection,
  removeTempDirs,
  sha256,
  sid,
  tempLocation,
  validCase,
} from "./sqliteHelpers.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// --import takes a URL; a bare Windows path ("D:\\...") would be read as a URL scheme.
const LOADER = pathToFileURL(path.join(here, "fixtures", "register-ts.mjs")).href;
const CHILD = path.join(here, "fixtures", "sqliteChild.ts");
const POSIX = process.platform !== "win32";

const children: ChildProcess[] = [];
afterEach(async () => {
  // Wait for children to exit so Windows releases their file handles before cleanup.
  await Promise.all(children.splice(0).map(stopChild));
  removeTempDirs();
});

function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once("exit", () => resolve());
    child.kill("SIGKILL");
  });
}

function value(connection: SqliteConnection, sql: string): unknown {
  const row = connection.prepare(sql).get();
  return row ? Object.values(row)[0] : undefined;
}

async function startupProblem(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(StorageStartupError);
  return (error as StorageStartupError).problem;
}

function startChild(file: string, cases: number): { child: ChildProcess; line: Promise<string>; exit: Promise<number | null> } {
  const child = spawn(process.execPath, ["--import", LOADER, CHILD, file, String(cases)], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NODE_OPTIONS: "" },
  });
  children.push(child);
  let out = "";
  const line = new Promise<string>((resolve, reject) => {
    child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      const newline = out.indexOf("\n");
      if (newline >= 0) resolve(out.slice(0, newline));
    });
    child.once("exit", (code) => reject(new Error(`child exited early (${code}) ${out}`)));
  });
  line.catch(() => undefined);
  const exit = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
  return { child, line, exit };
}

describe("connection settings", () => {
  it("runs with WAL, synchronous=FULL, foreign keys, no trusted schema, secure delete, recursive triggers, busy timeout, exclusive locking and no extensions", async () => {
    const store = await openTempStore();
    expect(store.connection.settings()).toEqual({
      journalMode: "wal",
      synchronous: 2,
      foreignKeys: true,
      trustedSchema: false,
      secureDelete: true,
      recursiveTriggers: true,
      busyTimeoutMs: BUSY_TIMEOUT_MS,
      lockingMode: "exclusive",
      extensionLoadingDisabled: true,
    });
    store.connection.close();
  });

  it("does not create a shared-memory file and holds the database exclusively", async () => {
    const store = await openTempStore();
    await store.repository.createConfirmedCase(validCase(sid()));
    expect(fs.existsSync(`${store.location.databasePath}-shm`)).toBe(false);
    // A second connection, even in this process, cannot read or write.
    expect(() => {
      const second = rawConnection(store.location.databasePath);
      try {
        second.prepare("SELECT count(*) FROM cases").get();
      } finally {
        second.close();
      }
    }).toThrow(/locked|busy/i);
    store.connection.close();
  });

  it("closing checkpoints the WAL and removes it; close is safe to call twice", async () => {
    const store = await openTempStore();
    await store.repository.createConfirmedCase(validCase(sid()));
    store.connection.close();
    store.connection.close();
    expect(store.connection.isOpen).toBe(false);
    expect(fs.existsSync(`${store.location.databasePath}-wal`)).toBe(false);
    // Statements of a closed connection are finalized; nothing can be read or written.
    await expect(store.repository.listCases()).rejects.toThrow();
    await expect(store.repository.createConfirmedCase(validCase(sid()))).rejects.toThrow();
  });

  it.skipIf(!POSIX)("creates the directory 0700 and the database file 0600, and tightens an existing file", async () => {
    const parent = makeTempDir();
    const location = tempLocation(path.join(parent, "new-dir"));
    const store = await openStore(location);
    expect(fs.statSync(location.directory).mode & 0o777).toBe(0o700);
    expect(fs.statSync(location.databasePath).mode & 0o777).toBe(0o600);
    await store.repository.createConfirmedCase(validCase(sid()));
    expect(fs.statSync(`${location.databasePath}-wal`).mode & 0o777).toBe(0o600);
    store.connection.close();
    fs.chmodSync(location.databasePath, 0o644);
    const reopened = await openStore(location);
    expect(fs.statSync(location.databasePath).mode & 0o777).toBe(0o600);
    reopened.connection.close();
  });
});

describe("schema", () => {
  it("has STRICT tables, the VoxCase application id and the latest schema version", async () => {
    const store = await openTempStore();
    const c = store.connection;
    expect(value(c, "PRAGMA application_id")).toBe(VOXCASE_APPLICATION_ID);
    expect(value(c, "PRAGMA user_version")).toBe(LATEST_SCHEMA_VERSION);
    expect(MIGRATIONS.map((m) => m.version)).toEqual([1, 2]);
    const tables = c.prepare("SELECT name, strict, wr FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    expect(tables).toEqual([
      { name: "call_outcomes", strict: 1, wr: 0 },
      { name: "case_events", strict: 1, wr: 1 },
      { name: "cases", strict: 1, wr: 0 },
    ]);
    for (const [table, columns] of Object.entries(EXPECTED_COLUMNS)) {
      const actual = c.prepare("SELECT name FROM pragma_table_info(?) ORDER BY cid").all(table).map((r) => r.name);
      expect(actual).toEqual(columns);
    }
    c.close();
  });

  it("stores one column per field, with the same length limits as the intake", async () => {
    const store = await openTempStore();
    const sql = String(value(store.connection, "SELECT sql FROM sqlite_schema WHERE name = 'cases'"));
    for (const key of FIELD_KEYS) {
      const column = FIELD_COLUMNS[key];
      expect(EXPECTED_COLUMNS.cases).toContain(column);
      expect(sql).toContain(`length(${column}) BETWEEN 1 AND ${MAX_FIELD_LENGTH[key]}`);
    }
    store.connection.close();
  });

  it("outcome CHECK lists match the state machine and failure reasons", async () => {
    const store = await openTempStore();
    const sql = String(value(store.connection, "SELECT sql FROM sqlite_schema WHERE name = 'call_outcomes'"));
    const list = (column: string): string[] => {
      const match = new RegExp(`${column} IN \\(([^)]*)\\)`).exec(sql);
      return (match?.[1] ?? "").split(",").map((s) => s.trim().replace(/^'|'$/g, ""));
    };
    expect(list("outcome").sort()).toEqual([...TERMINAL_STATES].sort());
    expect(list("last_active_state").sort()).toEqual([...ACTIVE_STATES].sort());
    expect(list("failure_reason").sort()).toEqual([...FAILURE_REASONS].sort());
    store.connection.close();
  });

  it("the database itself refuses rows that break the outcome rules", async () => {
    const store = await openTempStore();
    const s1 = sid();
    const { case: stored } = await store.repository.createConfirmedCase(validCase(s1));
    const caseNumber = Number(stored.id.slice(3));
    const c = store.connection;
    const insert = c.prepare(
      "INSERT INTO call_outcomes (call_sid, outcome, last_active_state, draft_version, case_number, failure_reason, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    const at = "2026-12-02T09:31:00.000Z";
    const attempts: Array<[string, () => unknown, RegExp]> = [
      ["Confirmed for another call's case", () => insert.run(sid(), "Confirmed", "AwaitingConfirmation", 3, caseNumber, null, at), /FOREIGN KEY/],
      ["Confirmed for a missing case", () => insert.run(s1, "Confirmed", "AwaitingConfirmation", 3, 9999, null, at), /FOREIGN KEY/],
      ["Confirmed without a case", () => insert.run(s1, "Confirmed", "AwaitingConfirmation", 3, null, null, at), /CHECK/],
      ["Declined with a case", () => insert.run(s1, "Declined", "AwaitingConsent", 0, caseNumber, null, at), /CHECK|FOREIGN KEY/],
      ["Failed without a reason", () => insert.run(sid(), "Failed", "Collecting", 1, null, null, at), /CHECK/],
      ["reason on Declined", () => insert.run(sid(), "Declined", "AwaitingConsent", 0, null, "engine_error", at), /CHECK/],
      ["unknown outcome", () => insert.run(sid(), "Saved", "Collecting", 0, null, null, at), /CHECK/],
      ["terminal last state", () => insert.run(sid(), "Declined", "Declined", 0, null, null, at), /CHECK/],
      ["REAL draft version", () => insert.run(sid(), "Declined", "Collecting", 1.5, null, null, at), /REAL|INTEGER/],
      ["bad timestamp", () => insert.run(sid(), "Declined", "Collecting", 0, null, null, "yesterday"), /CHECK/],
    ];
    for (const [label, attempt, pattern] of attempts) expect(attempt, label).toThrow(pattern);
    expect(() =>
      c.prepare("INSERT INTO cases (case_number, call_sid, confirmed_version, confirmed_at, category, state, area, description, confirmed_lines) VALUES (5, 'CAx', 1, ?, 'a', 'b', 'c', 'd', '[\"1\",\"2\",\"3\",\"4\"]')").run(at),
    ).toThrow(/CHECK/);
    expect(insert.run(s1, "Confirmed", "AwaitingConfirmation", 3, caseNumber, null, at).changes).toBe(1);
    c.close();
  });

  it("never stores a transcript, phone number or prompt: only the listed columns exist", async () => {
    const store = await openTempStore();
    const columns = store.connection
      .prepare("SELECT p.name FROM sqlite_schema s, pragma_table_info(s.name) p WHERE s.type = 'table' AND s.name NOT LIKE 'sqlite_%'")
      .all()
      .map((r) => String(r.name));
    // "from_status" is the only from_ column: the case status before a change (never a caller's number).
    for (const column of columns) expect(column).not.toMatch(/transcript|audio|phone|from_(?!status$)|caller|prompt|payload|nin|bvn|token|reference/i);
    expect(columns.filter((column) => column.startsWith("from_"))).toEqual(["from_status"]);
    store.connection.close();
  });
});

describe("transactions", () => {
  it("rolls back after an injected constraint failure and uses no case number", async () => {
    const store = await openTempStore();
    const c = store.connection;
    c.exec("CREATE TEMP TRIGGER inject_failure BEFORE INSERT ON cases WHEN NEW.area = 'Fail here' BEGIN SELECT RAISE(ABORT, 'injected failure'); END");
    const failing = validCase(sid(), { ...ALL_FIELDS, area: { value: "Fail here", provenance: "confirmed" } });
    await expect(store.repository.createConfirmedCase(failing)).rejects.toThrow(/injected failure/);
    expect(c.isTransaction).toBe(false);
    expect(await store.repository.listCases()).toEqual([]);
    expect((await store.repository.createConfirmedCase(validCase(sid()))).case.id).toBe("VC-3001");
    c.close();
  });

  it("a failed COMMIT is rolled back and leaves no open transaction", async () => {
    const store = await openTempStore();
    const c = store.connection;
    expect(() =>
      c.immediate(() => {
        c.exec("PRAGMA defer_foreign_keys = ON");
        c.prepare(
          "INSERT INTO call_outcomes (call_sid, outcome, last_active_state, draft_version, case_number, failure_reason, ended_at) VALUES ('CAz', 'Confirmed', 'AwaitingConfirmation', 1, 4242, NULL, '2026-12-02T09:31:00.000Z')",
        ).run();
        return "inserted";
      }),
    ).toThrow(/FOREIGN KEY/);
    expect(c.isTransaction).toBe(false);
    expect(value(c, "SELECT count(*) FROM call_outcomes")).toBe(0);
    // The connection is still usable.
    expect((await store.repository.createConfirmedCase(validCase(sid()))).created).toBe(true);
    c.close();
  });

  it("refuses nested transactions and asynchronous work, rolling back either way", async () => {
    const store = await openTempStore();
    const c = store.connection;
    expect(() => c.immediate(() => c.immediate(() => 1))).toThrow(/Nested/);
    expect(c.isTransaction).toBe(false);
    const asyncWork = (() => {
      c.prepare("INSERT INTO call_outcomes (call_sid, outcome, last_active_state, draft_version, case_number, failure_reason, ended_at) VALUES ('CAa', 'Declined', 'AwaitingConsent', 0, NULL, NULL, '2026-12-02T09:31:00.000Z')").run();
      return Promise.resolve(1);
    }) as unknown as () => number;
    expect(() => c.immediate(asyncWork)).toThrow(/synchronous/);
    expect(c.isTransaction).toBe(false);
    expect(value(c, "SELECT count(*) FROM call_outcomes")).toBe(0);
    c.close();
  });
});

describe("persistence across restarts", () => {
  it("keeps cases and outcomes, continues numbering and stays idempotent after a restart", async () => {
    const location = tempLocation();
    const [s1, s2, s3] = [sid(), sid(), sid()];
    const first = await openStore(location);
    const a = await first.repository.createConfirmedCase(validCase(s1, ALL_FIELDS));
    const b = await first.repository.createConfirmedCase(validCase(s2));
    const confirmed = outcomeFor(s1, { outcome: "Confirmed", lastActiveState: "AwaitingConfirmation", draftVersion: 3, caseId: a.case.id });
    await first.repository.recordOutcome(confirmed);
    await first.repository.recordOutcome(outcomeFor(s3, { outcome: "Failed", failureReason: "engine_error", lastActiveState: "Collecting" }));
    const before = await first.repository.listCases();
    first.connection.close();

    const second = await openStore(location);
    expect(second.result).toMatchObject({ status: "managed", appliedMigrations: [], backup: null });
    expect(await second.repository.listCases()).toEqual(before);
    expect(await second.repository.getCase(a.case.id)).toEqual(a.case);
    expect(await second.repository.getCaseByCallSid(s2)).toEqual(b.case);
    expect(await second.repository.getOutcome(s1)).toEqual(confirmed);
    expect((await second.repository.getOutcome(s3))?.failureReason).toBe("engine_error");

    const duplicate = await second.repository.createConfirmedCase(validCase(s1));
    expect(duplicate).toEqual({ case: a.case, created: false });
    expect((await second.repository.recordOutcome(outcomeFor(s1))).created).toBe(false);
    expect((await second.repository.createConfirmedCase(validCase(sid()))).case.id).toBe("VC-3003");
    second.connection.close();
  });

  it("never reuses a case number, even after the highest case is deleted (schema version 1, before cases became append-only)", async () => {
    const location = tempLocation();
    const v1Only = [MIGRATIONS[0] as Migration];
    const store = await openStore(location, { migrations: v1Only });
    await store.repository.createConfirmedCase(validCase(sid()));
    await store.repository.createConfirmedCase(validCase(sid()));
    store.connection.prepare("DELETE FROM cases WHERE case_number = ?").run(3002);
    store.connection.close();
    const reopened = await openStore(location, { migrations: v1Only });
    expect((await reopened.repository.createConfirmedCase(validCase(sid()))).case.id).toBe("VC-3003");
    reopened.connection.close();
  });

  it("schema version 2 refuses deleting or changing a confirmed case", async () => {
    const store = await openTempStore();
    await store.repository.createConfirmedCase(validCase(sid()));
    expect(() => store.connection.prepare("DELETE FROM cases WHERE case_number = ?").run(3001)).toThrow(/cases: append-only/);
    expect(() => store.connection.prepare("UPDATE cases SET area = 'Elsewhere' WHERE case_number = ?").run(3001)).toThrow(/cases: append-only/);
    expect(value(store.connection, "SELECT area FROM cases")).toBe("Abeokuta");
    store.connection.close();
  });

  it("duplicates and rejected input consume no case number across restarts", async () => {
    const location = tempLocation();
    const s1 = sid();
    const store = await openStore(location);
    await store.repository.createConfirmedCase(validCase(s1));
    await store.repository.createConfirmedCase(validCase(s1));
    await expect(store.repository.createConfirmedCase({ ...validCase(sid()), confirmedVersion: 0 })).rejects.toThrow();
    store.connection.close();
    const reopened = await openStore(location);
    expect((await reopened.repository.createConfirmedCase(validCase(sid()))).case.id).toBe("VC-3002");
    reopened.connection.close();
  });
});

describe("startup checks and migrations", () => {
  // A hypothetical future migration, to test the migration machinery itself.
  const v3: Migration = {
    version: 3,
    name: "test: add a table",
    sql: "CREATE TABLE test_extra (id INTEGER PRIMARY KEY) STRICT; PRAGMA user_version = 3;",
  };
  const v3Broken: Migration = {
    version: 3,
    name: "test: fails halfway",
    sql: "CREATE TABLE test_extra (id INTEGER PRIMARY KEY) STRICT; INSERT INTO no_such_table VALUES (1); PRAGMA user_version = 3;",
  };

  it("creates a fresh database with no backup, and reopening applies nothing", async () => {
    const location = tempLocation();
    const fresh = await openStore(location);
    expect(fresh.result).toEqual({ status: "fresh", schemaVersion: 2, appliedMigrations: [1, 2], backup: null });
    fresh.connection.close();
    const again = await openStore(location);
    expect(again.result).toEqual({ status: "managed", schemaVersion: 2, appliedMigrations: [], backup: null });
    again.connection.close();
    expect(fs.existsSync(location.backupDirectory)).toBe(false);
  });

  it("backs up an existing database before migrating it, then migrates in one transaction", async () => {
    const location = tempLocation();
    const s1 = sid();
    const v2 = await openStore(location);
    await v2.repository.createConfirmedCase(validCase(s1));
    v2.connection.close();

    const now = () => new Date("2026-12-02T09:30:00.123Z");
    const migrated = await openStore(location, { migrations: [...MIGRATIONS, v3], now });
    expect(migrated.result.appliedMigrations).toEqual([3]);
    expect(migrated.result.backup?.fileName).toBe("voxcase-20261202T093000123Z.db");
    expect(value(migrated.connection, "PRAGMA user_version")).toBe(3);
    expect((await migrated.repository.getCaseByCallSid(s1))?.id).toBe("VC-3001");
    migrated.connection.close();

    const backupFile = path.join(location.backupDirectory, "voxcase-20261202T093000123Z.db");
    const backup = rawConnection(backupFile, true);
    expect(value(backup, "PRAGMA user_version")).toBe(2);
    expect(value(backup, "PRAGMA integrity_check")).toBe("ok");
    expect(value(backup, "SELECT call_sid FROM cases")).toBe(s1);
    backup.close();

    // The current code only knows schema version 2, so it refuses the newer file and leaves it unchanged.
    const hash = sha256(location.databasePath);
    expect(await startupProblem(openStore(location))).toBe("newer_schema");
    expect(sha256(location.databasePath)).toBe(hash);
  });

  it("a failing migration is rolled back completely; the backup made first is kept", async () => {
    const location = tempLocation();
    const v2 = await openStore(location);
    await v2.repository.createConfirmedCase(validCase(sid()));
    v2.connection.close();

    expect(await startupProblem(openStore(location, { migrations: [...MIGRATIONS, v3Broken] }))).toBe("migration_failed");
    const check = rawConnection(location.databasePath, true);
    expect(value(check, "PRAGMA user_version")).toBe(2);
    expect(value(check, "SELECT count(*) FROM sqlite_schema WHERE name = 'test_extra'")).toBe(0);
    expect(value(check, "SELECT count(*) FROM cases")).toBe(1);
    check.close();
    expect(fs.readdirSync(location.backupDirectory).filter((f) => f.endsWith(".db"))).toHaveLength(1);

    const reopened = await openStore(location);
    expect(reopened.result.status).toBe("managed");
    reopened.connection.close();
  });

  it("a failing first migration leaves an empty file that can still be initialised", async () => {
    const location = tempLocation();
    const broken: Migration = { version: 1, name: "broken", sql: "CREATE TABLE cases (x INTEGER) STRICT; SELECT * FROM missing;" };
    expect(await startupProblem(openStore(location, { migrations: [broken] }))).toBe("migration_failed");
    const ok = await openStore(location);
    expect(ok.result.status).toBe("fresh");
    ok.connection.close();
  });

  it("refuses a database from another application and leaves it unchanged", async () => {
    const location = tempLocation();
    const other = rawConnection(location.databasePath);
    other.exec("CREATE TABLE notes (body TEXT); INSERT INTO notes VALUES ('private');");
    other.close();
    const hash = sha256(location.databasePath);
    expect(await startupProblem(openStore(location))).toBe("foreign_database");
    expect(sha256(location.databasePath)).toBe(hash);
    expect(fs.existsSync(`${location.databasePath}-wal`)).toBe(false);
  });

  it("refuses a file with the VoxCase id but no schema version", async () => {
    const location = tempLocation();
    const other = rawConnection(location.databasePath);
    other.exec(`PRAGMA application_id = ${VOXCASE_APPLICATION_ID}; CREATE TABLE t (x INTEGER);`);
    other.close();
    expect(await startupProblem(openStore(location))).toBe("inconsistent_header");
  });

  it("refuses a file that is not a database and leaves it unchanged", async () => {
    const location = tempLocation();
    fs.writeFileSync(location.databasePath, "this is not an SQLite database\n".repeat(200));
    const hash = sha256(location.databasePath);
    expect(await startupProblem(openStore(location))).toBe("not_a_database");
    expect(sha256(location.databasePath)).toBe(hash);
  });

  it("a database that fails its integrity check blocks startup and is left unchanged", async () => {
    const location = tempLocation();
    const store = await openStore(location);
    for (let i = 0; i < 150; i += 1) await store.repository.createConfirmedCase(validCase(sid(), ALL_FIELDS));
    const root = Number(value(store.connection, "SELECT rootpage FROM sqlite_schema WHERE name = 'cases'"));
    const pageSize = Number(value(store.connection, "PRAGMA page_size"));
    store.connection.close();
    const fd = fs.openSync(location.databasePath, "r+");
    fs.writeSync(fd, Buffer.alloc(64, 0xa5), 0, 64, (root - 1) * pageSize + 12);
    fs.closeSync(fd);
    const hash = sha256(location.databasePath);
    expect(["integrity_check_failed", "corrupt"]).toContain(await startupProblem(openStore(location)));
    expect(sha256(location.databasePath)).toBe(hash);
  });

  it("startup errors never contain the database path", async () => {
    const location = tempLocation();
    fs.writeFileSync(location.databasePath, "not a database".repeat(400));
    const error = (await openStore(location).catch((e: unknown) => e)) as StorageStartupError;
    expect(`${error.message} ${error.detail}`).not.toContain(location.directory);
    expect(`${error.message} ${error.detail}`).not.toContain("voxcase.db");
  });

  it("refuses a directory in place of the database file", async () => {
    const location = tempLocation();
    fs.mkdirSync(location.databasePath);
    expect(await startupProblem(openStore(location))).toMatch(/not_a_file|storage_unavailable/);
  });

  it("a second store on the same file is refused while the first is open", async () => {
    const location = tempLocation();
    const first = await openStore(location);
    expect(await startupProblem(openStore(location))).toBe("locked");
    expect((await first.repository.createConfirmedCase(validCase(sid()))).created).toBe(true);
    first.connection.close();
  });
});

describe("other processes", () => {
  it("a second process cannot open the database while the server holds it", async () => {
    const location = tempLocation();
    const store = await openStore(location);
    const { line, exit } = startChild(location.databasePath, 0);
    expect(await line).toBe("error locked");
    expect(await exit).toBe(1);
    store.connection.close();
  }, 20_000);

  it("committed cases survive the process being killed, and the database reopens cleanly", async () => {
    const location = tempLocation();
    const { child, line, exit } = startChild(location.databasePath, 25);
    expect(await line).toBe("ready 25");
    child.kill("SIGKILL");
    await exit;
    const reopened = await openStore(location);
    expect(reopened.result.status).toBe("managed");
    expect((await reopened.repository.listCases()).map((c) => c.id)).toEqual(
      Array.from({ length: 25 }, (_v, i) => `VC-${3001 + i}`),
    );
    expect(value(reopened.connection, "PRAGMA integrity_check")).toBe("ok");
    expect((await reopened.repository.createConfirmedCase(validCase(sid()))).case.id).toBe("VC-3026");
    reopened.connection.close();
  }, 20_000);
});
