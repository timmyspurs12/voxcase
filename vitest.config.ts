import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      projects: [
        {
          extends: true,
          test: {
            name: "app",
            environment: "jsdom",
            setupFiles: ["./src/test/setup.ts"],
            css: false,
            include: ["src/**/*.test.{ts,tsx}"],
          },
        },
        {
          // Starts real Vite development servers and sends HTTP requests to
          // them, so it runs in Node without the browser test setup.
          extends: true,
          test: {
            name: "dev-server",
            environment: "node",
            include: ["vite.security.test.ts"],
            testTimeout: 30_000,
            hookTimeout: 60_000,
          },
        },
      ],
    },
  }),
);
