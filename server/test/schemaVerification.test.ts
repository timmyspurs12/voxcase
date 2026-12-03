/**
 * Startup refuses VoxCase databases whose schema no longer gives the storage
 * guarantees, even when the application id, schema version, column names and
 * STRICT flags all look right. Refusing never changes, repairs or deletes the
 * file. Also: integrity_check (not quick_check) catches index corruption.
 *
 * Malformed databases are built by running a modified copy of migration 1
 * through an ordinary SQLite connection, in temporary folders outside the
 * repository.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runBackup } from "../src/cli/backup.js";
import { resolveDatabaseLocation } from "../src/storage/dbPath.js";
import { StorageStartupError } from "../src/storage/sqlite/errors.js";
import { MIGRATIONS, VOXCASE_APPLICATION_ID } from "../src/storage/sqlite/migrations.js";
import { verifyInvariants, verifySchema } from "../src/storage/sqlite/schema.js";
import { openStore } from "../src/storage/sqlite/store.js";
import { fakeInstall, rawConnection, removeTempDirs, sha256, tempLocation, validCase } from "./sqliteHelpers.js";

afterEach(() => removeTempDirs());

const MIGRATION_1 = MIGRATIONS[0]?.sql ?? "";

const SAMPLE_CASE =
  "INSERT INTO cases (case_number, call_sid, confirmed_version, confirmed_at, category, state, area, description, confirmed_lines) " +
  "VALUES (?, ?, 1, '2026-12-02T09:30:00.000Z', 'No supply', 'Lagos', 'Ikeja', 'No power', " +
  "'[\"Type of problem: No supply\",\"State: Lagos\",\"Area: Ikeja\",\"What happened: No power\"]')";

/** Replace exactly one occurrence, so a transform can never silently do nothing. */
function replaceOnce(sql: string, from: string, to: string): string {
  const at = sql.indexOf(from);
  if (at < 0 || sql.indexOf(from, at + 1) >= 0) throw new Error(`transform did not match exactly once: ${from}`);
  return sql.slice(0, at) + to + sql.slice(at + from.length);
}

const BEFORE_PRAGMAS = "PRAGMA application_id";
const addObject = (ddl: string) => (sql: string) => replaceOnce(sql, BEFORE_PRAGMAS, `${ddl}\n${BEFORE_PRAGMAS}`);

interface Variant {
  readonly name: string;
  readonly transform: (sql: string) => string;
  /** Extra statements after the schema and sample row. */
  readonly after?: string;
  /** Whether the explicit invariants (second layer) catch it on their own. */
  readonly invariantCatches: boolean;
}

