import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { renderApp } from "../../test/renderApp";

const main = () => screen.getByRole("main");
const button = (name: string | RegExp) => within(main()).getByRole("button", { name });
const title = () => main().querySelector(".voice-title")!.textContent;
const timer = () => main().querySelector(".voice-timer")?.textContent;
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe("Voice intake state machine", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("starts idle: Start visible, Mute/End disabled, no transcript", () => {
    renderApp("/voice");
    expect(title()).toBe("Agent ready");
    expect(button("Start call")).toBeTruthy();
    expect((button("Mute") as HTMLButtonElement).disabled).toBe(true);
    expect((button("End call") as HTMLButtonElement).disabled).toBe(true);
    expect(within(main()).queryByText(/Which state are you calling from/)).toBeNull();
    const ready = within(main()).getByText(/The agent is ready/).closest("p")!;
    expect(ready.textContent).toBe(
      "The agent is ready. When you start the simulated call, the agent greets the caller, asks which state they are calling from, and notes each fact and how certain it is.",
    );
    // "Record" is kept for audio recording only; no audio is recorded here.
    expect(ready.textContent).not.toMatch(/record/i);
    expect(within(main()).getByText("Testing only")).toBeTruthy();
    expect((button("Fail the call") as HTMLButtonElement).disabled).toBe(true);
  });

  it("runs Idle → Connecting → Listening → Processing → Speaking, then interrupt, reconnect and complete", () => {
    renderApp("/voice");
    fireEvent.click(button("Start call"));
    expect(title()).toBe("Connecting…");
    expect(within(main()).queryByText(/Which state are you calling from/)).toBeNull();
    expect(within(main()).queryByRole("button", { name: "Start call" })).toBeNull();

    advance(1400);
    expect(title()).toBe("Listening");
    expect(within(main()).getByText(/Which state are you calling from/)).toBeTruthy();
    expect((button("End call") as HTMLButtonElement).disabled).toBe(false);

    advance(3000);
    expect(timer()).toContain("00:03");

    fireEvent.click(button("Agent checks details"));
    expect(title()).toBe("Checking details");
    advance(1800);
    expect(title()).toBe("Speaking");

    fireEvent.click(button("Caller interrupts"));
    expect(title()).toBe("Caller interrupted");
    advance(1200);
    expect(title()).toBe("Listening");

    fireEvent.click(button("Drop connection"));
    expect(title()).toBe("Reconnecting…");
    const frozen = timer();
    advance(1000);
    expect(timer()).toBe(frozen); // timer paused while reconnecting
    advance(1200);
    expect(title()).toBe("Listening");

    fireEvent.click(button("End call"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /End call/ }));
    expect(title()).toBe("Call complete");
    const finalTime = timer();
    advance(5000);
    expect(timer()).toBe(finalTime); // timer stopped
    expect(button("Start new call")).toBeTruthy();
    expect((button("End call") as HTMLButtonElement).disabled).toBe(true);
  });

  it("handles failure and retry", () => {
    renderApp("/voice");
    fireEvent.click(button("Start call"));
    fireEvent.click(button("Fail the call"));
    expect(title()).toBe("Call failed");
    expect(within(main()).getByText(/did not connect/)).toBeTruthy();
    advance(5000);
    expect(title()).toBe("Call failed"); // pending connect timer was cancelled
    fireEvent.click(button("Try again"));
    expect(title()).toBe("Connecting…");
  });

  it("reset returns to idle and hides the transcript", () => {
    renderApp("/voice");
    fireEvent.click(button("Start call"));
    advance(1400);
    fireEvent.click(button("Reset to idle"));
    expect(title()).toBe("Agent ready");
    expect(within(main()).queryByText(/Which state are you calling from/)).toBeNull();
  });
});
