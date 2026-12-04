/**
 * Test helpers.
 *
 * Everything here is local. No test uses real Twilio credentials, makes a
 * telephone call, or contacts Twilio, an AI provider or any other service.
 *
 * - Requests are signed locally with a fake auth token, using Twilio's
 *   documented X-Twilio-Signature algorithm (HMAC-SHA1 over the URL followed
 *   by the sorted POST parameters, base64-encoded). It is implemented here
 *   independently of the SDK, so the SDK's validation is genuinely exercised.
 * - SimulatedRelay is a LOCAL SIMULATION of the ConversationRelay WebSocket
 *   protocol (setup / prompt / interrupt messages). It is not Twilio and it is
 *   not a telephone call.
 */
import { createHmac } from "node:crypto";
import WebSocket from "ws";
import { createVoxcaseApp, type VoxcaseApp } from "../src/app.js";
import type { ServerConfig } from "../src/config.js";
import { createAppLogger } from "../src/logger.js";
import { FakeConversationEngine } from "../src/engine/fake.js";
import { InMemoryRepository } from "../src/storage/memory.js";
import type { CallOutcomeRepository, CaseRepository, CaseReviewRepository } from "../src/storage/types.js";
import type { ConversationEngine } from "../src/engine/types.js";

export const FAKE = {
  accountSid: `AC${"f".repeat(32)}`,
  authToken: "fake-auth-token-for-tests-only",
  apiKey: `SK${"f".repeat(32)}`,
  apiSecret: "fake-api-secret-for-tests-only",
  phoneNumber: "+15005550006",
  domain: "voxcase.example.test",
  callerNumber: "+2348031234567",
} as const;

export const TEST_CONFIG: ServerConfig = {
  twilio: {
    accountSid: FAKE.accountSid,
    authToken: FAKE.authToken,
    apiKey: FAKE.apiKey,
    apiSecret: FAKE.apiSecret,
    phoneNumber: FAKE.phoneNumber,
    voicePublicDomain: FAKE.domain,
  },
  host: "127.0.0.1",
  port: 0,
  logLevel: "trace",
  dashboardToken: null,
  caseReviewToken: null,
};

/** Twilio's request-signing algorithm, implemented independently for tests. */
export function twilioSignature(authToken: string, url: string, params: Record<string, string> = {}): string {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + params[key], url);
  return createHmac("sha1", authToken).update(Buffer.from(data, "utf-8")).digest("base64");
}

export interface LogCapture {
  lines: string[];
  text(): string;
  write(chunk: string): void;
}

export function createLogCapture(): LogCapture {
  const lines: string[] = [];
  return {
    lines,
    text: () => lines.join(""),
    write(chunk: string) {
      lines.push(chunk);
    },
  };
}

export interface TestApp {
  app: VoxcaseApp;
  repo: CaseRepository & CallOutcomeRepository & CaseReviewRepository;
  engine: ConversationEngine;
  logs: LogCapture;
  port: number;
  close(): Promise<void>;
}

let callCounter = 0;
export function newCallSid(): string {
  callCounter += 1;
  return `CA${callCounter.toString(16).padStart(32, "0")}`;
}

export async function startTestApp(
  options: {
    engine?: ConversationEngine;
    engineTimeoutMs?: number;
    now?: () => Date;
    dashboardToken?: string | null;
    /** CASE_REVIEW_TOKEN; enables POST /api/cases/:id/status (needs dashboardToken). */
    reviewToken?: string | null;
    /** The statement version the server supports (default PHONE_STATEMENT_VERSION). */
    supportedStatementVersion?: number;
    /** Called after the app is created and before it starts listening (e.g. to add test-only hooks). */
    beforeStart?: (app: VoxcaseApp) => void;
    /** Defaults to a new InMemoryRepository. */
    repo?: CaseRepository & CallOutcomeRepository & CaseReviewRepository;
  } = {},
): Promise<TestApp> {
  const logs = createLogCapture();
  const logger = createAppLogger({ level: "trace", destination: logs });
  const repo = options.repo ?? new InMemoryRepository();
  const engine = options.engine ?? new FakeConversationEngine();
  const app = await createVoxcaseApp({
    config: { ...TEST_CONFIG, dashboardToken: options.dashboardToken ?? null, caseReviewToken: options.reviewToken ?? null },
    logger,
    engine,
    cases: repo,
    outcomes: repo,
    now: options.now ?? (() => new Date("2026-12-02T09:30:00Z")),
    ...(options.engineTimeoutMs !== undefined ? { engineTimeoutMs: options.engineTimeoutMs } : {}),
    ...(options.supportedStatementVersion !== undefined ? { supportedStatementVersion: options.supportedStatementVersion } : {}),
  });
  options.beforeStart?.(app);
  await app.start();
  return { app, repo, engine, logs, port: app.port(), close: () => app.stop() };
}

