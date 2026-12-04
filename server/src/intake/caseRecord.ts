/**
 * Projection of a confirmed phone intake onto the frontend's CaseRecord model
 * (src/types/case.ts), reused rather than redefined.
 *
 * This is the only shape that leaves the server (GET /api/cases). It is built
 * field by field, so the Twilio Call SID, the draft version, raw field records
 * and call outcomes can never be included by accident.
 *
 * Fields a phone intake does not collect (customer initials, customer ID,
 * priority) are omitted, never invented; they are listed in
 * CASE_RECORD_FIELDS_NOT_COLLECTED. The caller's confirmed state goes in
 * `state`; the regulatory jurisdiction stays "Not yet determined" because
 * nobody has determined it.
 *
 * Phone case review (status changes) sets only `status`, `updated`,
 * `nextAction` and adds history entries to `activity`. It never changes what
 * the caller confirmed, the evidence (always "mentioned, not received"), the
 * verified facts (always none) or the regulatory route (never determined).
 * Server bookkeeping (revision, statement version) is not put on the
 * CaseRecord; GET /api/cases sends it separately.
 */
import type { CaseRecord, TimelineEvent, EvidenceItem, ActivityEntry, CaseStatus } from "../../../src/types/case.js";
import type { StoredCase } from "../storage/types.js";
import { NO_REVIEW, type CaseEvent, type CaseReviewState } from "../review/transitions.js";

/** Required CaseRecord fields a phone intake cannot honestly fill. */
export const CASE_RECORD_FIELDS_NOT_COLLECTED = ["customerInitials", "customerId", "priority"] as const;
export type CaseRecordFieldNotCollected = (typeof CASE_RECORD_FIELDS_NOT_COLLECTED)[number];

export type PhoneCaseProjection = Omit<CaseRecord, CaseRecordFieldNotCollected | "verifiedFacts" | "origin" | "state"> & {
  readonly origin: "phone";
  /** The state the caller confirmed. It is not a regulatory jurisdiction. */
  readonly state: string;
  /** Always empty for phone intakes. */
  readonly verifiedFacts: [];
};

export const REGULATORY_ROUTE_NOT_DETERMINED = "Not yet determined.";
/** A phone intake never determines the regulatory jurisdiction. */
export const JURISDICTION_NOT_DETERMINED = "Not yet determined";

/** Calendar date (YYYY-MM-DD) and ISO timestamp with offset in Africa/Lagos (UTC+1, no DST). */
export function lagosDate(iso: string): string {
  return lagosIso(iso).slice(0, 10);
}

export function lagosIso(iso: string): string {
  const shifted = new Date(new Date(iso).getTime() + 60 * 60 * 1000);
  return `${shifted.toISOString().slice(0, 19)}+01:00`;
}

function requiredValue(stored: StoredCase, key: "category" | "area" | "state" | "description"): string {
  const field = stored.fields[key];
  if (!field) throw new Error(`Stored case ${stored.id} is missing required detail: ${key}`);
  return field.value;
}

/** Next action shown for each phone case status. */
export const PHONE_NEXT_ACTIONS: Readonly<Record<CaseStatus, string>> = Object.freeze({
  Active: "Review phone intake",
  Awaiting: "Wait for the caller to get in touch",
  Ready: "Caller to review the draft and decide whether to send it",
  Documented: "No further action recorded",
});

/** The history line for one status change. Never contains caller content or a case reference typed by an officer. */
export function eventTitle(event: CaseEvent, earlier: readonly CaseEvent[]): string {
  switch (event.reason) {
    case "draft_reviewed":
      return `Draft statement reviewed (statement version ${event.statementVersion ?? "unknown"})`;
    case "caller_input_needed":
      return "Marked as waiting for the caller";
    case "caller_got_in_touch":
      return "Caller got in touch; returned for officer review";
    case "returned_for_review":
      return "Returned for officer review";
    case "caller_reported_sending": {
      const reviewed = [...earlier].reverse().find((e) => e.reason === "draft_reviewed");
      return `Caller reports sending the draft (reviewed against statement version ${reviewed?.statementVersion ?? "unknown"})`;
    }
    case "reopened":
      return "Reopened to correct a record made in error";
  }
}

export function toPhoneCaseProjection(stored: StoredCase, review: CaseReviewState = NO_REVIEW): PhoneCaseProjection {
  const f = stored.fields;
  const created = lagosDate(stored.confirmedAt);
  const lastEvent = review.events.at(-1);
  const history: ActivityEntry[] = review.events.map((event, index) => ({
    title: eventTitle(event, review.events.slice(0, index)),
    caseId: stored.id,
    at: lagosIso(event.recordedAt),
  }));

  const timeline: TimelineEvent[] = [
    { date: created, title: "Phone intake confirmed by caller", provenance: "recorded" },
  ];
  if (f.relevantDates) {
    // The caller's own wording; never parsed into a date VoxCase did not hear.
    timeline.push({ date: null, title: "Dates mentioned by caller", note: f.relevantDates.value, provenance: "confirmed" });
  }
  if (f.previousComplaint) {
    timeline.push({
      date: null,
      title: "Previous complaint mentioned by caller",
      note: f.previousComplaint.value,
      provenance: "confirmed",
    });
  }

  const evidence: EvidenceItem[] = f.evidence
    ? [{ id: "e1", label: f.evidence.value, status: "missing", hint: "Mentioned on the call; not yet received" }]
    : [];

  return {
    id: stored.id,
    origin: "phone",
    category: requiredValue(stored, "category"),
    location: requiredValue(stored, "area"),
    // The state the caller confirmed, kept apart from the regulatory jurisdiction.
    state: requiredValue(stored, "state"),
    jurisdiction: JURISDICTION_NOT_DETERMINED,
    // The caller's own naming of the distribution company; not verified.
    ...(f.discoAsReported ? { discoAsReported: f.discoAsReported.value } : {}),
    status: review.status,
    created,
    updated: lastEvent ? lagosDate(lastEvent.recordedAt) : created,
    nextAction: PHONE_NEXT_ACTIONS[review.status],
    reportedSummary: requiredValue(stored, "description"),
    confirmedFacts: [...stored.confirmedLines],
    verifiedFacts: [],
    timeline,
    evidence,
    recommendedActions: [
      "Review the confirmed phone intake.",
      "Determine the regulatory route before preparing any submission.",
    ],
    regulatoryRoute: REGULATORY_ROUTE_NOT_DETERMINED,
    activity: [{ title: "Phone intake confirmed by caller", caseId: stored.id, at: lagosIso(stored.confirmedAt) }, ...history],
  };
}