const VARIANTS: readonly Variant[] = [
  {
    name: "cases without AUTOINCREMENT",
    transform: (sql) =>
      replaceOnce(
        replaceOnce(sql, "INTEGER PRIMARY KEY AUTOINCREMENT CHECK", "INTEGER PRIMARY KEY CHECK"),
        "INSERT INTO sqlite_sequence (name, seq) VALUES ('cases', 3000);\n",
        "",
      ),
    invariantCatches: true,
  },
  {
    name: "cases without the case-number CHECK",
    transform: (sql) => replaceOnce(sql, "AUTOINCREMENT CHECK (case_number >= 3001)", "AUTOINCREMENT"),
    invariantCatches: true,
  },
  {
    name: "cases without the unique Call SID constraint",
    transform: (sql) => replaceOnce(sql, "TEXT    NOT NULL UNIQUE\n", "TEXT    NOT NULL\n"),
    invariantCatches: true,
  },
  {
    name: "cases without the composite unique key",
    transform: (sql) => replaceOnce(sql, ",\n  UNIQUE (case_number, call_sid)\n) STRICT;", "\n) STRICT;"),
    invariantCatches: true,
  },
  {
    name: "call_outcomes without the composite foreign key",
    transform: (sql) =>
      replaceOnce(sql, ",\n  FOREIGN KEY (case_number, call_sid) REFERENCES cases (case_number, call_sid)\n) STRICT;", "\n) STRICT;"),
    invariantCatches: true,
  },
  {
    name: "call_outcomes with a single-column foreign key",
    transform: (sql) =>
      replaceOnce(
        sql,
        "FOREIGN KEY (case_number, call_sid) REFERENCES cases (case_number, call_sid)",
        "FOREIGN KEY (case_number) REFERENCES cases (case_number)",
      ),
    invariantCatches: true,
  },
  {
    name: "call_outcomes without its primary key",
    transform: (sql) => replaceOnce(sql, "call_sid          TEXT    PRIMARY KEY\n", "call_sid          TEXT    NOT NULL UNIQUE\n"),
    invariantCatches: true,
  },
  {
    name: "call_outcomes without the Confirmed/case CHECK",
    transform: (sql) => replaceOnce(sql, "  CHECK ((outcome = 'Confirmed') = (case_number IS NOT NULL)),\n", ""),
    invariantCatches: true,
  },
  {
    name: "call_outcomes without the Failed/reason CHECK",
    transform: (sql) => replaceOnce(sql, "  CHECK ((outcome = 'Failed') = (failure_reason IS NOT NULL)),\n", ""),
    invariantCatches: true,
  },
  {
    name: "call_outcomes allowing an extra outcome value",
    transform: (sql) =>
      replaceOnce(sql, "outcome IN ('Confirmed', 'Declined', 'Abandoned', 'Failed')", "outcome IN ('Confirmed', 'Declined', 'Abandoned', 'Failed', 'Saved')"),
    invariantCatches: true,
  },
  {
    name: "call_outcomes without the last-active-state CHECK",
    transform: (sql) =>
      replaceOnce(
        sql,
        "TEXT    NOT NULL\n                    CHECK (last_active_state IN ('AwaitingConsent', 'Collecting', 'Reviewing', 'AwaitingConfirmation')),",
        "TEXT    NOT NULL,",
      ),
    invariantCatches: true,
  },
  {
    name: "tables that are not STRICT",
    transform: (sql) => replaceOnce(replaceOnce(sql, ") STRICT;\n\nINSERT", ");\n\nINSERT"), ") STRICT;\n\nPRAGMA", ");\n\nPRAGMA"),
    invariantCatches: true,
  },
  {
    name: "an unexpected table",
    transform: addObject("CREATE TABLE notes (body TEXT) STRICT;"),
    invariantCatches: false,
  },
  {
    name: "an unexpected view",
    transform: addObject("CREATE VIEW every_case AS SELECT * FROM cases;"),
    invariantCatches: false,
  },
  {
    name: "an unexpected trigger",
    transform: addObject("CREATE TRIGGER drop_failures AFTER INSERT ON call_outcomes BEGIN DELETE FROM call_outcomes WHERE outcome = 'Failed'; END;"),
    // Version 1 has no triggers, so the trigger inventory check catches it too.
    invariantCatches: true,
  },
  {
    name: "an unexpected index",
    transform: addObject("CREATE INDEX cases_by_state ON cases (state);"),
    invariantCatches: false,
  },
  {
    name: "a case-number sequence lowered below the highest case (numbers could be reused)",
    transform: (sql) => sql,
    after: "UPDATE sqlite_sequence SET seq = 3000 WHERE name = 'cases'",
    invariantCatches: true,
  },
];

/** Build a WAL-mode database from (possibly modified) migration-1 SQL, with one or more sample cases. */
function buildDatabase(file: string, sql: string, after?: string): void {
  const c = rawConnection(file);
  try {
    c.prepare("PRAGMA journal_mode = WAL").get();
    c.immediate(() => {
      c.exec(sql);
      const insert = c.prepare(SAMPLE_CASE);
      for (const n of [1, 2, 3]) insert.run(3000 + n, `CAsample${n}`);
      if (after) c.exec(after);
      return undefined;
    });
  } finally {
    c.close();
  }
}

function snapshotFolder(dir: string): { files: string[]; hash: string } {
  return { files: fs.readdirSync(dir).sort(), hash: sha256(path.join(dir, "voxcase.db")) };
}

