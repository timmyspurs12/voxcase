/**
 * Regression tests for the five Phase 1.5 final-acceptance issues:
 *  1. Consumer Status message (duplicated sentence; must follow case status/evidence)
 *  2. Evidence state (un-marking must not erase "Requested"; history kept)
 *  3. Voice messaging (no "saved" vs "nothing is recorded" contradiction)
 *  4. Rivers regulatory record (Outdated must not say "Last checked: Never")
 *  5. Search accessibility (global and Cases-page search have distinct names)
 */
import { describe, expect, it, vi, afterEach } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "./renderApp";
import { CASES } from "../data/cases";
import { REGULATORY_RECORDS } from "../data/regulatory";
import { selectConsumerStatus } from "../selectors/consumerStatus";
import { applyEvidenceReceived } from "../selectors/evidence";
import { VOICE_STATE_META } from "../hooks/useVoiceSession";
import { calendarDate } from "../utils/format";
import type { EvidenceItem } from "../types/case";

const main = () => screen.getByRole("main");
const caseById = (id: string) => CASES.find((c) => c.id === id)!;
const sentences = (text: string) =>
  text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

// ---------------------------------------------------------------- 1
describe("1. Consumer Status", () => {
  it.each(["VC-2018", "VC-2024"])("%s (Documented, all evidence received) shows a completed, non-duplicated message", (id) => {
    const s = selectConsumerStatus(caseById(id));
    expect(s.title).toBe("You have sent your complaint letter");
    expect(s.askedFor).toEqual([]);
    expect(s.steps.every((step) => step.done)).toBe(true);
    const text = s.nextSteps.join(" ");
    expect(text).not.toMatch(/we will prepare your letter/i);
    expect(new Set(sentences(text)).size).toBe(sentences(text).length);
  });

  it.each(["VC-2018", "VC-2024"])("%s renders the documented message in the page", (id) => {
    renderApp(`/status?case=${id}`);
    const page = within(main()).getByTestId("consumer-status");
    expect(within(page).getByRole("heading", { level: 2 }).textContent).toBe("You have sent your complaint letter");
    const next = within(page).getByTestId("consumer-next-step").textContent!;
    expect(next).toContain("You told us you sent the letter yourself");
    expect(next).not.toMatch(/Then we will prepare your letter/);
    expect(new Set(sentences(next)).size).toBe(sentences(next).length);
    expect(within(page).getByText("Nothing at the moment.")).toBeTruthy();
  });

  it("no case produces a repeated sentence or contradicts its status", () => {
    for (const c of CASES) {
      const s = selectConsumerStatus(c);
      const list = sentences(s.nextSteps.join(" "));
      expect(new Set(list).size, c.id).toBe(list.length);
      if (c.status !== "Documented") expect(s.steps.at(-1)!.done, c.id).toBe(false);
      if (c.status === "Ready") expect(s.title, c.id).toBe("Your letter is being checked");
    }
  });

  it("separates items asked for from items not yet requested (VC-2041)", () => {
    renderApp("/status?case=VC-2041");
    const page = within(main()).getByTestId("consumer-status");
    const asked = within(page).getByRole("heading", { name: "What we have asked you for" }).nextElementSibling!;
    expect(asked.textContent).toContain("Meter reading photo");
    expect(asked.textContent).toContain("Previous bills for comparison");
    expect(asked.textContent).not.toContain("Second complaint reference");
    const may = within(page).getByRole("heading", { name: "We may also ask you for" }).nextElementSibling!;
    expect(may.textContent).toContain("Second complaint reference");
    expect(within(page).getByRole("heading", { level: 2 }).textContent).toBe("We are waiting for something from you");
  });
});

// ---------------------------------------------------------------- 2
describe("2. Evidence state", () => {
  const item = (status: EvidenceItem["status"], extra: Partial<EvidenceItem> = {}): EvidenceItem => ({
    id: "x",
    label: "Item",
    status,
    ...extra,
  });

  it("requested → received → not received returns to Requested", () => {
    const received = applyEvidenceReceived(item("requested"), true);
    expect(received).toMatchObject({ status: "received", requestedFromCustomer: true });
    expect(applyEvidenceReceived(received, false).status).toBe("requested");
  });

  it("missing → received → not received returns to Missing", () => {
    const received = applyEvidenceReceived(item("missing"), true);
    expect(received.requestedFromCustomer).toBeUndefined();
    expect(applyEvidenceReceived(received, false).status).toBe("missing");
  });

  it("a received item with a request on record returns to Requested", () => {
    expect(applyEvidenceReceived(item("received", { requestedFromCustomer: true }), false).status).toBe("requested");
  });

  it("UI: toggling a requested item keeps it Requested and writes the history", async () => {
    const user = userEvent.setup();
    renderApp("/cases/VC-2046");
    const box = () => within(main()).getByRole("checkbox", { name: /Last payment receipt/ });
    const statusOf = () => document.getElementById(box().getAttribute("aria-describedby")!)!.textContent;
    expect(statusOf()).toBe("Requested, waiting on customer");

    await user.click(box());
    expect(statusOf()).toBe("Received");
    expect(box().closest("li")!.textContent).toContain("Requested earlier");

    await user.click(box());
    expect(statusOf()).toBe("Requested, waiting on customer");

    const history = within(main()).getByRole("list", { name: "Case history" });
    const entries = within(history).getAllByRole("listitem").map((li) => li.textContent);
    expect(entries[0]).toContain("Evidence marked not received: Last payment receipt (requested, waiting on customer)");
    expect(entries[0]).toContain("Today, 10:30");
    expect(entries[1]).toContain("Evidence received: Last payment receipt");
    expect(main().querySelector(".evidence-summary-requested")!.textContent).toBe("1 requested");
  });

  it("UI: toggling a never-requested item returns it to Missing", async () => {
    const user = userEvent.setup();
    renderApp("/cases/VC-2046");
    const box = () => within(main()).getByRole("checkbox", { name: /Previous bills for comparison/ });
    const statusOf = () => document.getElementById(box().getAttribute("aria-describedby")!)!.textContent;
    expect(statusOf()).toBe("Missing, not yet requested");
    await user.click(box());
    expect(statusOf()).toBe("Received");
    await user.click(box());
    expect(statusOf()).toBe("Missing, not yet requested");
  });

  it("evidence changes keep 'last updated' equal to the latest activity date", async () => {
    const user = userEvent.setup();
    renderApp("/cases/VC-2018"); // last activity 18 Nov
    await user.click(within(main()).getByRole("checkbox", { name: /Regulator reference number/ }));
    // Read the rendered case meta: Last updated must now be the demo date.
    const meta = within(main()).getByText("Last updated").nextElementSibling!.textContent;
    expect(meta).toBe("2 Dec 2026");
    const first = within(within(main()).getByRole("list", { name: "Case history" })).getAllByRole("listitem")[0];
    expect(first.querySelector("time")!.getAttribute("datetime")!.startsWith("2026-12-02")).toBe(true);
    expect(calendarDate(new Date(first.querySelector("time")!.getAttribute("datetime")!))).toBe("2026-12-02");
  });
});

