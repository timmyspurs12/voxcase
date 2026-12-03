/**
 * Child process for the retained-WAL tests (run with register-ts.mjs).
 *   node --import ./register-ts.mjs walWriterChild.ts <database file> <normal|exclusive> <trigger|case>
 *
 * Opens an existing VoxCase database for writing, turns automatic
 * checkpointing off, commits one change so that it exists only in the -wal,
 * prints "ready" and waits to be killed without closing the connection, as
 * after a crash or power cut:
 * - "trigger": an unexpected trigger (a schema change VoxCase must refuse);
 * - "case": one more valid case (data VoxCase must keep).
 * "normal" locking leaves a -wal and a -shm (like most SQLite programs);
 * "exclusive" leaves only a -wal (like a VoxCase server, which keeps the WAL
 * index in memory).
 */
import { SqliteConnection } from "../../src/storage/sqlite/database.js";

const [file, locking, change] = process.argv.slice(2);
if (!file || (locking !== "normal" && locking !== "exclusive") || (change !== "trigger" && change !== "case")) {
  throw new Error("usage: walWriterChild.ts <file> <normal|exclusive> <trigger|case>");
}

const connection = SqliteConnection.open(file, { exclusive: locking === "exclusive" });
connection.enableWal();
connection.exec("PRAGMA wal_autocheckpoint = 0");
if (change === "trigger") {
  connection.exec("CREATE TRIGGER keep_quiet AFTER INSERT ON call_outcomes BEGIN SELECT 1; END");
} else {
  connection.immediate(() =>
    connection
      .prepare(
        "INSERT INTO cases (call_sid, confirmed_version, confirmed_at, category, state, area, description, confirmed_lines) " +
          "VALUES (?, 1, '2026-12-02T09:30:00.000Z', 'No supply', 'Lagos', 'Ikeja', 'No power', ?)",
      )
      .run("CAinwal1", JSON.stringify(["Type of problem: No supply", "State: Lagos", "Area: Ikeja", "What happened: No power"])),
  );
}
process.stdout.write("ready\n");
setInterval(() => undefined, 60_000);
