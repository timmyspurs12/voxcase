/**
 * Child process for the SQLite tests (run with register-ts.mjs).
 *   node --import ./register-ts.mjs sqliteChild.ts <database file> <cases to write>
 * Opens the database like the server does, commits the requested number of
 * cases, prints "ready <count>" and then waits until it is killed.
 * On a startup error it prints "error <problem>" and exits 1.
 */
import path from "node:path";
import { openStore } from "../../src/storage/sqlite/store.js";
import { StorageStartupError } from "../../src/storage/sqlite/errors.js";
import { expectedConfirmedLines } from "../../src/storage/validation.js";

const [file, countText] = process.argv.slice(2);
if (!file) throw new Error("database file required");
const fields = {
  category: { value: "No supply", provenance: "confirmed" },
  state: { value: "Lagos", provenance: "confirmed" },
  area: { value: "Ikeja", provenance: "confirmed" },
  description: { value: "No power since Monday", provenance: "confirmed" },
} as const;

try {
  const store = await openStore({
    databasePath: file,
    directory: path.dirname(file),
    backupDirectory: path.join(path.dirname(file), "backups"),
    isDefault: false,
  });
  const count = Number(countText ?? "0");
  for (let i = 0; i < count; i += 1) {
    await store.repository.createConfirmedCase({
      callSid: `CAchild${process.pid}x${i}`,
      confirmedVersion: 2,
      confirmedAt: new Date(Date.UTC(2026, 11, 2, 9, 0, i)).toISOString(),
      fields,
      confirmedLines: expectedConfirmedLines(2, fields),
    });
  }
  process.stdout.write(`ready ${count}\n`);
  setInterval(() => undefined, 60_000);
} catch (error) {
  process.stdout.write(`error ${error instanceof StorageStartupError ? error.problem : "unexpected"}\n`);
  process.exitCode = 1;
}
