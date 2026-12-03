/**
 * TEST FIXTURES ONLY. These imitate the JSON the VoxCase server's
 * GET /api/cases returns (toPhoneCaseProjection output). They are used to mock
 * fetch in tests and are never bundled into the app or shown as real cases.
 */
import { vi } from "vitest";

export const TEST_TOKEN = "dashboard-token-for-frontend-tests-0123";

export function phoneCaseJson(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const id = (overrides.id as string | undefined) ?? "VC-3001";
  return {
    id,
    origin: "phone",
    category: "Disputed bill",
    location: "Lekki",
    state: "Lagos",
    jurisdiction: "Not yet determined",
    discoAsReported: "Eko",
    status: "Active",
    created: "2026-12-05",
    updated: "2026-12-05",
    nextAction: "Review phone intake",
    reportedSummary: "My November bill is twice the usual amount",
    confirmedFacts: ["Type of problem: Disputed bill", "State: Lagos", "Area: Lekki"],
    verifiedFacts: [],
    timeline: [{ date: "2026-12-05", title: "Phone intake confirmed by caller", provenance: "recorded" }],
    evidence: [{ id: "e1", label: "November bill", status: "missing", hint: "Mentioned on the call; not yet received" }],
    recommendedActions: [
      "Review the confirmed phone intake.",
      "Determine the regulatory route before preparing any submission.",
    ],
    regulatoryRoute: "Not yet determined.",
    activity: [{ title: "Phone intake confirmed by caller", caseId: id, at: "2026-12-05T10:40:00+01:00" }],
    ...overrides,
  };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Replace global fetch with a mock. Every test restores it. */
export function mockFetch(impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(impl);
}
