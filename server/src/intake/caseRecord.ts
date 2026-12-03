/**
 * Projection of a confirmed phone intake onto the frontend's CaseRecord model
 * (src/types/case.ts), reused rather than redefined.
 *
 * Some CaseRecord fields are required strings that a phone intake does not
 * collect. They are NOT filled with invented values; they are omitted from the
 * projection and listed in CASE_RECORD_FIELDS_NOT_COLLECTED. CaseRecord must
 * make them optional (or nullable) before phone cases can be shown in the
 * dashboard. See the M0 report for the proposed model change.
 */
import type { CaseRecord, TimelineEvent, EvidenceItem } from "../../../src/types/case.js";
import type { StoredCase } from "../storage/types.js";

/** Required CaseRecord fields a phone intake cannot honestly fill. */
export const CASE_RECORD_FIELDS_NOT_COLLECTED = ["customerInitials", "customerId", "priority"] as const;
export type CaseRecordFieldNotCollected = (typeof CASE_RECORD_FIELDS_NOT_COLLECTED)[number];

export type PhoneCaseProjection = Omit<CaseRecord, CaseRecordFieldNotCollected | "verifiedFacts"> & {
  /** Always empty for phone intakes. */
  readonly verifiedFacts: [];
};

export const REGULATORY_ROUTE_NOT_DETERMINED = "Not yet determined.";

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

export function toPhoneCaseProjection(stored: StoredCase): PhoneCaseProjection {
  const f = stored.fields;
  const created = lagosDate(stored.confirmedAt);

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
    category: requiredValue(stored, "category"),
    location: requiredValue(stored, "area"),
    // The state the caller confirmed. It is not a determined regulatory jurisdiction.
    jurisdiction: requiredValue(stored, "state"),
    status: "Active",
    created,
    updated: created,
    nextAction: "Review phone intake",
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
    activity: [{ title: "Phone intake confirmed by caller", caseId: stored.id, at: lagosIso(stored.confirmedAt) }],
  };
}
