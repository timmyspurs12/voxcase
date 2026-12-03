/**
 * Disable Twilio Agent Connect telemetry.
 *
 * TAC 2.6.0 sends Segment analytics events (account SID and conversation ID,
 * which equals the CallSid in ConversationRelay-only mode) unless
 * TAC_ANALYTICS_DISABLED is exactly "true". The SDK reads the variable lazily
 * on its first analytics event and caches the result, so it must be set before
 * any TAC object is created.
 *
 * This module is imported first by app.ts and index.ts. It always forces the
 * value to "true": there is deliberately no way to turn telemetry back on.
 */
process.env.TAC_ANALYTICS_DISABLED = "true";

export function assertTelemetryDisabled(): void {
  if (process.env.TAC_ANALYTICS_DISABLED !== "true") {
    throw new Error("TAC telemetry must be disabled before the SDK is initialised.");
  }
}
