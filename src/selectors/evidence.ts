import type { EvidenceItem, EvidenceStatus } from "../types/case";

export const EVIDENCE_ORDER: EvidenceStatus[] = ["missing", "requested", "received"];

export function evidenceCounts(items: EvidenceItem[]): Record<EvidenceStatus, number> {
  const counts: Record<EvidenceStatus, number> = { received: 0, requested: 0, missing: 0 };
  for (const item of items) counts[item.status] += 1;
  return counts;
}

/** Outstanding items first: missing, then requested, then received. */
export function sortEvidence(items: EvidenceItem[]): EvidenceItem[] {
  return [...items].sort((a, b) => EVIDENCE_ORDER.indexOf(a.status) - EVIDENCE_ORDER.indexOf(b.status));
}

/** Has a request for this item been made (now or before it was received)? */
export function wasRequested(item: EvidenceItem): boolean {
  return item.status === "requested" || item.requestedFromCustomer === true;
}

/**
 * Apply a received / not-received change to an evidence item, preserving the
 * request history:
 *  - marking received keeps a record that the item had been requested;
 *  - un-marking returns a requested item to "requested", and an item with no
 *    request on record to "missing".
 */
export function applyEvidenceReceived(item: EvidenceItem, received: boolean): EvidenceItem {
  const requested = wasRequested(item);
  return {
    ...item,
    status: received ? "received" : requested ? "requested" : "missing",
    ...(requested ? { requestedFromCustomer: true } : {}),
  };
}
