# VoxCase server (M0 foundation)

Telephone-intake backend for VoxCase, built on
[Twilio Agent Connect](https://www.npmjs.com/package/twilio-agent-connect) `2.6.0`
(pinned exactly) in **ConversationRelay-only** mode.

> **Status: foundation only.** No real telephone call has been made with this
> server. It runs with a deterministic `FakeConversationEngine` (no AI) and
> stores confirmed cases in a local SQLite file (see
> [docs/storage.md](../docs/storage.md)). It must not be used for real callers.

**Requires Node.js 26.14.0 or a later 26.x release** (`.nvmrc` pins 26.14.0).
Storage uses the SQLite built into Node (`node:sqlite`); older Node versions are
not supported.

## What it does

| Route | Purpose | Protection |
| --- | --- | --- |
| `POST /twiml` | Incoming-call TwiML: `<Connect><ConversationRelay>` with the consent greeting | `X-Twilio-Signature` (SDK) |
| `GET /ws` | ConversationRelay WebSocket | `X-Twilio-Signature` on the handshake (SDK), closes with 1008 if invalid |
| `POST /conversation-relay-callback` | Session-ended callback (`<Connect action>`), answered with `<Hangup/>` | `X-Twilio-Signature` + AccountSid check (SDK) |
| `POST /twilio/call-events/*`, `POST /webhook` | Registered by the SDK; not used by the intake | `X-Twilio-Signature` (SDK) |
| `GET /health` | Liveness, returns `{"status":"ok"}` | none, exposes nothing |
| `GET /api/cases` | Read-only list of confirmed phone cases for the dashboard (only when `DASHBOARD_TOKEN` is set) | `Authorization: Bearer <DASHBOARD_TOKEN>` |
| `POST /api/cases/:id/status` | Record a phone case status change (only when `CASE_REVIEW_TOKEN` is also set) | `Authorization: Bearer <CASE_REVIEW_TOKEN>` |

There is no setting to disable signature validation.

### Dashboard API (`GET /api/cases`)

- **Off unless configured.** Without `DASHBOARD_TOKEN` the route is not
  registered at all (404). There is no unauthenticated way to read cases.
- **Token rules.** At least 32 printable ASCII characters with no spaces; a
  shorter or malformed value stops the server with a configuration error that
  names the variable but never prints the value. Compared in constant time.
  Generate one with, for example, `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
- **Header only.** The token is accepted only in the `Authorization` header.
  Any request with a query string is rejected (400) before authentication, so
  a token can never be passed in a URL.
- **Safe projection only.** The response is
  `{ "cases": [...], "review": {...}, "statementVersion": 1, "statusChanges": "..." }`.
  Each case is a
  `CaseRecord` built by `toPhoneCaseProjection()` with `origin: "phone"`:
  no Twilio Call SID, draft version, raw field records or call outcomes.
  `verifiedFacts` is always empty. The caller's confirmed state is in `state`;
  `jurisdiction` and `regulatoryRoute` stay "Not yet determined".
  Customer initials, customer ID and priority are not collected and are omitted.
- **Review metadata beside the cases, never on them.** `review[id]` is
  `{ revision, reviewedStatementVersion }` (the case's position for status
  changes, and the statement version its draft was reviewed against while it
  is Ready). `statementVersion` is the statement version this server
  supports. `statusChanges` is `"enabled"`, `"not_configured"` (no
  `CASE_REVIEW_TOKEN`) or `"server_outdated"` (see below).
- **The dashboard token is read-only.** It never authorises a change, and the
  review token is not accepted for reading.
- `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, no CORS headers
  (the dashboard reaches the API through a same-origin proxy).
- Logs record only status codes, counts and case references; never the token,
  the `Authorization` header or case content.

### Phone case status changes (`POST /api/cases/:id/status`)

- **Off unless configured.** The route exists only when `CASE_REVIEW_TOKEN` is
  set. It follows the `DASHBOARD_TOKEN` rules (32+ printable ASCII characters,
  no spaces), requires `DASHBOARD_TOKEN`, and must differ from it; otherwise
  the server refuses to start, naming the variable but never the value. Each
  token is compared in constant time against its own SHA-256 digest. Changing
  either token requires a restart.
- **Shared, not personal.** Anyone holding the review token can record
  changes. A recorded change says that the review token was used, not who
  used it: this is **not** an individually attributable audit trail.
- **The seven changes** (anything else is refused, by the server and again by
  the database):

  | From | To | Reason | Extra field |
  | --- | --- | --- | --- |
  | Active | Ready | `draft_reviewed` | `statementVersion` (must equal the server's) |
  | Active | Awaiting | `caller_input_needed` | |
  | Ready | Awaiting | `caller_input_needed` | |
  | Awaiting | Active | `caller_got_in_touch` | `callerReference` |
  | Ready | Active | `returned_for_review` | |
  | Ready | Documented | `caller_reported_sending` | `callerReference` |
  | Documented | Active | `reopened` (only to correct a record made in error) | |

- **Request.** JSON `{ expectedRevision, toStatus, reason }` plus only the
  reason's extra field; unknown keys are refused. 1024-byte limit.
- **Order of checks.** A query string is refused (400); then the
  `Authorization` header must carry the review token (401, before any body
  is read, so an unauthenticated request is never parsed, however large or
  malformed); then the content type must be JSON (415); then the body is
  read (413 over the limit, 400 for malformed JSON or a wrong shape). Inside
  one write transaction: `server_outdated` (409), unknown case (404),
  `revision_conflict` (409), `transition_not_permitted` (422),
  `statement_version_mismatch` (409) or `caller_reference_mismatch` (422).
  Success is 200 `{ caseId, revision, status, recordedAt }` with the server's
  clock; any other failure rolls back and answers a generic 500.
- **Headers on every answer.** Every response, including 401, 415, 413 and
  body parser errors (which the server's error handler answers with a
  generic `{"error":"Bad request"}`), carries `Cache-Control: no-store` and
  `X-Content-Type-Options: nosniff`, and no CORS headers.
- **Saved, then reloaded.** The dashboard shows a change as saved only after
  the 200, then reloads the cases. Until a reload actually completes it says
  "Saved on the server. Reloading the cases…" (also when a newer refresh
  replaces the first reload); if the reload fails, "Saved on the server, but
  the cases could not be reloaded." It never reports a saved change as
  failed, and never reports a reload as done before a GET completes.
- **Caller reference.** For "caller got in touch" and "caller reports
  sending", the officer types the case reference the caller reads out. The
  server compares it with the case (ignoring case, spaces and dashes) and
  then discards it: it is never stored, logged or returned. It shows that the
  caller knows the reference; it does not identify or verify the caller and
  does not authorise sharing the draft or case details.
- **Statement version.** A review is recorded against the statement version
  (`src/features/documents/phoneStatementVersion.ts`, shared with the
  dashboard). It is current only when it equals the server's version
  exactly. If the database holds a version newer than this release supports
  (for example after rolling back to an older release), the server freezes:
  GET reports `"server_outdated"` and every change is refused with 409 until
  a compatible release runs. Reviews are never downgraded.
- **What a change never does.** It never alters what the caller confirmed,
  never marks evidence received, never adds verified facts, never determines
  a regulatory route and never sends anything. Only `status`, `updated`,
  `nextAction` and the history (`activity`) of the projection change.
- Logs record the case reference (only when well formed), status code and
  result; never a token, the `Authorization` header, a request body, a typed
  reference or a Call SID. A request path whose case segment is not a
  well-formed reference is logged as `/api/cases/[redacted]/...`.

### Storage

Confirmed cases and call outcomes are kept in SQLite at `server/data/voxcase.db`
(ignored by Git), or at the absolute path in `VOXCASE_DB_PATH`. They survive
restarts, and case numbers (`VC-3001`, `VC-3002`, ...) are never reused. One
server process per database file: the server holds it exclusively. The server
refuses to start, and never falls back to memory, if the file is not a VoxCase
database, is damaged, has a newer schema, or is in use. Schema, settings,
backups, restore and limitations: [docs/storage.md](../docs/storage.md).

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
- No transcript or recording is stored. Only confirmed field values and the
  confirmed readback lines are kept, plus one outcome row per call.

## Commands

```bash
npm ci
npm run typecheck   # tsc, strict, against the SDK's real declarations
npm test            # vitest; no credentials or network needed
npm run lint        # oxlint
npm run build       # emits dist/server/src/index.js
npm start           # reads server/.env if present (see .env.example)
npm run db:backup   # verified backup to server/data/backups/ (server stopped)
```

Tests sign requests locally with a fake auth token. WebSocket tests use a
**local simulation** of the ConversationRelay protocol, not Twilio. Storage
tests create their databases in temporary folders outside the repository.

## Local development with the dashboard

Expect an empty list locally: no real call can reach this server on a trial
Twilio account, the tests' simulated calls run against their own in-process
servers, and no sample or seed cases are created.

1. In `server/.env` (ignored by Git; start from `.env.example`), set the
   Twilio variables (placeholder values are enough for local work: nothing
   here calls Twilio) and a `DASHBOARD_TOKEN` of at least 32 characters. To
   record phone case status changes, also set a different
   `CASE_REVIEW_TOKEN` of at least 32 characters.
2. Terminal 1: `cd server && npm run build && npm start` (listens on port 8000).
3. Terminal 2: from the repository root, `npm run dev`. Vite forwards `/api`
   to `http://127.0.0.1:8000`; set `VOXCASE_API_TARGET` to use another
   address. The proxy only forwards requests and never adds the token.
4. Open the dashboard, go to **Settings**, and enter the dashboard token. It
   is kept in that browser tab's memory only (not in localStorage,
   sessionStorage, cookies or the URL) and must be entered again after a
   reload. When the server reports status changes as enabled, Settings also
   offers a **Case review token** field. That token is held separately in
   memory, sent only when recording a change, and forgotten on disconnect,
   reload, request, or when the server refuses it. The dashboard's status
   line says where phone cases are kept: the server's SQLite database, which
   survives an ordinary restart, with manual same-disk backups and no
   off-machine copy. Without
   `CASE_REVIEW_TOKEN` on the server, nothing typed in the browser can enable
   status changes.

If the server is unreachable or rejects the token, the dashboard shows an
error and keeps showing the demonstration cases.

## Before a real call is possible

1. An upgraded (paid) Twilio account: trial accounts replace `<ConversationRelay>` with a spoken notice.
2. Accept the Predictive and Generative AI/ML Features Addendum in the Twilio Console.
3. A voice-capable Twilio number (Twilio has no Nigerian voice numbers).
4. An always-on public HTTPS/WSS host for this server.
5. A real conversation engine adapter (paid AI API) replacing `FakeConversationEngine`.
6. A persistent disk on that host for the SQLite file, and off-machine copies of its backups.
