# VoxCase server (M0 foundation)

Telephone-intake backend for VoxCase, built on
[Twilio Agent Connect](https://www.npmjs.com/package/twilio-agent-connect) `2.6.0`
(pinned exactly) in **ConversationRelay-only** mode.

> **Status: foundation only.** No real telephone call has been made with this
> server. It runs with a deterministic `FakeConversationEngine` (no AI) and
> in-memory storage (lost on restart). It must not be used for real callers.

## What it does

| Route | Purpose | Protection |
| --- | --- | --- |
| `POST /twiml` | Incoming-call TwiML: `<Connect><ConversationRelay>` with the consent greeting | `X-Twilio-Signature` (SDK) |
| `GET /ws` | ConversationRelay WebSocket | `X-Twilio-Signature` on the handshake (SDK), closes with 1008 if invalid |
| `POST /conversation-relay-callback` | Session-ended callback (`<Connect action>`), answered with `<Hangup/>` | `X-Twilio-Signature` + AccountSid check (SDK) |
| `POST /twilio/call-events/*`, `POST /webhook` | Registered by the SDK; not used by the intake | `X-Twilio-Signature` (SDK) |
| `GET /health` | Liveness, returns `{"status":"ok"}` | none, exposes nothing |

There is no setting to disable signature validation.

### Intake rules (enforced by the server, not by any AI)

States: `AwaitingConsent → Collecting → Reviewing → AwaitingConfirmation → Confirmed`,
plus `Declined`, `Abandoned` and `Failed`.

- Consent and confirmation are recognised deterministically (whole-utterance yes/no).
- Details collected: category, state, area, distribution company as reported,
  description, relevant dates, previous complaint, optional evidence.
- NIN, BVN, bank or card details, PINs, dates of birth and long digit
  sequences are refused before they reach the engine and are never stored.
- Caller statements are `reported` until the caller confirms the readback.
  The readback is written by the server from the structured draft.
- Every change bumps the draft version and invalidates any pending readback.
  A yes only saves the exact version that was read back; an interrupted
  readback must be heard again.
- One case per call at most. Declined, abandoned and failed calls create no case.
- `verifiedFacts` is always empty: nothing on a call is independently verified.

### Privacy

- TAC telemetry (Segment) is forced off (`TAC_ANALYTICS_DISABLED=true`) before the SDK initialises.
- Logs never contain transcripts, readbacks, full phone numbers or secrets
  (see `src/logger.ts`). TAC 2.6.0 logs some raw WebSocket messages on error
  paths; those are redacted by key.
- No transcript or recording is stored. Only confirmed field values are kept.

## Commands

```bash
npm ci
npm run typecheck   # tsc, strict, against the SDK's real declarations
npm test            # vitest; no credentials or network needed
npm run lint        # oxlint
npm run build       # emits dist/server/src/index.js
npm start           # reads server/.env if present (see .env.example)
```

Tests sign requests locally with a fake auth token. WebSocket tests use a
**local simulation** of the ConversationRelay protocol, not Twilio.

## Before a real call is possible

1. An upgraded (paid) Twilio account: trial accounts replace `<ConversationRelay>` with a spoken notice.
2. Accept the Predictive and Generative AI/ML Features Addendum in the Twilio Console.
3. A voice-capable Twilio number (Twilio has no Nigerian voice numbers).
4. An always-on public HTTPS/WSS host for this server.
5. A real conversation engine adapter (paid AI API) replacing `FakeConversationEngine`.
6. Durable storage replacing `InMemoryRepository`.
