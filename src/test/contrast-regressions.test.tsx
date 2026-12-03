/// <reference types="node" />
/**
 * Dark-mode contrast regressions found in visual QA (D1, R1).
 *
 * Source-level checks only: jsdom does not compute styles from the stylesheet,
 * so these tests read global.css as text and confirm the rules use fixed
 * colours rather than theme tokens. They do not replace a browser check.
 * (The stylesheet is read from disk because the test config disables CSS
 * processing, which also empties `?raw` CSS imports.)
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderApp } from "./renderApp";
import { jsonResponse, mockFetch, phoneCaseJson, TEST_TOKEN } from "./phoneCaseFixtures";

const main = () => screen.getByRole("main");
// Vitest runs from the repository root (vitest.config.ts).
const css = readFileSync(resolve(process.cwd(), "src/styles/global.css"), "utf8");

afterEach(() => {
  vi.restoreAllMocks();
});

/** Declarations of the single top-level rule whose selector is exactly `selector`. */
function rule(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [...css.matchAll(new RegExp(`(?:^|\\})\\s*(?:/\\*[\\s\\S]*?\\*/\\s*)*${escaped}\\s*\\{([^}]*)\\}`, "g"))];
  expect(matches, selector).toHaveLength(1);
  const body = matches[0][1].replace(/\/\*[\s\S]*?\*\//g, "");
  return Object.fromEntries(
    body
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]),
  );
}

describe("document banner (D1)", () => {
  it("uses fixed light-paper warning colours, independent of the theme", () => {
    const banner = rule(".document .doc-banner");
    expect(banner.background).toBe("#fbf1e4");
    expect(banner.border).toBe("1px solid #d9b26f");
    expect(banner.color).toBe("#7a5222");
    for (const value of Object.values(banner)) expect(value).not.toMatch(/var\(--color-/);
    // The paper it sits on is also fixed, so the pair never flips in dark mode.
    const paper = rule(".document");
    expect(paper.background).toBe("#fff");
    expect(paper.color).toBe("#25312c");
  });

  it("is the banner both document types render", async () => {
    // Demonstration letter.
    const demo = renderApp("/documents?case=VC-2041");
    expect(within(main()).getByRole("article").querySelector(":scope > .doc-banner")?.textContent).toMatch(
      /^Prepared by VoxCase\. Not submitted\./,
    );
    demo.unmount();

    // Phone intake statement (TEST FIXTURE via mocked fetch; no server or real data).
    mockFetch(async () => jsonResponse({ cases: [phoneCaseJson()] }));
    const user = userEvent.setup();
    const view = renderApp("/settings");
    await user.type(within(main()).getByLabelText("Dashboard token"), TEST_TOKEN);
    await user.click(within(main()).getByRole("button", { name: "Connect" }));
    await within(main()).findByText(/phone intake cases? loaded/);
    await act(async () => {
      await view.router.navigate("/documents?case=VC-3001");
    });
    const statement = within(main()).getByRole("article", { name: "Customer complaint statement" });
    expect(statement.classList.contains("document")).toBe(true);
    expect(statement.querySelector(":scope > .doc-banner")?.textContent).toMatch(/^Draft\. Not submitted\./);
  });
});

describe("Outdated badge (R1)", () => {
  it("pairs its fixed pale background with fixed dark text", () => {
    const badge = rule(".badge-outdated");
    expect(badge.background).toBe("#e9e7df");
    expect(badge.color).toBe("#25312c");
    for (const value of Object.values(badge)) expect(value).not.toMatch(/var\(--color-/);
  });
});
