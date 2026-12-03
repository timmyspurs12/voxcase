/**
 * Server configuration loaded from environment variables.
 *
 * Every value is required except HOST, PORT, LOG_LEVEL and DASHBOARD_TOKEN.
 * There is no option to skip Twilio signature validation: the SDK validates
 * every webhook and WebSocket handshake with TWILIO_AUTH_TOKEN, and this server
 * adds no bypass.
 *
 * DASHBOARD_TOKEN enables the read-only dashboard API (GET /api/cases). When it
 * is unset the API is not registered at all. When it is set it must be at least
 * DASHBOARD_TOKEN_MIN_LENGTH printable, non-space ASCII characters; a shorter or
 * malformed value is a configuration error rather than a silently weak token.
 */

export interface TwilioSettings {
  accountSid: string;
  authToken: string;
  apiKey: string;
  apiSecret: string;
  phoneNumber: string;
  /** Public host (optionally with port or base path) Twilio uses to reach this server. */
  voicePublicDomain: string;
}

export interface ServerConfig {
  twilio: TwilioSettings;
  host: string;
  port: number;
  logLevel: string;
  /** Bearer token for the dashboard API, or null when the API is disabled. */
  dashboardToken: string | null;
}

export const DASHBOARD_TOKEN_MIN_LENGTH = 32;
const DASHBOARD_TOKEN_PATTERN = /^[\x21-\x7E]+$/;

const REQUIRED = [
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_API_KEY",
  "TWILIO_API_SECRET",
  "TWILIO_PHONE_NUMBER",
  "TWILIO_VOICE_PUBLIC_DOMAIN",
] as const;

const LOG_LEVELS = new Set(["fatal", "error", "warn", "info", "debug", "trace", "silent"]);

/** Thrown when configuration is missing or invalid. Lists variable names only, never values. */
export class ConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Invalid server configuration: ${problems.join("; ")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const problems: string[] = [];
  const read = (name: string): string => (env[name] ?? "").trim();

  for (const name of REQUIRED) {
    if (read(name) === "") problems.push(`${name} is not set`);
  }

  const portText = read("PORT") || "8000";
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    problems.push("PORT must be an integer between 0 and 65535");
  }

  const logLevel = read("LOG_LEVEL") || "info";
  if (!LOG_LEVELS.has(logLevel)) problems.push("LOG_LEVEL is not a valid level");

  const voicePublicDomain = read("TWILIO_VOICE_PUBLIC_DOMAIN");
  if (/^[a-z]+:\/\//i.test(voicePublicDomain)) {
    problems.push("TWILIO_VOICE_PUBLIC_DOMAIN must be a host name without a scheme");
  }

  const dashboardToken = read("DASHBOARD_TOKEN");
  if (dashboardToken !== "") {
    if (dashboardToken.length < DASHBOARD_TOKEN_MIN_LENGTH) {
      problems.push(`DASHBOARD_TOKEN must be at least ${DASHBOARD_TOKEN_MIN_LENGTH} characters`);
    } else if (!DASHBOARD_TOKEN_PATTERN.test(dashboardToken)) {
      problems.push("DASHBOARD_TOKEN must contain only printable ASCII characters without spaces");
    }
  }

  if (problems.length > 0) throw new ConfigError(problems);

  return {
    twilio: {
      accountSid: read("TWILIO_ACCOUNT_SID"),
      authToken: read("TWILIO_AUTH_TOKEN"),
      apiKey: read("TWILIO_API_KEY"),
      apiSecret: read("TWILIO_API_SECRET"),
      phoneNumber: read("TWILIO_PHONE_NUMBER"),
      voicePublicDomain,
    },
    host: read("HOST") || "0.0.0.0",
    port,
    logLevel,
    dashboardToken: dashboardToken === "" ? null : dashboardToken,
  };
}
