/**
 * Integration tests through the real TAC 2.6.0 server code (Fastify routes,
 * signature validation, ConversationRelay provider), bound to 127.0.0.1.
 *
 * HTTP requests use Fastify's inject() against the started server. WebSocket
 * tests use SimulatedRelay, a LOCAL SIMULATION of the ConversationRelay
 * protocol. None of this is a real Twilio telephone call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationId } from "twilio-agent-connect";
import { createVoxcaseApp } from "../src/app.js";
import { createAppLogger } from "../src/logger.js";
import { InMemoryRepository } from "../src/storage/memory.js";
import { FakeConversationEngine } from "../src/engine/fake.js";
import { MESSAGES, WELCOME_GREETING } from "../src/intake/controller.js";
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
  TEST_CONFIG,
  twilioSignature,
  type TestApp,
} from "./helpers.js";

let t: TestApp;
let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  // Any outbound HTTP from the SDK (e.g. Segment telemetry) would go through fetch.
  fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled in tests"));
  t = await startTestApp();
});

afterEach(async () => {
  await t.close();
  fetchSpy.mockRestore();
});

describe("health", () => {
  it("GET /health returns ok with no other data and needs no signature", async () => {
    const response = await t.app.server.fastify.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });
});

describe("incoming-call TwiML webhook signature", () => {
  it("valid signature: returns ConversationRelay TwiML with the consent greeting", async () => {
    const r = await signedPost(t.app, "/twiml", incomingCallParams(newCallSid()));
    expect(r.statusCode).toBe(200);
    expect(r.contentType).toContain("application/xml");
    expect(r.body).toContain('<Connect action="https://voxcase.example.test/conversation-relay-callback">');
    expect(r.body).toContain('<ConversationRelay url="wss://voxcase.example.test/ws"');
    expect(r.body).toContain('welcomeGreetingInterruptible="none"');
    expect(r.body).toContain("Do you agree to continue?");
    expect(r.body).toContain("VoxCase does not make an audio recording of this call.");
    expect(WELCOME_GREETING).toContain("does not submit");
  });

  it("the TwiML matches the greeting: no audio recording or media stream is requested", async () => {
    const r = await signedPost(t.app, "/twiml", incomingCallParams(newCallSid()));
    const verbs = [...r.body.matchAll(/<([A-Za-z]+)[\s/>]/g)].map((m) => m[1]);
    expect(new Set(verbs)).toEqual(new Set(["Response", "Connect", "ConversationRelay"]));
    expect(r.body).not.toMatch(/<(Record|Recording|Start|Stream|Siprec|Transcription)\b/);
    expect(r.body).not.toMatch(/\brecord(ing)?[A-Za-z]*="/i);
  });

  it("missing signature: 403", async () => {
    const r = await postTwilioForm(t.app, "/twiml", incomingCallParams(newCallSid()), null);
    expect(r.statusCode).toBe(403);
    expect(JSON.parse(r.body)).toEqual({ error: "Invalid webhook signature" });
  });

  it("wrong signature: 403", async () => {
    const r = await postTwilioForm(t.app, "/twiml", incomingCallParams(newCallSid()), "AAAAAAAAAAAAAAAAAAAAAAAAAAA=");
    expect(r.statusCode).toBe(403);
  });

  it("signature made with a different auth token: 403", async () => {
    const params = incomingCallParams(newCallSid());
    const sig = twilioSignature("some-other-token", `https://${FAKE.domain}/twiml`, params);
    expect((await postTwilioForm(t.app, "/twiml", params, sig)).statusCode).toBe(403);
  });

  it("tampered parameters (signature for different values): 403", async () => {
    const params = incomingCallParams(newCallSid());
    const sig = twilioSignature(FAKE.authToken, `https://${FAKE.domain}/twiml`, params);
    expect((await postTwilioForm(t.app, "/twiml", { ...params, From: "+15551230000" }, sig)).statusCode).toBe(403);
  });

  it("signature for a different URL: 403", async () => {
    const params = incomingCallParams(newCallSid());
    const sig = twilioSignature(FAKE.authToken, "https://attacker.example/twiml", params);
    expect((await postTwilioForm(t.app, "/twiml", params, sig)).statusCode).toBe(403);
  });
});

describe("session-ended callback (<Connect action>)", () => {
  const callbackParams = (callSid: string) => ({ ...incomingCallParams(callSid), CallStatus: "completed" });

  it("valid signature: answered with explicit <Hangup/> TwiML", async () => {
    const r = await signedPost(t.app, "/conversation-relay-callback", callbackParams(newCallSid()));
    expect(r.statusCode).toBe(200);
    expect(r.contentType).toContain("text/xml");
    expect(r.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
  });

  it("invalid signature: 403", async () => {
    const r = await postTwilioForm(t.app, "/conversation-relay-callback", callbackParams(newCallSid()), "bad");
    expect(r.statusCode).toBe(403);
  });

  it("valid signature but another account's AccountSid: 403 from the SDK, no hang-up TwiML", async () => {
    const r = await signedPost(t.app, "/conversation-relay-callback", {
      ...callbackParams(newCallSid()),
      AccountSid: `AC${"e".repeat(32)}`,
    });
    expect(r.statusCode).toBe(403);
    expect(r.body).not.toContain("Hangup");
  });

  it("call-status events are signature-protected too", async () => {
    const params = { CallSid: newCallSid(), AccountSid: FAKE.accountSid, CallStatus: "completed" };
    expect((await postTwilioForm(t.app, "/twilio/call-events/status", params, "bad")).statusCode).toBe(403);
    expect((await signedPost(t.app, "/twilio/call-events/status", params)).statusCode).toBe(200);
  });
});

describe("ConversationRelay WebSocket signature (local simulation)", () => {
  it("valid signature: connection is accepted and a session is set up on the first prompt", async () => {
    const relay = new SimulatedRelay(t.port);
    await relay.connect();
    const callSid = newCallSid();
    relay.setup(callSid);
    const reply = await relay.prompt("yes");
    expect(reply).toContain("What kind of electricity problem");
    // In ConversationRelay-only mode the SDK uses the CallSid as the conversation ID.
    const conversationId = callSid as unknown as ConversationId;
    expect(t.app.voice.isConversationActive(conversationId)).toBe(true);
    expect(t.app.voice.getConversationSession(conversationId)).toMatchObject({ callSid, conversationId: callSid, channel: "voice" });
    expect(t.app.intake.getSnapshot(callSid)?.state).toBe("Collecting");
    relay.close();
  });

  it("missing signature: closed with 1008 before any message is processed", async () => {
    const relay = new SimulatedRelay(t.port, null);
    await relay.connect();
    const closed = await relay.waitForClose();
    expect(closed).toEqual({ code: 1008, reason: "Invalid signature" });
    expect(t.app.intake.activeCallCount()).toBe(0);
  });

  it("invalid signature: closed with 1008", async () => {
    const relay = new SimulatedRelay(t.port, twilioSignature("wrong-token", `wss://${FAKE.domain}/ws`));
    await relay.connect();
    expect(await relay.waitForClose()).toEqual({ code: 1008, reason: "Invalid signature" });
  });

  it("signature for a different host: closed with 1008", async () => {
    const relay = new SimulatedRelay(t.port, twilioSignature(FAKE.authToken, "wss://attacker.example/ws"));
    await relay.connect();
    expect(await relay.waitForClose()).toEqual({ code: 1008, reason: "Invalid signature" });
  });
});

describe("simulated calls end to end (local ConversationRelay simulation, not a phone call)", () => {
  it("consent, collecting, correction, readback and confirmation create exactly one case and end the session", async () => {
    const relay = new SimulatedRelay(t.port);
    await relay.connect();
    const callSid = newCallSid();
    relay.setup(callSid);

    expect(await relay.prompt("Yes")).toContain("What kind of electricity problem");
    expect(await relay.prompt(DETAILS.first)).toContain("describe what happened");
    expect(await relay.prompt(DETAILS.description)).toBe(MESSAGES.anythingElse);
    const readback = await relay.prompt(DETAILS.finished);
    expect(readback).toContain("Area: Lekki");
    expect(await t.repo.listCases()).toEqual([]);

    const corrected = await relay.prompt("no, area: Ajah");
    expect(corrected).toContain("Area: Ajah");
    expect(t.app.intake.getSnapshot(callSid)?.readbackVersion).toBe(3);
    expect(await t.repo.listCases()).toEqual([]);

    const saved = await relay.prompt("yes");
    expect(saved).toContain("saved with reference V C 3 0 0 1");
    const end = await relay.waitFor((m) => m.type === "end");
    expect(JSON.parse(end.handoffData ?? "{}")).toEqual({ reason: "voxcase-intake-finished", state: "Confirmed" });

    const cases = await t.repo.listCases();
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({ id: "VC-3001", callSid, confirmedVersion: 3, verifiedFacts: [] });
    expect(cases[0]?.fields.area?.value).toBe("Ajah");

    // Twilio would now call the action URL; the server answers with <Hangup/>.
    const action = await signedPost(t.app, "/conversation-relay-callback", { ...incomingCallParams(callSid), CallStatus: "in-progress" });
    expect(action.body).toContain("<Hangup/>");
    relay.close();
    await eventually(async () => (await t.repo.getOutcome(callSid))?.outcome === "Confirmed");
    expect(await t.repo.listCases()).toHaveLength(1);
  });

  it("an interrupted readback is read again before a yes is accepted", async () => {
    const relay = new SimulatedRelay(t.port);
    await relay.connect();
    const callSid = newCallSid();
    relay.setup(callSid);
    for (const line of ["yes", DETAILS.first, DETAILS.description, DETAILS.finished]) await relay.prompt(line);
    relay.interrupt();
    const again = await relay.prompt("yes");
    expect(again).toContain(MESSAGES.hearAgain);
    expect(await t.repo.listCases()).toEqual([]);
    expect(await relay.prompt("yes")).toContain("saved with reference");
    expect(await t.repo.listCases()).toHaveLength(1);
    relay.close();
  });

  it("consent declined: the session ends and no case exists", async () => {
    const relay = new SimulatedRelay(t.port);
    await relay.connect();
    const callSid = newCallSid();
    relay.setup(callSid);
    expect(await relay.prompt("no")).toBe(MESSAGES.consentDeclined);
    await relay.waitFor((m) => m.type === "end");
    expect(await t.repo.listCases()).toEqual([]);
    expect((await t.repo.getOutcome(callSid))?.outcome).toBe("Declined");
    relay.close();
  });

  it("caller hangs up mid-intake (socket closes): Abandoned, no case", async () => {
    const relay = new SimulatedRelay(t.port);
    await relay.connect();
    const callSid = newCallSid();
    relay.setup(callSid);
    await relay.prompt("yes");
    await relay.prompt(DETAILS.first);
    relay.close();
    await eventually(async () => (await t.repo.getOutcome(callSid))?.outcome === "Abandoned");
    expect(await t.repo.listCases()).toEqual([]);
    expect(t.app.intake.getSnapshot(callSid)).toBeUndefined();
  });

  it("session-ended callback with CallStatus=completed abandons an unfinished intake", async () => {
    const relay = new SimulatedRelay(t.port);
    await relay.connect();
    const callSid = newCallSid();
    relay.setup(callSid);
    await relay.prompt("yes");
    const r = await signedPost(t.app, "/conversation-relay-callback", { ...incomingCallParams(callSid), CallStatus: "completed" });
    expect(r.statusCode).toBe(200);
    await eventually(async () => (await t.repo.getOutcome(callSid))?.outcome === "Abandoned");
    expect(await t.repo.listCases()).toEqual([]);
    relay.close();
  });

  it("an out-of-scope request is redirected", async () => {
    const relay = new SimulatedRelay(t.port);
    await relay.connect();
    relay.setup(newCallSid());
    await relay.prompt("yes");
    expect(await relay.prompt("what is the weather like")).toContain(MESSAGES.outOfScope);
    relay.close();
  });

  it("does not make any outbound HTTP request (telemetry disabled, no REST calls)", async () => {
    expect(process.env.TAC_ANALYTICS_DISABLED).toBe("true");
    const relay = new SimulatedRelay(t.port);
    await relay.connect();
    const callSid = newCallSid();
    relay.setup(callSid);
    for (const line of ["yes", DETAILS.first, DETAILS.description, DETAILS.finished, "yes"]) await relay.prompt(line);
    relay.close();
    await eventually(async () => (await t.repo.getOutcome(callSid)) !== undefined);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("failed AI adapter through the SDK path", () => {
  it("apologises, ends the session and creates no case", async () => {
    await t.close();
    const engine = new FakeConversationEngine();
    t = await startTestApp({ engine });
    const relay = new SimulatedRelay(t.port);
    await relay.connect();
    const callSid = newCallSid();
    relay.setup(callSid);
    await relay.prompt("yes");
    engine.failNext();
    expect(await relay.prompt(DETAILS.first)).toBe(MESSAGES.failed);
    await relay.waitFor((m) => m.type === "end");
    expect(await t.repo.listCases()).toEqual([]);
    expect(await t.repo.getOutcome(callSid)).toMatchObject({ outcome: "Failed", failureReason: "engine_error" });
    relay.close();
  });
});

describe("safe error responses", () => {
  it("never exposes exception messages or echoes request bodies", async () => {
    const repo = new InMemoryRepository();
    const lines: string[] = [];
    const app = await createVoxcaseApp({
      config: TEST_CONFIG,
      logger: createAppLogger({ level: "silent", destination: { write: (s: string) => void lines.push(s) } }),
      engine: new FakeConversationEngine(),
      cases: repo,
      outcomes: repo,
    });
    app.server.fastify.get("/test-only/throw", async () => {
      throw new Error("internal detail: db password hunter2");
    });
    app.server.fastify.get("/test-only/sdk-style-500", async (_request, reply) => {
      // The pattern TAC uses in its /twiml catch block.
      await reply.code(500).send({ error: "Internal server error", message: "internal detail: stack and secrets" });
    });
    await app.start();
    try {
      const thrown = await app.server.fastify.inject({ method: "GET", url: "/test-only/throw" });
      expect(thrown.statusCode).toBe(500);
      expect(thrown.body).toBe('{"error":"Internal server error"}');

      const sdkStyle = await app.server.fastify.inject({ method: "GET", url: "/test-only/sdk-style-500" });
      expect(sdkStyle.statusCode).toBe(500);
      expect(sdkStyle.body).toBe('{"error":"Internal server error"}');

      const badJson = await app.server.fastify.inject({
        method: "POST",
        url: "/webhook",
        headers: { host: FAKE.domain, "content-type": "application/json" },
        payload: '{"caller said": my private words',
      });
      expect(badJson.statusCode).toBe(400);
      expect(badJson.body).toBe('{"error":"Bad request"}');
    } finally {
      await app.stop();
    }
  });
});
