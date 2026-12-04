import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CASES } from "../data/cases";
import { DEMO_NOW, DEMO_NOW_ISO, DEMO_TODAY } from "../data/demoClock";
import { EVIDENCE_STATUS_LABELS, STATUS_LABELS, type CaseRecord, type CaseStatus } from "../types/case";
import { applyEvidenceReceived } from "../selectors/evidence";
import { isPhoneCase } from "../selectors/origin";
import {
  fetchPhoneCases,
  NO_RELOAD_ERRORS,
  postStatusChange,
  type PhoneCaseError,
  type PhoneCaseReview,
  type StatusChangeBody,
  type StatusChangeResult,
  type StatusChanges,
} from "../api/phoneCases";
import type { PhoneReviewContext } from "../selectors/phoneStatus";

export type PhoneCaseStatus = "idle" | "loading" | "ready" | "error";

/** State of the optional connection to the VoxCase server's phone intake cases. */
export interface PhoneCaseState {
  status: PhoneCaseStatus;
  /** True while a dashboard token is held in memory. */
  connected: boolean;
  error: PhoneCaseError | null;
  /** Records dropped because they were not well-formed phone cases. */
  rejected: number;
  /** References that clash with demonstration cases; never shown, never merged. */
  collisions: string[];
  /** When the current phone cases were loaded (real clock). */
  loadedAt: Date | null;
  /** Server bookkeeping per phone case (revision, reviewed statement version). */
  review: Record<string, PhoneCaseReview>;
  /** The statement version the server supports; null until loaded or for an older server. */
  statementVersion: number | null;
  /** Whether the server accepts status changes; null until loaded. */
  statusChanges: StatusChanges | null;
  /** True while a case review token is held in memory. The token itself is never in state. */
  reviewTokenHeld: boolean;
  /**
   * A status change the server saved (POST 200) that no completed reload has
   * shown yet: "pending" while a reload is in flight, "failed" when the last
   * reload failed. Cleared only when a GET actually completes successfully,
   * and on disconnect. Holds no caller data.
   */
  savedNotReloaded: SavedNotReloaded | null;
  /**
   * The status change being processed in this tab, if any: from before its
   * POST is sent until the outcome is settled (a refusal that needs no
   * reload, or a reload that completes). Only one runs at a time.
   */
  statusChangeInFlight: { caseId: string } | null;
}

/** A status change the server saved. */
export interface SavedChange {
  caseId: string;
  revision: number;
  recordedAt: string;
}

/** A saved status change not yet shown by a completed reload. */
export interface SavedNotReloaded extends SavedChange {
  reload: "pending" | "failed";
}

/**
 * What happened to the reload after a saved change:
 * - "loaded": a GET completed and the cases now come from it;
 * - "failed": the reload failed;
 * - "pending": the reload was superseded by a newer request that has not
 *   finished; nothing has been loaded yet.
 * Only "loaded" means the latest case state is shown.
 */
export type ReloadOutcome = "loaded" | "failed" | "pending";

/**
 * The outcome of a status change. On success the change WAS saved on the
 * server whatever `reload` says; a failed or pending reload is never a failed
 * change.
 */
export type PhoneStatusChangeOutcome =
  | (Extract<StatusChangeResult, { ok: true }> & { reload: ReloadOutcome })
  /** `reload` is present when the cases were reloaded after the refusal or unconfirmed outcome. */
  | (Extract<StatusChangeResult, { ok: false }> & { reload?: ReloadOutcome })
  /** Another status change in this tab is unresolved: nothing was sent. */
  | { ok: false; error: "in_progress" };