// ---------------------------------------------------------------- 3
describe("3. Voice messaging", () => {
  afterEach(() => vi.useRealTimers());
  const contradictory = /\bsaved\b|nothing is recorded/i;

  it("state copy never says facts are saved", () => {
    for (const meta of Object.values(VOICE_STATE_META)) {
      expect(`${meta.title} ${meta.description}`).not.toMatch(contradictory);
    }
    expect(VOICE_STATE_META.Completed.description).toMatch(/No call audio was recorded/);
  });

  it("page states no audio is recorded and facts are not added to a case; completion is consistent", () => {
    vi.useFakeTimers();
    renderApp("/voice");
    const text = () => main().textContent!;
    expect(text()).toMatch(/no call audio is recorded/i);
    expect(text()).toMatch(/not added to a case/i);
    expect(text()).not.toMatch(/twilio/i);
    fireEvent.click(within(main()).getByRole("button", { name: "Start call" }));
    act(() => vi.advanceTimersByTime(1400));
    fireEvent.click(within(main()).getByRole("button", { name: "End call" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /End call/ }));
    expect(text()).not.toMatch(contradictory);
    expect(text()).toMatch(/No audio was recorded/);
    expect(document.body.textContent).toMatch(/Simulated call ended\. No audio was recorded/);
  });
});

// ---------------------------------------------------------------- 4
describe("4. Regulatory record consistency", () => {
  it("an Outdated or Verified record never says it was never checked", () => {
    for (const r of REGULATORY_RECORDS) {
      if (r.confidence === "Outdated" || r.confidence === "Verified") expect(r.lastChecked, r.state).not.toBe("Never");
    }
  });

  it("Rivers stays Outdated with no invented date or source", () => {
    const rivers = REGULATORY_RECORDS.find((r) => r.state === "Rivers")!;
    expect(rivers.confidence).toBe("Outdated");
    expect(rivers.lastChecked).toBe("Date not recorded");
    expect(rivers.lastChecked).not.toMatch(/\d/);
    expect(rivers.source).toBe("Demo notice");
  });

  it("Regulatory page and VC-2024 detail show the corrected value", () => {
    const { unmount } = renderApp("/regulatory");
    const row = within(main()).getByRole("rowheader", { name: "Rivers" }).closest("tr")!;
    expect(row.textContent).toContain("Date not recorded");
    expect(row.textContent).toContain("Outdated");
    unmount();
    renderApp("/cases/VC-2024");
    expect(main().textContent).toContain("Last checked: Date not recorded.");
  });
});

// ---------------------------------------------------------------- 5
describe("5. Search accessibility", () => {
  it("global and Cases-page search have distinct accessible names and both still work", async () => {
    const user = userEvent.setup();
    const { router } = renderApp("/cases");
    const global = screen.getByRole("searchbox", { name: "Search all cases" });
    const local = screen.getByRole("searchbox", { name: "Filter this list by reference, place or customer ID" });
    expect(global).not.toBe(local);
    const names = screen.getAllByRole("searchbox").map((el) => el.getAttribute("aria-label"));
    expect(new Set(names).size).toBe(names.length);
    expect(screen.getByRole("search", { name: "Global" })).toBeTruthy();
    expect(screen.getByRole("search", { name: "Filter cases" })).toBeTruthy();

    await user.type(local, "Ikeja");
    expect(within(main()).getAllByRole("row").length - 1).toBe(1);

    await user.clear(local);
    await user.type(global, "VC-2044{Enter}");
    expect(router.state.location.search).toBe("?q=VC-2044");
    expect((local as HTMLInputElement).value).toBe("VC-2044");
    expect(within(main()).getAllByRole("row").length - 1).toBe(1);
  });
});
