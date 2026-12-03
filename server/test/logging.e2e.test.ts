/**
 * Captures every log line (level "trace", so including all SDK debug output)
 * while driving the server through signed and unsigned requests and a LOCAL
 * SIMULATION of ConversationRelay sessions, then checks that no speech,
 * readback text, full phone number or secret appears anywhere.
 */
import { afterEach, describe, expect, it } from "vitest";
import { FakeConversationEngine } from "../src/engine/fake.js";
import {
  DETAILS,
  eventually,
  FAKE,
  incomingCallParams,
  newCallSid,
  postTwilioForm,
  signedPost,
  SimulatedRelay,
  startTestApp,
  twilioSignature,
  type TestApp,
} from "./helpers.js";

const SECRET_WORDS = ["Zanzibar", "PURPLEELEPHANT", "Quetzalcoatl", "Okonkwo"];
let t: TestApp | undefined;

afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe("no sensitive payloads in logs", () => {
  it("logs no transcripts, readbacks, full phone numbers or secrets on success and error paths", async () => {
    const engine = new FakeConversationEngine();
    t = await startTestApp({ engine });
    const listenersBefore = process.listenerCount("SIGINT");

    // Unsigned and signed webhooks carrying the caller's number.
    await postTwilioForm(t.app, "/twiml", incomingCallParams(newCallSid()), "invalid-signature");
    await signedPost(t.app, "/twiml", incomingCallParams(newCallSid()));

    // Rejected WebSocket handshake.
    const rejected = new SimulatedRelay(t.port, twilioSignature("wrong", `wss://${FAKE.domain}/ws`));
    await rejected.connect();
    await rejected.waitForClose();

    // A full call whose details contain distinctive words.
    const relay = new SimulatedRelay(t.port);
    await relay.connect();
    const callSid = newCallSid();
    relay.setup(callSid);
    await relay.prompt("yes");
    await relay.prompt("category: Disputed bill; state: Lagos; area: Zanzibar Close");
    await relay.prompt("description: the PURPLEELEPHANT meter sparked");
    // Malformed JSON and an unknown message type: the SDK logs these with the raw message as context.
    relay.send('{"type":"prompt","voicePrompt":"Quetzalcoatl said my number is +2348031234567"');
    relay.send({ type: "unknown-type", voicePrompt: "Quetzalcoatl" });
    await relay.prompt(`previous complaint: wrote to Okonkwo at the office; ${DETAILS.finished}`);
    relay.interrupt();
    await relay.prompt("yes");
    await relay.prompt("yes");
    relay.close();
    await eventually(async () => (await t?.repo.getOutcome(callSid)) !== undefined);

    // A second call that fails in the engine mid-description.
    const relay2 = new SimulatedRelay(t.port);
    await relay2.connect();
    const failing = newCallSid();
    relay2.setup(failing);
    await relay2.prompt("yes");
    engine.failNext();
    await relay2.prompt("description: Zanzibar transformer fire");
    relay2.close();
    await eventually(async () => (await t?.repo.getOutcome(failing))?.outcome === "Failed");

    const text = t.logs.text();
    expect(t.logs.lines.length).toBeGreaterThan(20);
    // Sanity: the capture really contains the SDK's and our log lines.
    expect(text).toContain("Invalid Twilio webhook signature");
    expect(text).toContain("WebSocket connection rejected: invalid Twilio signature");
    expect(text).toContain("Confirmed case stored");
    expect(text).toContain("Intake failed");
    expect(text).toContain("Channel error");

    for (const word of SECRET_WORDS) expect(text, word).not.toContain(word);
    expect(text).not.toContain("2348031234567");
    expect(text).not.toContain("8031234567");
    expect(text).not.toContain(FAKE.authToken);
    expect(text).not.toContain(FAKE.apiSecret);
    expect(text).not.toContain("invalid-signature");
    expect(text).not.toContain("complaint summary I have prepared");
    expect(text).not.toContain("voicePrompt\":\"");

    // The app installs no process-wide signal handlers when started in tests.
    expect(process.listenerCount("SIGINT")).toBe(listenersBefore);
  });
});
