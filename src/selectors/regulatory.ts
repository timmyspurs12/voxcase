import type { RegulatoryConfidence, RegulatoryRecord } from "../data/regulatory";

/**
 * The four regulatory confidence categories, in display order.
 * Both the Overview panel and the Regulatory page render from this list, so
 * they cannot drift apart or merge categories.
 */
export const REGULATORY_CATEGORIES: { key: RegulatoryConfidence; label: string; tone: string }[] = [
  { key: "Verified", label: "Verified", tone: "verified" },
  { key: "Pending review", label: "Pending review", tone: "pending" },
  { key: "Outdated", label: "Outdated", tone: "outdated" },
  { key: "Unverified", label: "Unverified", tone: "unverified" },
];

export type RegulatorySummary = Record<RegulatoryConfidence, number> & { total: number };

/** Count records per confidence category. Categories are never combined. */
export function summariseRegulatory(records: RegulatoryRecord[]): RegulatorySummary {
  const summary: RegulatorySummary = {
    Verified: 0,
    "Pending review": 0,
    Outdated: 0,
    Unverified: 0,
    total: records.length,
  };
  for (const r of records) summary[r.confidence] += 1;
  return summary;
}

export function toneFor(confidence: RegulatoryConfidence): string {
  return REGULATORY_CATEGORIES.find((c) => c.key === confidence)?.tone ?? "unverified";
}

/** The regulatory record for a jurisdiction, if the demo data has one. */
export function findRegulatoryRecord(records: RegulatoryRecord[], jurisdiction: string): RegulatoryRecord | undefined {
  return records.find((r) => r.state === jurisdiction);
}
