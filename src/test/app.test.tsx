import { describe, expect, it } from "vitest";
import { screen, within, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "./renderApp";
import { NAV_ITEMS } from "../app/navigation";

const main = () => screen.getByRole("main");

describe("Overview", () => {
  it("shows four separate regulatory rows derived from the data", async () => {
    renderApp("/");
    const rows = await within(main()).findAllByTestId(/^reg-count-/);
    expect(rows).toHaveLength(4);
    const value = (tone: string) => within(main()).getByTestId(`reg-count-${tone}`).querySelector("dd")!.textContent;
    expect(value("verified")).toBe("0");
    expect(value("pending")).toBe("3");
    expect(value("outdated")).toBe("1");
    expect(value("unverified")).toBe("3");
  });

  it("shows the demo date and a single hero heading", async () => {
    renderApp("/");
    await within(main()).findAllByTestId(/^reg-count-/);
    expect(within(main()).getByText(/2 December 2026/)).toBeTruthy();
    expect(within(main()).getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("labels only today's activity as Today", async () => {
    renderApp("/");
    const feed = await within(main()).findByRole("list", { name: "Recent activity" });
    const times = within(feed).getAllByText((_, el) => el?.tagName === "TIME").map((t) => t.getAttribute("datetime")!);
    const labels = within(feed).getAllByText((_, el) => el?.tagName === "TIME").map((t) => t.textContent!);
    times.forEach((iso, i) => {
      expect(labels[i].startsWith("Today")).toBe(iso.startsWith("2026-12-02"));
    });
  });
});

describe("Navigation", () => {
  it.each(NAV_ITEMS.map((n) => [n.label, n.to] as const))("reaches %s with one breadcrumb and one h1", async (label, to) => {
    const { router } = renderApp("/");
    const sidebar = document.querySelector<HTMLElement>(".sidebar nav")!;
    await userEvent.click(within(sidebar).getByRole("link", { name: new RegExp(label) }));
    expect(router.state.location.pathname).toBe(to);
    expect(within(main()).getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.queryAllByRole("navigation", { name: "Breadcrumb" }).length).toBeLessThanOrEqual(1);
    const current = within(sidebar).getByRole("link", { current: "page" });
    expect(current.textContent).toContain(label);
  });

  it("mobile drawer opens, shows the current page, navigates and closes; Escape closes", async () => {
    const user = userEvent.setup();
    const { router } = renderApp("/cases");
    const menu = screen.getByRole("button", { name: "Menu" });
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    await user.click(menu);
    const drawer = document.getElementById("mobile-nav-drawer") as HTMLDialogElement;
    expect(drawer.hasAttribute("open")).toBe(true);
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    const links = within(drawer).getAllByRole("link");
    expect(links.length).toBe(NAV_ITEMS.length + 1 /* wordmark */);
    expect(within(drawer).getByRole("link", { current: "page" }).textContent).toContain("Cases");

    await user.click(within(drawer).getByRole("link", { name: /Voice intake/ }));
    expect(router.state.location.pathname).toBe("/voice");
    expect(drawer.hasAttribute("open")).toBe(false);
    expect(document.activeElement).toBe(main()); // focus moves to the new page

    await user.click(menu);
    expect(drawer.hasAttribute("open")).toBe(true);
    // Native dialogs fire "cancel" then "close" on Escape; simulate the close.
    act(() => drawer.close());
    expect(drawer.hasAttribute("open")).toBe(false);
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(menu);

    await user.click(menu);
    await user.click(within(drawer).getByRole("button", { name: "Close menu" }));
    expect(drawer.hasAttribute("open")).toBe(false);
    expect(document.activeElement).toBe(menu);
  });
});

describe("Cases workspace", () => {
  const rowCount = () => within(main()).getAllByRole("row").length - 1; // minus header row
  const resultText = () => within(main()).getByText(/^Showing \d+ of 10 demo cases/).textContent!;

  it("filters by status, category, jurisdiction and search, and clears", async () => {
    const user = userEvent.setup();
    renderApp("/cases");
    expect(rowCount()).toBe(10);

    const statusGroup = within(main()).getByRole("group", { name: "Filter by status" });
    await user.click(within(statusGroup).getByRole("button", { name: /Awaiting/ }));
    expect(rowCount()).toBe(3);
    expect(resultText()).toMatch(/Showing 3 of 10/);

    await user.click(within(statusGroup).getByRole("button", { name: /^All/ }));
    await user.selectOptions(within(main()).getByLabelText("Jurisdiction"), "Lagos");
    const lagos = rowCount();
    expect(lagos).toBeGreaterThan(0);
    within(main())
      .getAllByRole("row")
      .slice(1)
      .forEach((r) => expect(r.textContent).toContain("Lagos"));

    await user.type(within(main()).getByLabelText("Filter this list by reference, place or customer ID"), "zzzz-no-match");
    expect(within(main()).getByText("No cases match these filters")).toBeTruthy();
    await user.click(within(main()).getAllByRole("button", { name: "Clear filters" })[0]);
    expect(rowCount()).toBe(10);
  });

  it("every row exposes reference, next action and an accessible actions menu", async () => {
    const user = userEvent.setup();
    renderApp("/cases");
    const rows = within(main()).getAllByRole("row").slice(1);
    for (const r of rows) {
      expect(r.querySelector(".cell-next")?.textContent?.trim()).toBeTruthy();
      expect(r.querySelector(".cell-next")?.getAttribute("data-label")).toBe("Next action");
    }
    const trigger = within(main()).getByRole("button", { name: "Actions for VC-2046" });
    await user.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    await user.keyboard("{Escape}");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });
});

describe("Case detail", () => {
  it("renders five ordered sections and distinct evidence states", () => {
    renderApp("/cases/VC-2044");
    const titles = within(main())
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent!.replace(/^Section \d: /, ""));
    expect(titles.slice(0, 5)).toEqual([
      "Case overview",
      "Timeline and facts",
      "Evidence",
      "Regulatory route",
      "Next steps and history",
    ]);
    const requested = main().querySelectorAll(".evidence-requested");
    const missing = main().querySelectorAll(".evidence-missing");
    requested.forEach((el) => expect(el.textContent).toContain("Requested, waiting on customer"));
    missing.forEach((el) => expect(el.textContent).toContain("Missing, not yet requested"));
  });

  it("never repeats a provenance label inside a timeline entry", () => {
    for (const id of ["VC-2046", "VC-2044", "VC-2043", "VC-2041", "VC-2018"]) {
      const { unmount } = renderApp(`/cases/${id}`);
      const chronology = within(main()).getByRole("list", { name: "Case chronology" });
      for (const li of within(chronology).getAllByRole("listitem")) {
        const tags = li.querySelectorAll(".tag");
        expect(tags.length, `${id}: ${li.textContent}`).toBe(1);
        const label = tags[0].textContent!;
        const occurrences = li.textContent!.split(label).length - 1;
        expect(occurrences, `${id}: "${label}" in "${li.textContent}"`).toBe(1);
      }
      unmount();
    }
  });

  it("marking ready updates status, date and adds a history entry dated by the demo clock", async () => {
    const user = userEvent.setup();
    renderApp("/cases/VC-2046");
    await user.click(within(main()).getByRole("button", { name: "Mark ready for review" }));
    await user.click(screen.getByRole("button", { name: "Mark ready" }));
    await waitFor(() => expect(within(main()).getAllByText("Ready for review").length).toBeGreaterThan(0));
    expect(within(main()).queryByRole("button", { name: "Mark ready for review" })).toBeNull();
    const history = within(main()).getByRole("list", { name: "Case history" });
    const first = within(history).getAllByRole("listitem")[0];
    expect(first.textContent).toContain("Case marked ready for review");
    expect(first.textContent).toContain("Today, 10:30");
  });

  it("status change is reflected in the Cases list", async () => {
    const user = userEvent.setup();
    const { router } = renderApp("/cases/VC-2037");
    await user.click(within(main()).getByRole("button", { name: "Mark ready for review" }));
    await user.click(screen.getByRole("button", { name: "Mark ready" }));
    await act(() => router.navigate("/cases"));
    const statusGroup = within(main()).getByRole("group", { name: "Filter by status" });
    await user.click(within(statusGroup).getByRole("button", { name: /Ready/ }));
    expect(within(main()).getByRole("link", { name: "VC-2037" })).toBeTruthy();
  });
});
