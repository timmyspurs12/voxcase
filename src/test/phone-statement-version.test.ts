/// <reference types="node" />
/**
 * PHONE_STATEMENT_VERSION must change exactly when the phone complaint
 * statement's content changes.
 *
 * The statement is built from the 16 server projections in
 * fixtures/phoneStatement.projections.json (kept identical to the server's
 * real projections by server/test/statementVersion.test.ts), and the plain
 * text of each is fingerprinted with SHA-256.
 *
 * - The output changed but the version did not: increase
 *   PHONE_STATEMENT_VERSION by one and regenerate the fingerprints.
 * - The version changed but the output did not: undo the version change.
 *
 * Regenerate (only together with a version change):
 *   UPDATE_PHONE_STATEMENT_FINGERPRINTS=1 npx vitest run src/test/phone-statement-version.test.ts
 *
 * The fingerprints cover content (the text), not styling. Dates are formatted
 * with the runtime's Intl data (en-GB, Africa/Lagos); the test runs in Node,
 * and browsers are assumed, not proven, to produce the same dates.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPhoneStatement, phoneStatementToText } from "../features/documents/phoneStatement";
import { PHONE_STATEMENT_VERSION } from "../features/documents/phoneStatementVersion";
import { parsePhoneCase } from "../api/phoneCases";

const DIR = resolve(process.cwd(), "src/test/fixtures");
const PROJECTIONS = resolve(DIR, "phoneStatement.projections.json");
const FINGERPRINTS = resolve(DIR, "phoneStatement.fingerprints.json");

interface FingerprintFile {
  statementVersion: number;
  fingerprints: Record<string, string>;
}

function currentFingerprints(): Record<string, string> {
  const projections = JSON.parse(readFileSync(PROJECTIONS, "utf8")) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [name, projection] of Object.entries(projections)) {
    // Through the dashboard's own validation, exactly as a loaded case.
    const record = parsePhoneCase(projection);
    if (!record) throw new Error(`Projection fixture ${name} is not a valid phone case.`);
    out[name] = createHash("sha256").update(phoneStatementToText(buildPhoneStatement(record)), "utf8").digest("hex");
  }
  return out;
}

describe("phone statement version", () => {
  const actual = currentFingerprints();
  if (process.env.UPDATE_PHONE_STATEMENT_FINGERPRINTS === "1") {
    const file: FingerprintFile = { statementVersion: PHONE_STATEMENT_VERSION, fingerprints: actual };
    writeFileSync(FINGERPRINTS, `${JSON.stringify(file, null, 2)}\n`);
  }
  const recorded = JSON.parse(readFileSync(FINGERPRINTS, "utf8")) as FingerprintFile;
  const changed = Object.keys(actual).filter((name) => recorded.fingerprints[name] !== actual[name]);

  it("covers all 16 combinations of the optional intake details, each producing a distinct statement", () => {
    expect(Object.keys(actual)).toHaveLength(16);
    expect(new Set(Object.values(actual)).size).toBe(16);
    expect(Object.keys(recorded.fingerprints).sort()).toEqual(Object.keys(actual).sort());
  });

  it("the statement text is unchanged for the recorded version (otherwise increase PHONE_STATEMENT_VERSION)", () => {
    if (recorded.statementVersion === PHONE_STATEMENT_VERSION) {
      expect(changed, "The statement output changed: increase PHONE_STATEMENT_VERSION by one, then regenerate the fingerprints.").toEqual([]);
    }
  });

  it("the version changes only together with the statement (and by exactly one)", () => {
    if (recorded.statementVersion !== PHONE_STATEMENT_VERSION) {
      expect(changed.length, "PHONE_STATEMENT_VERSION changed but the statement output did not: undo the version change.").toBeGreaterThan(0);
      expect(PHONE_STATEMENT_VERSION, "Increase the version by exactly one.").toBe(recorded.statementVersion + 1);
    }
    // Either way the fixture must be regenerated for the new version.
    expect(recorded.statementVersion, "Regenerate the fingerprints for the new version.").toBe(PHONE_STATEMENT_VERSION);
  });
});
