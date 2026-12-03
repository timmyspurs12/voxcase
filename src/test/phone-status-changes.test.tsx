/**
 * Phone case status changes in the dashboard: the case review token, phone
 * status wording, confirmation dialogs, and that nothing is shown as saved
 * before the server answers 200. fetch is mocked with a small scripted
 * TEST server imitating GET /api/cases and POST /api/cases/:id/status; no
 * real server, network or telephone call is involved.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "./renderApp";
import { jsonResponse, mockFetch, phoneCaseJson, TEST_TOKEN } from "./phoneCaseFixtures";
import {
  phoneStatusActions,
  phoneStatusLabel,
  readyReviewState,
  statusChangeBlocker,
  versionAlignment,
  type PhoneReviewContext,
} from "../selectors/phoneStatus";
import { NO_RELOAD_ERRORS, postStatusChange, statusChangePath } from "../api/phoneCases";

const REVIEW_TOKEN = "case-review-token-for-frontend-tests-XYZ";
const REAL_NOW = () => new Date("2026-12-05T12:00:00+01:00");
const main = () => screen.getByRole("main");

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

type Status = "Active" | "Awaiting" | "Ready" | "Documented";
interface FakeCase {
  status: Status;
  revision: number;
  reviewed: number | null;
}

interface Call {
  method: string;
  url: string;
  authorization: string | null;
  body: unknown;
}

/**
 * A scripted server. `post` decides the POST response; by default a change
 * is accepted and applied, so the following GET shows it.
 */
function fakeServer(
  options: {
    cases?: Record<string, FakeCase>;
    statementVersion?: number;
    statusChanges?: "enabled" | "not_configured" | "server_outdated";
    post?: (id: string, body: Record<string, unknown>, server: { cases: Record<string, FakeCase> }) => Response | "accept" | Promise<Response>;
  } = {},
) {
  const state: {
    cases: Record<string, FakeCase>;
    statementVersion: number;
    statusChanges: "enabled" | "not_configured" | "server_outdated";
    /** When set, GET /api/cases fails this way instead of answering. */
    getFailure: (() => Promise<Response>) | null;
  } = {
    cases: options.cases ?? { "VC-3001": { status: "Active", revision: 0, reviewed: null } },
    statementVersion: options.statementVersion ?? 1,
    statusChanges: options.statusChanges ?? "enabled",
    getFailure: null,
  };
  const calls: Call[] = [];
  const spy = mockFetch(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const authorization = new Headers(init?.headers).get("Authorization");
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, authorization, body });
    if (method === "GET") {
      if (state.getFailure) return state.getFailure();
      const ids = Object.keys(state.cases);
      return jsonResponse({
        cases: ids.map((id) => phoneCaseJson({ id, status: state.cases[id].status })),
        review: Object.fromEntries(ids.map((id) => [id, { revision: state.cases[id].revision, reviewedStatementVersion: state.cases[id].reviewed }])),
        statementVersion: state.statementVersion,
        statusChanges: state.statusChanges,
      });
    }
    const id = decodeURIComponent(url.split("/")[3]);
    const decided = options.post ? await options.post(id, body, state) : "accept";
    if (decided !== "accept") return decided;
    const c = state.cases[id];
    c.revision += 1;
    c.status = body.toStatus;
    c.reviewed = body.toStatus === "Ready" ? (body.statementVersion as number) : null;
    return jsonResponse({ caseId: id, revision: c.revision, status: c.status, recordedAt: "2026-12-05T11:00:00.000Z" });
  });
  return { state, calls, spy };
}

async function connect(user: ReturnType<typeof userEvent.setup>) {
  await user.type(within(main()).getByLabelText("Dashboard token"), TEST_TOKEN);
  await user.click(within(main()).getByRole("button", { name: "Connect" }));
  await within(main()).findByText(/phone intake cases? loaded/);
}

async function enterReviewToken(user: ReturnType<typeof userEvent.setup>) {
  await user.type(within(main()).getByLabelText("Case review token"), REVIEW_TOKEN);
  await user.click(within(main()).getByRole("button", { name: "Use review token" }));
  await within(main()).findByText(/A case review token is held in this tab/);
}

async function go(router: ReturnType<typeof renderApp>["router"], path: string) {
  await act(async () => {
    await router.navigate(path);
  });
}