describe("schema contract at startup", () => {
  it("migration 1 is byte-for-byte unchanged, so databases created by PR #5 keep matching", () => {
    expect(createHash("sha256").update(MIGRATION_1).digest("hex")).toBe("1af53be3efdbb8e2cdedafd75606a20b47cd22677dab76940baf657daf28a9ce");
  });

  it("accepts a correct version-1 database built the same way (control)", async () => {
    const location = tempLocation();
    buildDatabase(location.databasePath, MIGRATION_1);
    const store = await openStore(location);
    // A correct version-1 database is accepted and migrated to version 2 (with a verified backup first).
    expect(store.result).toMatchObject({ status: "managed", schemaVersion: 2, appliedMigrations: [2] });
    expect(store.result.backup?.schemaVersion).toBe(1);
    expect((await store.repository.createConfirmedCase(validCase("CAafter"))).case.id).toBe("VC-3004");
    store.connection.close();
  });

  for (const variant of VARIANTS) {
    it(`refuses ${variant.name}, leaving the file unchanged`, async () => {
      const location = tempLocation();
      buildDatabase(location.databasePath, variant.transform(MIGRATION_1), variant.after);

      // It still looks like a VoxCase v1 database on the surface. (A writable
      // connection that only reads: unlike a read-only one, it removes the
      // WAL side files when it closes, so the folder is left as built.)
      const surface = rawConnection(location.databasePath);
      expect(Object.values(surface.prepare("PRAGMA application_id").get() ?? {})[0]).toBe(VOXCASE_APPLICATION_ID);
      expect(Object.values(surface.prepare("PRAGMA user_version").get() ?? {})[0]).toBe(1);
      expect(surface.prepare("SELECT name FROM pragma_table_info('cases') ORDER BY cid").all().length).toBe(13);
      expect(surface.prepare("SELECT name FROM pragma_table_info('call_outcomes') ORDER BY cid").all().length).toBe(7);
      // The second layer on its own:
      if (variant.invariantCatches) expect(() => verifyInvariants(surface)).toThrow(StorageStartupError);
      else expect(() => verifyInvariants(surface)).not.toThrow();
      expect(() => verifySchema(surface, MIGRATIONS, 1)).toThrow(StorageStartupError);
      surface.close();

      const before = snapshotFolder(location.directory);
      const error = await openStore(location).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(StorageStartupError);
      expect((error as StorageStartupError).problem).toBe("schema_mismatch");
      expect(`${(error as Error).message} ${(error as StorageStartupError).detail}`).not.toContain(location.directory);

      // Not deleted, reset, repaired, migrated or backed up: byte-for-byte the same, no new files.
      expect(snapshotFolder(location.directory)).toEqual(before);
      // And refused again on the next attempt.
      await expect(openStore(location)).rejects.toBeInstanceOf(StorageStartupError);
      expect(snapshotFolder(location.directory)).toEqual(before);
    });
  }

  it("the backup command refuses a malformed database and writes nothing", async () => {
    const install = fakeInstall();
    const location = resolveDatabaseLocation({}, install);
    fs.mkdirSync(location.directory, { recursive: true });
    buildDatabase(location.databasePath, VARIANTS[0]?.transform(MIGRATION_1) ?? "");
    const hash = sha256(location.databasePath);
    const error = await runBackup({ env: {}, layout: install }).catch((e: unknown) => e);
    expect((error as StorageStartupError).problem).toBe("schema_mismatch");
    expect(fs.existsSync(install.backupDirectory)).toBe(false);
    expect(sha256(location.databasePath)).toBe(hash);
  });
});

describe("integrity verification", () => {
  it("integrity_check catches an index that no longer matches its table, which quick_check misses", async () => {
    const location = tempLocation();
    const sids = [1, 2, 3, 4, 5].map((n) => `CA${"i".repeat(31)}${n}`);
    const store = await openStore(location);
    for (const callSid of sids) await store.repository.createConfirmedCase(validCase(callSid));
    const root = Number(Object.values(store.connection.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'sqlite_autoindex_cases_1'").get() ?? {})[0]);
    const pageSize = Number(Object.values(store.connection.prepare("PRAGMA page_size").get() ?? {})[0]);
    store.connection.close();

    // Change the last Call SID inside the unique index only (sort order kept, page well-formed).
    const bytes = fs.readFileSync(location.databasePath);
    const page = bytes.subarray((root - 1) * pageSize, root * pageSize);
    const last = sids[4] ?? "";
    const at = page.indexOf(Buffer.from(last));
    expect(at).toBeGreaterThan(0);
    page[at + last.length - 1] = "9".charCodeAt(0);
    fs.writeFileSync(location.databasePath, bytes);

    const c = rawConnection(location.databasePath, true);
    expect(c.prepare("PRAGMA quick_check").all()).toEqual([{ quick_check: "ok" }]);
    expect(c.prepare("PRAGMA integrity_check").all()).not.toEqual([{ integrity_check: "ok" }]);
    c.close();

    const hash = sha256(location.databasePath);
    const error = (await openStore(location).catch((e: unknown) => e)) as StorageStartupError;
    expect(error).toBeInstanceOf(StorageStartupError);
    expect(error.problem).toBe("integrity_check_failed");
    expect(sha256(location.databasePath)).toBe(hash);
  });
});
