/**
 * Process entry point. Telemetry is disabled by the first import, before the
 * SDK is loaded or initialised.
 *
 * M0 runs with the FakeConversationEngine (deterministic test phrasing, no AI)
 * and in-memory storage (lost on restart). It is a foundation for tests and
 * local development, not a service for real callers.
 */
import "./telemetry.js";
import { loadConfig, ConfigError } from "./config.js";
import { createAppLogger } from "./logger.js";
import { createVoxcaseApp } from "./app.js";
import { FakeConversationEngine } from "./engine/fake.js";
import { InMemoryRepository } from "./storage/memory.js";

const bootLogger = createAppLogger({ level: process.env.LOG_LEVEL || "info" });

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createAppLogger({ level: config.logLevel });
  const repository = new InMemoryRepository();
  const app = await createVoxcaseApp({
    config,
    logger,
    engine: new FakeConversationEngine(),
    cases: repository,
    outcomes: repository,
  });
  logger.warn(
    "M0 foundation: FakeConversationEngine (no AI) and in-memory storage (lost on restart). Not for real callers.",
  );
  await app.start();

  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      if (stopping) return;
      stopping = true;
      logger.info({ signal }, "Shutting down");
      // Hard limit in case an open call never closes (the SDK waits up to 30 s).
      setTimeout(() => process.exit(1), 35_000).unref();
      app.shutdown(signal).then(
        () => process.exit(0),
        (error: unknown) => {
          logger.error({ err: error }, "Shutdown failed");
          process.exit(1);
        },
      );
    });
  }
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    bootLogger.fatal({ problems: error.problems }, "Server configuration is incomplete");
  } else {
    bootLogger.fatal({ err: error }, "Server failed to start");
  }
  process.exitCode = 1;
});
