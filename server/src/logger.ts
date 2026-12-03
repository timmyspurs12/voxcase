/**
 * Application logger.
 *
 * Built on pino (the same version TAC uses) with two layers of masking:
 *
 * 1. Key-based redaction added here. Values under keys that can carry speech,
 *    transcripts, readbacks, caller details or secrets are replaced with
 *    "[REDACTED]". This matters because TAC 2.6.0 logs some error contexts
 *    verbatim: the ConversationRelay provider passes the raw WebSocket message
 *    (which contains `voicePrompt`) and outgoing response text as `message`,
 *    and TAC logs `{ err, ...context }`. The SDK's own masking only covers
 *    "+"-prefixed phone numbers and e-mail addresses.
 * 2. The SDK's exported `scrubPii` / `maskAddress` for the remaining strings.
 *
 * Error objects are reduced to their type, code and a sanitised message
 * (quoted fragments removed, because V8's JSON.parse errors quote the input).
 *
 * The same logger instance is given to TAC.create() and to Fastify, so every
 * SDK and HTTP log line goes through these hooks.
 */
import { pino, type DestinationStream, type Logger } from "pino";
import { maskAddress, scrubPii } from "twilio-agent-connect";

export type { Logger };

export const REDACTED = "[REDACTED]";

/** Keys whose values may contain caller speech, generated speech or draft content. */
const CONTENT_KEYS = new Set([
  "message",
  "voiceprompt",
  "transcript",
  "utterance",
  "utteranceuntilinterrupt",
  "speech",
  "prompt",
  "text",
  "token",
  "body",
  "payload",
  "reply",
  "response",
  "readback",
  "description",
  "value",
  "values",
  "fields",
  "draft",
  "updates",
  "handoffdata",
  "customparameters",
  "memory",
  "usermemory",
]);

/** Keys whose values are credentials. */
const SECRET_KEYS = new Set([
  "authtoken",
  "apikey",
  "apisecret",
  "password",
  "secret",
  "authorization",
  "cookie",
  "signature",
  "x-twilio-signature",
]);

/** Keys whose values are phone numbers or addresses: masked, never logged in full. */
const ADDRESS_KEYS = new Set([
  "from",
  "to",
  "caller",
  "called",
  "phone",
  "phonenumber",
  "fromnumber",
  "tonumber",
  "address",
  "author",
]);

/** Ten or more digits, optionally separated by spaces or dashes (phone, NIN, BVN, account, card). */
const LONG_DIGIT_RUN = /(?:\d[\s-]?){9,}\d/g;
/** Quoted fragments, which in error messages often echo untrusted input. */
const QUOTED = /(["'`])(?:(?!\1).){1,}\1/g;
const MAX_STRING = 500;

export function scrubText(value: string): string {
  const masked = scrubPii(value).replace(LONG_DIGIT_RUN, "[digits]");
  return masked.length > MAX_STRING ? `${masked.slice(0, MAX_STRING)}…` : masked;
}

/** For free-text messages and error messages: drop quoted fragments as well. */
export function scrubMessage(value: string): string {
  return scrubText(value.replace(QUOTED, REDACTED));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function sanitizeError(err: Error): Record<string, unknown> {
  const out: Record<string, unknown> = {
    type: err.name || err.constructor?.name || "Error",
    message: scrubMessage(err.message ?? ""),
  };
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string" || typeof code === "number") out.code = code;
  const statusCode = (err as { statusCode?: unknown }).statusCode;
  if (typeof statusCode === "number") out.statusCode = statusCode;
  if (typeof err.stack === "string") {
    // Keep stack frames only; the first line repeats the (unsanitised) message.
    const frames = err.stack
      .split("\n")
      .filter((line) => line.trimStart().startsWith("at "))
      .slice(0, 8)
      .map((line) => scrubText(line.trim()));
    if (frames.length > 0) out.stack = frames;
  }
  return out;
}

export function sanitizeLogValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return scrubText(value);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  if (depth > 6) return "[Truncated]";
  seen.add(value);

  if (value instanceof Error) return sanitizeError(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeLogValue(item, depth + 1, seen));
  if (!isPlainObject(value)) {
    // Class instances (Fastify requests and replies) are left to the pino
    // serializers below, which keep only the method, path and status code.
    return value;
  }

  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    const lower = key.toLowerCase();
    if (inner === undefined) continue;
    if (CONTENT_KEYS.has(lower) || SECRET_KEYS.has(lower)) {
      out[key] = REDACTED;
    } else if (ADDRESS_KEYS.has(lower)) {
      out[key] = typeof inner === "string" ? maskAddress(inner) : REDACTED;
    } else {
      out[key] = sanitizeLogValue(inner, depth + 1, seen);
    }
  }
  return out;
}

function sanitizeArgs(args: unknown[]): unknown[] {
  return args.map((arg) => {
    if (arg instanceof Error) return { err: sanitizeError(arg) };
    if (typeof arg === "string") return scrubMessage(arg);
    if (arg !== null && typeof arg === "object") {
      if (isPlainObject(arg)) return sanitizeLogValue(arg);
      return arg;
    }
    return arg;
  });
}

/**
 * Dashboard API paths carry a client-supplied case reference
 * (/api/cases/:id/status). Anything there other than a well-formed case
 * reference (VC-<digits>) is replaced, so a mistyped or deliberate value (a
 * Call SID, a caller reference, a phone number) never reaches the logs.
 */
const CASE_PATH = /^\/api\/cases\/([^/]*)/;
const CASE_REFERENCE_SEGMENT = /^VC-[1-9][0-9]{0,8}$/;
export function loggablePath(path: string): string {
  const match = CASE_PATH.exec(path);
  if (!match || CASE_REFERENCE_SEGMENT.test(match[1] ?? "")) return path;
  return path.replace(CASE_PATH, "/api/cases/[redacted]");
}

/** Pino serializers for objects that are not plain (requests, responses, already-sanitised errors). */
const serializers = {
  err: (value: unknown) => (value instanceof Error ? sanitizeError(value) : value),
  error: (value: unknown) => (value instanceof Error ? sanitizeError(value) : value),
  req: (req: { method?: string; url?: string; id?: string }) => ({
    method: req.method,
    // Path only: query strings are never logged.
    url: typeof req.url === "string" ? loggablePath(req.url.split("?")[0] ?? "") : undefined,
  }),
  res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
};

export interface AppLoggerOptions {
  level?: string;
  name?: string;
  /** Optional destination, used by tests to capture output. Defaults to stdout. */
  destination?: DestinationStream;
}

export function createAppLogger(options: AppLoggerOptions = {}): Logger {
  const loggerOptions = {
    level: options.level ?? "info",
    name: options.name ?? "voxcase",
    serializers,
    hooks: {
      logMethod(this: Logger, args: Parameters<Logger["info"]>, method: Logger["info"]) {
        const cleaned = sanitizeArgs(args as unknown[]) as Parameters<Logger["info"]>;
        return method.apply(this, cleaned);
      },
    },
  };
  return options.destination ? pino(loggerOptions, options.destination) : pino(loggerOptions);
}