async function setup(options: Parameters<typeof fakeServer>[0] = {}, withReviewToken = true) {
  const server = fakeServer(options);
  const user = userEvent.setup();
  const view = renderApp("/settings", { now: REAL_NOW });
  await connect(user);
  if (withReviewToken) await enterReviewToken(user);
  return { ...view, user, ...server };
}

const posts = (calls: Call[]) => calls.filter((c) => c.method === "POST");
const gets = (calls: Call[]) => calls.filter((c) => c.method === "GET");

describe("case review token in Settings", () => {
  it("is offered only when connected and the server reports status changes enabled, and says it is not personal identification", async () => {
    const { user } = await setup({}, false);
    const input = within(main()).getByLabelText("Case review token") as HTMLInputElement;
    expect(input.type).toBe("password");
    expect(input.autocomplete).toBe("off");
    expect(within(main()).getByText(/not personal identification: a recorded change does not say who made it/)).toBeTruthy();
    await user.click(within(main()).getByRole("button", { name: "Disconnect" }));
    expect(within(main()).queryByLabelText("Case review token")).toBeNull();
  });

  it("is not offered before connecting", () => {
    fakeServer();
    renderApp("/settings", { now: REAL_NOW });
    expect(within(main()).queryByLabelText("Case review token")).toBeNull();
  });

  it("when the server has no review token, explains the server change needed and offers no input", async () => {
    await setup({ statusChanges: "not_configured" }, false);
    expect(within(main()).queryByLabelText("Case review token")).toBeNull();
    expect(
      within(main()).getByText(
        /must set CASE_REVIEW_TOKEN and restart the server; a token entered in this browser cannot enable them/,
      ),
    ).toBeTruthy();
  });

  it("is kept out of state, storage, cookies, the URL and the page, and is never sent with GET", async () => {
    const { calls, user, router } = await setup();
    expect(document.body.innerHTML).not.toContain(REVIEW_TOKEN);
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
    expect(JSON.stringify(router.state)).not.toContain(REVIEW_TOKEN);
    await user.click(within(main()).getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(gets(calls).length).toBe(2));
    for (const call of gets(calls)) expect(call.authorization).toBe(`Bearer ${TEST_TOKEN}`);
    expect(posts(calls)).toHaveLength(0);
  });

  it("is forgotten on request and on disconnect", async () => {
    const { user } = await setup();
    await user.click(within(main()).getByRole("button", { name: "Forget review token" }));
    expect(within(main()).getByLabelText("Case review token")).toBeTruthy();
    await enterReviewToken(user);
    await user.click(within(main()).getByRole("button", { name: "Disconnect" }));
    await connect(user);
    expect((within(main()).getByLabelText("Case review token") as HTMLInputElement).value).toBe("");
  });

  it("is gone after a reload (a new app instance)", async () => {
    const first = await setup();
    first.unmount();
    renderApp("/settings", { now: REAL_NOW });
    expect(within(main()).getByLabelText("Dashboard token")).toBeTruthy();
    expect(within(main()).queryByText(/A case review token is held/)).toBeNull();
  });
});

