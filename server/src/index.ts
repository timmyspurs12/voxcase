/**
 * Process entry point. Telemetry is disabled by the first import, before the
 * SDK is loaded or initialised.
 *
 * M0 runs with the FakeConversationEngine (deterministic test phrasing, no AI)
 * and durable SQLite storage. It is a foundation for tests and local
 * development, not a service for real callers.
 *
 * Startup order: configuration, database path rules, data directory, open the
 * database (one exclusive connection, safety settings), identify the file,
 * integrity check and migrations (with a verified backup first when an existing
 * database is migrated), repository, app, listen. If any step fails, the
 * database is closed and the process exits non-zero; there is no fallback to
 * in-memory storage. On SIGINT/SIGTERM the graceful shutdown finishes first
 * and the database is closed once, afterwards.
 */
import "./telemetry.js";
import { loadConfig, ConfigError } from "./config.js";
import { createAppLogger } from "./logger.js";
import { createVoxcaseApp } from "./app.js";
import { FakeConversationEngine } from "./engine/fake.js";
import { DatabasePathError, resolveDatabaseLocation } from "./storage/dbPath.js";
import { StorageStartupError } from "./storage/sqlite/errors.js";
import { openStore } from "./storage/sqlite/store.js";
import type { SqliteConnection } from "./storage/sqlite/database.js";

const bootLogger = createAppLogger({ level: process.env.LOG_LEVEL || "info" });

let database: SqliteConnection | null = null;

/** Close the database once; later calls do nothing. */
function closeDatabase(): void {
  const connection = database;
  database = null;
  connection?.close();
}

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createAppLogger({ level: config.logLevel });

  const location = resolveDatabaseLocation();
  const store = await openStore(location);
  database = store.connection;
  logger.info(
    {
      database: location.isDefault ? "default location" : "VOXCASE_DB_PATH",
      schema_version: store.result.schemaVersion,
      migrations_applied: store.result.appliedMigrations,
      pre_migration_backup: store.result.backup?.fileName ?? null,
    },
    store.result.status === "fresh" ? "Database created" : "Database opened",
  );

  const app = await createVoxcaseApp({
    config,
    logger,
    engine: new FakeConversationEngine(),
    cases: store.repository,
    outcomes: store.repository,
  });
  logger.warn("M0 foundation: FakeConversationEngine (no AI). Not for real callers.");
  await app.start();

  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      if (stopping) return;
      stopping = true;
      logger.info({ signal }, "Shutting down");
      // Hard limit in case an open call never closes (the SDK waits up to 30 s).
      setTimeout(() => {
        closeDatabase();
        process.exit(1);
      }, 35_000).unref();
      app.shutdown(signal).then(
        () => {
          closeDatabase();
          logger.info("Database closed");
          process.exit(0);
        },
        (error: unknown) => {
          logger.error({ err: error }, "Shutdown failed");
          closeDatabase();
          process.exit(1);
        },
      );
    });
  }
}

main().catch((error: unknown) => {
  closeDatabase();
  if (error instanceof ConfigError) {
    bootLogger.fatal({ problems: error.problems }, "Server configuration is incomplete");
  } else if (error instanceof DatabasePathError) {
    bootLogger.fatal({ problem: error.message }, "Database location is not allowed");
  } else if (error instanceof StorageStartupError) {
    bootLogger.fatal({ problem: error.problem, detail: error.detail }, `Database could not be opened. ${error.message}`);
  } else {
    bootLogger.fatal({ err: error }, "Server failed to start");
  }
  process.exitCode = 1;
});
