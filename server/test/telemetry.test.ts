import { describe, expect, it, vi } from "vitest";

describe("telemetry", () => {
  it("is forced off before the SDK initialises, even if the environment tries to enable it", async () => {
    process.env.TAC_ANALYTICS_DISABLED = "false";
    vi.resetModules();
    const { assertTelemetryDisabled } = await import("../src/telemetry.js");
    expect(process.env.TAC_ANALYTICS_DISABLED).toBe("true");
    expect(() => assertTelemetryDisabled()).not.toThrow();
  });

  it("app.ts imports the telemetry module before the SDK", async () => {
    const { readFile } = await import("node:fs/promises");
    for (const file of ["../src/app.ts", "../src/index.ts"]) {
      const source = await readFile(new URL(file, import.meta.url), "utf8");
      const imports = [...source.matchAll(/^import .*$/gm)].map((m) => m[0]);
      expect(imports[0], file).toBe('import "./telemetry.js";');
    }
  });
});
