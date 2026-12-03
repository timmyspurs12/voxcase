import { describe, expect, it } from "vitest";
import { loadConfig, ConfigError, DASHBOARD_TOKEN_MIN_LENGTH, CASE_REVIEW_TOKEN_MIN_LENGTH } from "../src/config.js";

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

  it("leaves the dashboard API disabled when DASHBOARD_TOKEN is unset or blank", () => {
    expect(loadConfig(complete).dashboardToken).toBeNull();
    expect(loadConfig({ ...complete, DASHBOARD_TOKEN: "   " }).dashboardToken).toBeNull();
  });

  it("accepts a dashboard token of at least 32 printable characters", () => {
    const token = "a".repeat(31) + "Z";
    expect(loadConfig({ ...complete, DASHBOARD_TOKEN: token }).dashboardToken).toBe(token);
    expect(DASHBOARD_TOKEN_MIN_LENGTH).toBe(32);
  });

  it("rejects a short or malformed dashboard token without echoing it", () => {
    const short = "short-dashboard-token-value";
    let error: unknown;
    try {
      loadConfig({ ...complete, DASHBOARD_TOKEN: short });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as ConfigError).problems).toEqual(["DASHBOARD_TOKEN must be at least 32 characters"]);
    expect((error as Error).message).not.toContain(short);

    const spaced = "a token with spaces that is long enough to pass";
    expect(() => loadConfig({ ...complete, DASHBOARD_TOKEN: spaced })).toThrow(/printable ASCII characters without spaces/);
    expect(() => loadConfig({ ...complete, DASHBOARD_TOKEN: spaced })).not.toThrow(new RegExp(spaced));
    expect(() => loadConfig({ ...complete, DASHBOARD_TOKEN: `${"é".repeat(32)}` })).toThrow(/printable ASCII/);
  });

  it("has no setting that could disable signature validation", () => {
    const config = loadConfig({ ...complete, SKIP_SIGNATURE_VALIDATION: "true", TWILIO_VALIDATE: "false" });
    expect(JSON.stringify(Object.keys(config))).not.toMatch(/signature|validat/i);
  });

  describe("CASE_REVIEW_TOKEN", () => {
    const dashboard = "d".repeat(31) + "D";
    const review = "r".repeat(31) + "R";

    function problemsFor(env: Record<string, string>): string[] {
      try {
        loadConfig({ ...complete, ...env });
      } catch (caught) {
        expect(caught).toBeInstanceOf(ConfigError);
        const message = (caught as Error).message;
        for (const value of Object.values(env)) if (value.trim() !== "") expect(message).not.toContain(value.trim());
        return (caught as ConfigError).problems;
      }
      return [];
    }

    it("is off (null) when unset or blank, so status changes are not configured", () => {
      expect(loadConfig(complete).caseReviewToken).toBeNull();
      expect(loadConfig({ ...complete, DASHBOARD_TOKEN: dashboard }).caseReviewToken).toBeNull();
      expect(loadConfig({ ...complete, DASHBOARD_TOKEN: dashboard, CASE_REVIEW_TOKEN: "  \t " }).caseReviewToken).toBeNull();
      expect(loadConfig({ ...complete, CASE_REVIEW_TOKEN: "" }).caseReviewToken).toBeNull();
    });

    it("is accepted at 32 printable characters alongside a different DASHBOARD_TOKEN", () => {
      const config = loadConfig({ ...complete, DASHBOARD_TOKEN: dashboard, CASE_REVIEW_TOKEN: review });
      expect(config.caseReviewToken).toBe(review);
      expect(config.dashboardToken).toBe(dashboard);
      expect(CASE_REVIEW_TOKEN_MIN_LENGTH).toBe(32);
    });

    it("refuses 31 characters, spaces and non-ASCII without echoing the value", () => {
      expect(problemsFor({ DASHBOARD_TOKEN: dashboard, CASE_REVIEW_TOKEN: review.slice(1) })).toEqual(["CASE_REVIEW_TOKEN must be at least 32 characters"]);
      expect(problemsFor({ DASHBOARD_TOKEN: dashboard, CASE_REVIEW_TOKEN: `${review.slice(0, 16)} ${review.slice(16)}` })).toEqual([
        "CASE_REVIEW_TOKEN must contain only printable ASCII characters without spaces",
      ]);
      expect(problemsFor({ DASHBOARD_TOKEN: dashboard, CASE_REVIEW_TOKEN: "é".repeat(32) })).toEqual([
        "CASE_REVIEW_TOKEN must contain only printable ASCII characters without spaces",
      ]);
    });

    it("refuses a review token without DASHBOARD_TOKEN", () => {
      expect(problemsFor({ CASE_REVIEW_TOKEN: review })).toEqual(["CASE_REVIEW_TOKEN requires DASHBOARD_TOKEN to be set"]);
      expect(problemsFor({ DASHBOARD_TOKEN: "   ", CASE_REVIEW_TOKEN: review })).toEqual(["CASE_REVIEW_TOKEN requires DASHBOARD_TOKEN to be set"]);
    });

    it("refuses a review token equal to DASHBOARD_TOKEN, naming neither value", () => {
      expect(problemsFor({ DASHBOARD_TOKEN: dashboard, CASE_REVIEW_TOKEN: dashboard })).toEqual(["CASE_REVIEW_TOKEN must differ from DASHBOARD_TOKEN"]);
      // Surrounding whitespace is trimmed before comparing.
      expect(problemsFor({ DASHBOARD_TOKEN: dashboard, CASE_REVIEW_TOKEN: ` ${dashboard} ` })).toEqual(["CASE_REVIEW_TOKEN must differ from DASHBOARD_TOKEN"]);
    });

    it("reports both token problems together when both are malformed", () => {
      expect(problemsFor({ DASHBOARD_TOKEN: "short-dash-token", CASE_REVIEW_TOKEN: "short-review-token" })).toEqual([
        "DASHBOARD_TOKEN must be at least 32 characters",
        "CASE_REVIEW_TOKEN must be at least 32 characters",
      ]);
    });
  });
});
