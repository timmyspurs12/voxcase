/// <reference types="node" />
/**
 * Light/dark appearance control. Behaviour is observed through the real app:
 * the <html data-theme> override, localStorage, the top-bar control's
 * accessible name and status, and Settings → Appearance. The operating
 * system preference is simulated with a controllable matchMedia stub.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderApp } from "./renderApp";
import { DARK_SCHEME_QUERY, THEME_STORAGE_KEY } from "../theme/theme";

const html = document.documentElement;
const main = () => screen.getByRole("main");
const toggle = () => screen.getByRole("button", { name: /^Switch to (light|dark) mode$/ });
const status = () => document.getElementById("theme-status")!.textContent!.replace(/\s+/g, " ").trim();

/** Simulated operating-system colour scheme. */
function installSystemScheme(dark: boolean) {
  let matches = dark;
  const listeners = new Set<(e: MediaQueryListEvent) => void>();
  const mql = {
    get matches() {
      return matches;
    },
    media: DARK_SCHEME_QUERY,
    addEventListener: (_: string, l: (e: MediaQueryListEvent) => void) => listeners.add(l),
    removeEventListener: (_: string, l: (e: MediaQueryListEvent) => void) => listeners.delete(l),
  };
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => {
      expect(query).toBe(DARK_SCHEME_QUERY);
      return mql;
    }),
  });
  return {
    listenerCount: () => listeners.size,
    set(nextDark: boolean) {
      matches = nextDark;
      act(() => {
        for (const l of [...listeners]) l({ matches: nextDark, media: DARK_SCHEME_QUERY } as MediaQueryListEvent);
      });
    },
  };
}

/** Unmount and start again on a fresh document, as a page reload would. */
async function reload(path = "/") {
  await act(async () => cleanup());
  html.removeAttribute("data-theme");
  return renderApp(path);
}

afterEach(async () => {
  await act(async () => cleanup());
  vi.restoreAllMocks();
  delete (window as { matchMedia?: unknown }).matchMedia;
  localStorage.clear();
  html.removeAttribute("data-theme");
});

describe("first visit follows the system appearance", () => {
  it("1. system dark: no override, nothing stored, control offers light mode", () => {
    installSystemScheme(true);
    renderApp("/");
    expect(html.hasAttribute("data-theme")).toBe(false);
    expect(toggle().getAttribute("aria-label")).toBe("Switch to light mode");
    expect(status()).toBe("Dark mode is on, following your system setting. To follow the system setting, use Appearance in Settings.");
    expect(localStorage.length).toBe(0);
  });

  it("2. system light: no override, nothing stored, control offers dark mode", () => {
    installSystemScheme(false);
    renderApp("/");
    expect(html.hasAttribute("data-theme")).toBe(false);
    expect(toggle().getAttribute("aria-label")).toBe("Switch to dark mode");
    expect(status()).toMatch(/^Light mode is on, following your system setting\./);
    expect(localStorage.length).toBe(0);
  });

  it("without matchMedia support it falls back to light and still works", async () => {
    const user = userEvent.setup();
    renderApp("/");
    expect(toggle().getAttribute("aria-label")).toBe("Switch to dark mode");
    await user.click(toggle());
    expect(html.getAttribute("data-theme")).toBe("dark");
  });
});

describe("manual selection", () => {
  it("3. switching to dark sets the override immediately and saves only the choice", async () => {
    installSystemScheme(false);
    const user = userEvent.setup();
    renderApp("/");
    await user.click(toggle());
    expect(html.getAttribute("data-theme")).toBe("dark");
    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(toggle().getAttribute("aria-label")).toBe("Switch to light mode");
    expect(status()).toMatch(/^Dark mode is on\. /);
  });

  it("4. switching to light sets the override immediately", async () => {
    installSystemScheme(true);
    const user = userEvent.setup();
    renderApp("/cases");
    await user.click(toggle());
    expect(html.getAttribute("data-theme")).toBe("light");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(toggle().getAttribute("aria-label")).toBe("Switch to dark mode");
    // And back again.
    await user.click(toggle());
    expect(html.getAttribute("data-theme")).toBe("dark");
  });

  it("an explicit choice is not changed by the operating system", async () => {
    const system = installSystemScheme(false);
    const user = userEvent.setup();
    renderApp("/");
    await user.click(toggle()); // dark
    system.set(false);
    system.set(true);
    system.set(false);
    expect(html.getAttribute("data-theme")).toBe("dark");
    expect(toggle().getAttribute("aria-label")).toBe("Switch to light mode");
  });
});

