export type CaseStatus = "Active" | "Awaiting" | "Ready" | "Documented";
export type Priority = "High" | "Normal" | "Low";

/**
 * Where a case came from.
 * - demo:  demonstration data bundled with the frontend (the default when absent).
 * - phone: a phone intake the caller confirmed, loaded from the VoxCase server.
 */
export type CaseOrigin = "demo" | "phone";

/**
 * Where a piece of information came from. This is the single vocabulary used
 * by timelines, fact lists and the voice intake panel, so the same label is
 * never rendered twice or worded differently on different screens.
 *
 * - reported:  the customer said it; nobody has checked it.
 * - confirmed: the customer confirmed it when asked directly.
 * - verified:  checked against an independent source.
 * - unknown:   still outstanding; not yet known.
 * - recorded:  an action VoxCase itself took (not a claim about the complaint).
 */
export type Provenance = "reported" | "confirmed" | "verified" | "unknown" | "recorded";

export const PROVENANCE_LABELS: Record<Provenance, string> = {
  reported: "Reported, not checked",
  confirmed: "Confirmed by customer",
  verified: "Independently verified",
  unknown: "Not yet known",
  recorded: "VoxCase record",
};

/** One event in a case's chronology. */
export interface TimelineEvent {
  /** ISO date (YYYY-MM-DD). `null` when the date itself is not yet known. */
  date: string | null;
  /** Optional human label when the date is approximate, e.g. "Early Oct". */
  dateLabel?: string;
  title: string;
  /** Extra context. Must never repeat the provenance label. */
  note?: string;
  provenance: Provenance;
}

export type EvidenceStatus = "received" | "requested" | "missing";

export interface EvidenceItem {
  id: string;
  label: string;
  /**
   * received:  in the case file.
   * requested: asked for; waiting on the customer.
   * missing:   needed but not yet requested.
   */
  status: EvidenceStatus;
  /**
   * True once VoxCase has asked the customer for this item. It stays true
   * after the item is received, so un-marking a received item returns it to
   * "requested" rather than erasing the request. Items whose status is
   * "requested" are treated as requested even if this flag is absent. When
   * no request is on record, un-marking returns the item to "missing".
   */
  requestedFromCustomer?: boolean;
  hint?: string;
}

export interface ActivityEntry {
  title: string;
  caseId: string;
  /** ISO timestamp with offset, e.g. 2026-12-02T09:40:00+01:00 */
  at: string;
  flagged?: boolean;
}

export interface CaseRecord {
  id: string;
  /** Absent for demonstration cases. Use isPhoneCase() rather than reading this directly. */
  origin?: CaseOrigin;
  category: string;
  /** Not collected by phone intake; absent rather than invented. */
  customerInitials?: string;
  /** Not collected by phone intake; absent rather than invented. */
  customerId?: string;
  location: string;
  /**
   * The state the customer confirmed (phone intake). It is NOT a regulatory
   * jurisdiction and must never be used to look up a regulator.
   */
  state?: string;
  /** Regulatory jurisdiction. "Not yet determined" for phone cases. */
  jurisdiction: string;
  /** The distribution company exactly as the customer named it. Not verified. */
  discoAsReported?: string;
  status: CaseStatus;
  /** Not collected by phone intake; absent rather than invented. */
  priority?: Priority;
  created: string; // ISO date
  updated: string; // ISO date
  nextAction: string;
  /** Customer-reported information — the caller's own account, not checked. */
  reportedSummary: string;
  /** Customer-confirmed facts — the customer confirmed these details. */
  confirmedFacts: string[];
  /** Independently verified information — checked against an external source. */
  verifiedFacts: string[];
  timeline: TimelineEvent[];
  evidence: EvidenceItem[];
  recommendedActions: string[];
  regulatoryRoute: string;
  activity: ActivityEntry[];
}

export const STATUS_LABELS: Record<CaseStatus, string> = {
  Active: "Active",
  Awaiting: "Awaiting information",
  Ready: "Ready for review",
  Documented: "Documented",
};

/**
 * Values a phone intake case always carries until someone determines its
 * regulator. Must match server/src/intake/caseRecord.ts (checked by a server test).
 */
export const PHONE_JURISDICTION_NOT_DETERMINED = "Not yet determined";
export const PHONE_REGULATORY_ROUTE_NOT_DETERMINED = "Not yet determined.";

/**
 * Titles of the optional caller-confirmed timeline entries in a phone intake
 * case. The complaint statement reads these entries by title. Must match
 * server/src/intake/caseRecord.ts (checked by a server test).
 */
export const PHONE_TIMELINE_DATES_TITLE = "Dates mentioned by caller";
export const PHONE_TIMELINE_PREVIOUS_COMPLAINT_TITLE = "Previous complaint mentioned by caller";

export const STATUS_ORDER: CaseStatus[] = ["Active", "Awaiting", "Ready", "Documented"];

export const EVIDENCE_STATUS_LABELS: Record<EvidenceStatus, string> = {
  received: "Received",
  requested: "Requested, waiting on customer",
  missing: "Missing, not yet requested",
};