/** POST a form to the app as Twilio would, optionally with a (valid or invalid) signature. */
export async function postTwilioForm(
  app: VoxcaseApp,
  path: string,
  params: Record<string, string>,
  signature: string | null,
): Promise<{ statusCode: number; body: string; contentType: string | undefined }> {
  const headers: Record<string, string> = {
    host: FAKE.domain,
    "content-type": "application/x-www-form-urlencoded",
  };
  if (signature !== null) headers["x-twilio-signature"] = signature;
  const response = await app.server.fastify.inject({
    method: "POST",
    url: path,
    headers,
    payload: new URLSearchParams(params).toString(),
  });
  const contentType = response.headers["content-type"];
  return { statusCode: response.statusCode, body: response.body, contentType: typeof contentType === "string" ? contentType : undefined };
}

export function signedPost(app: VoxcaseApp, path: string, params: Record<string, string>) {
  return postTwilioForm(app, path, params, twilioSignature(FAKE.authToken, `https://${FAKE.domain}${path}`, params));
}

export function incomingCallParams(callSid: string): Record<string, string> {
  return {
    AccountSid: FAKE.accountSid,
    CallSid: callSid,
    From: FAKE.callerNumber,
    To: FAKE.phoneNumber,
    Direction: "inbound",
    CallStatus: "ringing",
    ApiVersion: "2010-04-01",
  };
}

type RelayMessage = { type: string; token?: string; last?: boolean; handoffData?: string };

/**
 * LOCAL SIMULATION of Twilio ConversationRelay's WebSocket messages, used to
 * drive the server through the SDK exactly as the protocol describes. This is
 * not a Twilio connection and proves nothing about a real telephone call.
 */
export class SimulatedRelay {
  readonly received: RelayMessage[] = [];
  private readonly waiters: Array<() => void> = [];
  private socket: WebSocket | null = null;
  closeInfo: { code: number; reason: string } | null = null;

  constructor(
    private readonly port: number,
    private readonly signature: string | null = twilioSignature(FAKE.authToken, `wss://${FAKE.domain}/ws`),
  ) {}

  connect(): Promise<void> {
    const headers: Record<string, string> = { "x-forwarded-proto": "https", "x-forwarded-host": FAKE.domain };
    if (this.signature !== null) headers["x-twilio-signature"] = this.signature;
    const socket = new WebSocket(`ws://127.0.0.1:${this.port}/ws`, { headers });
    this.socket = socket;
    socket.on("message", (data) => {
      this.received.push(JSON.parse(data.toString()) as RelayMessage);
      this.waiters.splice(0).forEach((wake) => wake());
    });
    socket.on("close", (code, reason) => {
      this.closeInfo = { code, reason: reason.toString() };
      this.waiters.splice(0).forEach((wake) => wake());
    });
    return new Promise((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
  }

  send(message: unknown): void {
    if (!this.socket) throw new Error("not connected");
    this.socket.send(typeof message === "string" ? message : JSON.stringify(message));
  }

  setup(callSid: string): void {
    this.send({
      type: "setup",
      sessionId: `VX${callSid.slice(2)}`,
      callSid,
      from: FAKE.callerNumber,
      to: FAKE.phoneNumber,
      direction: "inbound",
      callType: "PSTN",
      callStatus: "IN-PROGRESS",
      accountSid: FAKE.accountSid,
    });
  }

  /** Send a caller utterance and resolve with the assistant's complete reply text. */
  async prompt(voicePrompt: string): Promise<string> {
    const start = this.received.length;
    this.send({ type: "prompt", voicePrompt, lang: "en-US", last: true });
    const message = await this.waitFor((m, index) => index >= start && m.type === "text" && m.last === true);
    return message.token ?? "";
  }

  interrupt(): void {
    this.send({ type: "interrupt", utteranceUntilInterrupt: "Here is the summary", durationUntilInterruptMs: 900 });
  }

  waitFor(predicate: (message: RelayMessage, index: number) => boolean, timeoutMs = 5000): Promise<RelayMessage> {
    return new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("Timed out waiting for relay message")), timeoutMs);
      const check = (): void => {
        const index = this.received.findIndex(predicate);
        if (index >= 0) {
          clearTimeout(deadline);
          resolve(this.received[index] as RelayMessage);
        } else if (this.closeInfo) {
          clearTimeout(deadline);
          reject(new Error(`Socket closed (${this.closeInfo.code})`));
        } else {
          this.waiters.push(check);
        }
      };
      check();
    });
  }

  waitForClose(timeoutMs = 5000): Promise<{ code: number; reason: string }> {
    return new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("Timed out waiting for close")), timeoutMs);
      const check = (): void => {
        if (this.closeInfo) {
          clearTimeout(deadline);
          resolve(this.closeInfo);
        } else {
          this.waiters.push(check);
        }
      };
      check();
    });
  }

  close(): void {
    this.socket?.close();
  }
}

/** Poll until a condition holds (for asynchronous SDK callbacks such as call-ended). */
export async function eventually(check: () => boolean | Promise<boolean>, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Condition not met in time");
}

export const DETAILS = {
  first: "category: Disputed bill; state: Lagos; area: Lekki",
  description: "description: my November bill is twice the usual amount",
  finished: "that's all",
} as const;