describe("phone status wording", () => {
  it("uses phone labels in the case list and Case Detail, and leaves demo labels unchanged", async () => {
    const { router } = await setup({
      cases: {
        "VC-3001": { status: "Active", revision: 0, reviewed: null },
        "VC-3002": { status: "Awaiting", revision: 1, reviewed: null },
        "VC-3003": { status: "Ready", revision: 1, reviewed: 1 },
        "VC-3004": { status: "Documented", revision: 2, reviewed: null },
      },
    });
    await go(router, "/cases");
    const row = (id: string) => within(main()).getByRole("link", { name: id }).closest("tr")!;
    expect(within(row("VC-3001")).getByText("Needs officer review")).toBeTruthy();
    expect(within(row("VC-3002")).getByText("Waiting for caller")).toBeTruthy();
    expect(within(row("VC-3003")).getByText("Draft ready for caller")).toBeTruthy();
    expect(within(row("VC-3004")).getByText("Caller reports sending")).toBeTruthy();
    expect(within(row("VC-2041")).queryByText(/officer review|caller/i)).toBeNull();
    await go(router, "/cases/VC-3003");
    expect(within(main()).getAllByText("Draft ready for caller").length).toBeGreaterThan(0);
    expect(within(main()).getByText(/The draft was reviewed against statement version 1\./)).toBeTruthy();
  });

  it("an outdated review is labelled Re-review needed, and a newer server version freezes changes with 'Review version unconfirmed'", () => {
    const base: PhoneReviewContext = { statementVersion: 2, statusChanges: "enabled", review: { "VC-1": { revision: 1, reviewedStatementVersion: 1 } } };
    const ready = { id: "VC-1", status: "Ready" as const };
    // Dashboard at version 2, server at 2, reviewed at 1: re-review needed.
    expect(phoneStatusLabel(ready, base, 2)).toBe("Re-review needed");
    expect(readyReviewState(base, "VC-1", 2)).toBe("outdated");
    // Reviewed at the current version: exact equality only.
    expect(phoneStatusLabel(ready, { ...base, review: { "VC-1": { revision: 1, reviewedStatementVersion: 2 } } }, 2)).toBe("Draft ready for caller");
    // A review "newer" than the server is never treated as current.
    expect(phoneStatusLabel(ready, { ...base, review: { "VC-1": { revision: 1, reviewedStatementVersion: 3 } } }, 2)).toBe("Review version unconfirmed");
    // Dashboard and server disagree: unconfirmed, whatever the review.
    expect(phoneStatusLabel(ready, { ...base, review: { "VC-1": { revision: 1, reviewedStatementVersion: 2 } } }, 1)).toBe("Review version unconfirmed");
    expect(phoneStatusLabel(ready, { ...base, review: { "VC-1": { revision: 1, reviewedStatementVersion: 2 } } }, 3)).toBe("Review version unconfirmed");
    // Server frozen.
    expect(phoneStatusLabel(ready, { ...base, statusChanges: "server_outdated", review: { "VC-1": { revision: 1, reviewedStatementVersion: 2 } } }, 2)).toBe(
      "Review version unconfirmed",
    );
  });

  it("explains each blocker without always saying reload", () => {
    const ctx = (statementVersion: number | null, statusChanges: PhoneReviewContext["statusChanges"]): PhoneReviewContext => ({ statementVersion, statusChanges, review: {} });
    expect(versionAlignment(2, 1)).toBe("dashboard_outdated");
    expect(versionAlignment(1, 2)).toBe("server_older");
    expect(versionAlignment(1, 1)).toBe("aligned");
    expect(statusChangeBlocker(ctx(1, "enabled"), 1)).toBeNull();
    expect(statusChangeBlocker(ctx(2, "enabled"), 1)).toMatch(/Reload the page; if this message remains, the dashboard deployment needs updating\./);
    const serverOlder = statusChangeBlocker(ctx(1, "enabled"), 2);
    expect(serverOlder).toMatch(/The VoxCase server needs updating\./);
    expect(serverOlder).not.toMatch(/reload/i);
    const frozen = statusChangeBlocker(ctx(1, "server_outdated"), 1);
    expect(frozen).toMatch(/A compatible server release is needed/);
    expect(frozen).not.toMatch(/reload/i);
    expect(statusChangeBlocker(ctx(1, "not_configured"), 1)).toMatch(/set CASE_REVIEW_TOKEN and restart the server/);
    expect(statusChangeBlocker(ctx(null, "unsupported"), 1)).toMatch(/does not support phone case status changes/);
  });

  it("offers exactly the permitted changes for each status, with the version disclosed when sending after an outdated review", () => {
    const ctx: PhoneReviewContext = { statementVersion: 2, statusChanges: "enabled", review: { "VC-1": { revision: 3, reviewedStatementVersion: 1 } } };
    const reasons = (status: Status) => phoneStatusActions({ id: "VC-1", status }, ctx).map((a) => `${a.reason}>${a.toStatus}`);
    expect(reasons("Active")).toEqual(["draft_reviewed>Ready", "caller_input_needed>Awaiting"]);
    expect(reasons("Awaiting")).toEqual(["caller_got_in_touch>Active"]);
    expect(reasons("Ready")).toEqual(["caller_reported_sending>Documented", "caller_input_needed>Awaiting", "returned_for_review>Active"]);
    expect(reasons("Documented")).toEqual(["reopened>Active"]);
    const send = phoneStatusActions({ id: "VC-1", status: "Ready" }, ctx)[0];
    expect(send.needsCallerReference).toBe(true);
    expect(send.dialogBody).toMatch(/reviewed against statement version 1; the current statement version is 2\./);
    expect(phoneStatusActions({ id: "VC-1", status: "Active" }, ctx)[0].statementVersion).toBe(2);
    expect(phoneStatusActions({ id: "VC-1", status: "Documented" }, ctx)[0].dialogBody).toMatch(/^Use only to correct a record made in error\./);
  });
});

