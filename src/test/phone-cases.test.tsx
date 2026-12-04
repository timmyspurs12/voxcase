/**
 * Phone intake cases in the dashboard. fetch is mocked with TEST FIXTURES that
 * imitate the server's GET /api/cases; no server, Twilio or network is used.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "./renderApp";
import { jsonResponse, mockFetch, phoneCaseJson, TEST_TOKEN } from "./phoneCaseFixtures";

const main = () => screen.getByRole("main");
/** A real-clock "now" after the demo date, so demo and real clocks differ. */
const REAL_NOW = () => new Date("2026-12-05T12:00:00+01:00");

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

async function connect(user: ReturnType<typeof userEvent.setup>, token = TEST_TOKEN) {
  await user.type(within(main()).getByLabelText("Dashboard token"), token);
  await user.click(within(main()).getByRole("button", { name: "Connect" }));
}

/** Render Settings, connect with the test token, and wait for phone cases to load. */
async function renderConnected(body: unknown = { cases: [phoneCaseJson()] }) {
  const fetchSpy = mockFetch(async () => jsonResponse(body));
  const user = userEvent.setup();
  const view = renderApp("/settings", { now: REAL_NOW });
  await connect(user);
  await within(main()).findByText(/phone intake cases? loaded/);
  return { ...view, user, fetchSpy };
}

async function go(router: ReturnType<typeof renderApp>["router"], path: string) {
  await act(async () => {
    await router.navigate(path);
  });
}

