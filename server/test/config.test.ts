import { describe, expect, it } from "vitest";
import { loadConfig, ConfigError } from "../src/config.js";

const complete = {
  TWILIO_ACCOUNT_SID: "AC-fake",
  TWILIO_AUTH_TOKEN: "super-secret-token-value",
  TWILIO_API_KEY: "SK-fake",
  TWILIO_API_SECRET: "fake-secret",
  TWILIO_PHONE_NUMBER: "+15005550006",
  TWILIO_VOICE_PUBLIC_DOMAIN: "voxcase.example.test",
};

describe("loadConfig", () => {
  it("loads a complete configuration with safe defaults", () => {
    const config = loadConfig(complete);
    expect(config).toMatchObject({ host: "0.0.0.0", port: 8000, logLevel: "info" });
    expect(config.twilio.voicePublicDomain).toBe("voxcase.example.test");
  });

  it("names missing variables without echoing any values", () => {
    const { TWILIO_PHONE_NUMBER: _omit, ...rest } = complete;
    let error: unknown;
    try {
      loadConfig({ ...rest, TWILIO_ACCOUNT_SID: "" });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as ConfigError).problems).toEqual(["TWILIO_ACCOUNT_SID is not set", "TWILIO_PHONE_NUMBER is not set"]);
    expect((error as Error).message).not.toContain("super-secret-token-value");
  });

  it("rejects a public domain with a scheme and invalid ports", () => {
    expect(() => loadConfig({ ...complete, TWILIO_VOICE_PUBLIC_DOMAIN: "https://x.test" })).toThrow(/without a scheme/);
    expect(() => loadConfig({ ...complete, PORT: "abc" })).toThrow(/PORT/);
  });

  it("has no setting that could disable signature validation", () => {
    const config = loadConfig({ ...complete, SKIP_SIGNATURE_VALIDATION: "true", TWILIO_VALIDATE: "false" });
    expect(JSON.stringify(Object.keys(config))).not.toMatch(/signature|validat/i);
  });
});
