import {
  PHONE_JURISDICTION_NOT_DETERMINED,
  PHONE_REGULATORY_ROUTE_NOT_DETERMINED,
  type ActivityEntry,
  type CaseRecord,
  type EvidenceItem,
  type Provenance,
  type TimelineEvent,
} from "../types/case";

/**
 * Client for the VoxCase server's read-only dashboard API (GET /api/cases).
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

export type PhoneCasesResult =
  | { ok: true; cases: CaseRecord[]; rejected: number }
  | { ok: false; error: PhoneCaseError };

const ID_PATTERN = /^VC-\d{4,}$/;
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
 * - status is "Active": phone cases cannot change status yet;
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
  if (v.status !== "Active") return null;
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
    status: "Active",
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

/** Validate the whole response body: `{ "cases": [...] }`. */
export function parsePhoneCasesResponse(body: unknown): { cases: CaseRecord[]; rejected: number } | null {
  if (!isObject(body) || !Array.isArray(body.cases)) return null;
  const cases: CaseRecord[] = [];
  let rejected = 0;
  for (const item of body.cases) {
    const parsed = parsePhoneCase(item);
    if (parsed) cases.push(parsed);
    else rejected += 1;
  }
  return { cases, rejected };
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
