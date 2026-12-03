/**
 * Dashboard API.
 *
 * GET /api/cases (read-only; DASHBOARD_TOKEN)
 * - Registered only when DASHBOARD_TOKEN is configured (see config.ts). Without
 *   it the route does not exist and requests get Fastify's 404.
 * - Returns the phone case projections, each case's review position
 *   (`review[id] = { revision, reviewedStatementVersion }`), the statement
 *   version this server supports, and whether status changes are available:
 *   "enabled", "not_configured" (no CASE_REVIEW_TOKEN) or "server_outdated"
 *   (the database holds a statement version newer than this release
 *   supports; every status change is refused until a compatible release runs).
 *
 * POST /api/cases/:id/status (phone case status change; CASE_REVIEW_TOKEN)
 * - Registered only when CASE_REVIEW_TOKEN is configured, which loadConfig
 *   allows only together with a different DASHBOARD_TOKEN.
 * - In onRequest, before any body is read: a query string is refused (400),
 *   then the Authorization header must carry the review token (401; the
 *   dashboard token is not accepted), then the content type must be JSON
 *   (415). Only then is the body parsed, with a 1024-byte limit (413) and
 *   generic errors for malformed JSON (400).
 * - Then, in this order: body shape (400), and inside one write transaction:
 *   server_outdated (409), unknown case (404), revision conflict (409),
 *   transition not permitted (422), statement version mismatch (409) or
 *   caller reference mismatch (422). Success is 200
 *   `{ caseId, revision, status, recordedAt }`; any unexpected failure rolls
 *   back and answers a generic 500.
 * - `callerReference` is compared with the case reference and then dropped:
 *   it is never stored, logged or returned. It identifies the case, not the
 *   caller, and does not authorise sharing anything.
 *
 * Both routes:
 * - Tokens are only accepted in the Authorization header, never from a URL,
 *   query string or cookie. Each token is compared in constant time against
 *   its own SHA-256 digest (crypto.timingSafeEqual).
 * - Responses are never cached and carry no CORS headers: the dashboard reaches
 *   the API through a same-origin proxy.
 * - Logs carry the case reference, status code and result only: never a
 *   token, the Authorization header, a request body, a caller reference, a
 *   Call SID or case content.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { TACServer } from "twilio-agent-connect";
import type { Logger } from "../logger.js";
import type { CaseRepository, CaseReviewRepository } from "../storage/types.js";
import { parseCaseReference } from "../storage/validation.js";
import { toPhoneCaseProjection, type PhoneCaseProjection } from "../intake/caseRecord.js";
import {
  parseStatusChangeBody,
  PHONE_STATEMENT_VERSION,
  type PhoneStatus,
  type StatusChangeError,
} from "../review/transitions.js";

/** The SDK's Fastify instance (fastify is a dependency of the SDK, not of this package). */
type FastifyInstance = TACServer["fastify"];

export const CASES_API_PATH = "/api/cases";
export const STATUS_CHANGE_PATH = "/api/cases/:id/status";
export const STATUS_CHANGE_BODY_LIMIT = 1024;

export interface CaseApiOptions {
  /** The configured DASHBOARD_TOKEN (already validated by loadConfig). */
  token: string;
  /** The configured CASE_REVIEW_TOKEN, or null when status changes are disabled. */
  reviewToken: string | null;
  cases: CaseRepository & CaseReviewRepository;
  logger: Logger;
  /** Server clock for recorded status changes. */
  now?: () => Date;
  /** Tests only: the statement version this server supports. Defaults to PHONE_STATEMENT_VERSION. */
  supportedStatementVersion?: number;
}

export type StatusChanges = "enabled" | "not_configured" | "server_outdated";

export interface CaseReviewSummary {
  revision: number;
  reviewedStatementVersion: number | null;
}

export interface CasesResponse {
  cases: PhoneCaseProjection[];
  review: Record<string, CaseReviewSummary>;
  statementVersion: number;
  statusChanges: StatusChanges;
}

const BEARER = /^Bearer ([\x21-\x7E]+)$/i;
const JSON_CONTENT_TYPE = /^application\/json\s*(;\s*charset=utf-8\s*)?$/i;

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

const ERROR_STATUS: Readonly<Record<StatusChangeError, number>> = Object.freeze({
  server_outdated: 409,
  not_found: 404,
  revision_conflict: 409,
  transition_not_permitted: 422,
  statement_version_mismatch: 409,
  caller_reference_mismatch: 422,
});