describe("persistence", () => {
  it("5. the choice survives a reload", async () => {
    installSystemScheme(false);
    const user = userEvent.setup();
    renderApp("/");
    await user.click(toggle()); // dark
    await reload("/documents");
    expect(html.getAttribute("data-theme")).toBe("dark");
    expect(toggle().getAttribute("aria-label")).toBe("Switch to light mode");
    expect(status()).toMatch(/^Dark mode is on\. /);
  });

  it("invalid or blocked storage is ignored safely and never overwritten", async () => {
    installSystemScheme(true);
    localStorage.setItem(THEME_STORAGE_KEY, "purple");
    renderApp("/");
    expect(html.hasAttribute("data-theme")).toBe(false);
    expect(toggle().getAttribute("aria-label")).toBe("Switch to light mode");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("purple");

    // Storage that throws: the system setting applies and a choice still works for the page.
    await act(async () => cleanup());
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const user = userEvent.setup();
    renderApp("/");
    expect(html.hasAttribute("data-theme")).toBe(false);
    await user.click(toggle());
    expect(html.getAttribute("data-theme")).toBe("light");
  });

  it("index.html applies a saved choice before the app loads, and ignores anything else", () => {
    const source = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
    const inline = [...source.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(inline).toHaveLength(1);
    const run = () => new Function(inline[0])();
    for (const [stored, expected] of [
      ["dark", "dark"],
      ["light", "light"],
      ["system", null],
      ["purple", null],
      [null, null],
    ] as const) {
      html.removeAttribute("data-theme");
      localStorage.clear();
      if (stored !== null) localStorage.setItem(THEME_STORAGE_KEY, stored);
      run();
      expect(html.getAttribute("data-theme"), String(stored)).toBe(expected);
    }
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    html.removeAttribute("data-theme");
    expect(run).not.toThrow();
    expect(html.hasAttribute("data-theme")).toBe(false);
  });
});

describe("returning to the system setting", () => {
  it("6. System removes the override and the saved choice", async () => {
    installSystemScheme(true);
    const user = userEvent.setup();
    renderApp("/settings");
    const group = within(main()).getByRole("group", { name: "Appearance" });
    const option = (name: string) => within(group).getByRole("button", { name }) as HTMLButtonElement;
    expect(option("System").getAttribute("aria-pressed")).toBe("true");

    await user.click(option("Light"));
    expect(html.getAttribute("data-theme")).toBe("light");
    expect(option("Light").getAttribute("aria-pressed")).toBe("true");
    expect(option("System").getAttribute("aria-pressed")).toBe("false");
    // The top-bar control and Settings share one state.
    expect(toggle().getAttribute("aria-label")).toBe("Switch to dark mode");

    await user.click(option("System"));
    expect(html.hasAttribute("data-theme")).toBe(false);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(localStorage.length).toBe(0);
    expect(option("System").getAttribute("aria-pressed")).toBe("true");
    expect(toggle().getAttribute("aria-label")).toBe("Switch to light mode"); // system is dark
  });

  it("7. in System mode an operating-system change is reflected without a reload", () => {
    const system = installSystemScheme(false);
    renderApp("/settings");
    expect(toggle().getAttribute("aria-label")).toBe("Switch to dark mode");
    expect(within(main()).getByText(/currently light/)).toBeTruthy();

    system.set(true);
    expect(html.hasAttribute("data-theme")).toBe(false); // the CSS media query does the rest
    expect(toggle().getAttribute("aria-label")).toBe("Switch to light mode");
    expect(status()).toMatch(/^Dark mode is on, following your system setting\./);
    expect(within(main()).getByText(/currently dark/)).toBeTruthy();

    system.set(false);
    expect(toggle().getAttribute("aria-label")).toBe("Switch to dark mode");
  });

  it("stops listening to the operating system when the app unmounts", async () => {
    const system = installSystemScheme(false);
    renderApp("/");
    expect(system.listenerCount()).toBe(1);
    await act(async () => cleanup());
    expect(system.listenerCount()).toBe(0);
  });
});

describe("accessibility", () => {
  it("8. the control has an action name, describes the current appearance and works from the keyboard", async () => {
    installSystemScheme(false);
    const user = userEvent.setup();
    renderApp("/");
    const button = toggle() as HTMLButtonElement;
    expect(button.tagName).toBe("BUTTON");
    expect(button.type).toBe("button");
    expect(button.closest("header")?.classList.contains("topbar")).toBe(true);
    const description = document.getElementById(button.getAttribute("aria-describedby")!)!;
    expect(description.getAttribute("aria-live")).toBe("polite");
    expect(description.textContent).toMatch(/Light mode is on/);
    // The icon is decorative.
    expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");

    // Reachable with Tab straight after the global search field.
    screen.getByRole("searchbox", { name: "Search all cases" }).focus();
    await user.tab();
    expect(document.activeElement).toBe(button);

    await user.keyboard("{Enter}");
    expect(html.getAttribute("data-theme")).toBe("dark");
    expect(document.activeElement).toBe(button); // focus stays on the control
    expect(button.getAttribute("aria-label")).toBe("Switch to light mode");
    expect(description.textContent).toMatch(/Dark mode is on\./);

    await user.keyboard(" ");
    expect(html.getAttribute("data-theme")).toBe("light");
  });

  it("Settings offers System, Light and Dark as a labelled group of toggle buttons", () => {
    installSystemScheme(false);
    renderApp("/settings");
    const group = within(main()).getByRole("group", { name: "Appearance" });
    const options = within(group).getAllByRole("button");
    expect(options.map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
      ["System", "true"],
      ["Light", "false"],
      ["Dark", "false"],
    ]);
    expect(group.getAttribute("aria-describedby")).toBe("appearance-note");
    expect(document.getElementById("appearance-note")!.textContent).toMatch(/saved in this browser only/);
  });
});