interface CaseStoreValue {
  /** Phone intake cases (if loaded) followed by the demonstration cases. */
  cases: CaseRecord[];
  getCase: (id: string) => CaseRecord | undefined;
  /** Demonstration cases only. Phone case status changes go through changePhoneStatus. */
  updateStatus: (id: string, status: CaseStatus) => void;
  /** Mark an evidence item received or not received; request history is preserved. Demonstration cases only. */
  updateEvidence: (caseId: string, evidenceId: string, received: boolean) => void;
  counts: Record<CaseStatus, number>;
  openCount: number;
  /** Awaiting and Ready cases, plus Active phone intake cases (officer review). */
  attentionCases: CaseRecord[];
  phone: PhoneCaseState;
  /** Hold the dashboard token in memory (never in storage) and load phone cases. */
  connectPhoneCases: (token: string) => void;
  refreshPhoneCases: () => void;
  /** Forget both tokens and remove phone cases from view. */
  disconnectPhoneCases: () => void;
  /** Hold the case review token in memory (a separate ref; never state or storage). */
  setReviewToken: (token: string) => void;
  forgetReviewToken: () => void;
  /**
   * Record a phone case status change on the server with the review token.
   * Nothing changes locally: after the server answers, the cases are reloaded
   * from the server (except after a malformed-request error).
   */
  changePhoneStatus: (caseId: string, body: StatusChangeBody) => Promise<PhoneStatusChangeOutcome>;
  /** Versions, review positions and availability, for phone status wording. */
  phoneReview: PhoneReviewContext;
  /** Reference clock for relative labels: the real clock for phone cases, the demo clock otherwise. */
  clockFor: (caseId: string) => Date;
}

const CaseStoreContext = createContext<CaseStoreValue | null>(null);

const DEMO_IDS: ReadonlySet<string> = new Set(CASES.map((c) => c.id));

const IDLE: PhoneCaseState = {
  status: "idle",
  connected: false,
  error: null,
  rejected: 0,
  collisions: [],
  loadedAt: null,
  review: {},
  statementVersion: null,
  statusChanges: null,
  reviewTokenHeld: false,
  savedNotReloaded: null,
  statusChangeInFlight: null,
};

interface CaseProviderProps {
  children: ReactNode;
  /** Real clock, injectable for tests. */
  now?: () => Date;
}

const realNow = () => new Date();

/**
 * Explicit: a superseded reload has loaded nothing, so it is pending (the
 * newer request reports its own outcome), never "loaded".
 */
function reloadOutcome(loaded: "loaded" | "failed" | "superseded"): ReloadOutcome {
  switch (loaded) {
    case "loaded":
      return "loaded";
    case "failed":
      return "failed";
    case "superseded":
      return "pending";
  }
}

