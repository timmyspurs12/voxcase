import type { ActivityEntry, CaseRecord } from "../types/case";

/**
 * Cross-case activity feed, newest first, derived from each case's own
 * history so the Overview feed and Case Detail history always agree.
 */
export function selectRecentActivity(cases: CaseRecord[], limit = 6): ActivityEntry[] {
  return cases
    .flatMap((c) => c.activity)
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, limit);
}

/** A single case's history, newest first. */
export function selectCaseHistory(caseRecord: CaseRecord): ActivityEntry[] {
  return [...caseRecord.activity].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
}
