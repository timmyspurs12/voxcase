/**
 * Confidence of a regulatory record. These four categories are distinct and
 * must never be merged: "Unverified" means nobody has checked the record at
 * all, which is not the same as "Pending review".
 */
export type RegulatoryConfidence = "Verified" | "Pending review" | "Outdated" | "Unverified";

/**
 * `lastChecked` is free text in the demo data:
 *  - "Never" means no check has been made (Unverified, Pending review);
 *  - "Date not recorded" means a check was made but its date is not in the
 *    demo data. An Outdated record was checked at some point and has since
 *    gone stale, so it must never say "Never". No date is invented.
 */
export interface RegulatoryRecord {
  state: string;
  authority: string;
  transition: string;
  source: string;
  lastChecked: string;
  confidence: RegulatoryConfidence;
}

/**
 * Demonstration regulatory records. Every record is explicitly unverified
 * until checked against an official source. Every count shown anywhere in
 * the app is derived from this list via src/selectors/regulatory.ts.
 */
export const REGULATORY_RECORDS: RegulatoryRecord[] = [
  {
    state: "Lagos",
    authority: "State regulator (demo)",
    transition: "Transitioned (demo)",
    source: "Demo notice",
    lastChecked: "Never",
    confidence: "Unverified",
  },
  {
    state: "Ogun",
    authority: "Federal route (demo)",
    transition: "Not transitioned (demo)",
    source: "Demo notice",
    lastChecked: "Never",
    confidence: "Unverified",
  },
  {
    state: "Enugu",
    authority: "State regulator (demo)",
    transition: "Transitioned (demo)",
    source: "Demo notice",
    lastChecked: "Never",
    confidence: "Unverified",
  },
  {
    state: "FCT",
    authority: "State regulator (demo)",
    transition: "Transitioned (demo)",
    source: "Demo notice",
    lastChecked: "Never",
    confidence: "Pending review",
  },
  {
    state: "Kaduna",
    authority: "State regulator (demo)",
    transition: "Transitioned (demo)",
    source: "Demo notice",
    lastChecked: "Never",
    confidence: "Pending review",
  },
  {
    state: "Kano",
    authority: "Federal route (demo)",
    transition: "Not transitioned (demo)",
    source: "Demo notice",
    lastChecked: "Never",
    confidence: "Pending review",
  },
  {
    state: "Rivers",
    authority: "State regulator (demo)",
    transition: "Transitioned (demo)",
    source: "Demo notice",
    lastChecked: "Date not recorded",
    confidence: "Outdated",
  },
];

export interface SourceReference {
  title: string;
  detail: string;
  verification: string;
}

export const SOURCE_REFERENCES: SourceReference[] = [
  {
    title: "Regulator transition notice (demo)",
    detail: "Demonstration entry. Replace with the published NERC statement once verified.",
    verification: "Not yet verified",
  },
  {
    title: "State regulator contact page (demo)",
    detail: "Placeholder. No real contact details are shown in this demonstration.",
    verification: "Not yet verified",
  },
];
