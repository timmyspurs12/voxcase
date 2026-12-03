/**
 * A refused database is never opened for writing, so committed transactions
 * still in its -wal (after a crash) are neither checkpointed into the main
 * file nor deleted. Each fixture is a real interrupted process: a child
 * commits a change with automatic checkpointing off and is killed (SIGKILL;
 * TerminateProcess on Windows) without closing its connection.
 *
 * Two kinds of writer are covered: "normal" locking leaves a -wal and a -shm
 * (most SQLite programs); "exclusive" leaves only a -wal (a VoxCase server).
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runBackup } from "../src/cli/backup.js";
import { resolveDatabaseLocation, type DatabaseLocation } from "../src/storage/dbPath.js";
import { StorageStartupError } from "../src/storage/sqlite/errors.js";
import { openStore } from "../src/storage/sqlite/store.js";
import { fakeInstall, rawConnection, removeTempDirs, sha256, tempLocation, validCase } from "./sqliteHelpers.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const LOADER = pathToFileURL(path.join(here, "fixtures", "register-ts.mjs")).href;
const WAL_WRITER = path.join(here, "fixtures", "walWriterChild.ts");
const SERVER_LIKE = path.join(here, "fixtures", "sqliteChild.ts");

type Locking = "normal" | "exclusive";
const LOCKINGS: readonly Locking[] = ["normal", "exclusive"];

const children: ChildProcess[] = [];
afterEach(async () => {
  await Promise.all(children.splice(0).map(kill));
  removeTempDirs();
});

function kill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once("exit", () => resolve());
    child.kill("SIGKILL");
  });
}

/** Start a child and wait until it prints "ready" (or fails). */
async function startChild(args: string[]): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["--import", LOADER, ...args], {
    env: { ...process.env, NODE_OPTIONS: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  let output = "";
  await new Promise<void>((resolve, reject) => {
    child.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes("ready")) resolve();
    });
    child.stderr?.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.once("exit", (code) => reject(new Error(`child exited early (${code}): ${output}`)));
  });
  return child;
}

/**
 * A valid VoxCase v1 database (one case, closed normally), then a child that
 * commits `change` into the -wal and is killed with the connection open.
 */
async function interruptedWriter(location: DatabaseLocation, locking: Locking, change: "trigger" | "case"): Promise<void> {
  const store = await openStore(location);
  await store.repository.createConfirmedCase(validCase("CAbeforecrash"));
  store.connection.close();
  expect(fs.existsSync(`${location.databasePath}-wal`)).toBe(false);

  const child = await startChild([WAL_WRITER, location.databasePath, locking, change]);
  await kill(child);

  // The change is committed, but only in the -wal.
  expect(fs.statSync(`${location.databasePath}-wal`).size).toBeGreaterThan(0);
  expect(fs.existsSync(`${location.databasePath}-shm`)).toBe(locking === "normal");
}

interface Snapshot {
  readonly listing: readonly string[];
  readonly hashes: Readonly<Record<string, string>>;
}

/** Every file in the database folder (main file, -wal, -shm, anything else) with its SHA-256. */
function snapshot(directory: string): Snapshot {
  const listing = fs.readdirSync(directory).sort();
  const hashes: Record<string, string> = {};
  for (const name of listing) {
    const file = path.join(directory, name);
    if (fs.statSync(file).isFile()) hashes[name] = sha256(file);
  }
  return { listing, hashes };
}

async function problemOf(promise: Promise<unknown>): Promise<StorageStartupError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(StorageStartupError);
  return error as StorageStartupError;
}

/** The main file alone, without its -wal, is a valid database: the defect exists only in the WAL. */
async function expectMainFileAloneIsValid(databasePath: string): Promise<void> {
  const copy = tempLocation();
  fs.copyFileSync(databasePath, copy.databasePath);
  const store = await openStore(copy);
  expect((await store.repository.listCases()).map((c) => c.id)).toEqual(["VC-3001"]);
  store.connection.close();
}

