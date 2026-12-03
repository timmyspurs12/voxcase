/**
 * Wires the intake controller to Twilio Agent Connect 2.6.0 in
 * ConversationRelay-only (voice-only) mode.
 *
 * Routes (registered by TACServer.start(), plus /health added here):
 *   POST /twiml                         incoming-call TwiML       (Twilio signature required)
 *   GET  /ws                            ConversationRelay socket  (Twilio signature required)
 *   POST /conversation-relay-callback   session-ended callback    (Twilio signature required)
 *   POST /twilio/call-events/{status,amd,recording}               (Twilio signature required)
 *   POST /webhook                       TAC conversation webhook  (Twilio signature required; unused here)
 *   GET  /health                        liveness, no data
 *   GET  /api/cases                     read-only dashboard API, only when DASHBOARD_TOKEN
 *                                       is configured (Bearer token required; see api/cases.ts)
 *   POST /api/cases/:id/status          phone case status change, only when CASE_REVIEW_TOKEN
 *                                       is also configured (its own Bearer token; see api/cases.ts)
 *
 * Signature validation is performed by the SDK for every Twilio route and
 * cannot be turned off from this server. Nothing here calls the Twilio REST
 * API, an AI service or any other network service.
 */
import "./telemetry.js";
import { TAC, TACConfig, TACServer, VoiceChannel } from "twilio-agent-connect";
import type { TwiMLRequest, VoiceTwiMLOptionsConversationRelay } from "twilio-agent-connect";
import { assertTelemetryDisabled } from "./telemetry.js";
import type { ServerConfig } from "./config.js";
import type { Logger } from "./logger.js";
import type { ConversationEngine } from "./engine/types.js";
import type { CallOutcomeRepository, CaseRepository, CaseReviewRepository } from "./storage/types.js";
import { IntakeController, WELCOME_GREETING } from "./intake/controller.js";
import { registerCaseApi } from "./api/cases.js";

export interface VoxcaseAppOptions {
  config: ServerConfig;
  logger: Logger;
  engine: ConversationEngine;
  cases: CaseRepository & CaseReviewRepository;
  outcomes: CallOutcomeRepository;
  now?: () => Date;
  engineTimeoutMs?: number;
  /** Tests only: the statement version this server supports (default PHONE_STATEMENT_VERSION). */
  supportedStatementVersion?: number;
}

export interface VoxcaseApp {
  readonly tac: TAC;
  readonly voice: VoiceChannel;
  readonly server: TACServer;
  readonly intake: IntakeController;
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Graceful shutdown for SIGINT/SIGTERM: lets the SDK wait for open calls, then stops. */
  shutdown(signal: string): Promise<void>;
  /** Port the server is listening on (after start). */
  port(): number;
}

/** Static ConversationRelay options. Validated by the SDK's strict schema on every call. */
export const CONVERSATION_RELAY_OPTIONS: VoiceTwiMLOptionsConversationRelay = Object.freeze({
  welcomeGreeting: WELCOME_GREETING,
  // The consent notice must be heard in full before the caller can answer.
  welcomeGreetingInterruptible: "none",
});

const SAFE_SERVER_ERROR = JSON.stringify({ error: "Internal server error" });
const HANGUP_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';

