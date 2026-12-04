import { describe, expect, it } from "vitest";
import { createAppLogger, sanitizeLogValue, scrubMessage, REDACTED, loggablePath } from "../src/logger.js";
import { createLogCapture } from "./helpers.js";

describe("log sanitising", () => {
  it("redacts speech, transcript and secret keys at any depth", () => {
    const out = sanitizeLogValue({
      conversationId: "CA1",
      message: '{"type":"prompt","voicePrompt":"my secret story"}',
      context: { voicePrompt: "my secret story", transcript: "x", authToken: "tok", nested: { text: "hello" } },
    });
    expect(out).toEqual({
      conversationId: "CA1",
      message: REDACTED,
      context: { voicePrompt: REDACTED, transcript: REDACTED, authToken: REDACTED, nested: { text: REDACTED } },
    });
  });

  it("masks phone numbers under address keys and in free text", () => {
    const out = sanitizeLogValue({ from: "+2348031234567", note: "call 08031234567 or +2348031234567" }) as Record<string, string>;
    expect(out.from).toBe("+2***4567");
    expect(out.note).not.toContain("8031234567");
  });

  it("removes quoted input from error messages (V8 JSON.parse errors quote the input)", () => {
    let parseError: Error | undefined;
    try {
      JSON.parse("{not json my private words");
    } catch (error) {
      parseError = error as Error;
    }
    const out = sanitizeLogValue({ err: parseError }) as { err: { message: string; type: string } };
    expect(out.err.type).toBe("SyntaxError");
    expect(out.err.message).not.toContain("private words");
    expect(scrubMessage('Bad value "my private words" here')).toBe("Bad value [REDACTED] here");
  });

  it("applies to every log call, including Error arguments and child loggers", () => {
    const logs = createLogCapture();
    const logger = createAppLogger({ level: "trace", destination: logs }).child({ component: "test" });
    logger.error(new Error('failed on "my private words"'), "oops");
    logger.info({ message: "my private words", from: "+2348031234567" }, "context");
    logger.debug("free text with +2348031234567");
    const text = logs.text();
    expect(text).not.toContain("my private words");
    expect(text).not.toContain("2348031234567");
    expect(logs.lines).toHaveLength(3);
  });
});

describe("dashboard API paths in logs", () => {
  it("keep a well-formed case reference and redact anything else in its place", () => {
    expect(loggablePath("/api/cases")).toBe("/api/cases");
    expect(loggablePath("/api/cases/VC-3001/status")).toBe("/api/cases/VC-3001/status");
    for (const segment of ["CA0123456789abcdef0123456789abcdef", "vc-3001", "VC-0001", "%2B2348012345678", "VC-3001x", "VC%2D3001", ""]) {
      expect(loggablePath(`/api/cases/${segment}/status`), segment).toBe("/api/cases/[redacted]/status");
    }
    expect(loggablePath("/health")).toBe("/health");
  });
});