describe("without a dashboard token", () => {
  it("never calls the API and leaves the demonstration unchanged", async () => {
    const fetchSpy = mockFetch(async () => jsonResponse({ cases: [] }));
    const { router } = renderApp("/cases");
    expect(within(main()).getByText(/^Showing 10 of 10 demo cases/)).toBeTruthy();
    expect(within(main()).getByText("Demonstration data. Nothing here is real or has been sent.")).toBeTruthy();
    expect(within(main()).queryByText(/phone intake/i)).toBeNull();
    await go(router, "/");
    await go(router, "/settings");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("an unknown or phone reference gets a neutral not-found message with a way to connect", () => {
    mockFetch(async () => jsonResponse({ cases: [] }));
    renderApp("/cases/VC-3001");
    expect(within(main()).getByText("No case has the reference VC-3001.")).toBeTruthy();
    expect(within(main()).getByRole("link", { name: "connect to the VoxCase server" })).toBeTruthy();
    expect(within(main()).queryByText(/demonstration case has the reference/)).toBeNull();
  });
});

describe("connecting with a dashboard token", () => {
  it("sends the token only in the Authorization header and keeps it out of storage, cookies and the URL", async () => {
    const { fetchSpy, router } = await renderConnected();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("/api/cases");
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${TEST_TOKEN}`);

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
    expect(window.location.href).not.toContain(TEST_TOKEN);
    expect(JSON.stringify(router.state.location)).not.toContain(TEST_TOKEN);
    // The input is cleared and replaced by the connected state.
    expect(within(main()).queryByLabelText("Dashboard token")).toBeNull();
    expect(document.body.innerHTML).not.toContain(TEST_TOKEN);
  });

  it("shows a loading state until the cases arrive", async () => {
    let resolve: (r: Response) => void = () => {};
    mockFetch(() => new Promise<Response>((r) => (resolve = r)));
    const user = userEvent.setup();
    const { router } = renderApp("/settings", { now: REAL_NOW });
    await connect(user);
    expect(within(main()).getByText("Loading phone intake cases…")).toBeTruthy();

    // Direct navigation to a phone case while loading does not claim it does not exist.
    await go(router, "/cases/VC-3001");
    expect(within(main()).getByRole("heading", { level: 1, name: "Loading case…" })).toBeTruthy();
    expect(within(main()).queryByText(/No case has the reference/)).toBeNull();

    await act(async () => resolve(jsonResponse({ cases: [phoneCaseJson()] })));
    expect(await within(main()).findByRole("heading", { level: 1, name: "Disputed bill" })).toBeTruthy();
  });

  it("lists phone cases with neutral counts, an origin label and no invented values", async () => {
    const { router } = await renderConnected();
    await go(router, "/cases");
    expect(within(main()).getByText(/^Showing 11 of 11 cases \(1 phone intake, 10 demonstration\)/)).toBeTruthy();
    expect(within(main()).queryByText("Demonstration data. Nothing here is real or has been sent.")).toBeNull();
    expect(within(main()).getByText(/Phone intake cases come from the VoxCase intake server/)).toBeTruthy();

    const row = within(main()).getByRole("link", { name: "VC-3001" }).closest("tr")!;
    expect(within(row).getByText("Phone intake · Lekki, Lagos")).toBeTruthy();
    expect(within(row).getByText("Not yet determined")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\bundefined\b|\bnull\b|NaN/);
  });

  it("states where phone cases are stored: SQLite on the server, surviving a restart, with manual same-disk backups and no off-machine copy", async () => {
    const { router } = await renderConnected();
    for (const path of ["/settings", "/cases", "/"]) {
      await go(router, path);
      const status = (await within(main()).findByText(/1 phone intake case loaded/, undefined, { timeout: 3000 })).closest("p")!;
      const text = status.textContent ?? "";
      expect(text, path).toContain("Stored in the VoxCase server's SQLite database, so they survive an ordinary restart of the server.");
      expect(text, path).toContain("Backups are manual and kept on the same disk; there is no off-machine copy or disaster recovery.");
      // The old, false wording is gone, and nothing implies replication or cloud backup.
      expect(text, path).not.toMatch(/memory|lost when|replicat|cloud|off-site backup|automatic/i);
    }
  });

  it("search never matches the word \"undefined\" and finds the distribution company as reported", async () => {
    const { router, user } = await renderConnected();
    await go(router, "/cases");
    const search = within(main()).getByRole("searchbox");
    await user.type(search, "undefined");
    expect(within(main()).getByText(/^Showing 0 of 11 cases/)).toBeTruthy();
    await user.clear(search);
    await user.type(search, "eko");
    expect(within(main()).getByText(/^Showing 1 of 11 cases/)).toBeTruthy();
  });

  it("the phone case detail separates state from jurisdiction and attaches no demo regulatory record", async () => {
    const { router } = await renderConnected();
    await go(router, "/cases/VC-3001");
    const page = main();
    const meta = (label: string) => within(page).getByText(label, { selector: "dt" }).nextElementSibling!.textContent;

    expect(meta("Customer")).toBe("Not collected");
    expect(meta("Priority")).toBe("Not set");
    expect(meta("Location")).toBe("Lekki, Lagos");
    expect(meta("State")).toMatch(/^Lagos/);
    expect(meta("Regulatory jurisdiction")).toBe("Not yet determined");
    expect(meta("Distribution company, as named by the caller")).toMatch(/^Eko/);

    expect(within(page).getByText("Nothing in this case has been independently verified.")).toBeTruthy();
    expect(within(page).getByText("Not determined")).toBeTruthy();
    expect(within(page).getByText(/state the caller gave is not used to look up a regulatory record/)).toBeTruthy();
    // No demonstration regulator, confidence badge or check date for Lagos.
    expect(within(page).queryByText(/State regulator \(demo\)/)).toBeNull();
    expect(within(page).queryByText(/Last checked/)).toBeNull();
    expect(within(page).queryByText(/demonstration data has no regulatory record/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/\bundefined\b/);
  });

  it("rejects a malformed phone case whose state is supplied as its jurisdiction instead of displaying it", async () => {
    const { router } = await renderConnected({ cases: [phoneCaseJson({ jurisdiction: "Lagos" })] });
    expect(within(main()).getByText(/1 record was not shown/)).toBeTruthy();
    expect(within(main()).getByText(/0 phone intake cases loaded/)).toBeTruthy();
    await go(router, "/cases");
    expect(within(main()).queryByRole("link", { name: "VC-3001" })).toBeNull();
    expect(within(main()).getByText(/^Showing 10 of 10 demo cases/)).toBeTruthy();
    await go(router, "/cases/VC-3001");
    expect(within(main()).getByText("No case has the reference VC-3001.")).toBeTruthy();
    expect(within(main()).queryByText(/State regulator \(demo\)/)).toBeNull();
  });

  it("does not present the demonstration source references as sources for a phone case", async () => {
    const { router } = await renderConnected();
    await go(router, "/cases/VC-3001");
    expect(
      within(main()).getByText("No case-specific regulatory sources have been identified for this phone intake case yet."),
    ).toBeTruthy();
    expect(within(main()).queryByText(/Regulator transition notice \(demo\)/)).toBeNull();
    expect(within(main()).queryByText(/State regulator contact page \(demo\)/)).toBeNull();

    // Demonstration cases keep their source references.
    await go(router, "/cases/VC-2041");
    expect(within(main()).getByText(/Regulator transition notice \(demo\)/)).toBeTruthy();
    expect(within(main()).queryByText(/No case-specific regulatory sources/)).toBeNull();
  });

  it("phone case history uses the real clock; demonstration activity keeps the demo clock", async () => {
    const { router } = await renderConnected();
    await go(router, "/cases/VC-3001");
    const history = within(main()).getByRole("list", { name: "Case history" });
    expect(within(history).getByText("Today, 10:40")).toBeTruthy();

    await go(router, "/");
    const feed = await within(main()).findByRole("list", { name: "Recent activity" }, { timeout: 3000 });
    const times = within(feed).getAllByText((_, el) => el?.tagName === "TIME");
    for (const t of times) {
      const iso = t.getAttribute("datetime")!;
      const isPhone = t.closest("li")!.textContent!.includes("VC-3001");
      // Real clock is 5 Dec for the phone entry; the demo clock is 2 Dec for everything else.
      expect(t.textContent!.startsWith("Today"), iso).toBe(isPhone ? iso.startsWith("2026-12-05") : iso.startsWith("2026-12-02"));
    }
  });
});

describe("phone cases: only the status can change, and only on the server", () => {
  it("offers no editing of evidence or caller data and explains the limits; status changes need the review token", async () => {
    const { router } = await renderConnected();
    await go(router, "/cases/VC-3001");
    const page = main();
    expect(within(page).getByText(/Only the status of a phone intake case can be changed here, and only on the VoxCase server\./)).toBeTruthy();
    expect(within(page).queryByRole("button", { name: "Mark ready for review" })).toBeNull();
    const checkbox = within(page).getByRole("checkbox") as HTMLInputElement;
    expect(checkbox.disabled).toBe(true);
    expect(within(page).queryByRole("link", { name: "Preview letter" })).toBeNull();
    // An older server (no review metadata): status buttons exist but are disabled, with the reason.
    const record = within(page).getByRole("button", { name: "Record draft reviewed" }) as HTMLButtonElement;
    expect(record.disabled).toBe(true);
    expect(record.getAttribute("aria-describedby")).toBe("phone-status-blocked");
    expect(within(page).getByText(/This VoxCase server does not support phone case status changes/)).toBeTruthy();
  });

  it("the case list menu offers no status change for phone cases but still does for demo cases", async () => {
    const { router, user } = await renderConnected();
    await go(router, "/cases");
    await user.click(within(main()).getByRole("button", { name: "Actions for VC-3001" }));
    const phoneMenu = within(main()).getByRole("menu", { name: "Actions for VC-3001" });
    const disabled = within(phoneMenu).getByRole("menuitem", { name: /Status changes: open the case to record one/ }) as HTMLButtonElement;
    expect(disabled.disabled).toBe(true);
    expect(within(phoneMenu).queryByRole("menuitem", { name: "Mark ready for review" })).toBeNull();

    await user.keyboard("{Escape}");
    await user.click(within(main()).getByRole("button", { name: "Actions for VC-2041" }));
    const demoMenu = within(main()).getByRole("menu", { name: "Actions for VC-2041" });
    const items = within(demoMenu).getAllByRole("menuitem").map((b) => b.textContent);
    expect(items).toContain("Open case");
  });

  it("Documents offers a draft statement, never the demonstration letter, and Consumer Status stays unavailable", async () => {
    const { router } = await renderConnected();
    await go(router, "/documents?case=VC-3001");
    // Phase 2E: a draft complaint statement (see phone-statement.test.tsx),
    // not the demonstration letter with its regulator placeholder.
    expect(within(main()).getByRole("article", { name: "Customer complaint statement" })).toBeTruthy();
    expect(within(main()).queryByRole("article", { name: /Complaint letter/ })).toBeNull();
    expect(within(main()).queryByText(/Regulator, demonstration placeholder/)).toBeNull();
    const options = within(main()).getAllByRole("option") as HTMLOptionElement[];
    const phoneOptions = options.filter((o) => o.value === "VC-3001");
    expect(phoneOptions).toHaveLength(1);
    expect(phoneOptions[0].disabled).toBe(false);

    await go(router, "/status?case=VC-3001");
    expect(within(main()).getByText(/The consumer view is not available for phone intake cases yet/)).toBeTruthy();
    expect(screen.queryByTestId("consumer-status")).toBeNull();
  });
});

describe("errors keep the demonstration visible", () => {
  it("a rejected token shows an error, forgets the token and keeps demo cases", async () => {
    mockFetch(async () => jsonResponse({ error: "Unauthorized" }, 401));
    const user = userEvent.setup();
    const { router } = renderApp("/settings");
    await connect(user, "wrong-token-value-that-is-long-enough");
    expect(await within(main()).findByText("The dashboard token was not accepted.")).toBeTruthy();
    // The form is back: the token was forgotten.
    expect(within(main()).getByLabelText("Dashboard token")).toBeTruthy();
    await go(router, "/cases");
    expect(within(main()).getByText(/^Showing 10 of 10 demo cases/)).toBeTruthy();
    expect(within(main()).getByRole("link", { name: "Enter the dashboard token in Settings" })).toBeTruthy();
  });

  it("a network failure offers a retry that recovers", async () => {
    let fail = true;
    const fetchSpy = mockFetch(async () => {
      if (fail) throw new TypeError("Failed to fetch");
      return jsonResponse({ cases: [phoneCaseJson()] });
    });
    const user = userEvent.setup();
    const { router } = renderApp("/settings");
    await connect(user);
    expect(await within(main()).findByText("Could not reach the VoxCase server.")).toBeTruthy();
    await go(router, "/cases");
    expect(within(main()).getByText(/^Showing 10 of 10 demo cases/)).toBeTruthy();
    fail = false;
    await user.click(within(main()).getByRole("button", { name: "Try again" }));
    expect(await within(main()).findByText(/^Showing 11 of 11 cases/)).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("a malformed response is reported and shows no phone cases", async () => {
    mockFetch(async () => new Response("<html>", { status: 200, headers: { "content-type": "application/json" } }));
    const user = userEvent.setup();
    const { router } = renderApp("/settings");
    await connect(user);
    expect(await within(main()).findByText("The VoxCase server sent a response that could not be read.")).toBeTruthy();
    await go(router, "/cases");
    expect(within(main()).getByText(/^Showing 10 of 10 demo cases/)).toBeTruthy();
  });

  it("invalid records are dropped and counted, valid ones are shown", async () => {
    const { router } = await renderConnected({
      cases: [
        phoneCaseJson(),
        phoneCaseJson({ id: "VC-3002", verifiedFacts: ["Meter tested"] }),
        phoneCaseJson({ id: "VC-3003", origin: "demo" }),
      ],
    });
    expect(within(main()).getByText(/2 records were not shown/)).toBeTruthy();
    await go(router, "/cases");
    expect(within(main()).getByRole("link", { name: "VC-3001" })).toBeTruthy();
    expect(within(main()).queryByRole("link", { name: "VC-3002" })).toBeNull();
    expect(within(main()).queryByRole("link", { name: "VC-3003" })).toBeNull();
  });

  it("a phone case cannot overwrite a demonstration case with the same reference", async () => {
    const { router } = await renderConnected({
      cases: [phoneCaseJson({ id: "VC-2041" }), phoneCaseJson({ id: "VC-3001" }), phoneCaseJson({ id: "VC-3001" })],
    });
    expect(within(main()).getByText(/already used by a demonstration case or repeated: VC-2041, VC-3001/)).toBeTruthy();
    await go(router, "/cases");
    expect(within(main()).getByText(/^Showing 11 of 11 cases \(1 phone intake, 10 demonstration\)/)).toBeTruthy();
    await go(router, "/cases/VC-2041");
    // Still the demonstration case: it has customer details and is not read-only.
    expect(within(main()).queryByText(/Only the status of a phone intake case can be changed here/)).toBeNull();
    const customer = within(main()).getByText("Customer", { selector: "dt" }).nextElementSibling!.textContent;
    expect(customer).not.toBe("Not collected");
  });
});

describe("refresh and disconnect", () => {
  it("refresh fetches again; disconnect removes phone cases", async () => {
    const { fetchSpy, user, router } = await renderConnected();
    await user.click(within(main()).getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    await within(main()).findByText(/1 phone intake case loaded/);
    await user.click(within(main()).getByRole("button", { name: "Disconnect" }));
    expect(within(main()).getByLabelText("Dashboard token")).toBeTruthy();
    await go(router, "/cases");
    expect(within(main()).getByText(/^Showing 10 of 10 demo cases/)).toBeTruthy();
    expect(within(main()).queryByRole("link", { name: "VC-3001" })).toBeNull();
  });
});
