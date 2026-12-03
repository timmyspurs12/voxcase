/**
 * End to end on SQLite: a LOCAL SIMULATION of a ConversationRelay call (not a
 * real Twilio call) stores a case that the dashboard API returns identically
 * before and after a restart; and the real entry point (src/index.ts) opens,
 * refuses and closes the database as documented.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CASES_API_PATH } from "../src/api/cases.js";
import { openStore } from "../src/storage/sqlite/store.js";
import { MIGRATIONS } from "../src/storage/sqlite/migrations.js";
import { DETAILS, eventually, FAKE, newCallSid, SimulatedRelay, startTestApp, type TestApp } from "./helpers.js";
import { makeTempDir, rawConnection, removeTempDirs, sha256, tempLocation } from "./sqliteHelpers.js";

const TOKEN = "dashboard-token-for-tests-only-0123456789";
const here = path.dirname(fileURLToPath(import.meta.url));
const POSIX = process.platform !== "win32";

let fetchSpy: ReturnType<typeof vi.spyOn>;
const running: TestApp[] = [];
const children: ChildProcess[] = [];
beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled in tests"));
});
afterEach(async () => {
  fetchSpy.mockRestore();
  for (const t of running.splice(0)) await t.close();
  // Wait for children to exit so Windows releases their file handles before cleanup.
  await Promise.all(
    children.splice(0).map((child) =>
      child.exitCode !== null || child.signalCode !== null
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            child.once("exit", () => resolve());
            child.kill("SIGKILL");
          }),
    ),
  );
  removeTempDirs();
});

async function dashboard(t: TestApp): Promise<{ status: number; body: string }> {
  const response = await t.app.server.fastify.inject({ method: "GET", url: CASES_API_PATH, headers: { authorization: `Bearer ${TOKEN}` } });
  return { status: response.statusCode, body: response.body };
}

describe("simulated intake on SQLite", () => {
  it("stores the confirmed case and outcome, and the dashboard is identical after a restart", async () => {
    const location = tempLocation();
    const first = await openStore(location);
    const t1 = await startTestApp({ dashboardToken: TOKEN, repo: first.repository });
    running.push(t1);

    const relay = new SimulatedRelay(t1.port);
    await relay.connect();
    const callSid = newCallSid();
    relay.setup(callSid);
    await relay.prompt("Yes");
    await relay.prompt(DETAILS.first);
    await relay.prompt(DETAILS.description);
    await relay.prompt(DETAILS.finished);
    expect(await relay.prompt("yes")).toContain("V C 3 0 0 1");
    relay.close();
    await eventually(async () => (await first.repository.getOutcome(callSid))?.outcome === "Confirmed");

    const declined = new SimulatedRelay(t1.port);
    await declined.connect();
    const declinedSid = newCallSid();
    declined.setup(declinedSid);
    await declined.prompt("No");
    declined.close();
    await eventually(async () => (await first.repository.getOutcome(declinedSid))?.outcome === "Declined");

    const before = await dashboard(t1);
    expect(before.status).toBe(200);
    const parsed = JSON.parse(before.body) as { cases: Array<Record<string, unknown>> };
    expect(parsed.cases.map((c) => c.id)).toEqual(["VC-3001"]);
    expect(parsed.cases[0]).toMatchObject({ origin: "phone", category: "Disputed bill", state: "Lagos", location: "Lekki", verifiedFacts: [] });
    expect(before.body).not.toContain(callSid);
    expect(before.body).not.toMatch(/callSid|call_sid|confirmedVersion|case_number|"fields"|outcome|failureReason/);

    // What is on disk: the confirmed fields and readback only.
    const stored = await first.repository.getCaseByCallSid(callSid);
    expect(stored?.confirmedLines).toEqual(["Type of problem: Disputed bill", "State: Lagos", "Area: Lekki", "What happened: my November bill is twice the usual amount"]);

    await t1.close();
    running.splice(running.indexOf(t1), 1);
    first.connection.close();
    const fileText = fs.readFileSync(location.databasePath).toString("latin1");
    expect(fileText).not.toContain(FAKE.callerNumber);
    expect(fileText).not.toContain("that's all");

    const second = await openStore(location);
    const t2 = await startTestApp({ dashboardToken: TOKEN, repo: second.repository });
    running.push(t2);
    const after = await dashboard(t2);
    expect(after).toEqual(before);
    expect(JSON.parse(after.body)).toStrictEqual(JSON.parse(before.body));
    expect(await second.repository.getOutcome(callSid)).toMatchObject({ outcome: "Confirmed", caseId: "VC-3001" });
    await t2.close();
    running.splice(running.indexOf(t2), 1);
    second.connection.close();
  });
});

const SERVER_ENV = {
  TWILIO_ACCOUNT_SID: FAKE.accountSid,
  TWILIO_AUTH_TOKEN: FAKE.authToken,
  TWILIO_API_KEY: FAKE.apiKey,
  TWILIO_API_SECRET: FAKE.apiSecret,
  TWILIO_PHONE_NUMBER: FAKE.phoneNumber,
  TWILIO_VOICE_PUBLIC_DOMAIN: FAKE.domain,
  HOST: "127.0.0.1",
  PORT: "0",
  LOG_LEVEL: "info",
  TAC_ANALYTICS_DISABLED: "1",
};

function startServer(dbPath: string): { child: ChildProcess; output: () => string; exit: Promise<number | null> } {
  const child = spawn(
    process.execPath,
    ["--import", pathToFileURL(path.join(here, "fixtures", "register-ts.mjs")).href, path.join(here, "..", "src", "index.ts")],
    { env: { ...process.env, NODE_OPTIONS: "", DASHBOARD_TOKEN: "", ...SERVER_ENV, VOXCASE_DB_PATH: dbPath }, stdio: ["ignore", "pipe", "pipe"] },
  );
  children.push(child);
  let out = "";
  child.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => (out += chunk.toString()));
  const exit = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
  return { child, output: () => out, exit };
}

describe("server entry point with SQLite", () => {
  it("creates the database, starts, and refuses a second server on the same file", async () => {
    const dbPath = path.join(makeTempDir(), "voxcase.db");
    const server = startServer(dbPath);
    await eventually(() => server.output().includes("TAC Server started"), 15_000);
    expect(server.output()).toContain('"msg":"Database created"');
    expect(server.output()).not.toContain(dbPath);

    const second = startServer(dbPath);
    expect(await second.exit).toBe(1);
    expect(second.output()).toContain('"problem":"locked"');
    expect(second.output()).not.toContain(dbPath);
    expect(second.output()).not.toContain("TAC Server started");

    server.child.kill("SIGKILL");
    await server.exit;
  }, 40_000);

  it.skipIf(!POSIX)("on SIGTERM finishes the graceful shutdown, then closes the database once", async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, "voxcase.db");
    const server = startServer(dbPath);
    await eventually(() => server.output().includes("TAC Server started"), 15_000);
    server.child.kill("SIGTERM");
    expect(await server.exit).toBe(0);
    const lines = server.output().split("\n");
    const stopped = lines.findIndex((l) => l.includes("TAC Server stopped"));
    const closed = lines.findIndex((l) => l.includes('"msg":"Database closed"'));
    expect(stopped).toBeGreaterThanOrEqual(0);
    expect(closed).toBeGreaterThan(stopped);
    expect(lines.filter((l) => l.includes('"msg":"Database closed"'))).toHaveLength(1);
    expect(fs.existsSync(`${dbPath}-wal`)).toBe(false);
    const reopened = await openStore(tempLocation(dir));
    expect(reopened.result.status).toBe("managed");
    reopened.connection.close();
  }, 40_000);

  it("exits non-zero without listening when the file is not a VoxCase database, and leaves it unchanged", async () => {
    const dbPath = path.join(makeTempDir(), "someone-elses.db");
    const other = rawConnection(dbPath);
    other.exec("CREATE TABLE notes (body TEXT)");
    other.close();
    const hash = sha256(dbPath);
    const server = startServer(dbPath);
    expect(await server.exit).toBe(1);
    expect(server.output()).toContain('"problem":"foreign_database"');
    expect(server.output()).not.toContain("someone-elses");
    expect(server.output()).not.toContain("TAC Server started");
    expect(sha256(dbPath)).toBe(hash);
  }, 30_000);

  it("exits non-zero without listening for a VoxCase v1 database missing a schema guarantee, and leaves it unchanged", async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, "voxcase.db");
    // Same application id, user_version, columns and STRICT tables, but no AUTOINCREMENT.
    const sql = (MIGRATIONS[0]?.sql ?? "")
      .replace("INTEGER PRIMARY KEY AUTOINCREMENT CHECK", "INTEGER PRIMARY KEY CHECK")
      .replace("INSERT INTO sqlite_sequence (name, seq) VALUES ('cases', 3000);\n", "");
    expect(sql).not.toContain("AUTOINCREMENT");
    const malformed = rawConnection(dbPath);
    malformed.exec(sql);
    malformed.close();
    const hash = sha256(dbPath);
    const files = fs.readdirSync(dir).sort();
    const server = startServer(dbPath);
    expect(await server.exit).toBe(1);
    expect(server.output()).toContain('"problem":"schema_mismatch"');
    expect(server.output()).not.toContain(dir);
    expect(server.output()).not.toContain("TAC Server started");
    expect(sha256(dbPath)).toBe(hash);
    expect(fs.readdirSync(dir).sort()).toEqual(files);
  }, 30_000);

  it("exits non-zero for a database path inside the repository outside server/data/", async () => {
    const server = startServer(path.join(here, "..", "..", "public", "voxcase.db"));
    expect(await server.exit).toBe(1);
    expect(server.output()).toContain("Database location is not allowed");
    expect(fs.existsSync(path.join(here, "..", "..", "public", "voxcase.db"))).toBe(false);
  }, 30_000);
});
