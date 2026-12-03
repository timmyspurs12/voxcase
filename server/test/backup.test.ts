/**
 * npm run db:backup: verified backups, restore, and refusal while the server
 * holds the database. Uses a fake checkout in a temporary directory, so no
 * backup is ever written into this repository.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { describeFailure, runBackup } from "../src/cli/backup.js";
import { resolveDatabaseLocation } from "../src/storage/dbPath.js";
import { StorageStartupError } from "../src/storage/sqlite/errors.js";
import { VOXCASE_APPLICATION_ID } from "../src/storage/sqlite/migrations.js";
import { openStore } from "../src/storage/sqlite/store.js";
import { ALL_FIELDS, fakeInstall, makeTempDir, outcomeFor, rawConnection, removeTempDirs, sha256, sid, validCase } from "./sqliteHelpers.js";

afterEach(() => removeTempDirs());

const here = path.dirname(fileURLToPath(import.meta.url));
const NOW = () => new Date("2026-12-02T09:30:00.123Z");

function value(file: string, sql: string): unknown {
  const c = rawConnection(file, true);
  try {
    const row = c.prepare(sql).get();
    return row ? Object.values(row)[0] : undefined;
  } finally {
    c.close();
  }
}

async function seededInstall(cases = 3) {
  const install = fakeInstall();
  const location = resolveDatabaseLocation({}, install);
  const store = await openStore(location);
  const created = [];
  for (let i = 0; i < cases; i += 1) created.push((await store.repository.createConfirmedCase(validCase(sid(), ALL_FIELDS))).case);
  const first = created[0];
  if (first) {
    await store.repository.recordOutcome(
      outcomeFor(first.callSid, { outcome: "Confirmed", lastActiveState: "AwaitingConfirmation", draftVersion: 3, caseId: first.id }),
    );
  }
  store.connection.close();
  return { install, location, created };
}

describe("db:backup", () => {
  it("writes a verified, self-contained backup with a timestamped name", async () => {
    const { install, location, created } = await seededInstall();
    const before = sha256(location.databasePath);
    const result = await runBackup({ env: {}, layout: install, now: NOW });
    expect(result).toMatchObject({ fileName: "voxcase-20261202T093000123Z.db", schemaVersion: 1 });
    expect(result.pages).toBeGreaterThan(0);
    expect(fs.readdirSync(install.backupDirectory)).toEqual(["voxcase-20261202T093000123Z.db"]);

    const file = path.join(install.backupDirectory, result.fileName);
    expect(fs.statSync(file).size).toBe(result.bytes);
    expect(value(file, "PRAGMA integrity_check")).toBe("ok");
    expect(value(file, "PRAGMA application_id")).toBe(VOXCASE_APPLICATION_ID);
    expect(value(file, "PRAGMA user_version")).toBe(1);
    expect(value(file, "PRAGMA journal_mode")).toBe("delete");
    expect(value(file, "SELECT count(*) FROM cases")).toBe(created.length);
    // Reading the backup read-only leaves no side files behind.
    expect(fs.readdirSync(install.backupDirectory)).toEqual(["voxcase-20261202T093000123Z.db"]);
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    // The source database content is unchanged.
    expect(sha256(location.databasePath)).toBe(before);
  });

  it("never overwrites: a second backup in the same millisecond gets its own name, and both are kept", async () => {
    const { install } = await seededInstall(1);
    const a = await runBackup({ env: {}, layout: install, now: NOW });
    const b = await runBackup({ env: {}, layout: install, now: NOW });
    expect([a.fileName, b.fileName]).toEqual(["voxcase-20261202T093000123Z.db", "voxcase-20261202T093000123Z-1.db"]);
    expect(fs.readdirSync(install.backupDirectory).sort()).toEqual([a.fileName, b.fileName].sort());
  });

  it("a backup restores to an identical, working database", async () => {
    const { install, location, created } = await seededInstall();
    const { fileName } = await runBackup({ env: {}, layout: install, now: NOW });
    const original = await openStore(location);
    const expectedCases = await original.repository.listCases();
    const expectedOutcome = await original.repository.getOutcome(created[0]?.callSid ?? "");
    await original.repository.createConfirmedCase(validCase(sid())); // a change made after the backup
    original.connection.close();

    // Restore (server stopped): replace the database file with the backup.
    fs.copyFileSync(path.join(install.backupDirectory, fileName), location.databasePath);
    const restored = await openStore(location);
    expect(restored.result).toMatchObject({ status: "managed", appliedMigrations: [] });
    expect(await restored.repository.listCases()).toEqual(expectedCases);
    expect(await restored.repository.getOutcome(created[0]?.callSid ?? "")).toEqual(expectedOutcome);
    expect(restored.connection.settings().journalMode).toBe("wal");
    expect((await restored.repository.createConfirmedCase(validCase(sid()))).case.id).toBe(`VC-${3001 + created.length}`);
    restored.connection.close();
  });

  it("refuses while the server holds the database, and writes nothing", async () => {
    const { install, location } = await seededInstall();
    const server = await openStore(location);
    const error = await runBackup({ env: {}, layout: install, now: NOW }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorageStartupError);
    expect((error as StorageStartupError).problem).toBe("locked");
    expect(fs.existsSync(install.backupDirectory)).toBe(false);
    // The server keeps working.
    expect((await server.repository.createConfirmedCase(validCase(sid()))).created).toBe(true);
    server.connection.close();
  });

  it("a backup that fails verification is not reported as success and is not kept", async () => {
    const { install } = await seededInstall();
    const corrupt = (partial: string): void => {
      const fd = fs.openSync(partial, "r+");
      fs.writeSync(fd, Buffer.from("definitely not sqlite"), 0, 21, 0);
      fs.closeSync(fd);
    };
    const error = await runBackup({ env: {}, layout: install, now: NOW, afterCopy: corrupt }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorageStartupError);
    expect((error as StorageStartupError).problem).toBe("backup_failed");
    expect(fs.readdirSync(install.backupDirectory)).toEqual([]);
  });

  it("refuses when there is no database, without creating one", async () => {
    const install = fakeInstall();
    const error = await runBackup({ env: {}, layout: install }).catch((e: unknown) => e);
    expect((error as StorageStartupError).problem).toBe("no_database");
    expect(fs.existsSync(path.join(install.dataDirectory, "voxcase.db"))).toBe(false);
  });

  it("refuses a database that fails its integrity check", async () => {
    const { install, location } = await seededInstall(120);
    const c = rawConnection(location.databasePath, true);
    const root = Number(Object.values(c.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'cases'").get() ?? {})[0]);
    const pageSize = Number(Object.values(c.prepare("PRAGMA page_size").get() ?? {})[0]);
    c.close();
    const fd = fs.openSync(location.databasePath, "r+");
    fs.writeSync(fd, Buffer.alloc(64, 0xa5), 0, 64, (root - 1) * pageSize + 12);
    fs.closeSync(fd);
    const error = await runBackup({ env: {}, layout: install }).catch((e: unknown) => e);
    expect((error as StorageStartupError).problem).toBe("integrity_check_failed");
    expect(fs.existsSync(install.backupDirectory)).toBe(false);
  });

  it("failure descriptions contain no paths", () => {
    expect(describeFailure(new StorageStartupError("locked"))).toMatch(/in use by another process/);
    expect(describeFailure(new Error("/secret/path/voxcase.db"))).not.toContain("secret");
  });

  it("the command reports failures on stderr with exit code 1 and no path", () => {
    const missing = path.join(makeTempDir(), "nothing-here", "missing.db");
    const run = (dbPath: string) =>
      spawnSync(process.execPath, ["--import", pathToFileURL(path.join(here, "fixtures", "register-ts.mjs")).href, path.join(here, "..", "src", "cli", "backup.ts")], {
        env: { ...process.env, NODE_OPTIONS: "", VOXCASE_DB_PATH: dbPath },
        encoding: "utf8",
        timeout: 15_000,
      });
    const absent = run(missing);
    expect(absent.status).toBe(1);
    expect(absent.stdout).toBe("");
    expect(absent.stderr).toContain("Backup not created. No VoxCase database exists");
    expect(absent.stderr).not.toContain("nothing-here");
    expect(fs.existsSync(missing)).toBe(false);

    const relative = run("relative.db");
    expect(relative.status).toBe(1);
    expect(relative.stderr).toContain("must be an absolute path");
  });

  it("package.json exposes the command as npm run db:backup", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(here, "..", "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(manifest.scripts["db:backup"]).toContain("cli/backup.js");
  });
});
