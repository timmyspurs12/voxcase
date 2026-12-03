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
import {
  alreadySavedMessage,
  IntakeController,
  MESSAGES,
  savedMessage,
  WELCOME_GREETING,
} from "../src/intake/controller.js";
import { buildReadback, READBACK_QUESTION } from "../src/intake/readback.js";
import { applyUpdates, EMPTY_DRAFT } from "../src/intake/draft.js";
import { FIELD_QUESTIONS } from "../src/intake/fields.js";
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

describe("readback, terminal and saved-case wording", () => {
  const draft = applyUpdates(EMPTY_DRAFT, [
    { field: "category", value: "Disputed bill" },
    { field: "state", value: "Lagos" },
    { field: "area", value: "Lekki" },
    { field: "description", value: "Bill doubled" },
    { field: "evidence", value: "November bill" },
  ]);
  const readback = buildReadback(draft);
  /** Words that would imply the complaint already exists as a saved or submitted case. */
  const ALREADY_SAVED = /\b(saved|recorded|submitted|filed|logged|registered|created|reference)\b/i;

  it("the readback is a prepared summary and does not imply the complaint has been saved", () => {
    expect(readback.text.startsWith("Here is the complaint summary I have prepared from what you told me. ")).toBe(true);
    const beforeQuestion = readback.text.slice(0, readback.text.length - READBACK_QUESTION.length);
    expect(beforeQuestion).not.toMatch(ALREADY_SAVED);
  });

  it("the readback keeps its fields, ordering, version and confirmation question", () => {
    expect(readback.version).toBe(1);
    expect(readback.lines).toEqual([
      "Type of problem: Disputed bill",
      "State: Lagos",
      "Area: Lekki",
      "What happened: Bill doubled",
      "Evidence you mentioned: November bill",
    ]);
    expect(readback.text).toBe(
      `Here is the complaint summary I have prepared from what you told me. ${readback.lines.join(". ")}. ${READBACK_QUESTION}`,
    );
  });

  it("the caller is explicitly asked to confirm before the complaint is saved, and nothing is saved yet", async () => {
    expect(READBACK_QUESTION).toBe(
      "If everything is correct, please say yes to save it. If anything is wrong, tell me what to change.",
    );
    const repo = new InMemoryRepository();
    const controller = new IntakeController({
      engine: new FakeConversationEngine(),
      cases: repo,
      outcomes: repo,
      logger: createAppLogger({ level: "silent", destination: createLogCapture() }),
    });
    let reply = "";
    for (const line of ["yes", DETAILS.first, DETAILS.description, DETAILS.finished]) {
      reply = (await controller.handleUtterance("CA-R1", line)).reply;
    }
    expect(reply.endsWith(READBACK_QUESTION)).toBe(true);
    expect(controller.getSnapshot("CA-R1")?.state).toBe("AwaitingConfirmation");
    expect(await repo.listCases()).toEqual([]);
  });

  it("the ended message says no complaint case was created", () => {
    expect(MESSAGES.ended).toBe("This call has ended. No complaint case was created. Goodbye.");
    expect(MESSAGES.ended).not.toMatch(/\b(saved|reference|record(ed|ing)?)\b/i);
  });

  async function finishedCall(path: string[]) {
    const repo = new InMemoryRepository();
    const engine = new FakeConversationEngine();
    const controller = new IntakeController({
      engine,
      cases: repo,
      outcomes: repo,
      logger: createAppLogger({ level: "silent", destination: createLogCapture() }),
    });
    const replies: string[] = [];
    for (const line of path) {
      if (line === "<engine-failure>") {
        engine.failNext();
        continue;
      }
      replies.push((await controller.handleUtterance("CA-T", line)).reply);
    }
    return { controller, repo, replies };
  }

  it("declined and failed calls never claim that a complaint case exists", async () => {
    for (const path of [
      ["no", "yes"],
      ["yes", "<engine-failure>", DETAILS.first, "yes"],
      ["yes", DETAILS.first, DETAILS.description, DETAILS.finished, "cancel", "yes"],
    ]) {
      const { repo, replies } = await finishedCall(path);
      expect(await repo.listCases()).toEqual([]);
      expect(replies.at(-1)).toBe(MESSAGES.ended);
      for (const reply of replies) expect(reply, reply).not.toMatch(/reference|has been saved|already saved/i);
    }
  });

  it("an abandoned call creates no case and has no case reference", async () => {
    const { controller, repo, replies } = await finishedCall(["yes", DETAILS.first, DETAILS.description, DETAILS.finished]);
    await controller.handleCallEnded("CA-T");
    expect(await repo.listCases()).toEqual([]);
    expect(await repo.getOutcome("CA-T")).toMatchObject({ outcome: "Abandoned", caseId: null });
    for (const reply of replies) expect(reply).not.toMatch(/reference|has been saved|already saved/i);
  });

  it("a confirmed call still receives its actual case reference, including on a repeated yes", async () => {
    const { repo, replies } = await finishedCall(["yes", DETAILS.first, DETAILS.description, DETAILS.finished, "yes", "yes"]);
    const [stored] = await repo.listCases();
    expect(stored?.id).toBe("VC-3001");
    expect(replies.at(-2)).toBe(savedMessage("VC-3001"));
    expect(replies.at(-2)).toContain("saved with reference V C 3 0 0 1");
    expect(replies.at(-1)).toBe(alreadySavedMessage("VC-3001"));
    expect(replies.at(-1)).not.toBe(MESSAGES.ended);
  });

  it('"audio recording" appears only where audio recording is discussed, and "record" is not used for preparing or saving', () => {
    const customerFacing = [
      WELCOME_GREETING,
      ...Object.values(MESSAGES),
      ...Object.values(FIELD_QUESTIONS),
      READBACK_QUESTION,
      readback.text,
      savedMessage("VC-3001"),
      alreadySavedMessage("VC-3001"),
    ];
    const sentencesWithRecord = customerFacing
      .flatMap((text) => text.split(/(?<=[.?])\s+/))
      .filter((sentence) => /record/i.test(sentence));
    // Every remaining use of "record" is the one sentence about audio recording.
    expect([...new Set(sentencesWithRecord)]).toEqual(["VoxCase does not make an audio recording of this call."]);
    // Word boundaries: "VoxCase" itself contains "case".
    for (const sentence of sentencesWithRecord) expect(sentence).not.toMatch(/\b(complaint|case|summary|save[ds]?)\b/i);
  });
});
