import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // Tests never need real credentials: they use fake Twilio values and sign
    // requests locally with the same fake auth token.
    env: { TAC_ANALYTICS_DISABLED: "true" },
    testTimeout: 15000,
  },
});
