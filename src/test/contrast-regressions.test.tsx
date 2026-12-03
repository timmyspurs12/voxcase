/// <reference types="node" />
/**
 * Dark-mode contrast regressions found in visual QA (D1, R1, CD-1).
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
const tokensCss = readFileSync(resolve(process.cwd(), "src/styles/tokens.css"), "utf8");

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

/* ---------- CD-1: "Received" evidence status ---------- */

const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "");

function declarations(body: string): Record<string, string> {
  return Object.fromEntries(
    stripComments(body)
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]),
  );
}

/** Every innermost rule (including those inside @media) whose selector list contains `selector`. */
function rulesFor(source: string, selector: string): Record<string, string>[] {
  return [...stripComments(source).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => m[1].split(",").map((s) => s.trim()).includes(selector))
    .map((m) => declarations(m[2]));
}

/** Custom properties of the one theme block with exactly this selector. */
function themeBlock(selector: string): Record<string, string> {
  const blocks = rulesFor(tokensCss, selector);
  expect(blocks, selector).toHaveLength(1);
  return blocks[0];
}

const LIGHT = themeBlock(":root");
const DARK_SYSTEM = themeBlock(':root:not([data-theme="light"])'); // inside @media (prefers-color-scheme: dark)
const DARK_FORCED = themeBlock(':root[data-theme="dark"]');

/** Resolve a token in a theme: theme override first, then the light :root base (palette values live there). */
function resolveToken(theme: Record<string, string>, name: string): string {
  const value = theme[name] ?? LIGHT[name];
  expect(value, name).toBeDefined();
  const ref = /^var\((--[\w-]+)\)$/.exec(value);
  return ref ? resolveToken(theme, ref[1]) : value;
}

/** WCAG 2.x contrast ratio between two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    expect(hex, "expected a #rrggbb colour").toMatch(/^#[0-9a-f]{6}$/i);
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("Received evidence status (CD-1)", () => {
  it("uses the theme-aware success text token", () => {
    expect(rule(".evidence-status-received")).toEqual({ color: "var(--color-success-text)" });
  });

  it("defines the token for light mode and for both dark-mode selectors", () => {
    expect(LIGHT["--color-success-text"]).toBe("var(--green-700)");
    expect(resolveToken(LIGHT, "--color-success-text")).toBe("#2d531a"); // unchanged light appearance
    expect(DARK_SYSTEM["--color-success-text"]).toBe("#8fbf7a");
    expect(DARK_FORCED["--color-success-text"]).toBe("#8fbf7a");
    // The palette itself is untouched.
    expect(LIGHT["--green-700"]).toBe("#2d531a");
  });

  it("sits on the page background: nothing between the status and <body> paints one", () => {
    // Case Detail: body > .shell > .col > main > .case-section > .case-section-body
    //   > .evidence-list > .evidence-item > .evidence-status.evidence-status-received
    const chain = [
      "html",
      ".shell",
      ".col",
      ".col main",
      ".case-sections",
      ".case-section",
      ".case-section-body",
      ".evidence-list",
      ".evidence-item",
      ".evidence-received",
      ".evidence-status",
      ".evidence-status-received",
    ];
    for (const selector of chain) {
      for (const declared of rulesFor(css, selector)) {
        expect(Object.keys(declared).filter((k) => k.startsWith("background")), selector).toEqual([]);
      }
    }
    expect(rulesFor(css, "body").map((d) => d["background-color"])).toContain("var(--color-background)");
  });

  it("meets WCAG AA (4.5:1) against that background in light and dark mode", () => {
    const pairs = {
      light: [resolveToken(LIGHT, "--color-success-text"), resolveToken(LIGHT, "--color-background")],
      darkSystem: [resolveToken(DARK_SYSTEM, "--color-success-text"), resolveToken(DARK_SYSTEM, "--color-background")],
      darkForced: [resolveToken(DARK_FORCED, "--color-success-text"), resolveToken(DARK_FORCED, "--color-background")],
    };
    expect(pairs.light).toEqual(["#2d531a", "#f4f2ea"]);
    expect(pairs.darkSystem).toEqual(["#8fbf7a", "#0e1612"]);
    expect(pairs.darkForced).toEqual(["#8fbf7a", "#0e1612"]);
    for (const [mode, [text, background]] of Object.entries(pairs)) {
      expect(contrast(text, background), mode).toBeGreaterThanOrEqual(4.5);
    }
    // The previous fixed colour failed in dark mode.
    expect(contrast("#2d531a", "#0e1612")).toBeLessThan(4.5);
  });

  it("keeps the label, checkbox and received count unchanged on Case Detail", async () => {
    const user = userEvent.setup();
    renderApp("/cases/VC-2046");
    const page = main();
    const status = page.querySelector(".evidence-status-received")!;
    expect(status.textContent).toBe("Received");
    const item = status.closest("li")!;
    expect(item.classList.contains("evidence-received")).toBe(true);
    const checkbox = within(item).getByRole("checkbox") as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect(checkbox.getAttribute("aria-describedby")).toContain(status.id);
    expect(page.querySelector(".evidence-summary")!.textContent).toMatch(/^1 received/);
    // Interaction still works: unticking moves the item out of "received".
    await user.click(checkbox);
    expect(page.querySelector(".evidence-summary")!.textContent).toMatch(/^0 received/);
  });
});
