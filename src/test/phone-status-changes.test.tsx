/**
 * Phone case status changes in the dashboard: the case review token, phone
 * status wording, confirmation dialogs, and that nothing is shown as saved
 * before the server answers 200. fetch is mocked with a small scripted
 * TEST server imitating GET /api/cases and POST /api/cases/:id/status; no
 * real server, network or telephone call is involved.
 */
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "./renderApp";
import { jsonResponse, mockFetch, phoneCaseJson, TEST_TOKEN } from "./phoneCaseFixtures";
import {
  phoneStatusActions,
  phoneStatusLabel,
  readyReviewState,
  STATUS_CHANGE_ERROR_MESSAGES,
  statusChangeBlocker,
  versionAlignment,
  type PhoneReviewContext,
} from "../selectors/phoneStatus";
import { NO_RELOAD_ERRORS, postStatusChange, statusChangePath, type StatusChangeError } from "../api/phoneCases";
import { CaseProvider, useCases } from "../store/CaseStore";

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
    /** When true, each GET waits until released (and rejects like fetch if aborted). */
    holdGets: boolean;
    /** Held GETs ignore abort, like a response that already arrived when a newer request started. */
    ignoreAbort: boolean;
    held: Array<{ aborted: boolean; settled: boolean; release: (ok: boolean) => void }>;
  } = {
    cases: options.cases ?? { "VC-3001": { status: "Active", revision: 0, reviewed: null } },
    statementVersion: options.statementVersion ?? 1,
    statusChanges: options.statusChanges ?? "enabled",
    getFailure: null,
    holdGets: false,
    ignoreAbort: false,
    held: [],
  };
  const listResponse = () => {
    const ids = Object.keys(state.cases);
    return jsonResponse({
      cases: ids.map((id) => phoneCaseJson({ id, status: state.cases[id].status })),
      review: Object.fromEntries(ids.map((id) => [id, { revision: state.cases[id].revision, reviewedStatementVersion: state.cases[id].reviewed }])),
      statementVersion: state.statementVersion,
      statusChanges: state.statusChanges,
    });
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
      if (state.holdGets) {
        return new Promise<Response>((resolve, reject) => {
          const entry = {
            aborted: false,
            settled: false,
            release: (ok: boolean) => {
              if (entry.settled) return;
              entry.settled = true;
              if (ok) resolve(listResponse());
              else reject(new TypeError("Failed to fetch"));
            },
          };
          state.held.push(entry);
          init?.signal?.addEventListener("abort", () => {
            if (entry.settled || state.ignoreAbort) return;
            entry.aborted = true;
            entry.settled = true;
            reject(new DOMException("The operation was aborted.", "AbortError"));
          });
        });
      }
      return listResponse();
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

  it("a reload superseded by another refresh is never reported as loaded; a failed replacement keeps the change saved; a later successful GET clears the notice", async () => {
    const PENDING = "Saved on the server. Reloading the cases…";
    const FAILED = "Saved on the server, but the cases could not be reloaded.";
    const { user, router, calls, state } = await setup();
    await go(router, "/cases/VC-3001");
    state.holdGets = true;
    // 1. Start the status change POST.
    await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
    // 2-3. The POST answered 200 and its follow-up GET has started (held).
    await waitFor(() => expect(state.held).toHaveLength(1));
    expect(posts(calls)).toHaveLength(1);
    expect(state.cases["VC-3001"]).toMatchObject({ status: "Awaiting", revision: 1 });
    const dialog = screen.getByRole("dialog");
    await within(dialog).findByText(PENDING);
    expect((within(dialog).getByRole("button", { name: "Saved" }) as HTMLButtonElement).disabled).toBe(true);

    /** Nothing claims the reload succeeded: no plain saved message, and the case still shows what was last loaded. */
    const noReloadClaimed = () => {
      expect(screen.queryByText(/Saved on the server: VC-3001/)).toBeNull();
      expect(within(main()).queryAllByText("Waiting for caller")).toHaveLength(0);
      expect(document.body.textContent).not.toMatch(/Not saved|could not be saved|failed to save/i);
    };
    noReloadClaimed();
    expect(screen.queryByText(FAILED)).toBeNull();

    // 4. Another refresh supersedes the follow-up GET.
    await user.click(within(dialog).getByRole("button", { name: "Reload cases" }));
    await waitFor(() => expect(state.held).toHaveLength(2));
    expect(state.held[0].aborted).toBe(true);
    // The status change call returns with its reload still pending: the dialog
    // closes, and both the toast and the panel say the reload is pending.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getAllByText(PENDING).length).toBe(2);
    expect(within(main()).getByText(/The latest case state has not been loaded yet/)).toBeTruthy();
    // 5. Never claimed as reloaded before a GET completes.
    noReloadClaimed();
    expect(screen.queryByText(FAILED)).toBeNull();
    expect(within(main()).getAllByText("Needs officer review").length).toBeGreaterThan(0);

    // 7. The replacement GET fails: the change is still reported as saved.
    await act(async () => state.held[1].release(false));
    await within(main()).findByText(FAILED);
    expect(within(main()).getByRole("heading", { level: 1 }).textContent).toBe("Case not shown");
    expect(within(main()).queryByText(PENDING)).toBeNull();
    noReloadClaimed();

    // 6. A subsequent successful GET clears the notice.
    await user.click(within(main()).getByRole("button", { name: "Reload cases" }));
    await waitFor(() => expect(state.held).toHaveLength(3));
    await within(main()).findByText(PENDING); // pending again while that GET is in flight
    expect(within(main()).getByText("Loading the latest state of VC-3001 from the VoxCase server.")).toBeTruthy();
    await act(async () => state.held[2].release(true));
    await waitFor(() => expect(within(main()).queryByText(PENDING)).toBeNull());
    expect(within(main()).queryByText(FAILED)).toBeNull();
    expect(within(main()).getAllByText("Waiting for caller").length).toBeGreaterThan(0);
    expect(posts(calls)).toHaveLength(1); // nothing was recorded twice
  });

  it("a reload superseded by a refresh that then succeeds clears the notice only when that GET completes, and a late answer to the superseded GET is ignored", async () => {
    const PENDING = "Saved on the server. Reloading the cases…";
    const { user, router, state } = await setup();
    await go(router, "/cases/VC-3001");
    state.holdGets = true;
    state.ignoreAbort = true; // the superseded GET will still answer
    await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
    await waitFor(() => expect(state.held).toHaveLength(1));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reload cases" }));
    await waitFor(() => expect(state.held).toHaveLength(2));
    // The superseded GET now answers (with the new data): it is ignored, so
    // nothing is claimed as loaded and the reload stays pending.
    await act(async () => state.held[0].release(true));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(main()).getByText(PENDING)).toBeTruthy();
    expect(screen.queryByText(/Saved on the server: VC-3001/)).toBeNull();
    expect(within(main()).queryAllByText("Waiting for caller")).toHaveLength(0);
    // Only the replacement GET completing clears the notice.
    await act(async () => state.held[1].release(true));
    await waitFor(() => expect(within(main()).queryByText(PENDING)).toBeNull());
    expect(within(main()).getAllByText("Waiting for caller").length).toBeGreaterThan(0);
    expect(screen.queryByText("Saved on the server, but the cases could not be reloaded.")).toBeNull();
  });

  it("an earlier saved change still reloading is never taken for a new request's answer: no new request can start until a reload completes", async () => {
    const PENDING = "Saved on the server. Reloading the cases…";
    let release2: (response: Response) => void = () => undefined;
    let count = 0;
    const { user, router, state, calls } = await setup({
      post: () => (count++ === 0 ? "accept" : new Promise<Response>((resolve) => (release2 = resolve))),
    });
    await go(router, "/cases/VC-3001");
    state.holdGets = true;
    await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
    await waitFor(() => expect(state.held).toHaveLength(1));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reload cases" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(main()).getByText(PENDING)).toBeTruthy();

    // While the earlier change is unresolved, no new request can be started on
    // this case (the data shown is the stale, pre-change state).
    const button = within(main()).getByRole("button", { name: "Mark waiting for caller" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-describedby")).toBe("phone-status-blocked");
    expect(document.getElementById("phone-status-blocked")!.textContent).toMatch(/^Status changes are paused until the latest case state has been reloaded/);
    await user.click(button);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts(calls)).toHaveLength(1);

    // Once a reload completes, a new request can start, and while it is in
    // flight it is "Saving…", never "Saved", with no earlier notice taken for it.
    await act(async () => state.held[1].release(true));
    await waitFor(() => expect(within(main()).queryByText(PENDING)).toBeNull());
    await user.click(within(main()).getByRole("button", { name: "Caller got in touch" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Case reference given by the caller"), "VC-3001");
    await user.click(within(dialog).getByRole("button", { name: "Record contact" }));
    await waitFor(() => expect(posts(calls)).toHaveLength(2));
    expect(within(dialog).getByRole("button", { name: "Saving…" })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Saved" })).toBeNull();
    expect(within(dialog).queryByText(PENDING)).toBeNull();

    // The server refuses it; the reload then completes and the refusal is reported for this request only.
    await act(async () => release2(jsonResponse({ error: "revision_conflict" }, 409)));
    await waitFor(() => expect(state.held).toHaveLength(3));
    await act(async () => state.held[2].release(true));
    expect((await within(screen.getByRole("dialog")).findByRole("alert")).textContent).toMatch(/^Not saved\. The case changed since it was loaded\./);
    expect(screen.queryByText("Saved on the server, but the cases could not be reloaded.")).toBeNull();
    expect(state.cases["VC-3001"]).toMatchObject({ status: "Awaiting", revision: 1 });
  });

  it("across cases: while a saved change on case A awaits its reload, case B's status changes are paused; a completed reload restores them", async () => {
    const PENDING = "Saved on the server. Reloading the cases…";
    const { user, router, state, calls } = await setup({
      cases: {
        "VC-3001": { status: "Active", revision: 0, reviewed: null },
        "VC-3002": { status: "Active", revision: 0, reviewed: null },
      },
    });
    // 1-3. Save a change on case A; hold its follow-up GET.
    await go(router, "/cases/VC-3001");
    state.holdGets = true;
    await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
    await waitFor(() => expect(state.held).toHaveLength(1));
    expect(state.cases["VC-3001"]).toMatchObject({ status: "Awaiting", revision: 1 });

    // 4-5. Case B, while the GET is still pending: every action is disabled and explained.
    await go(router, "/cases/VC-3002");
    // Case A's dialog does not follow to case B.
    expect(screen.queryByRole("dialog")).toBeNull();
    const panelB = () => within(main()).getByRole("heading", { name: "Phone case status" }).closest("section")!;
    const actionsB = () => within(panelB()).getAllByRole("button") as HTMLButtonElement[];
    expect(actionsB().length).toBeGreaterThan(0);
    for (const b of actionsB()) {
      expect(b.disabled, b.textContent!).toBe(true);
      expect(b.getAttribute("aria-describedby")).toBe("phone-status-blocked");
    }
    expect(within(panelB()).getByText(
      "Status changes are paused until the latest case state has been reloaded from the VoxCase server. The change already saved for VC-3001 does not need to be recorded again.",
    )).toBeTruthy();
    for (const b of actionsB()) await user.click(b);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts(calls)).toHaveLength(1);

    // 6. The GET completes: the latest state is loaded, the notice clears, and changes are available again.
    await act(async () => state.held[0].release(true));
    await waitFor(() => expect(actionsB().every((b) => !b.disabled)).toBe(true));
    expect(document.getElementById("phone-status-blocked")).toBeNull();
    expect(screen.queryByText(PENDING)).toBeNull();
    await go(router, "/cases/VC-3001");
    expect(within(main()).getAllByText("Waiting for caller").length).toBeGreaterThan(0);
    expect(within(main()).queryByText(PENDING)).toBeNull();
    state.holdGets = false;
    await go(router, "/cases/VC-3002");
    await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
    await screen.findByText(/Saved on the server: VC-3002/);
    expect(posts(calls)).toHaveLength(2);
    expect(state.cases["VC-3002"]).toMatchObject({ status: "Awaiting", revision: 1 });
  });

  it("across cases: a failed reload after a saved change keeps status changes paused; a later successful retry restores them", async () => {
    const FAILED = "Saved on the server, but the cases could not be reloaded.";
    const { user, router, state, calls } = await setup({
      cases: {
        "VC-3001": { status: "Active", revision: 0, reviewed: null },
        "VC-3002": { status: "Active", revision: 0, reviewed: null },
      },
    });
    await go(router, "/cases/VC-3001");
    state.holdGets = true;
    await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
    await waitFor(() => expect(state.held).toHaveLength(1));
    await act(async () => state.held[0].release(false));
    await within(main()).findByText(FAILED);

    // Case B: nothing can be changed (no stale case or actions are shown), and the saved change is explained with a way to reload.
    await go(router, "/cases/VC-3002");
    expect(within(main()).queryByRole("heading", { name: "Phone case status" })).toBeNull();
    expect(within(main()).queryByRole("button", { name: "Mark waiting for caller" })).toBeNull();
    expect(within(main()).getByText(FAILED)).toBeTruthy();
    expect(within(main()).getByText(/The status change for VC-3001 was recorded on the VoxCase server/)).toBeTruthy();
    expect(posts(calls)).toHaveLength(1);

    // A failed retry keeps it paused and still reports the change as saved.
    await user.click(within(main()).getByRole("button", { name: "Reload cases" }));
    await waitFor(() => expect(state.held).toHaveLength(2));
    expect(within(main()).queryByRole("button", { name: "Mark waiting for caller" })).toBeNull();
    await act(async () => state.held[1].release(false));
    await within(main()).findByText(FAILED);
    expect(within(main()).queryByRole("button", { name: "Mark waiting for caller" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/Not saved|could not be saved|failed to save/i);

    // A successful retry restores status changes.
    await user.click(within(main()).getByRole("button", { name: "Reload cases" }));
    await waitFor(() => expect(state.held).toHaveLength(3));
    await act(async () => state.held[2].release(true));
    await within(main()).findByRole("button", { name: "Mark waiting for caller" });
    expect(within(main()).queryByText(FAILED)).toBeNull();
    // No longer paused. A failed GET also forgets the review token (an existing
    // rule), so the remaining step is entering it again.
    expect(document.getElementById("phone-status-blocked")!.textContent).toMatch(/^To record a change, enter the case review token in/);
    expect(document.getElementById("phone-status-blocked")!.textContent).not.toMatch(/paused/);
    await go(router, "/settings");
    await enterReviewToken(user);
    await go(router, "/cases/VC-3002");
    const button = within(main()).getByRole("button", { name: "Mark waiting for caller" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(document.getElementById("phone-status-blocked")).toBeNull();
    state.holdGets = false;
    await user.click(button);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
    await screen.findByText(/Saved on the server: VC-3002/);
    expect(posts(calls)).toHaveLength(2);
  });

  it("a dialog opened on one case never confirms a change on another after Back/Forward navigation", async () => {
    const { user, router, state, calls } = await setup({
      cases: {
        "VC-3001": { status: "Active", revision: 0, reviewed: null },
        "VC-3002": { status: "Active", revision: 0, reviewed: null },
      },
    });
    await go(router, "/cases/VC-3001");
    await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    // The route changes under the open dialog (as browser Back/Forward can).
    await go(router, "/cases/VC-3002");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts(calls)).toHaveLength(0);
    expect(state.cases["VC-3002"]).toMatchObject({ status: "Active", revision: 0 });
    expect((within(main()).getByRole("button", { name: "Mark waiting for caller" }) as HTMLButtonElement).disabled).toBe(false);
  });

  describe("one status change at a time in the tab (POST in flight)", () => {
    const IN_FLIGHT =
      "A status change for VC-3001 is already being processed. Status changes are paused until the server has answered and the latest case state has been reloaded.";
    /** Fresh each time: the scripted server changes these objects in place. */
    const TWO = (): Record<string, FakeCase> => ({
      "VC-3001": { status: "Active", revision: 0, reviewed: null },
      "VC-3002": { status: "Active", revision: 0, reviewed: null },
    });
    /** A POST handler whose first answer is held until `answer` is called. */
    function heldPost() {
      let answer: (make: (server: { cases: Record<string, FakeCase> }) => Response) => void = () => undefined;
      let n = 0;
      const post = (_id: string, _body: Record<string, unknown>, server: { cases: Record<string, FakeCase> }) =>
        n++ === 0 ? new Promise<Response>((resolve) => (answer = (make) => resolve(make(server)))) : ("accept" as const);
      const accept = (id: string, body: Record<string, unknown>) => (server: { cases: Record<string, FakeCase> }) => {
        const c = server.cases[id];
        c.revision += 1;
        c.status = body.toStatus as Status;
        c.reviewed = null;
        return jsonResponse({ caseId: id, revision: c.revision, status: c.status, recordedAt: "2026-12-05T11:00:00.000Z" });
      };
      return { post, accept, answer: (make: (server: { cases: Record<string, FakeCase> }) => Response) => answer(make) };
    }
    const panel = () => within(main()).getByRole("heading", { name: "Phone case status" }).closest("section")!;
    const actions = () => within(panel()).getAllByRole("button") as HTMLButtonElement[];
    const expectPaused = (note: string) => {
      expect(actions().length).toBeGreaterThan(0);
      for (const b of actions()) {
        expect(b.disabled, b.textContent!).toBe(true);
        expect(b.getAttribute("aria-describedby")).toBe("phone-status-blocked");
      }
      expect(document.getElementById("phone-status-blocked")!.textContent).toBe(note);
    };
    const expectAvailable = () => {
      for (const b of actions()) expect(b.disabled, b.textContent!).toBe(false);
      expect(document.getElementById("phone-status-blocked")).toBeNull();
    };
    /** The store alone, connected to the scripted server with a review token held. */
    async function mountStore(post: NonNullable<NonNullable<Parameters<typeof fakeServer>[0]>["post"]>) {
      const server = fakeServer({ cases: TWO(), post });
      const latest: { value: ReturnType<typeof useCases> | null } = { value: null };
      function Probe() {
        const value = useCases();
        useEffect(() => {
          latest.value = value;
        });
        return null;
      }
      const current = () => latest.value!;
      render(
        <CaseProvider now={REAL_NOW}>
          <Probe />
        </CaseProvider>,
      );
      act(() => current().connectPhoneCases(TEST_TOKEN));
      await waitFor(() => expect(current().phone.status).toBe("ready"));
      act(() => current().setReviewToken(REVIEW_TOKEN));
      return {
        ...server,
        /** The latest store value (each render produces a new one). */
        get store() {
          return current();
        },
      };
    }
    const AWAITING = { expectedRevision: 0, toStatus: "Awaiting" as const, reason: "caller_input_needed" as const };

    it("navigating to case B while case A's POST is pending: B is paused, no second POST, and the pause lasts until the follow-up GET completes", async () => {
      const held = heldPost();
      const { user, router, state, calls } = await setup({ cases: TWO(), post: held.post });
      // 1-3. Confirm a change on case A; its POST is held.
      await go(router, "/cases/VC-3001");
      await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
      await waitFor(() => expect(posts(calls)).toHaveLength(1));
      const getsBefore = gets(calls).length;

      // 4-5. Case B before the POST answers: paused, with the reason.
      await go(router, "/cases/VC-3002");
      expect(screen.queryByRole("dialog")).toBeNull();
      expectPaused(IN_FLIGHT);
      // 6. No second change can start.
      for (const b of actions()) await user.click(b);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(posts(calls)).toHaveLength(1);

      // 7-8. The POST is saved (200); the follow-up GET is held: still paused.
      state.holdGets = true;
      await act(async () => held.answer(held.accept("VC-3001", posts(calls)[0].body as Record<string, unknown>)));
      await waitFor(() => expect(state.held).toHaveLength(1));
      expect(gets(calls).length).toBe(getsBefore + 1);
      expectPaused(
        "Status changes are paused until the latest case state has been reloaded from the VoxCase server. The change already saved for VC-3001 does not need to be recorded again.",
      );
      expect(screen.queryByText(/Saved on the server: VC-3001/)).toBeNull();

      // 9. The GET completes: the pause clears and the latest data is shown.
      await act(async () => state.held[0].release(true));
      await waitFor(() => expectAvailable());
      // The result is reported against case A, where it belongs.
      expect(await screen.findByText("Saved on the server: VC-3001 mark waiting for caller")).toBeTruthy();
      expect(within(main()).getAllByText("Needs officer review").length).toBeGreaterThan(0); // case B unchanged
      expect(state.cases["VC-3002"]).toMatchObject({ status: "Active", revision: 0 });
      await go(router, "/cases/VC-3001");
      expect(within(main()).getAllByText("Waiting for caller").length).toBeGreaterThan(0);
      expect(posts(calls)).toHaveLength(1);
    });

    it("a definitive refusal that needs no reload (400) releases the pause at once and is reported against case A", async () => {
      const held = heldPost();
      const { user, router, calls } = await setup({ cases: TWO(), post: held.post });
      await go(router, "/cases/VC-3001");
      await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
      await waitFor(() => expect(posts(calls)).toHaveLength(1));
      await go(router, "/cases/VC-3002");
      expectPaused(IN_FLIGHT);
      const getsBefore = gets(calls).length;
      await act(async () => held.answer(() => new Response(JSON.stringify({ error: "Bad request" }), { status: 400, headers: { "content-type": "application/json" } })));
      // Not stuck: available again, with no reload needed.
      await waitFor(() => expectAvailable());
      expect(gets(calls).length).toBe(getsBefore);
      expect(await screen.findByText("VC-3001: Not saved. The server could not accept the request.")).toBeTruthy();
      expect(screen.queryByText(/Saved on the server/)).toBeNull();
      // And a new change on B goes through.
      await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
      await screen.findByText(/Saved on the server: VC-3002/);
      expect(posts(calls)).toHaveLength(2);
    });

    it("a refusal that needs a reload (409) keeps the pause until that GET completes, then releases it", async () => {
      const held = heldPost();
      const { user, router, state, calls } = await setup({ cases: TWO(), post: held.post });
      await go(router, "/cases/VC-3001");
      await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
      await waitFor(() => expect(posts(calls)).toHaveLength(1));
      await go(router, "/cases/VC-3002");
      state.holdGets = true;
      await act(async () => held.answer(() => jsonResponse({ error: "revision_conflict" }, 409)));
      await waitFor(() => expect(state.held).toHaveLength(1));
      // The refusal is known, but the reload it needs has not completed: still paused.
      expectPaused(IN_FLIGHT);
      expect(screen.queryByText(/VC-3001: Not saved/)).toBeNull();
      for (const b of actions()) await user.click(b);
      expect(posts(calls)).toHaveLength(1);
      await act(async () => state.held[0].release(true));
      await waitFor(() => expectAvailable());
      expect(await screen.findByText(/^VC-3001: Not saved\. The case changed since it was loaded\./)).toBeTruthy();
      expect(screen.queryByText(/Saved on the server/)).toBeNull();
      expect(posts(calls)).toHaveLength(1);
    });

    it("an ambiguous reply (unreadable 200) keeps the pause until its reload completes; a failed reload then releases it without claiming a save", async () => {
      const held = heldPost();
      const { user, router, state, calls } = await setup({ cases: TWO(), post: held.post });
      await go(router, "/cases/VC-3001");
      await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
      await waitFor(() => expect(posts(calls)).toHaveLength(1));
      await go(router, "/cases/VC-3002");
      state.holdGets = true;
      await act(async () => held.answer(() => new Response("{", { status: 200, headers: { "content-type": "application/json" } })));
      await waitFor(() => expect(state.held).toHaveLength(1));
      // The reply could not be read: the reload decides, and until it completes changes stay paused.
      expectPaused(IN_FLIGHT);
      await act(async () => state.held[0].release(false));
      // The reload failed: the outcome is reported against case A as uncertain, never as saved.
      expect(await screen.findByText(/^VC-3001: The server's reply could not be read, so the change may or may not have been saved\./)).toBeTruthy();
      expect(screen.queryByText(/Saved on the server/)).toBeNull();
      expect(within(main()).queryByRole("heading", { name: "Phone case status" })).toBeNull(); // no stale case shown
      // Not stuck: after a successful reload (and re-entering the review token,
      // which a failed GET forgets), changes are available again.
      state.holdGets = false;
      await go(router, "/cases");
      await user.click(within(main()).getByRole("button", { name: "Try again" }));
      await within(main()).findByText(/phone intake cases loaded/);
      await go(router, "/settings");
      await enterReviewToken(user);
      await go(router, "/cases/VC-3002");
      expectAvailable();
      expect(posts(calls)).toHaveLength(1);
    });

    it("in the store: a refresh that completes while the POST is still unresolved does not release the lock", async () => {
      const held = heldPost();
      const m = await mountStore(held.post);
      const { calls, state } = m;
      state.holdGets = true;
      const body = AWAITING;
      let first!: ReturnType<ReturnType<typeof useCases>["changePhoneStatus"]>;
      act(() => {
        first = m.store.changePhoneStatus("VC-3001", body);
      });
      await waitFor(() => expect(posts(calls)).toHaveLength(1)); // POST held
      // An unrelated refresh (e.g. the Cases page's reload) starts and completes successfully.
      act(() => m.store.refreshPhoneCases());
      await waitFor(() => expect(state.held).toHaveLength(1));
      await act(async () => state.held[0].release(true));
      await waitFor(() => expect(m.store.phone.status).toBe("ready"));
      // The POST has not answered: still locked, nothing new can be sent.
      expect(m.store.phone.statusChangeInFlight).toEqual({ caseId: "VC-3001" });
      await act(async () => {
        expect(await m.store.changePhoneStatus("VC-3002", body)).toEqual({ ok: false, error: "in_progress" });
      });
      expect(posts(calls)).toHaveLength(1);
      // The POST succeeds; its own follow-up reload is what releases the lock.
      await act(async () => held.answer(held.accept("VC-3001", body)));
      await waitFor(() => expect(state.held).toHaveLength(2));
      expect(m.store.phone.statusChangeInFlight).toEqual({ caseId: "VC-3001" });
      await act(async () => state.held[1].release(true));
      await expect(first).resolves.toMatchObject({ ok: true, caseId: "VC-3001", reload: "loaded" });
      expect(m.store.phone.statusChangeInFlight).toBeNull();
      expect(m.store.phone.savedNotReloaded).toBeNull();
    });

    /** Outcomes where the browser got no usable answer: the server may have saved the change. */
    const UNCONFIRMED: readonly StatusChangeError[] = ["network", "unavailable", "malformed"];
    /** Explicit refusals the server decides before anything is written. */
    const DEFINITIVE: readonly StatusChangeError[] = [
      "bad_request",
      "too_large",
      "unsupported_media_type",
      "unauthorized",
      "server_outdated",
      "not_found",
      "revision_conflict",
      "transition_not_permitted",
      "statement_version_mismatch",
      "caller_reference_mismatch",
    ];
    const UNCONFIRMED_ADVICE =
      "so the change may or may not have been saved. Do not record it again until the latest case state has been reloaded from the server and checked.";
    /** The server applies the change, then the browser never gets a usable answer. */
    const appliedThen = (fail: () => Response | Promise<never>) => (id: string, body: Record<string, unknown>, server: { cases: Record<string, FakeCase> }) => {
      const c = server.cases[id];
      c.revision += 1;
      c.status = body.toStatus as Status;
      c.reviewed = null;
      return fail();
    };
    const LOST: Array<[string, StatusChangeError, () => Response | Promise<never>]> = [
      ["the connection fails after the server saved it", "network", () => Promise.reject(new TypeError("Failed to fetch"))],
      ["the server saved it, then answered 500", "unavailable", () => jsonResponse({ error: "Internal server error" }, 500)],
      ["a proxy answers 502 (HTML) after the server saved it", "unavailable", () => new Response("<html>Bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } })],
    ];
    const NOT_SAVED = /Not saved|was not saved|could not be saved|failed to save/i;

    it("every outcome is either a definitive refusal (\"Not saved.\") or unconfirmed (never \"Not saved\")", () => {
      expect([...UNCONFIRMED, ...DEFINITIVE].sort()).toEqual(Object.keys(STATUS_CHANGE_ERROR_MESSAGES).sort());
      for (const e of NO_RELOAD_ERRORS) expect(DEFINITIVE).toContain(e);
      for (const e of DEFINITIVE) expect(STATUS_CHANGE_ERROR_MESSAGES[e], e).toMatch(/^Not saved\. /);
      for (const e of ["bad_request", "too_large", "unsupported_media_type"] as const) {
        expect(STATUS_CHANGE_ERROR_MESSAGES[e]).toBe("Not saved. The server could not accept the request.");
      }
      for (const e of UNCONFIRMED) {
        expect(STATUS_CHANGE_ERROR_MESSAGES[e], e).not.toMatch(NOT_SAVED);
        expect(STATUS_CHANGE_ERROR_MESSAGES[e], e).toMatch(/^[^.]+, so the change may or may not have been saved\. /);
        expect(STATUS_CHANGE_ERROR_MESSAGES[e].endsWith(UNCONFIRMED_ADVICE), e).toBe(true);
      }
    });

    it.each(LOST)("%s: the officer is told the result is unconfirmed, never \"Not saved\", and the reload shows the saved change", async (_label, error, fail) => {
      const { user, router, state, calls } = await setup({ cases: TWO(), post: appliedThen(fail) });
      await go(router, "/cases/VC-3001");
      await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
      state.holdGets = true;
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
      await waitFor(() => expect(state.held).toHaveLength(1));
      // No usable answer: the follow-up reload decides, and changes stay paused until it completes.
      expect(document.getElementById("phone-status-blocked")!.textContent).toBe(IN_FLIGHT);
      expect(state.cases["VC-3001"]).toMatchObject({ status: "Awaiting", revision: 1 }); // the server did save it
      await act(async () => state.held[0].release(true));
      const alert = await within(screen.getByRole("dialog")).findByRole("alert");
      expect(alert.textContent).toBe(STATUS_CHANGE_ERROR_MESSAGES[error]);
      expect(alert.textContent).toMatch(/may or may not have been saved/);
      expect(document.body.textContent).not.toMatch(NOT_SAVED);
      expect(document.body.textContent).not.toMatch(/Saved on the server/); // nor claimed as saved
      // The reloaded case shows the change the server applied: repeating it is not offered.
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
      expect(within(panel()).getByText("Waiting for caller")).toBeTruthy();
      expect(within(panel()).queryByRole("button", { name: "Mark waiting for caller" })).toBeNull();
      expectAvailable();
      expect(posts(calls)).toHaveLength(1);
    });

    it("an unconfirmed POST followed by a failed reload stays worded as unconfirmed and keeps changes unavailable until a reload succeeds", async () => {
      const { user, router, state, calls } = await setup({
        cases: TWO(),
        post: appliedThen(() => Promise.reject(new TypeError("Failed to fetch"))),
      });
      await go(router, "/cases/VC-3001");
      await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
      state.holdGets = true;
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" }));
      await waitFor(() => expect(state.held).toHaveLength(1));
      expect(document.getElementById("phone-status-blocked")!.textContent).toBe(IN_FLIGHT);
      await act(async () => state.held[0].release(false));
      // Reported against the case, as unconfirmed: never "Not saved", never "Saved".
      expect(await screen.findByText(`VC-3001: ${STATUS_CHANGE_ERROR_MESSAGES.network}`)).toBeTruthy();
      expect(document.body.textContent).toMatch(/Do not record it again until the latest case state has been reloaded/);
      expect(document.body.textContent).not.toMatch(NOT_SAVED);
      expect(document.body.textContent).not.toMatch(/Saved on the server/);
      // Nothing can be changed: no phone case (and no stale state) is shown on either case.
      expect(within(main()).queryByRole("heading", { name: "Phone case status" })).toBeNull();
      await go(router, "/cases/VC-3002");
      expect(within(main()).queryByRole("heading", { name: "Phone case status" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Mark waiting for caller" })).toBeNull();
      // Still unavailable after a retry that fails too.
      await go(router, "/cases");
      await user.click(within(main()).getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(state.held).toHaveLength(2));
      await act(async () => state.held[1].release(false));
      await go(router, "/cases/VC-3001");
      expect(within(main()).queryByRole("heading", { name: "Phone case status" })).toBeNull();
      // A successful reload makes the latest state available: the change had been saved.
      state.holdGets = false;
      await go(router, "/cases");
      await user.click(within(main()).getByRole("button", { name: "Try again" }));
      await within(main()).findByText(/phone intake cases loaded/);
      await go(router, "/settings");
      await enterReviewToken(user);
      await go(router, "/cases/VC-3001");
      expect(within(panel()).getByText("Waiting for caller")).toBeTruthy();
      expect(within(panel()).queryByRole("button", { name: "Mark waiting for caller" })).toBeNull();
      expectAvailable();
      expect(posts(calls)).toHaveLength(1);
    });

    it.each([
      ["aborted", false],
      ["arriving late, after its replacement started", true],
    ])("in the store: a superseded reload (%s) does not release the lock; the replacement completing does", async (_label, late) => {
      const m = await mountStore(() => jsonResponse({ error: "revision_conflict" }, 409));
      const { calls, state } = m;
      state.holdGets = true;
      state.ignoreAbort = late;
      let first!: ReturnType<ReturnType<typeof useCases>["changePhoneStatus"]>;
      act(() => {
        first = m.store.changePhoneStatus("VC-3001", AWAITING);
      });
      await waitFor(() => expect(state.held).toHaveLength(1)); // refused (409); its reload is held
      expect(m.store.phone.statusChangeInFlight).toEqual({ caseId: "VC-3001" });
      // Another refresh supersedes that reload.
      act(() => m.store.refreshPhoneCases());
      await waitFor(() => expect(state.held).toHaveLength(2));
      if (late) await act(async () => state.held[0].release(true)); // the old GET answers anyway
      expect(state.held[0].aborted).toBe(!late);
      await expect(first).resolves.toEqual({ ok: false, error: "revision_conflict", reload: "pending" }); // superseded: its replacement reports
      // Still locked while the replacement is pending: nothing new can be sent.
      expect(m.store.phone.status).toBe("loading");
      expect(m.store.phone.statusChangeInFlight).toEqual({ caseId: "VC-3001" });
      await act(async () => {
        expect(await m.store.changePhoneStatus("VC-3002", AWAITING)).toEqual({ ok: false, error: "in_progress" });
      });
      expect(posts(calls)).toHaveLength(1);
      // The replacement completes: released.
      await act(async () => state.held[1].release(true));
      await waitFor(() => expect(m.store.phone.statusChangeInFlight).toBeNull());
      expect(m.store.phone.status).toBe("ready");
    });

    it("in the store: a failed reload ends the operation; after a saved change the pause and the saved-change notice remain", async () => {
      let saveNext = false;
      const m = await mountStore((id, body, server) => {
        if (!saveNext) return jsonResponse({ error: "revision_conflict" }, 409);
        const c = server.cases[id];
        c.revision += 1;
        c.status = body.toStatus as Status;
        return jsonResponse({ caseId: id, revision: c.revision, status: c.status, recordedAt: "2026-12-05T11:00:00.000Z" });
      });
      const { calls, state } = m;
      state.holdGets = true;
      // A refusal, then its reload fails: the lock is released, nothing is reported as saved.
      let first!: ReturnType<ReturnType<typeof useCases>["changePhoneStatus"]>;
      act(() => {
        first = m.store.changePhoneStatus("VC-3001", AWAITING);
      });
      await waitFor(() => expect(state.held).toHaveLength(1));
      expect(m.store.phone.statusChangeInFlight).toEqual({ caseId: "VC-3001" });
      await act(async () => state.held[0].release(false));
      await expect(first).resolves.toEqual({ ok: false, error: "revision_conflict", reload: "failed" });
      expect(m.store.phone.status).toBe("error");
      expect(m.store.phone.statusChangeInFlight).toBeNull();
      expect(m.store.phone.savedNotReloaded).toBeNull();
      // Reconnect (a failed reload forgets the review token), then a change that is saved
      // but whose reload fails: released, while the saved change keeps everything paused.
      state.holdGets = false;
      act(() => m.store.refreshPhoneCases());
      await waitFor(() => expect(m.store.phone.status).toBe("ready"));
      act(() => m.store.setReviewToken(REVIEW_TOKEN));
      saveNext = true;
      state.holdGets = true;
      let second!: ReturnType<ReturnType<typeof useCases>["changePhoneStatus"]>;
      act(() => {
        second = m.store.changePhoneStatus("VC-3002", AWAITING);
      });
      await waitFor(() => expect(state.held).toHaveLength(2));
      await act(async () => state.held[1].release(false));
      await expect(second).resolves.toMatchObject({ ok: true, caseId: "VC-3002", reload: "failed" });
      expect(m.store.phone.statusChangeInFlight).toBeNull();
      expect(m.store.phone.savedNotReloaded).toMatchObject({ caseId: "VC-3002", reload: "failed" });
      act(() => m.store.setReviewToken(REVIEW_TOKEN));
      await act(async () => {
        expect(await m.store.changePhoneStatus("VC-3001", AWAITING)).toEqual({ ok: false, error: "in_progress" });
      });
      expect(posts(calls)).toHaveLength(2);
    });

    it("in the store: disconnecting does not cancel a POST already sent; it does end an operation waiting for a reload", async () => {
      const held = heldPost();
      let refuseNext = false;
      const m = await mountStore((id, body, server) =>
        refuseNext ? jsonResponse({ error: "revision_conflict" }, 409) : held.post(id, body, server),
      );
      const { calls, state } = m;
      // 1. POST unresolved, then disconnect: still locked until the POST answers.
      let first!: ReturnType<ReturnType<typeof useCases>["changePhoneStatus"]>;
      act(() => {
        first = m.store.changePhoneStatus("VC-3001", AWAITING);
      });
      await waitFor(() => expect(posts(calls)).toHaveLength(1));
      act(() => m.store.disconnectPhoneCases());
      expect(m.store.phone.statusChangeInFlight).toEqual({ caseId: "VC-3001" });
      await act(async () => held.answer(held.accept("VC-3001", AWAITING)));
      // Saved, never misreported as failed; there is nothing to reload, so the lock is released.
      await expect(first).resolves.toMatchObject({ ok: true, caseId: "VC-3001", reload: "failed" });
      expect(m.store.phone.statusChangeInFlight).toBeNull();
      // 2. Reconnect; a refusal whose reload is held, then disconnect: released.
      act(() => m.store.connectPhoneCases(TEST_TOKEN));
      await waitFor(() => expect(m.store.phone.status).toBe("ready"));
      expect(m.store.phone.savedNotReloaded).toBeNull();
      act(() => m.store.setReviewToken(REVIEW_TOKEN));
      refuseNext = true;
      state.holdGets = true;
      let second!: ReturnType<ReturnType<typeof useCases>["changePhoneStatus"]>;
      act(() => {
        second = m.store.changePhoneStatus("VC-3002", AWAITING);
      });
      await waitFor(() => expect(state.held).toHaveLength(1));
      expect(m.store.phone.statusChangeInFlight).toEqual({ caseId: "VC-3002" });
      act(() => m.store.disconnectPhoneCases());
      expect(m.store.phone.statusChangeInFlight).toBeNull();
      await expect(second).resolves.toEqual({ ok: false, error: "revision_conflict", reload: "pending" }); // its reload was cancelled
      expect(m.store.phone.statusChangeInFlight).toBeNull();
    });

    it("the store refuses a second call made before React re-renders, without sending anything", async () => {
      const held = heldPost();
      const m = await mountStore(held.post);
      const { calls } = m;
      const body = AWAITING;
      let first!: ReturnType<ReturnType<typeof useCases>["changePhoneStatus"]>;
      await act(async () => {
        // Both calls in the same tick: no re-render happens between them.
        first = m.store.changePhoneStatus("VC-3001", body);
        expect(await m.store.changePhoneStatus("VC-3002", body)).toEqual({ ok: false, error: "in_progress" });
        expect(await m.store.changePhoneStatus("VC-3001", body)).toEqual({ ok: false, error: "in_progress" });
      });
      expect(posts(calls)).toHaveLength(1);
      expect(posts(calls)[0].url).toBe("/api/cases/VC-3001/status");
      expect(m.store.phone.statusChangeInFlight).toEqual({ caseId: "VC-3001" });
      await act(async () => held.answer(held.accept("VC-3001", body)));
      await expect(first).resolves.toMatchObject({ ok: true, caseId: "VC-3001", reload: "loaded" });
      expect(m.store.phone.statusChangeInFlight).toBeNull();
      // Released: the next change is sent.
      await act(async () => {
        await expect(m.store.changePhoneStatus("VC-3002", body)).resolves.toMatchObject({ ok: true, caseId: "VC-3002" });
      });
      expect(posts(calls)).toHaveLength(2);
    });

    it("two clicks on Confirm before React re-renders send one POST and keep the dialog on that request", async () => {
      const held = heldPost();
      const { user, router, calls } = await setup({ cases: TWO(), post: held.post });
      await go(router, "/cases/VC-3001");
      await user.click(within(main()).getByRole("button", { name: "Mark waiting for caller" }));
      const confirm = within(screen.getByRole("dialog")).getByRole("button", { name: "Mark waiting" });
      act(() => {
        confirm.click();
        confirm.click();
      });
      await waitFor(() => expect(posts(calls)).toHaveLength(1));
      await act(async () => undefined);
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Saving…" })).toBeTruthy();
      expect(screen.queryByText(/Another status change is already being processed/)).toBeNull();
      await act(async () => held.answer(held.accept("VC-3001", posts(calls)[0].body as Record<string, unknown>)));
      await screen.findByText("Saved on the server: VC-3001 mark waiting for caller");
      expect(posts(calls)).toHaveLength(1);
    });
  });

  it("status changes are also paused while the cases are reloading for any other reason", async () => {
    const { user, router, state, calls } = await setup();
    await go(router, "/cases");
    state.holdGets = true;
    await user.click(within(main()).getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(state.held).toHaveLength(1));
    await go(router, "/cases/VC-3001");
    const button = within(main()).getByRole("button", { name: "Mark waiting for caller" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(document.getElementById("phone-status-blocked")!.textContent).toBe(
      "Status changes are paused until the latest case state has been reloaded from the VoxCase server.",
    );
    await act(async () => state.held[0].release(true));
    await waitFor(() => expect(button.disabled).toBe(false));
    expect(posts(calls)).toHaveLength(0);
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

  it("without phone cases, the Overview attention queue and headline are unchanged (Awaiting and Ready demonstration cases only)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fakeServer();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderApp("/", { now: REAL_NOW });
      await act(async () => {
        vi.advanceTimersByTime(700);
      });
      expect(within(main()).getByRole("heading", { level: 1 }).textContent).toBe("5 cases need a person today.");
      expect(within(main()).getByText(/are waiting on customers/).textContent).toBe(
        "3 are waiting on customers and 2 have letters ready for your review. Regulatory data is still demonstration only.",
      );
      const queue = within(main()).getByRole("heading", { name: "Needs attention" }).closest("section")!;
      const ids = () => within(queue).queryAllByRole("link").map((a) => a.getAttribute("href"));
      expect(ids()).toEqual(["/cases/VC-2044", "/cases/VC-2043", "/cases/VC-2041", "/cases/VC-2040", "/cases/VC-2029"]);
      await user.click(within(queue).getByRole("button", { name: "Urgent" }));
      expect(ids()).toEqual(["/cases/VC-2044", "/cases/VC-2041", "/cases/VC-2040"]);
      await user.click(within(queue).getByRole("button", { name: "Waiting" }));
      expect(ids()).toEqual(["/cases/VC-2044", "/cases/VC-2041", "/cases/VC-2029"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the Overview attention queue includes Active phone cases (Needs officer review) but not Active demonstration cases, and the headline matches the subtitle", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { router, user } = await setup({
        cases: {
          "VC-3001": { status: "Active", revision: 0, reviewed: null },
          "VC-3002": { status: "Ready", revision: 1, reviewed: 1 },
          "VC-3003": { status: "Awaiting", revision: 1, reviewed: null },
          "VC-3004": { status: "Documented", revision: 2, reviewed: null },
        },
      });
      await go(router, "/");
      await act(async () => {
        vi.advanceTimersByTime(700);
      });
      const queue = within(main()).getByRole("heading", { name: "Needs attention" }).closest("section")!;
      const ids = () => within(queue).queryAllByRole("link").map((a) => a.getAttribute("href"));
      // All: the Active phone case is in, Active demonstration cases and Documented cases are not.
      expect(ids()).toEqual(expect.arrayContaining(["/cases/VC-3001", "/cases/VC-3002", "/cases/VC-3003"]));
      for (const out of ["/cases/VC-3004", "/cases/VC-2046", "/cases/VC-2037", "/cases/VC-2033"]) expect(ids()).not.toContain(out);
      expect(ids()).toHaveLength(8);
      const row = within(queue).getByRole("link", { name: /VC-3001/ });
      expect(row.getAttribute("href")).toBe("/cases/VC-3001");
      expect(within(row).getByText("Needs officer review")).toBeTruthy();
      expect(within(row).getByText(/^Phone intake ·/)).toBeTruthy();

      // Headline and subtitle agree: 4 waiting + 2 demo letters + 1 phone draft + 1 phone review = 8.
      const headline = within(main()).getByRole("heading", { level: 1 }).textContent!;
      expect(headline).toBe("8 cases need a person today.");
      const subtitle = within(main()).getByText(/are waiting on customers/).textContent!;
      const number = (pattern: RegExp) => Number(pattern.exec(subtitle)?.[1] ?? NaN);
      const parts = [
        number(/(\d+) are waiting on customers/),
        number(/(\d+) have letters ready for your review/),
        number(/(\d+) reviewed phone intake drafts? (?:is|are) with the caller/),
        number(/(\d+) phone intake cases? needs? officer review/),
      ];
      expect(parts).toEqual([4, 2, 1, 1]);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(Number(headline.split(" ")[0]));

      // Urgent keeps meaning High priority (phone cases have none); Waiting keeps meaning Awaiting.
      await user.click(within(queue).getByRole("button", { name: "Urgent" }));
      expect(ids()).toEqual(["/cases/VC-2044", "/cases/VC-2041", "/cases/VC-2040"]);
      await user.click(within(queue).getByRole("button", { name: "Waiting" }));
      expect(ids()).toEqual(expect.arrayContaining(["/cases/VC-3003", "/cases/VC-2044", "/cases/VC-2041", "/cases/VC-2029"]));
      expect(ids()).toHaveLength(4);
      await user.click(within(queue).getByRole("button", { name: "All" }));

      // The row opens that case's Case Detail page.
      await user.click(within(queue).getByRole("link", { name: /VC-3001/ }));
      expect(router.state.location.pathname).toBe("/cases/VC-3001");
      expect(within(main()).getByRole("heading", { name: "Phone case status" })).toBeTruthy();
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
