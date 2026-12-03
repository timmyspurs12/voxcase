/**
 * Statement version parity between the server and the dashboard.
 *
 * - The server accepts reviews for exactly the statement version the
 *   dashboard renders: both read the same import-free constant.
 * - The projection fixtures that the dashboard's fingerprint test feeds into
 *   the statement generator (src/test/fixtures/phoneStatement.projections.json)
 *   are exactly what this server projects for the 16 combinations of the four
 *   optional intake details. If the projection changes, this test fails, so
 *   the fingerprint test can never pass on stale input.
 *
 * To regenerate the projection fixture after an intended projection change:
 *   UPDATE_PHONE_STATEMENT_FIXTURES=1 npx vitest run test/statementVersion.test.ts
 * then run the dashboard's src/test/phone-statement-version.test.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { InMemoryRepository } from "../src/storage/memory.js";
import { toPhoneCaseProjection } from "../src/intake/caseRecord.js";
import { PHONE_STATEMENT_VERSION } from "../src/review/transitions.js";
import { PHONE_STATEMENT_VERSION as FRONTEND_VERSION } from "../../src/features/documents/phoneStatementVersion.js";
import type { NewConfirmedCase } from "../src/storage/types.js";
import { ALL_FIELDS, validCase } from "./sqliteHelpers.js";

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src/test/fixtures");
const PROJECTIONS = path.join(FIXTURES, "phoneStatement.projections.json");
const FINGERPRINTS = path.join(FIXTURES, "phoneStatement.fingerprints.json");

const OPTIONAL = ["discoAsReported", "relevantDates", "previousComplaint", "evidence"] as const;

/** The 16 combinations, named by the optional details present ("none" for required only). */
export function combinations(): Array<{ name: string; fields: NewConfirmedCase["fields"] }> {
  const out: Array<{ name: string; fields: NewConfirmedCase["fields"] }> = [];
  for (let mask = 0; mask < 16; mask += 1) {
    const present = OPTIONAL.filter((_, i) => (mask & (1 << i)) !== 0);
    const fields: Record<string, unknown> = {
      category: ALL_FIELDS.category,
      state: ALL_FIELDS.state,
      area: ALL_FIELDS.area,
      description: ALL_FIELDS.description,
    };
    for (const key of present) fields[key] = ALL_FIELDS[key];
    out.push({ name: present.length === 0 ? "none" : present.join("+"), fields: fields as NewConfirmedCase["fields"] });
  }
  return out;
}

async function projections(): Promise<Record<string, unknown>> {
  const repo = new InMemoryRepository();
  const out: Record<string, unknown> = {};
  for (const [index, { name, fields }] of combinations().entries()) {
    const { case: stored } = await repo.createConfirmedCase(validCase(`CA${String(index).padStart(32, "0")}`, fields));
    out[name] = toPhoneCaseProjection(stored);
  }
  return out;
}

describe("statement version parity", () => {
  it("the server supports exactly the version the dashboard renders, and the fingerprint fixture records it", () => {
    expect(PHONE_STATEMENT_VERSION).toBe(FRONTEND_VERSION);
    expect(Number.isSafeInteger(PHONE_STATEMENT_VERSION) && PHONE_STATEMENT_VERSION >= 1).toBe(true);
    const fingerprints = JSON.parse(fs.readFileSync(FINGERPRINTS, "utf8")) as { statementVersion: number };
    expect(fingerprints.statementVersion).toBe(PHONE_STATEMENT_VERSION);
  });

  it("the version constant file stays import-free", () => {
    const source = fs.readFileSync(path.resolve(FIXTURES, "../../features/documents/phoneStatementVersion.ts"), "utf8");
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\brequire\(/);
  });

  it("the projection fixtures are exactly this server's projections for all 16 combinations", async () => {
    const actual = await projections();
    expect(Object.keys(actual)).toHaveLength(16);
    if (process.env.UPDATE_PHONE_STATEMENT_FIXTURES === "1") {
      fs.writeFileSync(PROJECTIONS, `${JSON.stringify(actual, null, 2)}\n`);
    }
    const fixture = JSON.parse(fs.readFileSync(PROJECTIONS, "utf8")) as unknown;
    expect(fixture).toEqual(actual);
  });
});
