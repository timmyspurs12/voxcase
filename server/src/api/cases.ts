/**
 * Read-only dashboard API: GET /api/cases.
 *
 * - Registered only when DASHBOARD_TOKEN is configured (see config.ts). Without
 *   it the route does not exist and requests get Fastify's 404.
 * - Every request needs `Authorization: Bearer <DASHBOARD_TOKEN>`. The token is
 *   never accepted from a URL, query string or cookie; requests carrying a query
 *   string are rejected before authentication, so no client can get into the
 *   habit of putting it there.
 * - Tokens are compared in constant time (SHA-256 digests of equal length,
 *   crypto.timingSafeEqual), so response timing does not reveal how much of a
 *   guess was right.
 * - The response contains only toPhoneCaseProjection() output: no Call SID,
 *   draft version, raw field records or call outcomes.
 * - Responses are never cached and carry no CORS headers: the dashboard reaches
 *   the API through a same-origin proxy.
 * - Nothing here logs the token, the Authorization header or case content.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { TACServer } from "twilio-agent-connect";
import type { Logger } from "../logger.js";
import type { CaseRepository } from "../storage/types.js";
import { toPhoneCaseProjection, type PhoneCaseProjection } from "../intake/caseRecord.js";

/** The SDK's Fastify instance (fastify is a dependency of the SDK, not of this package). */
type FastifyInstance = TACServer["fastify"];

export const CASES_API_PATH = "/api/cases";

export interface CaseApiOptions {
  /** The configured DASHBOARD_TOKEN (already validated by loadConfig). */
  token: string;
  cases: CaseRepository;
  logger: Logger;
}

export interface CasesResponse {
  cases: PhoneCaseProjection[];
}

const BEARER = /^Bearer ([\x21-\x7E]+)$/i;

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Constant-time check of an Authorization header against the expected token digest. */
export function isAuthorised(header: unknown, expectedDigest: Buffer): boolean {
  if (typeof header !== "string") return false;
  const match = BEARER.exec(header);
  // Always run the comparison, even for a malformed header, so a missing or
  // malformed header takes the same path as a wrong token.
  const presented = digest(match?.[1] ?? "");
  const equal = timingSafeEqual(presented, expectedDigest);
  return match !== null && equal;
}

export function registerCaseApi(fastify: FastifyInstance, options: CaseApiOptions): void {
  const expectedDigest = digest(options.token);
  const log = options.logger.child({ component: "dashboard-api" });

  fastify.get(CASES_API_PATH, async (request, reply) => {
    void reply.header("cache-control", "no-store").header("x-content-type-options", "nosniff");

    if (request.url.includes("?")) {
      return reply.code(400).type("application/json").send({ error: "Bad request" });
    }

    if (!isAuthorised(request.headers.authorization, expectedDigest)) {
      log.warn({ status: 401 }, "Dashboard API request rejected");
      return reply
        .code(401)
        .header("www-authenticate", 'Bearer realm="voxcase-dashboard"')
        .type("application/json")
        .send({ error: "Unauthorized" });
    }

    const stored = await options.cases.listCases();
    const cases: PhoneCaseProjection[] = [];
    let skipped = 0;
    for (const record of stored) {
      try {
        cases.push(toPhoneCaseProjection(record));
      } catch {
        // A stored case missing a required detail is left out rather than
        // shown half-empty. Only the reference is logged, never content.
        skipped += 1;
        log.warn({ case_id: record.id }, "Stored case could not be projected and was left out");
      }
    }
    cases.sort((a, b) => b.id.localeCompare(a.id, "en", { numeric: true }));
    log.info({ count: cases.length, skipped }, "Dashboard API listed cases");

    const body: CasesResponse = { cases };
    return reply.code(200).type("application/json").send(body);
  });
}