describe("recording a status change", () => {
  it("confirms in a dialog, sends only the review token, shows nothing as saved until 200, then reloads from the server", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { user, router, calls } = await setup({
      post: async () => {
        await gate;
        return "accept" as unknown as Response;
      },
    });
    await go(router, "/cases/VC-3001");
    await user.click(within(main()).getByRole("button", { name: "Record draft reviewed" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/statement version 1\)\. This records the review only: nothing is sent, nothing is verified/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Record review" }));

    // In flight: no optimistic change anywhere.
    expect(within(dialog).getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
    expect(within(main()).getAllByText("Needs officer review").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Saved on the server/)).toBeNull();

    const post = posts(calls)[0];
    expect(post.url).toBe("/api/cases/VC-3001/status");
    expect(post.authorization).toBe(`Bearer ${REVIEW_TOKEN}`);
    expect(post.body).toEqual({ expectedRevision: 0, toStatus: "Ready", reason: "draft_reviewed", statementVersion: 1 });

    const getsBefore = gets(calls).length;
    await act(async () => release());
    await screen.findByText(/Saved on the server: VC-3001 record draft reviewed/);
    expect(gets(calls).length).toBe(getsBefore + 1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(within(main()).getAllByText("Draft ready for caller").length).toBeGreaterThan(0);
    // The phone case still has no verified facts, received evidence or route.
    expect(within(main()).getByText(/Nothing in this case has been independently verified/)).toBeTruthy();
    expect(within(main()).getByText("Not determined")).toBeTruthy();
    expect((within(main()).getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  });

  it("needs the case reference from the caller for 'Caller got in touch', sends it once, and never keeps or shows it", async () => {
    const typed = "vc 3001";
    const { user, router, calls } = await setup({ cases: { "VC-3001": { status: "Awaiting", revision: 1, reviewed: null } } });
    await go(router, "/cases/VC-3001");
    await user.click(within(main()).getByRole("button", { name: "Caller got in touch" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("A case reference does not authorise sharing the draft or case details.")).toBeTruthy();
    expect(within(dialog).getByText(/it is not stored and it does not identify or verify the caller/)).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: "Record contact" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await user.type(within(dialog).getByLabelText("Case reference given by the caller"), typed);
    expect(confirm.disabled).toBe(false);
    await user.click(confirm);
    await screen.findByText(/Saved on the server/);
    expect(posts(calls)[0].body).toEqual({ expectedRevision: 1, toStatus: "Active", reason: "caller_got_in_touch", callerReference: typed });
    expect(document.body.innerHTML).not.toContain(typed);
    expect(within(main()).getAllByText("Needs officer review").length).toBeGreaterThan(0);
  });

  it("a reference mismatch is reported as not saved, keeps the dialog open and clears the typed reference", async () => {
    const { user, router, calls } = await setup({
      cases: { "VC-3001": { status: "Ready", revision: 1, reviewed: 1 } },
      post: () => jsonResponse({ error: "caller_reference_mismatch" }, 422),
    });
    await go(router, "/cases/VC-3001");
    await user.click(within(main()).getByRole("button", { name: "Caller reports sending" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/VoxCase did not send it, and this does not record any reply\. The draft was reviewed against statement version 1\./)).toBeTruthy();
    await user.type(within(dialog).getByLabelText("Case reference given by the caller"), "VC-3009");
    await user.click(within(dialog).getByRole("button", { name: "Record sending" }));
    expect(await within(dialog).findByRole("alert")).toHaveProperty("textContent", "Not saved. The reference does not match this case. Check it with the caller.");
    expect((within(dialog).getByLabelText("Case reference given by the caller") as HTMLInputElement).value).toBe("");
    expect(screen.queryByText(/Saved on the server/)).toBeNull();
    expect(gets(calls).length).toBe(2); // reloaded after the refusal
    expect(within(main()).getAllByText("Draft ready for caller").length).toBeGreaterThan(0);
  });

  it("a revision conflict reloads; a 400 does not; a 401 forgets the review token", async () => {
    let answer: Response = jsonResponse({ error: "revision_conflict" }, 409);
    const { user, router, calls } = await setup({ post: () => answer });
    await go(router, "/cases/VC-3001");
    const attempt = async () => {
      await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
      return within(screen.getByRole("dialog")).findByRole("alert");
    };
    expect((await attempt()).textContent).toMatch(/^Not saved\. The case changed since it was loaded\./);
    expect(gets(calls).length).toBe(2);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    answer = new Response(JSON.stringify({ error: "Bad request" }), { status: 400, headers: { "content-type": "application/json" } });
    expect((await attempt()).textContent).toBe("Not saved. The server could not accept the request.");
    expect(gets(calls).length).toBe(2);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    answer = new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { "content-type": "application/json" } });
    expect((await attempt()).textContent).toMatch(/case review token was not accepted and has been forgotten/);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect((within(main()).getByRole("button", { name: "Mark waiting for caller" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(main()).getByText(/To record a change, enter the case review token in/)).toBeTruthy();
    await go(router, "/settings");
    expect(within(main()).getByLabelText("Case review token")).toBeTruthy();
  });

  it("a saved change (200) followed by a failed reload is reported as saved, never as failed", async () => {
    const { user, router, calls, state } = await setup({
      post: (_id, _body, server) => {
        // The server saves the change; the follow-up GET then fails.
        state.getFailure = () => Promise.reject(new TypeError("Failed to fetch"));
        void server;
        return "accept";
      },
    });
    await go(router, "/cases/VC-3001");
    await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));

    // Toast and the page both say it was saved, and that the reload failed.
    await waitFor(() => expect(screen.getAllByText("Saved on the server, but the cases could not be reloaded.").length).toBe(2));
    expect(posts(calls)).toHaveLength(1);
    expect(gets(calls).at(-1)?.method).toBe("GET"); // the reload was attempted after the POST
    expect(calls.at(-1)?.method).toBe("GET");
    expect(state.cases["VC-3001"]).toMatchObject({ status: "Awaiting", revision: 1 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(within(main()).getByRole("heading", { level: 1 }).textContent).toBe("Case not shown");
    expect(within(main()).getByText(/The status change for VC-3001 was recorded on the VoxCase server at 12:00\./)).toBeTruthy();
    expect(within(main()).getByText(/there is no need to record the change again/)).toBeTruthy();
    expect(within(main()).getByText("Could not reach the VoxCase server.")).toBeTruthy();
    // Never reported as a failed or unsaved change, and not "Case not found".
    expect(document.body.textContent).not.toMatch(/Not saved|not found|could not be saved|failed to save/i);

    // The other pages say the same while the cases are not loaded.
    await go(router, "/cases");
    expect(within(main()).getByText("Saved on the server, but the cases could not be reloaded.")).toBeTruthy();
    expect(within(main()).getByText("Could not reach the VoxCase server.")).toBeTruthy();

    // A failed retry keeps the notice; a successful reload clears it.
    await user.click(within(main()).getByRole("button", { name: "Reload cases" }));
    await within(main()).findByText("Could not reach the VoxCase server.");
    expect(within(main()).getByText("Saved on the server, but the cases could not be reloaded.")).toBeTruthy();
    state.getFailure = null;
    await user.click(within(main()).getByRole("button", { name: "Reload cases" }));
    await within(main()).findByText(/1 phone intake case loaded/);
    expect(within(main()).queryByText("Saved on the server, but the cases could not be reloaded.")).toBeNull();
    // A later, unrelated failed refresh does not report the old change again.
    state.getFailure = () => Promise.reject(new TypeError("Failed to fetch"));
    await user.click(within(main()).getByRole("button", { name: "Refresh" }));
    await within(main()).findByText("Could not reach the VoxCase server.");
    // (The toast from the original save may still be fading; the page notice must not return.)
    expect(within(main()).queryByText("Saved on the server, but the cases could not be reloaded.")).toBeNull();
    state.getFailure = null;
    await user.click(within(main()).getByRole("button", { name: "Try again" }));
    await within(main()).findByText(/1 phone intake case loaded/);
    await go(router, "/cases/VC-3001");
    expect(within(main()).getAllByText("Waiting for caller").length).toBeGreaterThan(0);
    expect(posts(calls)).toHaveLength(1); // nothing was recorded twice
  });

  it("a successful reload after a saved change shows the plain saved message, never the reload warning", async () => {
    const { user, router } = await setup();
    await go(router, "/cases/VC-3001");
    await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
    await screen.findByText(/Saved on the server: VC-3001/);
    expect(screen.queryByText("Saved on the server, but the cases could not be reloaded.")).toBeNull();
  });

  it("a dashboard behind the server version disables every change and explains reloading", async () => {
    const { router } = await setup({ statementVersion: 2, cases: { "VC-3001": { status: "Ready", revision: 1, reviewed: 2 } } });
    await go(router, "/cases/VC-3001");
    for (const name of ["Caller reports sending", "Mark waiting for caller", "Return for officer review"]) {
      expect((within(main()).getByRole("button", { name }) as HTMLButtonElement).disabled, name).toBe(true);
    }
    expect(within(main()).getAllByText("Review version unconfirmed").length).toBeGreaterThan(0);
    expect(within(main()).getByText(/this dashboard shows statement version 1 but the server uses version 2\. Reload the page/)).toBeTruthy();
  });

  it("a frozen server (server_outdated) disables every change and forgets the review token", async () => {
    const server = fakeServer({ statusChanges: "server_outdated", cases: { "VC-3001": { status: "Ready", revision: 1, reviewed: 1 } } });
    const user = userEvent.setup();
    const { router } = renderApp("/settings", { now: REAL_NOW });
    await connect(user);
    expect(within(main()).queryByLabelText("Case review token")).toBeNull();
    expect(within(main()).getByText(/A compatible server release is needed/)).toBeTruthy();
    await go(router, "/cases/VC-3001");
    expect((within(main()).getByRole("button", { name: "Caller reports sending" }) as HTMLButtonElement).disabled).toBe(true);
    expect(posts(server.calls)).toHaveLength(0);
  });

  it("the Consumer view stays unavailable for phone cases in every status", async () => {
    const { router } = await setup({
      cases: {
        "VC-3001": { status: "Ready", revision: 1, reviewed: 1 },
        "VC-3002": { status: "Documented", revision: 2, reviewed: null },
      },
    });
    for (const id of ["VC-3001", "VC-3002"]) {
      await go(router, `/status?case=${id}`);
      expect(within(main()).getByText(/The consumer view is not available for phone intake cases yet/)).toBeTruthy();
      expect(within(main()).queryByText(/You have sent your complaint letter|Your letter is being checked/)).toBeNull();
      expect(screen.queryByTestId("consumer-status")).toBeNull();
    }
  });
});

describe("Overview and Documents wording", () => {
  it("Overview does not count reviewed phone drafts as letters awaiting review, and names phone cases needing review", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { router } = await setup({
        cases: {
          "VC-3001": { status: "Ready", revision: 1, reviewed: 1 },
          "VC-3002": { status: "Active", revision: 0, reviewed: null },
        },
      });
      await go(router, "/");
      await act(async () => {
        vi.advanceTimersByTime(700);
      });
      const subtitle = await within(main()).findByText(/are waiting on customers/);
      expect(subtitle.textContent).toMatch(/1 reviewed phone intake draft is with the caller to decide whether to send\./);
      expect(subtitle.textContent).toMatch(/1 phone intake case needs officer review\./);
      expect(within(main()).getByText(/includes 1 phone intake draft with the caller/)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("Documents states the review position for each phone status, above an unchanged statement", async () => {
    const { router, user } = await setup({
      cases: {
        "VC-3001": { status: "Active", revision: 0, reviewed: null },
        "VC-3002": { status: "Ready", revision: 1, reviewed: 1 },
        "VC-3003": { status: "Documented", revision: 2, reviewed: null },
      },
    });
    await go(router, "/documents?case=VC-3001");
    expect(within(main()).getByText(/Not yet reviewed by a case officer\. This is statement version 1\./)).toBeTruthy();
    const statement = within(main()).getByRole("article", { name: "Customer complaint statement" }).textContent;
    const select = within(main()).getByRole("combobox", { name: "Select case for document" });
    await user.selectOptions(select, "VC-3002");
    expect(within(main()).getByText(/Reviewed by a case officer against statement version 1, the version shown here\./)).toBeTruthy();
    // The statement itself is the same text whatever the status: review notes sit outside it.
    expect(within(main()).getByRole("article", { name: "Customer complaint statement" }).textContent).toBe(statement!.replaceAll("VC-3001", "VC-3002"));
    await user.selectOptions(select, "VC-3003");
    expect(within(main()).getByText(/may differ from what the caller sent/)).toBeTruthy();
    expect(within(main()).getByRole("article", { name: "Customer complaint statement" }).textContent).not.toMatch(/statement version|Caller reports|case officer|reviewed against/i);
  });
});

describe("postStatusChange", () => {
  it("encodes the case id, maps every server answer, and treats an unknown 404 as unavailable", async () => {
    expect(statusChangePath("VC-3001")).toBe("/api/cases/VC-3001/status");
    expect(statusChangePath("a/b?c")).toBe("/api/cases/a%2Fb%3Fc/status");
    const cases: Array<[Response, unknown]> = [
      [jsonResponse({ caseId: "VC-3001", revision: 1, status: "Awaiting", recordedAt: "2026-12-05T11:00:00.000Z" }), { ok: true, caseId: "VC-3001", revision: 1, status: "Awaiting", recordedAt: "2026-12-05T11:00:00.000Z" }],
      [jsonResponse({ caseId: "VC-3002", revision: 1, status: "Awaiting", recordedAt: "2026-12-05T11:00:00.000Z" }), { ok: false, error: "malformed" }],
      [jsonResponse({ caseId: "VC-3001", revision: 1, status: "Closed", recordedAt: "2026-12-05T11:00:00.000Z" }), { ok: false, error: "malformed" }],
      [jsonResponse({ error: "revision_conflict" }, 409), { ok: false, error: "revision_conflict" }],
      [jsonResponse({ error: "server_outdated" }, 409), { ok: false, error: "server_outdated" }],
      [jsonResponse({ error: "statement_version_mismatch" }, 409), { ok: false, error: "statement_version_mismatch" }],
      [jsonResponse({ error: "transition_not_permitted" }, 422), { ok: false, error: "transition_not_permitted" }],
      [jsonResponse({ error: "caller_reference_mismatch" }, 422), { ok: false, error: "caller_reference_mismatch" }],
      [jsonResponse({ error: "not_found" }, 404), { ok: false, error: "not_found" }],
      [jsonResponse({ message: "Route POST:/api/cases/VC-3001/status not found" }, 404), { ok: false, error: "unavailable" }],
      [jsonResponse({ error: "Unauthorized" }, 401), { ok: false, error: "unauthorized" }],
      [jsonResponse({ error: "Bad request" }, 400), { ok: false, error: "bad_request" }],
      [jsonResponse({ error: "x" }, 413), { ok: false, error: "too_large" }],
      [jsonResponse({ error: "x" }, 415), { ok: false, error: "unsupported_media_type" }],
      [jsonResponse({ error: "Internal server error" }, 500), { ok: false, error: "unavailable" }],
      [new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }), { ok: false, error: "unavailable" }],
    ];
    for (const [response, expected] of cases) {
      mockFetch(async () => response);
      expect(await postStatusChange(REVIEW_TOKEN, "VC-3001", { expectedRevision: 0, toStatus: "Awaiting", reason: "caller_input_needed" })).toEqual(expected);
      vi.restoreAllMocks();
    }
    mockFetch(async () => {
      throw new TypeError("offline");
    });
    expect(await postStatusChange(REVIEW_TOKEN, "VC-3001", { expectedRevision: 0, toStatus: "Awaiting", reason: "caller_input_needed" })).toEqual({ ok: false, error: "network" });
    expect(NO_RELOAD_ERRORS).toEqual(["bad_request", "too_large", "unsupported_media_type"]);
  });

  it("sends JSON with the review token only in the Authorization header, without credentials", async () => {
    const spy = mockFetch(async () => jsonResponse({ error: "revision_conflict" }, 409));
    await postStatusChange(REVIEW_TOKEN, "VC-3001", { expectedRevision: 2, toStatus: "Active", reason: "reopened" });
    const [url, init] = spy.mock.calls[0];
    expect(url).toBe("/api/cases/VC-3001/status");
    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("omit");
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${REVIEW_TOKEN}`);
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
    expect(String(url)).not.toContain(REVIEW_TOKEN);
    expect(init?.body).toBe(JSON.stringify({ expectedRevision: 2, toStatus: "Active", reason: "reopened" }));
  });
});
