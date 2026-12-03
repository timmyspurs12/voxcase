/**
 * Helpers for the SQLite tests. Every database lives in a fresh temporary
 * directory outside the repository, which is removed after the test.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import type { DatabaseLocation, InstallLayout } from "../src/storage/dbPath.js";
import { SqliteConnection } from "../src/storage/sqlite/database.js";
import { openStore, type OpenedStore, type OpenStoreOptions } from "../src/storage/sqlite/store.js";
import type { CallOutcome, NewConfirmedCase } from "../src/storage/types.js";
import { expectedConfirmedLines } from "../src/storage/validation.js";

const created: string[] = [];

export function makeTempDir(prefix = "voxcase-test-"): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  created.push(dir);
  return dir;
}

/** Remove every temporary directory made by makeTempDir (call from afterEach). */
export function removeTempDirs(): void {
  for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** A database location inside `dir`, with backups in `dir/backups`. */
export function tempLocation(dir = makeTempDir()): DatabaseLocation {
  return {
    databasePath: path.join(dir, "voxcase.db"),
    directory: dir,
    backupDirectory: path.join(dir, "backups"),
    isDefault: false,
  };
}

/**
 * A fake checkout: <root>/repo with package.json files, public/, src/, dist/
 * and server/{src,dist,package.json}. Returns its layout.
 */
export function fakeInstall(root = makeTempDir()): InstallLayout & { readonly root: string } {
  const repoRoot = path.join(root, "repo");
  const serverRoot = path.join(repoRoot, "server");
  for (const dir of ["public", "src", "dist", "docs", path.join("server", "src"), path.join("server", "dist")]) {
    fs.mkdirSync(path.join(repoRoot, dir), { recursive: true });
  }
  fs.writeFileSync(path.join(repoRoot, "package.json"), JSON.stringify({ name: "voxcase" }));
  fs.writeFileSync(path.join(serverRoot, "package.json"), JSON.stringify({ name: "voxcase-server" }));
  const dataDirectory = path.join(serverRoot, "data");
  return { root, repoRoot, serverRoot, dataDirectory, backupDirectory: path.join(dataDirectory, "backups") };
}

export async function openTempStore(location = tempLocation(), options: OpenStoreOptions = {}): Promise<OpenedStore & { location: DatabaseLocation }> {
  const store = await openStore(location, options);
  return { ...store, location };
}

/** A raw connection for inspecting a closed database in tests. */
export function rawConnection(file: string, readOnly = false): SqliteConnection {
  return SqliteConnection.open(file, { readOnly, exclusive: false });
}

export function sha256(file: string): string {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

type Fields = NewConfirmedCase["fields"];

export const ALL_FIELDS: Fields = Object.freeze({
  category: { value: "Disputed bill", provenance: "confirmed" },
  state: { value: "Lagos", provenance: "confirmed" },
  area: { value: "Lekki Phase 1", provenance: "confirmed" },
  discoAsReported: { value: "Eko", provenance: "confirmed" },
  description: { value: "My November bill is twice the usual amount; the meter reads “estimated”.", provenance: "confirmed" },
  relevantDates: { value: "Since 3 November", provenance: "confirmed" },
  previousComplaint: { value: "Called the customer line twice", provenance: "confirmed" },
  evidence: { value: "Photos of the bill", provenance: "confirmed" },
});

export const REQUIRED_ONLY: Fields = Object.freeze({
  category: { value: "No supply", provenance: "confirmed" },
  state: { value: "Ogun", provenance: "confirmed" },
  area: { value: "Abeokuta", provenance: "confirmed" },
  description: { value: "No power for four days", provenance: "confirmed" },
});

/** A complete, valid confirmed case whose readback lines match its fields. */
export function validCase(callSid: string, fields: Fields = REQUIRED_ONLY, confirmedVersion = 3): NewConfirmedCase {
  return {
    callSid,
    confirmedVersion,
    confirmedAt: "2026-12-02T09:30:00.000Z",
    fields,
    confirmedLines: expectedConfirmedLines(confirmedVersion, fields),
  };
}

export function outcomeFor(callSid: string, overrides: Partial<CallOutcome> = {}): CallOutcome {
  return {
    callSid,
    outcome: "Declined",
    lastActiveState: "AwaitingConsent",
    draftVersion: 0,
    caseId: null,
    failureReason: null,
    endedAt: "2026-12-02T09:31:00.000Z",
    ...overrides,
  };
}

let sidCounter = 0;
/** A Twilio-shaped Call SID unique within the test run. */
export function sid(): string {
  sidCounter += 1;
  return `CA${sidCounter.toString(16).padStart(32, "a")}`;
}