export function CaseProvider({ children, now = realNow }: CaseProviderProps) {
  // Demonstration cases are available synchronously, exactly as before.
  const [demoCases, setCases] = useState<CaseRecord[]>(CASES);
  const [phoneCases, setPhoneCases] = useState<CaseRecord[]>([]);
  const [phone, setPhone] = useState<PhoneCaseState>(IDLE);

  // The dashboard token lives only in this ref: not in state that could be
  // serialised, not in localStorage, sessionStorage, cookies or the URL. It is
  // gone after a page reload.
  const tokenRef = useRef<string | null>(null);
  // The case review token is held separately, under the same rules. It is
  // only ever sent on a status change (POST), never with GET /api/cases, and
  // it is forgotten on disconnect, on reload, when the server stops offering
  // status changes, on request, and when the server refuses it (401).
  const reviewTokenRef = useRef<string | null>(null);
  const requestRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  // The last saved status change not yet followed by a completed, successful reload.
  const savedRef = useRef<SavedChange | null>(null);
  // Synchronous lock for status changes in this tab (mirrored in
  // phone.statusChangeInFlight for the UI). Taken before the POST is sent;
  // released when a refusal needs no reload, or when a reload completes
  // (successfully or not). A superseded reload never releases it: the
  // replacement does. A disabled button alone cannot stop two calls made
  // before React re-renders; this can.
  // `reloadFrom` is null while the POST is unresolved; then the request
  // number of the reload this operation needs. Only a load started at or
  // after it can release the lock, so an older refresh finishing while the
  // POST is pending never does.
  const lockRef = useRef<{ caseId: string; reloadFrom: number | null } | null>(null);
  const inFlightView = () => (lockRef.current ? { caseId: lockRef.current.caseId } : null);
  /** Release the lock if this completed load is the one its operation waits for. */
  const releaseLockAfter = (request: number | null) => {
    const lock = lockRef.current;
    if (!lock || lock.reloadFrom === null) return;
    if (request !== null && request < lock.reloadFrom) return;
    lockRef.current = null;
  };

  /**
   * Load phone cases. "superseded": a newer request, a disconnect or unmount
   * took over, and that request reports its own outcome.
   */
  const load = useCallback(async (): Promise<"loaded" | "failed" | "superseded"> => {
    const token = tokenRef.current;
    if (!token) {
      // Disconnected: nothing to reload, so an operation waiting on it ends.
      releaseLockAfter(null);
      setPhone((prev) => ({ ...prev, statusChangeInFlight: inFlightView() }));
      return "failed";
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const request = ++requestRef.current;
    const saved = savedRef.current;
    setPhone((prev) => ({
      ...prev,
      status: "loading",
      connected: true,
      error: null,
      // Nothing is loaded yet: a saved change stays reported as saved, with its reload pending.
      savedNotReloaded: saved ? { ...saved, reload: "pending" } : null,
    }));

    let result: Awaited<ReturnType<typeof fetchPhoneCases>>;
    try {
      result = await fetchPhoneCases(token, controller.signal);
    } catch {
      return "superseded"; // Aborted by a newer request, a disconnect or unmount.
    }
    if (request !== requestRef.current) return "superseded";

    if (!result.ok) {
      // The reload completed (unsuccessfully): an operation waiting on it ends.
      // A saved change stays reported as saved, and stays paused, below.
      releaseLockAfter(request);
      // Stale phone cases are never kept: after a server restart the same
      // reference can belong to a different caller.
      setPhoneCases([]);
      if (result.error === "unauthorized") tokenRef.current = null;
      reviewTokenRef.current = null;
      setPhone({
        ...IDLE,
        status: "error",
        connected: tokenRef.current !== null,
        error: result.error,
        // A change already saved stays reported as saved.
        savedNotReloaded: savedRef.current ? { ...savedRef.current, reload: "failed" } : null,
        statusChangeInFlight: inFlightView(),
      });
      return "failed";
    }

    const seen = new Set<string>();
    const collisions: string[] = [];
    const accepted: CaseRecord[] = [];
    for (const c of result.cases) {
      if (DEMO_IDS.has(c.id)) {
        collisions.push(c.id);
      } else if (!seen.has(c.id)) {
        seen.add(c.id);
        accepted.push(c);
      } else {
        collisions.push(c.id);
      }
    }
    if (result.statusChanges !== "enabled") reviewTokenRef.current = null;
    const review: Record<string, PhoneCaseReview> = {};
    for (const c of accepted) {
      const entry = result.review[c.id];
      if (entry) review[c.id] = entry;
    }
    savedRef.current = null;
    releaseLockAfter(request); // the reload completed successfully
    setPhoneCases(accepted);
    setPhone({
      status: "ready",
      connected: true,
      error: null,
      rejected: result.rejected,
      collisions,
      loadedAt: now(),
      review,
      statementVersion: result.statementVersion,
      statusChanges: result.statusChanges,
      reviewTokenHeld: reviewTokenRef.current !== null,
      savedNotReloaded: null,
      statusChangeInFlight: inFlightView(),
    });
    return "loaded";
  }, [now]);

  const connectPhoneCases = useCallback(
    (token: string) => {
      const trimmed = token.trim();
      if (trimmed === "") return;
      tokenRef.current = trimmed;
      void load();
    },
    [load],
  );

  const refreshPhoneCases = useCallback(() => {
    void load();
  }, [load]);

  const disconnectPhoneCases = useCallback(() => {
    abortRef.current?.abort();
    requestRef.current += 1;
    tokenRef.current = null;
    reviewTokenRef.current = null;
    savedRef.current = null;
    setPhoneCases([]);
    // A POST already sent is not cancelled: the lock stays until it resolves
    // (its reload then finds no token and releases it). An operation already
    // waiting for a reload ends here: that reload was just cancelled.
    if (lockRef.current?.reloadFrom !== null) lockRef.current = null;
    setPhone({ ...IDLE, statusChangeInFlight: inFlightView() });
  }, []);

  const setReviewToken = useCallback((token: string) => {
    const trimmed = token.trim();
    if (trimmed === "" || tokenRef.current === null) return;
    reviewTokenRef.current = trimmed;
    setPhone((prev) => ({ ...prev, reviewTokenHeld: true }));
  }, []);

  const forgetReviewToken = useCallback(() => {
    reviewTokenRef.current = null;
    setPhone((prev) => ({ ...prev, reviewTokenHeld: false }));
  }, []);

  const changePhoneStatus = useCallback(
    async (caseId: string, body: StatusChangeBody): Promise<PhoneStatusChangeOutcome> => {
      // One status change at a time in this tab, checked synchronously.
      if (lockRef.current !== null || savedRef.current !== null) return { ok: false, error: "in_progress" };
      const reviewToken = reviewTokenRef.current;
      if (reviewToken === null || tokenRef.current === null) return { ok: false, error: "unauthorized" };
      const lock: { caseId: string; reloadFrom: number | null } = { caseId, reloadFrom: null };
      lockRef.current = lock;
      setPhone((prev) => ({ ...prev, statusChangeInFlight: { caseId } }));
      let result: StatusChangeResult;
      try {
        result = await postStatusChange(reviewToken, caseId, body);
      } catch {
        // Not expected (postStatusChange maps every failure), but never leave
        // the lock stuck: treat it as an ambiguous result and reload.
        result = { ok: false, error: "network" };
      }
      if (result.ok) {
        // Saved on the server. Whatever happens to the reload, this change
        // is reported as saved, never as failed.
        savedRef.current = { caseId: result.caseId, revision: result.revision, recordedAt: result.recordedAt };
        lock.reloadFrom = requestRef.current + 1; // the reload started next
        return { ...result, reload: reloadOutcome(await load()) };
      }
      if (result.error === "unauthorized") {
        reviewTokenRef.current = null;
        setPhone((prev) => ({ ...prev, reviewTokenHeld: false }));
      }
      if (NO_RELOAD_ERRORS.includes(result.error)) {
        // Definitively not saved, and nothing to reload: release now.
        if (lockRef.current === lock) {
          lockRef.current = null;
          setPhone((prev) => ({ ...prev, statusChangeInFlight: null }));
        }
        return result;
      }
      // Refused, or an ambiguous network result: the lock is held until a
      // reload completes (released in load()).
      lock.reloadFrom = requestRef.current + 1;
      return { ...result, reload: reloadOutcome(await load()) };
    },
    [load],
  );

  useEffect(() => () => abortRef.current?.abort(), []);

  const cases = useMemo(() => [...phoneCases, ...demoCases], [phoneCases, demoCases]);

  const getCase = useCallback(
    (id: string) => cases.find((c) => c.id === id),
    [cases],
  );

  const phoneIds = useMemo(() => new Set(phoneCases.map((c) => c.id)), [phoneCases]);
  const clockFor = useCallback(
    (caseId: string) => (phoneIds.has(caseId) ? now() : DEMO_NOW),
    [phoneIds, now],
  );

  const updateStatus = useCallback((id: string, status: CaseStatus) => {
    setCases((prev) =>
      prev.map((c) =>
        c.id === id && !isPhoneCase(c) && c.status !== status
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
        if (c.id !== caseId || isPhoneCase(c)) return c;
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

  // Awaiting and Ready cases, plus Active phone intake cases ("Needs officer
  // review"). Active demonstration cases are not added, so the demonstration
  // queue is unchanged.
  const attentionCases = useMemo(
    () => cases.filter((c) => c.status === "Awaiting" || c.status === "Ready" || (c.status === "Active" && isPhoneCase(c))),
    [cases],
  );

  const phoneReview = useMemo<PhoneReviewContext>(
    () => ({ statementVersion: phone.statementVersion, statusChanges: phone.statusChanges, review: phone.review }),
    [phone.statementVersion, phone.statusChanges, phone.review],
  );

  const value: CaseStoreValue = {
    cases,
    getCase,
    updateStatus,
    updateEvidence,
    counts,
    openCount,
    attentionCases,
    phone,
    connectPhoneCases,
    refreshPhoneCases,
    disconnectPhoneCases,
    setReviewToken,
    forgetReviewToken,
    changePhoneStatus,
    phoneReview,
    clockFor,
  };

  return <CaseStoreContext.Provider value={value}>{children}</CaseStoreContext.Provider>;
}

export function useCases(): CaseStoreValue {
  const ctx = useContext(CaseStoreContext);
  if (!ctx) throw new Error("useCases must be used within CaseProvider");
  return ctx;
}