export async function createVoxcaseApp(options: VoxcaseAppOptions): Promise<VoxcaseApp> {
  assertTelemetryDisabled();
  const { config, logger } = options;

  const tacConfig = new TACConfig({
    accountSid: config.twilio.accountSid,
    authToken: config.twilio.authToken,
    apiKey: config.twilio.apiKey,
    apiSecret: config.twilio.apiSecret,
    phoneNumber: config.twilio.phoneNumber,
    voicePublicDomain: config.twilio.voicePublicDomain,
  });

  const tac = await TAC.create({ config: tacConfig, logger: logger.child({ component: "tac" }) });
  if (tac.isOrchestratorEnabled()) {
    throw new Error("VoxCase M0 runs TAC in ConversationRelay-only mode; Conversation Orchestrator must not be configured.");
  }

  const voice = new VoiceChannel(tac);
  const intake = new IntakeController({
    engine: options.engine,
    cases: options.cases,
    outcomes: options.outcomes,
    logger,
    ...(options.now ? { now: options.now } : {}),
    ...(options.engineTimeoutMs !== undefined ? { engineTimeoutMs: options.engineTimeoutMs } : {}),
  });

  // Incoming call: return static options only. The handler never reads or logs
  // the caller's number and cannot throw, so /twiml never returns an error body.
  voice.onInboundCallTwiml(async (request: TwiMLRequest) => {
    logger.info({ call_sid: request.callSid, direction: request.direction }, "Incoming call");
    return CONVERSATION_RELAY_OPTIONS;
  });

  // Each caller utterance (ConversationRelay "prompt") arrives here, queued per call by the SDK.
  tac.onMessageReady(async ({ conversationId, message, session, abortSignal }) => {
    const callSid = session.callSid ?? conversationId;
    const result = await intake.handleUtterance(callSid, message, abortSignal);
    if (result.endCall) {
      // Voice-only handoff mechanism documented by the SDK: after this reply is
      // delivered, the provider sends ConversationRelay's {"type":"end"} message.
      // Twilio then requests the <Connect action> URL, answered with <Hangup/> below.
      session.pendingHandoffData = {
        type: "end",
        handoffData: JSON.stringify({ reason: "voxcase-intake-finished", state: result.state }),
      };
    }
    // A non-empty string is sent to the caller by the SDK; an empty one is skipped.
    return result.reply;
  });

  tac.onInterrupt(async ({ conversationId, session }) => {
    await intake.handleInterrupt(session.callSid ?? conversationId);
  });

  voice.onCallEnded(async (session) => {
    await intake.handleCallEnded(session.callSid ?? session.conversationId);
  });

  const server = new TACServer(tac, {
    voiceChannel: voice,
    host: config.host,
    port: config.port,
    // Fastify uses the same masking logger as TAC.
    fastify: { logger: false, loggerInstance: logger.child({ component: "http" }) },
  });

  const { fastify } = server;
  const actionPath = tac.getConfig().voiceActionPath;

  // TACServer.start() registers fastify-graceful-shutdown unless a
  // `gracefulShutdown` decorator already exists. That plugin (5.0.0) adds
  // process-wide SIGINT/SIGTERM listeners on every start and never removes them.
  // Providing the decorator here keeps the SDK's shutdown handler (wait for
  // open WebSockets, then TAC.shutdown) while signal wiring stays in index.ts.
  const shutdownHandlers: Array<(signal: string) => Promise<void> | void> = [];
  fastify.decorate("gracefulShutdown", (handler: (signal: string) => Promise<void> | void) => {
    shutdownHandlers.push(handler);
  });

  fastify.get("/health", async () => ({ status: "ok" }));

  // The dashboard API exists only when a dashboard token is configured; the
  // status change route only when a (different) case review token is too.
  if (config.dashboardToken !== null) {
    registerCaseApi(fastify, {
      token: config.dashboardToken,
      reviewToken: config.caseReviewToken,
      cases: options.cases,
      logger,
      ...(options.now ? { now: options.now } : {}),
      ...(options.supportedStatementVersion !== undefined ? { supportedStatementVersion: options.supportedStatementVersion } : {}),
    });
  } else if (config.caseReviewToken !== null) {
    // loadConfig refuses this combination; a hand-built config must too.
    throw new Error("CASE_REVIEW_TOKEN requires DASHBOARD_TOKEN.");
  }

  // Never expose exception messages: TAC's /twiml catch block would otherwise
  // return `message: error.message`, and Fastify's default handler echoes
  // parser errors (which can quote the request body).
  fastify.setErrorHandler(async (error, request, reply) => {
    const statusCode = (error as { statusCode?: unknown }).statusCode;
    const status = typeof statusCode === "number" && statusCode >= 400 && statusCode < 500 ? statusCode : 500;
    request.log.warn({ err: error, status }, "Request failed");
    await reply.code(status).type("application/json").send(status === 500 ? SAFE_SERVER_ERROR : JSON.stringify({ error: "Bad request" }));
  });

  fastify.addHook("onSend", async (request, reply, payload) => {
    if (reply.statusCode >= 500) {
      void reply.type("application/json");
      return SAFE_SERVER_ERROR;
    }
    // After ConversationRelay ends, Twilio requests the <Connect action> URL and
    // expects TwiML. The SDK answers "OK" (text/plain) once the signature and
    // AccountSid are valid; replace that with an explicit hang-up.
    if (request.routeOptions.url === actionPath && reply.statusCode === 200) {
      void reply.type("text/xml");
      return HANGUP_TWIML;
    }
    return payload;
  });

  let started = false;
  return {
    tac,
    voice,
    server,
    intake,
    async start() {
      await server.start();
      started = true;
    },
    async stop() {
      if (started) await server.stop();
      started = false;
      tac.shutdown();
    },
    async shutdown(signal: string) {
      for (const handler of shutdownHandlers) await handler(signal);
      if (started) await server.stop();
      started = false;
    },
    port() {
      const address = fastify.server.address();
      if (address === null || typeof address === "string") throw new Error("Server is not listening on a TCP port.");
      return address.port;
    },
  };
}
