import type { CaseOrigin, CaseRecord } from "../types/case";
import type { PhoneCaseError } from "../api/phoneCases";

/**
 * Case origin helpers. Every screen asks these questions through this one
 * module, so "is this a phone case?" and "what do we show when a value was
 * never collected?" are answered the same way everywhere.
 */

/** True for a case confirmed on a phone intake and loaded from the server. */
export function isPhoneCase(caseRecord: Pick<CaseRecord, "origin">): boolean {
  return caseRecord.origin === "phone";
}

export function caseOrigin(caseRecord: Pick<CaseRecord, "origin">): CaseOrigin {
  return isPhoneCase(caseRecord) ? "phone" : "demo";
}

export const ORIGIN_LABELS: Record<CaseOrigin, string> = {
  demo: "Demonstration",
  phone: "Phone intake",
};

/** Shown where a value was never collected. Never replaced by a guess. */
export const NOT_COLLECTED = "Not collected";
export const PRIORITY_NOT_SET = "Not set";

/** Customer initials, or the honest "Not collected". */
export function customerLabel(caseRecord: Pick<CaseRecord, "customerInitials">): string {
  return caseRecord.customerInitials ?? NOT_COLLECTED;
}

/**
 * "Area, State" for display. Phone cases show the customer-confirmed state;
 * demonstration cases keep their existing "Area, Jurisdiction" line.
 */
export function placeLabel(caseRecord: Pick<CaseRecord, "origin" | "location" | "state" | "jurisdiction">): string {
  if (isPhoneCase(caseRecord)) return caseRecord.state ? `${caseRecord.location}, ${caseRecord.state}` : caseRecord.location;
  return `${caseRecord.location}, ${caseRecord.jurisdiction}`;
}

/** Text searched by the case list. Missing values are skipped, never turned into "undefined". */
export function caseSearchText(caseRecord: CaseRecord): string {
  return [
    caseRecord.id,
    caseRecord.category,
    caseRecord.jurisdiction,
    caseRecord.location,
    caseRecord.state,
    caseRecord.discoAsReported,
    caseRecord.customerInitials,
    caseRecord.customerId,
    caseRecord.nextAction,
  ]
    .filter((v): v is string => typeof v === "string" && v !== "")
    .join(" ")
    .toLowerCase();
}

/** Counts used by neutral "X of Y cases" wording. */
export function originCounts(cases: CaseRecord[]): { phone: number; demo: number } {
  let phone = 0;
  for (const c of cases) if (isPhoneCase(c)) phone += 1;
  return { phone, demo: cases.length - phone };
}

/**
 * "10 demo cases" while only demonstration data is shown (unchanged wording),
 * otherwise "12 cases (2 phone intake, 10 demonstration)".
 */
export function caseTotalLabel(cases: CaseRecord[]): string {
  const { phone, demo } = originCounts(cases);
  if (phone === 0) return `${cases.length} demo cases`;
  return `${cases.length} cases (${phone} phone intake, ${demo} demonstration)`;
}

export const PHONE_ERROR_TITLES: Record<PhoneCaseError, string> = {
  unauthorized: "The dashboard token was not accepted.",
  unavailable: "The VoxCase server is not available.",
  network: "Could not reach the VoxCase server.",
  malformed: "The VoxCase server sent a response that could not be read.",
};

/**
 * Where phone cases are kept, stated accurately: in the server's SQLite
 * database, which survives an ordinary restart of the server process, with
 * manual backups on the same disk and no off-machine copy.
 */
export const PHONE_STORAGE_NOTE =
  "Stored in the VoxCase server's SQLite database, so they survive an ordinary restart of the server. Backups are manual and kept on the same disk; there is no off-machine copy or disaster recovery.";

/**
 * What cannot be changed on a phone case. Status changes are recorded on the
 * server (Phone case status, Case Detail); nothing else is.
 */
export const PHONE_CASE_LIMITS_NOTE =
  "Only the status of a phone intake case can be changed here, and only on the VoxCase server. What the caller confirmed, the evidence and the regulatory route cannot be edited, and evidence is never marked received.";
