import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { CASES } from "../data/cases";
import { DEMO_NOW_ISO, DEMO_TODAY } from "../data/demoClock";
import { EVIDENCE_STATUS_LABELS, STATUS_LABELS, type CaseRecord, type CaseStatus } from "../types/case";
import { applyEvidenceReceived } from "../selectors/evidence";

interface CaseStoreValue {
  cases: CaseRecord[];
  getCase: (id: string) => CaseRecord | undefined;
  updateStatus: (id: string, status: CaseStatus) => void;
  /** Mark an evidence item received or not received; request history is preserved. */
  updateEvidence: (caseId: string, evidenceId: string, received: boolean) => void;
  counts: Record<CaseStatus, number>;
  openCount: number;
  attentionCases: CaseRecord[];
}

const CaseStoreContext = createContext<CaseStoreValue | null>(null);

export function CaseProvider({ children }: { children: ReactNode }) {
  const [cases, setCases] = useState<CaseRecord[]>(CASES);

  const getCase = useCallback(
    (id: string) => cases.find((c) => c.id === id),
    [cases],
  );

  const updateStatus = useCallback((id: string, status: CaseStatus) => {
    setCases((prev) =>
      prev.map((c) =>
        c.id === id && c.status !== status
          ? {
              ...c,
              status,
              // Dated by the fixed demo clock so the timeline stays coherent.
              updated: DEMO_TODAY,
              nextAction:
                status === "Ready"
                  ? "Review letter before sending"
                  : status === "Documented"
                    ? "No action"
                    : c.nextAction,
              activity: [
                { title: `Case marked ${STATUS_LABELS[status].toLowerCase()}`, caseId: c.id, at: DEMO_NOW_ISO },
                ...c.activity,
              ],
            }
          : c,
      ),
    );
  }, []);

  const updateEvidence = useCallback((caseId: string, evidenceId: string, received: boolean) => {
    setCases((prev) =>
      prev.map((c) => {
        if (c.id !== caseId) return c;
        const item = c.evidence.find((e) => e.id === evidenceId);
        if (!item || (item.status === "received") === received) return c;
        const next = applyEvidenceReceived(item, received);
        const title = received
          ? `Evidence received: ${item.label}`
          : `Evidence marked not received: ${item.label} (${EVIDENCE_STATUS_LABELS[next.status].toLowerCase()})`;
        return {
          ...c,
          evidence: c.evidence.map((e) => (e.id === evidenceId ? next : e)),
          // Every change is dated by the demo clock and written to the case
          // history, so "last updated" always matches the latest activity.
          updated: DEMO_TODAY,
          activity: [{ title, caseId: c.id, at: DEMO_NOW_ISO }, ...c.activity],
        };
      }),
    );
  }, []);

  const counts = useMemo(() => {
    const result: Record<CaseStatus, number> = {
      Active: 0,
      Awaiting: 0,
      Ready: 0,
      Documented: 0,
    };
    for (const c of cases) result[c.status] += 1;
    return result;
  }, [cases]);

  const openCount = counts.Active + counts.Awaiting + counts.Ready;

  const attentionCases = useMemo(
    () => cases.filter((c) => c.status === "Awaiting" || c.status === "Ready"),
    [cases],
  );

  const value: CaseStoreValue = {
    cases,
    getCase,
    updateStatus,
    updateEvidence,
    counts,
    openCount,
    attentionCases,
  };

  return <CaseStoreContext.Provider value={value}>{children}</CaseStoreContext.Provider>;
}

export function useCases(): CaseStoreValue {
  const ctx = useContext(CaseStoreContext);
  if (!ctx) throw new Error("useCases must be used within CaseProvider");
  return ctx;
}