/** A case reference safe to log: only a well-formed reference, never arbitrary path text. */
function loggableCaseId(value: unknown): string {
  return typeof value === "string" && parseCaseReference(value) !== undefined ? value : "invalid";
}

export function registerCaseApi(fastify: FastifyInstance, options: CaseApiOptions): void {
  const expectedDigest = digest(options.token);
  const reviewDigest = options.reviewToken === null ? null : digest(options.reviewToken);
  const supported = options.supportedStatementVersion ?? PHONE_STATEMENT_VERSION;
  const now = options.now ?? (() => new Date());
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

    const snapshot = await options.cases.dashboardSnapshot();
    const cases: PhoneCaseProjection[] = [];
    const review: Record<string, CaseReviewSummary> = {};
    let skipped = 0;
    for (const record of snapshot.cases) {
      const state = snapshot.review.get(record.id);
      try {
        if (!state) throw new Error("No review state.");
        cases.push(toPhoneCaseProjection(record, state));
        review[record.id] = { revision: state.revision, reviewedStatementVersion: state.reviewedStatementVersion };
      } catch {
        // A stored case missing a required detail is left out rather than
        // shown half-empty. Only the reference is logged, never content.
        skipped += 1;
        log.warn({ case_id: record.id }, "Stored case could not be projected and was left out");
      }
    }
    cases.sort((a, b) => b.id.localeCompare(a.id, "en", { numeric: true }));
    const statusChanges: StatusChanges =
      snapshot.maxStatementVersion !== null && snapshot.maxStatementVersion > supported
        ? "server_outdated"
        : reviewDigest !== null
          ? "enabled"
          : "not_configured";
    log.info({ count: cases.length, skipped, status_changes: statusChanges }, "Dashboard API listed cases");

    const body: CasesResponse = { cases, review, statementVersion: supported, statusChanges };
    return reply.code(200).type("application/json").send(body);
  });

  if (reviewDigest === null) return;

  fastify.post(
    STATUS_CHANGE_PATH,
    {
      bodyLimit: STATUS_CHANGE_BODY_LIMIT,
      // Runs before the body is read, so an unauthenticated request is
      // refused without parsing anything it sent.
      onRequest: async (request, reply) => {
        void reply.header("cache-control", "no-store").header("x-content-type-options", "nosniff");
        if (request.url.includes("?")) {
          return reply.code(400).type("application/json").send({ error: "Bad request" });
        }
        if (!isAuthorised(request.headers.authorization, reviewDigest)) {
          log.warn({ status: 401 }, "Status change request rejected");
          return reply
            .code(401)
            .header("www-authenticate", 'Bearer realm="voxcase-case-review"')
            .type("application/json")
            .send({ error: "Unauthorized" });
        }
        const contentType = request.headers["content-type"];
        if (typeof contentType !== "string" || !JSON_CONTENT_TYPE.test(contentType)) {
          return reply.code(415).type("application/json").send({ error: "Unsupported media type" });
        }
        return undefined;
      },
    },
    async (request, reply) => {
      const caseId = (request.params as { id?: unknown }).id;
      const logId = loggableCaseId(caseId);
      const parsed = parseStatusChangeBody(request.body);
      if (!parsed || typeof caseId !== "string") {
        log.warn({ case_id: logId, status: 400 }, "Status change request rejected");
        return reply.code(400).type("application/json").send({ error: "Bad request" });
      }

      let result;
      try {
        result = await options.cases.recordStatusChange({
          caseId,
          request: parsed,
          supportedStatementVersion: supported,
          recordedAt: now().toISOString(),
        });
      } catch (error) {
        // The transaction was rolled back. Only the error class is logged:
        // messages could quote SQL, never values, but nothing more is needed.
        log.error({ case_id: logId, status: 500, error_type: error instanceof Error ? error.name : "unknown" }, "Status change failed");
        return reply.code(500).type("application/json").send({ error: "Internal server error" });
      }

      if (!result.ok) {
        const status = ERROR_STATUS[result.error];
        log.warn({ case_id: logId, status, result: result.error }, "Status change refused");
        return reply.code(status).type("application/json").send({ error: result.error });
      }
      log.info({ case_id: logId, status: 200, revision: result.revision, to_status: result.status }, "Status change recorded");
      const body: { caseId: string; revision: number; status: PhoneStatus; recordedAt: string } = {
        caseId: result.caseId,
        revision: result.revision,
        status: result.status,
        recordedAt: result.recordedAt,
      };
      return reply.code(200).type("application/json").send(body);
    },
  );
}
