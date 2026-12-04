import {
  PHONE_JURISDICTION_NOT_DETERMINED,
  PHONE_REGULATORY_ROUTE_NOT_DETERMINED,
  type ActivityEntry,
  type CaseRecord,
  type CaseStatus,
  type EvidenceItem,
  type Provenance,
  type TimelineEvent,
} from "../types/case";

/**
 * Client for the VoxCase server's dashboard API: GET /api/cases (read, with
 * the dashboard token) and POST /api/cases/:id/status (phone case status
 * changes, with the separate case review token).
 *
 * - The URL is relative: in development Vite proxies /api to the server, so
 *   the browser never talks to localhost or another origin directly.
 * - The dashboard token is passed in by the caller (held in memory by the
 *   case store) and sent only in the Authorization header. It is never put in
 *   a URL, a cookie, browser storage or a build-time variable.
 * - Every record is validated before it reaches the store against what the
 *   server's phone intake projection can honestly contain. Anything else is
 *   dropped, and only the fields a phone intake provides are kept.
 */

export const PHONE_CASES_PATH = "/api/cases";

export type PhoneCaseError = "unauthorized" | "unavailable" | "malformed" | "network";

/**
 * Whether the server accepts status changes:
 * - "enabled": CASE_REVIEW_TOKEN is configured;
 * - "not_configured": it is not, so the route does not exist;
 * - "server_outdated": the database holds a statement version newer than the
 *   server supports, so every change is refused until a compatible release runs;
 * - "unsupported": an older server that sends no review metadata at all.
 */
export type StatusChanges = "enabled" | "not_configured" | "server_outdated" | "unsupported";

/** Server bookkeeping for one case. Kept beside the CaseRecord, never on it. */
export interface PhoneCaseReview {
  revision: number;
  /** The statement version the current draft was reviewed against, or null. */
  reviewedStatementVersion: number | null;
}

export interface PhoneCasesData {
  cases: CaseRecord[];
  rejected: number;
  review: Record<string, PhoneCaseReview>;
  /** The statement version the server supports, or null for an older server. */
  statementVersion: number | null;
  statusChanges: StatusChanges;
}

export type PhoneCasesResult = ({ ok: true } & PhoneCasesData) | { ok: false; error: PhoneCaseError };

const ID_PATTERN = /^VC-\d{4,}$/;
const PHONE_STATUSES: readonly CaseStatus[] = ["Active", "Awaiting", "Ready", "Documented"];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/** A phone case can never carry "verified" provenance: nothing on a call is independently checked. */
const PHONE_PROVENANCE: readonly Provenance[] = ["reported", "confirmed", "unknown", "recorded"];

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function optionalString(value: unknown): value is string | undefined {
  return value === undefined || isString(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString);
}

function isIsoTimestamp(value: unknown): value is string {
  return isString(value) && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(new Date(value).getTime());
}

function parseTimelineEvent(value: unknown): TimelineEvent | null {
  if (!isObject(value)) return null;
  const { date, dateLabel, title, note, provenance } = value;
  if (!(date === null || (isString(date) && DATE_PATTERN.test(date)))) return null;
  if (!isNonEmptyString(title) || !optionalString(dateLabel) || !optionalString(note)) return null;
  if (!PHONE_PROVENANCE.includes(provenance as Provenance)) return null;
  return {
    date,
    title,
    provenance: provenance as Provenance,
    ...(dateLabel !== undefined ? { dateLabel } : {}),
    ...(note !== undefined ? { note } : {}),
  };
}

/**
 * Evidence on a phone case is only ever something the caller mentioned. The
 * projection cannot claim it was received or that VoxCase requested it, so
 * only "missing" items with no request on record are accepted.
 */
function parseEvidence(value: unknown): EvidenceItem | null {
  if (!isObject(value)) return null;
  const { id, label, status, hint, requestedFromCustomer } = value;
  if (!isNonEmptyString(id) || !isNonEmptyString(label) || !optionalString(hint)) return null;
  if (status !== "missing") return null;
  if (!(requestedFromCustomer === undefined || requestedFromCustomer === false)) return null;
  return { id, label, status: "missing", ...(hint !== undefined ? { hint } : {}) };
}

function parseActivity(value: unknown, caseId: string): ActivityEntry | null {
  if (!isObject(value)) return null;
  const { title, caseId: entryCaseId, at } = value;
  if (!isNonEmptyString(title) || entryCaseId !== caseId || !isIsoTimestamp(at)) return null;
  // `flagged` is a demonstration-only marker and is not taken from the server.
  return { title, caseId, at };
}