describe("a refused database with committed transactions in its -wal", () => {
  for (const locking of LOCKINGS) {
    it(`startup refuses it and leaves the main file, -wal and -shm unchanged (${locking} writer)`, async () => {
      const location = tempLocation();
      await interruptedWriter(location, locking, "trigger");
      await expectMainFileAloneIsValid(location.databasePath);
      const before = snapshot(location.directory);

      const error = await problemOf(openStore(location));
      expect(error.problem).toBe("schema_mismatch");
      expect(snapshot(location.directory)).toEqual(before);

      // Still refused, still unchanged, on the next attempt.
      expect((await problemOf(openStore(location))).problem).toBe("schema_mismatch");
      expect(snapshot(location.directory)).toEqual(before);
    }, 30_000);

    it(`db:backup refuses it, writes nothing and leaves its files unchanged (${locking} writer)`, async () => {
      const install = fakeInstall();
      const location = resolveDatabaseLocation({}, install);
      await interruptedWriter(location, locking, "trigger");
      const before = snapshot(location.directory);

      const error = await problemOf(runBackup({ env: {}, layout: install }));
      expect(error.problem).toBe("schema_mismatch");
      expect(fs.existsSync(install.backupDirectory)).toBe(false);
      expect(snapshot(location.directory)).toEqual(before);
    }, 30_000);
  }
});

describe("a valid database with committed transactions in its -wal (control)", () => {
  for (const locking of LOCKINGS) {
    it(`startup opens it and keeps the committed case (${locking} writer)`, async () => {
      const location = tempLocation();
      await interruptedWriter(location, locking, "case");
      const hadShm = fs.existsSync(`${location.databasePath}-shm`);

      const store = await openStore(location);
      expect(store.result).toMatchObject({ status: "managed", appliedMigrations: [], backup: null });
      expect((await store.repository.listCases()).map((c) => c.id)).toEqual(["VC-3001", "VC-3002"]);
      expect((await store.repository.getCaseByCallSid("CAinwal1"))?.id).toBe("VC-3002");
      // Numbering continues after the case that was only in the WAL.
      expect((await store.repository.createConfirmedCase(validCase("CAafterrestart"))).case.id).toBe("VC-3003");
      // Preflight removed the empty -shm it needed; a -shm left by the writer is not its to remove.
      expect(fs.existsSync(`${location.databasePath}-shm`)).toBe(hadShm);
      store.connection.close();

      const reopened = await openStore(location);
      expect((await reopened.repository.listCases()).map((c) => c.id)).toEqual(["VC-3001", "VC-3002", "VC-3003"]);
      reopened.connection.close();
    }, 30_000);

    it(`db:backup copies the committed case (${locking} writer)`, async () => {
      const install = fakeInstall();
      const location = resolveDatabaseLocation({}, install);
      await interruptedWriter(location, locking, "case");

      const result = await runBackup({ env: {}, layout: install });
      const backup = rawConnection(path.join(install.backupDirectory, result.fileName), true);
      expect(backup.prepare("SELECT call_sid FROM cases ORDER BY case_number").all().map((row) => row.call_sid)).toEqual([
        "CAbeforecrash",
        "CAinwal1",
      ]);
      backup.close();
    }, 30_000);
  }
});

describe("preflight edge cases", () => {
  it("while another process holds the database: locked, and no file is left behind", async () => {
    const location = tempLocation();
    fs.mkdirSync(location.directory, { recursive: true });
    const server = await startChild([SERVER_LIKE, location.databasePath, "1"]);
    const before = fs.readdirSync(location.directory).sort();
    expect(before).toContain("voxcase.db-wal");
    expect(before).not.toContain("voxcase.db-shm");

    expect((await problemOf(openStore(location))).problem).toBe("locked");
    expect(fs.readdirSync(location.directory).sort()).toEqual(before);
    await kill(server);
  }, 30_000);

  it("an empty main file next to a -wal is refused before SQLite could delete the -wal", async () => {
    const location = tempLocation();
    fs.writeFileSync(location.databasePath, "");
    fs.writeFileSync(`${location.databasePath}-wal`, Buffer.alloc(4096, 1));
    const before = snapshot(location.directory);
    expect((await problemOf(openStore(location))).problem).toBe("recovery_needed");
    expect(snapshot(location.directory)).toEqual(before);
  });

  it("a rollback journal next to the database is refused, never rolled back", async () => {
    const location = tempLocation();
    const store = await openStore(location);
    await store.repository.createConfirmedCase(validCase("CAjournal"));
    store.connection.close();
    fs.writeFileSync(`${location.databasePath}-journal`, Buffer.alloc(512, 7));
    const before = snapshot(location.directory);
    expect((await problemOf(openStore(location))).problem).toBe("recovery_needed");
    expect(snapshot(location.directory)).toEqual(before);
  });
});
