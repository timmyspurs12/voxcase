/**
 * Privacy and consent wording, and the behaviour behind it.
 *
 * Three different things must never be conflated in what the caller hears:
 *  - audio recording: VoxCase does not record call audio;
 *  - transcription: Twilio converts speech to text during the call (VoxCase
 *    makes no claim about what Twilio keeps);
 *  - complaint-case creation: only an explicit yes to the readback creates a case.
 */
import { describe, expect, it } from "vitest";
import { IntakeController, MESSAGES, WELCOME_GREETING } from "../src/intake/controller.js";
import { FakeConversationEngine } from "../src/engine/fake.js";
import { InMemoryRepository } from "../src/storage/memory.js";
import { createAppLogger } from "../src/logger.js";
import { createLogCapture, DETAILS } from "./helpers.js";

/** Sentences of the greeting, in spoken order. */
const sentences = WELCOME_GREETING.split(/(?<=[.?])\s+/);
const indexOf = (pattern: RegExp): number => sentences.findIndex((sentence) => pattern.test(sentence));

describe("welcome greeting", () => {
  it("identifies VoxCase as an automated assistant that helps prepare electricity complaints", () => {
    expect(WELCOME_GREETING).toContain(
      "VoxCase, an automated assistant that helps customers prepare electricity complaints",
    );
  });

  it("states that VoxCase does not audio-record the call", () => {
    expect(WELCOME_GREETING).toContain("VoxCase does not make an audio recording of this call.");
  });

  it("explains that Twilio converts speech to text, without claiming Twilio does not receive or keep it", () => {
    expect(WELCOME_GREETING).toContain("During the call, Twilio, our telephone provider, converts your speech to text.");
    expect(WELCOME_GREETING).not.toMatch(/not (be )?transcribed|never (hears|receives|transcribes)|Twilio (does not|doesn't|never)/i);
    // No claims about third-party retention or deletion.
    expect(WELCOME_GREETING).not.toMatch(/delet|retain|retention|not (kept|stored|saved) by|discard/i);
  });

  it("explains that AI processing of the text happens only after consent", () => {
    expect(WELCOME_GREETING).toContain(
      "If you agree to continue, that text will be processed by an AI service to help prepare your complaint.",
    );
  });

  it("states that VoxCase does not submit complaints to the distribution company or regulator", () => {
    expect(WELCOME_GREETING).toContain(
      "VoxCase does not submit complaints to your distribution company or to the regulator.",
    );
  });

  it("keeps the warning against sharing NIN, BVN, bank or card details and date of birth", () => {
    expect(WELCOME_GREETING).toContain("Please do not share your NIN, BVN, bank or card details, or your date of birth.");
  });

  it("asks for explicit consent last, after every disclosure", () => {
    const consent = indexOf(/^Do you agree to continue\?$/);
    expect(sentences.at(-2)).toBe("Do you agree to continue?");
    expect(sentences.at(-1)).toBe("Please say yes or no.");
    for (const disclosure of [/automated assistant/, /audio recording/, /converts your speech to text/, /AI service/, /does not submit/, /NIN, BVN/]) {
      const at = indexOf(disclosure);
      expect(at, String(disclosure)).toBeGreaterThanOrEqual(0);
      expect(at, String(disclosure)).toBeLessThan(consent);
    }
  });
});

describe("consent-declined and sensitive-data messages", () => {
  it("consent declined says no complaint case will be created, not that nothing was recorded", () => {
    expect(MESSAGES.consentDeclined).toBe("Understood. No complaint case will be created. Goodbye.");
    expect(MESSAGES.consentDeclined).not.toMatch(/record/i);
  });

  it("sensitive data message says it will not be included in the complaint and asks the caller not to share it", () => {
    expect(MESSAGES.sensitive).toContain("That information will not be included in your complaint.");
    expect(MESSAGES.sensitive).toContain("Please do not share your NIN, BVN, bank or card details, or your date of birth.");
    expect(MESSAGES.sensitive).not.toMatch(/record/i);
  });
});

describe("behaviour matches the wording", () => {
  function setup() {
    const repo = new InMemoryRepository();
    const engine = new FakeConversationEngine();
    const controller = new IntakeController({
      engine,
      cases: repo,
      outcomes: repo,
      logger: createAppLogger({ level: "silent", destination: createLogCapture() }),
    });
    return { repo, engine, controller };
  }

  it("before consent, nothing is sent to the conversation engine (the future AI service)", async () => {
    const { controller, engine } = setup();
    await controller.handleUtterance("CA-W1", DETAILS.first);
    await controller.handleUtterance("CA-W1", "what is this call about");
    expect(engine.calls).toBe(0);
    await controller.handleUtterance("CA-W1", "yes");
    expect(engine.calls).toBe(0);
    await controller.handleUtterance("CA-W1", DETAILS.first);
    expect(engine.calls).toBe(1);
  });

  it("declining consent creates no complaint case (the call outcome is still logged as Declined)", async () => {
    const { controller, repo, engine } = setup();
    const reply = await controller.handleUtterance("CA-W2", "no");
    expect(reply.reply).toBe(MESSAGES.consentDeclined);
    expect(await repo.listCases()).toEqual([]);
    expect((await repo.getOutcome("CA-W2"))?.caseId).toBeNull();
    expect(engine.calls).toBe(0);
  });

  it("sensitive information is kept out of the AI engine, the draft and the complaint", async () => {
    const { controller, repo, engine } = setup();
    await controller.handleUtterance("CA-W3", "yes");
    const reply = await controller.handleUtterance("CA-W3", "description: my BVN is 22233344455");
    expect(reply.reply.startsWith(MESSAGES.sensitive)).toBe(true);
    expect(engine.calls).toBe(0);
    expect(controller.getSnapshot("CA-W3")?.draft.fields).toEqual({});
    for (const line of ["category: Metering; state: Lagos; area: Ikeja", "description: meter stopped", "that's all", "yes"]) {
      await controller.handleUtterance("CA-W3", line);
    }
    const [stored] = await repo.listCases();
    expect(JSON.stringify(stored)).not.toMatch(/BVN|22233344455/);
  });
});