function parseAll<T>(values: unknown, parse: (value: unknown) => T | null): T[] | null {
  if (!Array.isArray(values)) return null;
  const out: T[] = [];
  for (const value of values) {
    const parsed = parse(value);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
}

/**
 * Validate one record from the API. Returns null for anything that is not a
 * well-formed phone case as the current read-only implementation defines it:
 *
 * - origin is exactly "phone" and verifiedFacts is present and empty;
 * - state (the caller-confirmed state) is a non-empty string;
 * - jurisdiction is "Not yet determined" and regulatoryRoute is
 *   "Not yet determined.": a phone intake never determines a regulator, so a
 *   record claiming one (for example the state supplied as jurisdiction) is
 *   rejected rather than displayed;
 * - status is one of the four case statuses (status changes are recorded on
 *   the server; see postStatusChange);
 * - evidence items are "missing" only; no timeline entry is "verified".
 *
 * Unknown keys (for example a Call SID, should a future server version ever
 * send one) are discarded, and fields a phone intake does not collect
 * (customer initials, customer ID, priority) are never taken from the response.
 */
export function parsePhoneCase(value: unknown): CaseRecord | null {
  if (!isObject(value)) return null;
  const v = value;
  if (v.origin !== "phone") return null;
  if (!Array.isArray(v.verifiedFacts) || v.verifiedFacts.length !== 0) return null;
  if (!isString(v.id) || !ID_PATTERN.test(v.id)) return null;
  const id = v.id;

  for (const key of ["category", "location", "nextAction", "reportedSummary"] as const) {
    if (!isNonEmptyString(v[key])) return null;
  }
  if (!isNonEmptyString(v.state)) return null;
  if (v.jurisdiction !== PHONE_JURISDICTION_NOT_DETERMINED) return null;
  if (v.regulatoryRoute !== PHONE_REGULATORY_ROUTE_NOT_DETERMINED) return null;
  if (!PHONE_STATUSES.includes(v.status as CaseStatus)) return null;
  const status = v.status as CaseStatus;
  if (!isString(v.created) || !DATE_PATTERN.test(v.created)) return null;
  if (!isString(v.updated) || !DATE_PATTERN.test(v.updated)) return null;
  if (!isStringArray(v.confirmedFacts) || !isStringArray(v.recommendedActions)) return null;
  if (!optionalString(v.discoAsReported)) return null;

  const timeline = parseAll(v.timeline, parseTimelineEvent);
  const evidence = parseAll(v.evidence, parseEvidence);
  const activity = parseAll(v.activity, (a) => parseActivity(a, id));
  if (!timeline || !evidence || !activity) return null;

  return {
    id,
    origin: "phone",
    category: v.category as string,
    location: v.location as string,
    state: v.state,
    jurisdiction: PHONE_JURISDICTION_NOT_DETERMINED,
    ...(isNonEmptyString(v.discoAsReported) ? { discoAsReported: v.discoAsReported } : {}),
    status,
    created: v.created,
    updated: v.updated,
    nextAction: v.nextAction as string,
    reportedSummary: v.reportedSummary as string,
    confirmedFacts: [...v.confirmedFacts],
    verifiedFacts: [],
    timeline,
    evidence,
    recommendedActions: [...v.recommendedActions],
    regulatoryRoute: PHONE_REGULATORY_ROUTE_NOT_DETERMINED,
    activity,
  };
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function parseReview(value: unknown): PhoneCaseReview | null {
  if (!isObject(value)) return null;
  const { revision, reviewedStatementVersion } = value;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) return null;
  if (!(reviewedStatementVersion === null || isPositiveInteger(reviewedStatementVersion))) return null;
  return { revision, reviewedStatementVersion };
}

/**
 * Validate the whole response body:
 * `{ cases, review, statementVersion, statusChanges }`.
 *
 * An older server sends `{ cases }` only: its cases are shown read-only
 * ("unsupported"). A newer response must be complete: each case needs its
 * review entry, and a case without one is not shown.
 *
 * Exact review contract, per case: `reviewedStatementVersion` is a positive
 * integer if and only if the case is Ready (the version its draft was
 * reviewed against), and null for Active, Awaiting and Documented. A case
 * whose entry breaks this, or whose revision is 0 while it is not Active, is
 * not shown and is counted as rejected.
 */
export function parsePhoneCasesResponse(body: unknown): PhoneCasesData | null {
  if (!isObject(body) || !Array.isArray(body.cases)) return null;
  const hasMetadata = "review" in body || "statementVersion" in body || "statusChanges" in body;
  let statementVersion: number | null = null;
  let statusChanges: StatusChanges = "unsupported";
  let rawReview: Json = {};
  if (hasMetadata) {
    if (!isObject(body.review) || !isPositiveInteger(body.statementVersion)) return null;
    if (body.statusChanges !== "enabled" && body.statusChanges !== "not_configured" && body.statusChanges !== "server_outdated") return null;
    statementVersion = body.statementVersion;
    statusChanges = body.statusChanges;
    rawReview = body.review;
  }

  const cases: CaseRecord[] = [];
  const review: Record<string, PhoneCaseReview> = {};
  let rejected = 0;
  for (const item of body.cases) {
    const parsed = parsePhoneCase(item);
    if (!parsed) {
      rejected += 1;
      continue;
    }
    if (hasMetadata) {
      const entry = Object.prototype.hasOwnProperty.call(rawReview, parsed.id) ? parseReview(rawReview[parsed.id]) : null;
      const consistent =
        entry !== null &&
        // Non-null reviewed version if and only if Ready.
        (parsed.status === "Ready") === (entry.reviewedStatementVersion !== null) &&
        (entry.revision > 0 || parsed.status === "Active");
      if (!entry || !consistent) {
        rejected += 1;
        continue;
      }
      review[parsed.id] = entry;
    } else if (parsed.status !== "Active") {
      // Without metadata nothing explains a changed status.
      rejected += 1;
      continue;
    }
    cases.push(parsed);
  }
  return { cases, rejected, review, statementVersion, statusChanges };
}

export async function fetchPhoneCases(token: string, signal?: AbortSignal): Promise<PhoneCasesResult> {
  let response: Response;
  try {
    response = await fetch(PHONE_CASES_PATH, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { ok: false, error: "network" };
  }

  if (response.status === 401 || response.status === 403) return { ok: false, error: "unauthorized" };
  if (!response.ok) return { ok: false, error: "unavailable" };
  if (!(response.headers.get("content-type") ?? "").includes("application/json")) {
    // For example an HTML page from a static host with no API behind it.
    return { ok: false, error: "unavailable" };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, error: "malformed" };
  }
  const parsed = parsePhoneCasesResponse(body);
  if (!parsed) return { ok: false, error: "malformed" };
  return { ok: true, ...parsed };
}

/** The reasons the server accepts, one per permitted change. */
export type StatusChangeReason =
  | "draft_reviewed"
  | "caller_input_needed"
  | "caller_got_in_touch"
  | "returned_for_review"
  | "caller_reported_sending"
  | "reopened";

export interface StatusChangeBody {
  expectedRevision: number;
  toStatus: CaseStatus;
  reason: StatusChangeReason;
  /** Only for draft_reviewed. */
  statementVersion?: number;
  /** Only for caller_got_in_touch and caller_reported_sending. Checked by the server and then discarded. */
  callerReference?: string;
}

/** Refusals the server reports by code, plus transport and request problems. */
export type StatusChangeError =
  | "server_outdated"
  | "not_found"
  | "revision_conflict"
  | "transition_not_permitted"
  | "statement_version_mismatch"
  | "caller_reference_mismatch"
  | "unauthorized"
  | "bad_request"
  | "too_large"
  | "unsupported_media_type"
  | "unavailable"
  | "network"
  | "malformed";

export type StatusChangeResult =
  | { ok: true; caseId: string; revision: number; status: CaseStatus; recordedAt: string }
  | { ok: false; error: StatusChangeError };

const SERVER_REFUSALS: readonly StatusChangeError[] = [
  "server_outdated",
  "not_found",
  "revision_conflict",
  "transition_not_permitted",
  "statement_version_mismatch",
  "caller_reference_mismatch",
];

/** After these errors the request itself was wrong; reloading would not help. Every other outcome reloads. */
export const NO_RELOAD_ERRORS: readonly StatusChangeError[] = ["bad_request", "too_large", "unsupported_media_type"];

export function statusChangePath(caseId: string): string {
  return `${PHONE_CASES_PATH}/${encodeURIComponent(caseId)}/status`;
}

/**
 * Record one phone case status change. The review token is sent only here,
 * only in the Authorization header. Nothing is assumed saved unless the
 * server answers 200 with the change it recorded.
 */
export async function postStatusChange(reviewToken: string, caseId: string, body: StatusChangeBody): Promise<StatusChangeResult> {
  let response: Response;
  try {
    response = await fetch(statusChangePath(caseId), {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${reviewToken}` },
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } catch {
    return { ok: false, error: "network" };
  }

  if (response.status === 401 || response.status === 403) return { ok: false, error: "unauthorized" };
  if (response.status === 413) return { ok: false, error: "too_large" };
  if (response.status === 415) return { ok: false, error: "unsupported_media_type" };
  if (response.status === 400) return { ok: false, error: "bad_request" };
  if (!(response.headers.get("content-type") ?? "").includes("application/json")) return { ok: false, error: "unavailable" };

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    return { ok: false, error: "malformed" };
  }
  if (response.status === 200) {
    if (!isObject(json)) return { ok: false, error: "malformed" };
    const { caseId: id, revision, status, recordedAt } = json;
    if (id !== caseId || !isPositiveInteger(revision) || !PHONE_STATUSES.includes(status as CaseStatus) || !isIsoTimestamp(recordedAt)) {
      return { ok: false, error: "malformed" };
    }
    return { ok: true, caseId, revision, status: status as CaseStatus, recordedAt };
  }
  if ((response.status === 404 || response.status === 409 || response.status === 422) && isObject(json)) {
    const code = json.error;
    if (SERVER_REFUSALS.includes(code as StatusChangeError)) return { ok: false, error: code as StatusChangeError };
  }
  // A 404 without a known code means the route does not exist (no CASE_REVIEW_TOKEN).
  return { ok: false, error: "unavailable" };
}
