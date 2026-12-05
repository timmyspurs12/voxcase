# Server storage (SQLite)

The VoxCase server stores confirmed phone cases and call outcomes in one
SQLite database file, using the SQLite built into Node.js (`node:sqlite`).
There is no SQLite npm package and no native module.

> **Status.** This is durable storage for the M0 foundation. No real telephone
> call has been made with this server. Durability here means "committed data
> survives a process restart or crash on the same machine". It is not a
> hosting, replication or disaster-recovery setup.

## Runtime

- **Node.js 26.14.0 or later 26.x** (`engines: ">=26.14.0 <27"`); the repository
  pins 26.14.0 in `.nvmrc`, and CI uses that version.
- `node:sqlite` is a Release Candidate API in Node 26 (Stability 1.2). It is
  imported in exactly one file, `server/src/storage/sqlite/database.ts`, so any
  future API change is contained there.
- Older Node versions are not supported.

## Location

| Setting | Behaviour |
| --- | --- |
| *(default)* | `server/data/voxcase.db`, found from the server's install location, not the working directory. Works the same from `src` (tests) and `dist` (`npm start`). |
| `VOXCASE_DB_PATH` | Optional absolute path to another database file. |
| Backups | Always `server/data/backups/`. |

`VOXCASE_DB_PATH` rules (the server refuses to start otherwise; error messages
name the rule, never the path):

- Must be an absolute path to a file. `:memory:`, `file:` and other URIs,
  relative paths and paths ending in a separator are refused.
- Symbolic links (and Windows junctions) are resolved first; the rules apply to
  the real location.
- Outside the repository: any location is allowed.
- Inside the repository: only under `server/data/` (and not in
  `server/data/backups/`). This keeps database files out of `public/`, source
  folders and build output, where the dev server or Git could expose them.

`server/data/`, `*.db`, `*-wal`, `*-shm` and `*-journal` files are ignored by Git
(a test checks this). The Vite dev server also refuses to serve `server/` and
SQLite files (PR #4).

## One process per database file

The server opens the file with `locking_mode=EXCLUSIVE` and keeps the lock for
as long as it runs. A second server, or `npm run db:backup`, cannot open the
same file meanwhile and stops with "The database is in use by another process".
Run exactly one server process per database file.

## Connection settings

Set on every connection and checked at startup (the server refuses to start if
any is missing):

| Setting | Value | Why |
| --- | --- | --- |
| `journal_mode` | `WAL` | Committed transactions survive a crash. |
| `synchronous` | `FULL` | Every commit is flushed to disk before it is reported. |
| `locking_mode` | `EXCLUSIVE` | One process per file; no shared-memory (`-shm`) file. |
| `foreign_keys` | `ON` | Outcome rows must refer to their call's case. |
| `trusted_schema` | `OFF` | Schema code cannot call unsafe SQL functions. |
| `recursive_triggers` | `ON` | `INSERT OR REPLACE` must fire the append-only `DELETE` triggers for the row it would replace (with it off, SQLite silently deletes the old row without firing them; a test shows both). |
| `secure_delete` | `ON` | Deleted content is overwritten. |
| busy timeout | 2000 ms | Waits briefly for a lock, then fails. |
| Extension loading | disabled | Cannot be enabled on the connection. |
| Defensive flag | on | Blocks writes that could corrupt the file. |

SQL hygiene: every value is bound as a parameter of a prepared statement;
`exec()` runs only static DDL and PRAGMAs written in the source. Nothing
subscribes to SQLite diagnostics or reads expanded SQL. Logs never contain
stored values, readback lines, tokens or full paths.

## Schema (version 2)

`PRAGMA application_id = 1450145859` ("VoxC") marks a VoxCase file;
`PRAGMA user_version` is the schema version. Every table is `STRICT`.
Version 1 created `cases` and `call_outcomes`; version 2 adds `case_events`
and the seven triggers below. Migration 2 adds rows to nothing: existing cases
have no events and are Active.

**`cases`**: one row per confirmed case, one column per field.

| Column | Notes |
| --- | --- |
| `case_number` | `INTEGER PRIMARY KEY AUTOINCREMENT`, starting at 3001. The reference is `VC-<case_number>`. AUTOINCREMENT means a number is never reused, even if the highest case were deleted (version 2 also refuses deleting a case). |
| `call_sid` | `UNIQUE`: at most one case per call. Never returned by the dashboard API. |
| `confirmed_version`, `confirmed_at` | Draft version the caller confirmed, and when (canonical UTC). |
| `category`, `state`, `area`, `description` | Required (`NOT NULL`). |
| `disco_as_reported`, `relevant_dates`, `previous_complaint`, `evidence` | Optional. |
| `confirmed_lines` | The readback lines the caller confirmed, as a JSON array of strings (`CHECK json_valid`, array, 4 to 8 items). |

Every text column has a `CHECK` on its length matching the intake limits.

*Why a JSON column for the readback lines:* they are an ordered, write-once
value that is only ever read with its case. A child table would add ordering
and join logic with no query that needs it. The lines must equal the readback
built from the confirmed fields (validated before every insert), so nothing
else can be stored in them.

**`call_outcomes`**: one row per finished call; the first terminal outcome wins.

| Column | Notes |
| --- | --- |
| `call_sid` | Primary key. |
| `outcome` | `Confirmed`, `Declined`, `Abandoned` or `Failed`. |
| `last_active_state` | `AwaitingConsent`, `Collecting`, `Reviewing` or `AwaitingConfirmation`. |
| `draft_version` | Non-negative integer. |
| `case_number` | Only for `Confirmed`, and required there. A composite foreign key `(case_number, call_sid)` means it must be the case of the same call. |
| `failure_reason` | Only for `Failed` (`engine_error` or `storage_error`), and required there. |
| `ended_at` | Canonical UTC timestamp. |

The `CHECK` value lists are tested against `INTAKE_STATES`, `TerminalState`
and `FailureReason`, so they cannot drift from the state machine.

**`case_events`** (version 2): the phone case status changes, append-only.
`STRICT, WITHOUT ROWID`: the table has no implicit rowid at all, so nothing
can read, order by or supply one.

| Column | Notes |
| --- | --- |
| `event_id` | `INTEGER NOT NULL UNIQUE CHECK (event_id >= 1)`. The global order of events: exactly 1, 2, 3, ... with no gaps. Assigned by SQLite inside the `INSERT` (`max(event_id) + 1`), never by a counter in memory. Internal; never returned by the API. |
| `case_number` | Foreign key to `cases`. |
| `revision` | 1, 2, 3, ... per case. `PRIMARY KEY (case_number, revision)`. |
| `from_status`, `to_status`, `reason` | One of the seven permitted changes, written out in a `CHECK` (tested against `server/src/review/transitions.ts`). The first event of a case starts from Active. |
| `statement_version` | Only for `draft_reviewed`, and required there. |
| `authority` | Always `case_review_token`: the change was made with the shared review token. It does not say who. |
| `recorded_at` | Canonical UTC, from the server clock. |

**Triggers (exactly seven, none relying on another or on firing order):**

| Trigger | Refuses |
| --- | --- |
| `case_events_revision_sequence` | A revision other than the case's last + 1, or a `from_status` other than its last `to_status` (Active for the first). |
| `case_events_event_id_sequence` | An `event_id` other than `max(event_id) + 1`: low, zero, negative, duplicate or with a gap. |
| `case_events_statement_version_monotonic` | A statement version lower than any stored one, or recorded with an `event_id` at or below an existing one (so it holds even without the sequence trigger). |
| `case_events_no_update`, `case_events_no_delete` | Changing or deleting an event, including the delete inside `INSERT OR REPLACE` (with `recursive_triggers` on). |
| `cases_no_update`, `cases_no_delete` | Changing or deleting a confirmed case (also new in version 2). |

`INSERT OR REPLACE` and UPSERT against the unique `event_id`, the primary key
or both are refused. Tests remove each trigger in turn and show that the rule
it enforces is then no longer enforced by anything else.

**Never stored:** audio, transcripts, phone numbers, prompts, unconfirmed
drafts, NIN, BVN or banking details, credentials, request payloads, or the
case reference an officer types for a caller (it is compared and discarded).

## Validation

`server/src/storage/validation.ts` is shared by `SqliteRepository` and
`InMemoryRepository` (tests), and both pass the same contract tests. Before a
case is stored it must have: a bounded Call SID, a positive integer version, a
canonical UTC time, all four required fields, only the eight known fields,
`provenance: "confirmed"` on each, values within the length limits that pass
the sensitive-data check, and readback lines equal to the readback for those
fields. Outcomes are checked the same way (states, reasons, timestamps, and the
outcome/reason/case relationship). An existing record for the same call is
returned *before* validation, so retries are idempotent.

## Transactions

Each write is one `BEGIN IMMEDIATE` transaction: look up the call, return the
existing record if there is one, otherwise validate and insert. Duplicates and
rejected input never consume a case number. The transaction helper refuses
nesting and asynchronous work, rolls back on any error (including a failed
`COMMIT`), and never leaves a transaction open. `ON CONFLICT DO NOTHING` is not
used, because it would consume an AUTOINCREMENT number on a duplicate.

**Status changes** are one `BEGIN IMMEDIATE` transaction too: read the
highest stored statement version (refuse everything if it is newer than this
release supports), find the case, check the expected revision, check that the
change is permitted, check the reason's extra field, then insert the event
with the server's timestamp. The database checks the same rules again. Any
error rolls the whole transaction back.

**Crash gap:** the intake creates the case and then records the call outcome
as two separate transactions. Each is atomic, but the pair is not. If the
process stops between them, the confirmed case is stored without its outcome
row. The case itself is complete and is shown on the dashboard; only the
bookkeeping row is missing.

## Startup

In order: configuration, path rules, create the data directory, read-only
preflight (identify the file and, for an existing database, verify it; see
below), open one exclusive connection with the settings above, identify and
verify again under its lock, migrations, verify again plus the connection
settings, repository, app, listen.

- An empty file is initialised. A file from another application, a file with
  a newer schema version, a non-SQLite file, a damaged file or a file whose
  schema does not match is refused by the preflight and left unchanged: the
  main file and any `-wal`, `-shm` or `-journal` next to it, byte for byte.
- Before migrating an existing database, a verified backup is written to
  `server/data/backups/`.
- Migrations are forward-only; each runs in one transaction that also sets
  `user_version`, so a failed migration leaves the file as it was.
- The server never deletes, resets or recreates a database, and never falls
  back to in-memory storage. On any failure it exits with code 1 and a message
  that contains no stored data or paths.
- On `SIGINT`/`SIGTERM` the graceful shutdown (open calls first) finishes, then
  the database is checkpointed and closed once.

### Migrating to version 2, and rolling back

The first start of a version-2 release on a version-1 database writes a
verified backup of the version-1 file to `server/data/backups/`, then runs
migration 2 in one transaction. An older (version-1) release refuses a
version-2 database (`newer_schema`) and leaves it unchanged.

To roll back to a version-1 release: stop the server, keep the version-2 file
somewhere safe, and restore the version-1 backup written before the migration
(see "Restoring a backup"). Cases confirmed and status changes recorded after
that backup are not in it. There is no downgrade migration.

### Read-only preflight

A writable SQLite connection checkpoints a WAL database when it closes:
VoxCase asks for it, and SQLite does it anyway when the last writable
connection closes. After a crash, committed transactions can still be in the
`-wal` file, so opening a file for writing only to refuse it would copy them
into the main file and delete the `-wal`. To avoid that, every check that can
refuse a file runs first on a connection that cannot write
(`server/src/storage/sqlite/preflight.ts`). How the file is read depends on
the files next to it:

| Next to the database | Preflight |
|---|---|
| Main file empty, plus a `-wal` or `-journal` | Refused (`recovery_needed`) before SQLite opens it; SQLite would delete those files, even read-only |
| A `-journal` | Refused (`recovery_needed`): an interrupted write in rollback mode that SQLite can only read by rolling it back. VoxCase uses WAL, so this only follows an interrupted very first start, or belongs to another program |
| A `-wal` (after a crash, or while a server runs) | Opened with `mode=ro` and `readonly_shm=1`: main file, `-wal` and `-shm` opened read-only, so nothing can be written or checkpointed. SQLite reads committed transactions from the `-wal` itself. Normal locks, so a running server is reported as `locked` |
| No `-wal` (closed normally) | Opened with `mode=ro` and `immutable=1`: the main file holds every committed transaction; no locks, no files created |

On that connection: identification, then everything under "Database
verification". Only if it passes is the writable, exclusive connection
opened. That connection repeats the identification and verification under
its lock (taken by its first read), so a file that changed after the
preflight is never used unverified. `db:backup` uses the same preflight.

One temporary file: on Linux and macOS SQLite cannot read a `-wal`
read-only without a `-shm`, and a stopped VoxCase server leaves a `-wal` but
no `-shm` (it keeps the WAL index in memory). The preflight then creates an
empty `-shm` (it holds no data; here it is only read) and removes it again:
straight after a refusal, or once the writable connection holds the lock.

If startup reports `recovery_needed`: stop everything that uses the file and
copy the whole folder somewhere safe first. A `-journal` next to an empty
main file means the very first start was interrupted before anything was
stored; you can then delete the empty main file and the `-journal`. VoxCase
never leaves a `-wal` next to an empty main file. Otherwise restore from a
backup, or recover the copy with the `sqlite3` tool.

### Database verification

Every existing VoxCase database is checked before it is used, migrated or
backed up, after migrating, and every backup copy is checked the same way
(`verifyDatabase` in `server/src/storage/sqlite/schema.ts`). The application
id and `user_version` are only the first step; on their own they do not prove
the file still has the storage guarantees.

1. **`PRAGMA integrity_check`** must return exactly `ok`. This covers page
   structure, STRICT column types, `NOT NULL`, `CHECK` and `UNIQUE`
   constraints, and that every index matches its table. `PRAGMA quick_check`
   is not used: it skips `UNIQUE` constraints and does not compare index
   content with table content (a test shows a damaged index that passes
   `quick_check` and fails `integrity_check`).
2. **Schema comparison.** The migrations up to the file's version are applied
   to a private in-memory database, and the file must match it exactly:
   every row of `sqlite_schema` (type, name, table and `CREATE` text, so every
   column definition, `CHECK`, `UNIQUE`, `PRIMARY KEY`, `AUTOINCREMENT`,
   foreign key and `STRICT` flag), plus `pragma_table_list`,
   `pragma_table_xinfo`, `pragma_index_list`, `pragma_index_xinfo` and
   `pragma_foreign_key_list` for each table. Any extra table, view, index or
   trigger is refused. (`sqlite_stat*` tables from `ANALYZE` are ignored.)
3. **Explicit invariants**, checked through introspection independently of
   the comparison. For version 2: `case_events` is `STRICT` and
   `WITHOUT ROWID`, its primary key is `(case_number, revision)`, `event_id`
   has a unique index, the foreign key points to `cases`, exactly the seven
   triggers exist and each `CREATE TRIGGER` contains its required condition;
   the stored events, ordered by `event_id` only, have identifiers exactly
   1..N, per-case revisions 1..k, an unbroken status chain from Active, and
   statement versions that never decrease. For every version: both tables `STRICT`; `cases.case_number` an `INTEGER
   PRIMARY KEY AUTOINCREMENT` with `CHECK (case_number >= 3001)`;
   `sqlite_sequence` present with a value of at least 3000 and at least the
   highest case number (so numbers are never reused); unique indexes on
   `cases(call_sid)` and `cases(case_number, call_sid)`; `call_outcomes.call_sid`
   the primary key; exactly one foreign key, `(case_number, call_sid)` →
   `cases`; the outcome, last-active-state, Confirmed/case-number,
   Failed/failure-reason, Call SID, timestamp and field-length `CHECK`s.
4. **`PRAGMA foreign_key_check`** must find nothing (`integrity_check` does
   not check foreign keys).

A failure reports only the kind of problem and the name of the schema part
(for example `schema_mismatch`, `objects`), never a value or a path.
`integrity_check` reads the whole file, so startup and backups take longer on
a very large database.

## Statement version

`src/features/documents/phoneStatementVersion.ts` holds one import-free
number, `PHONE_STATEMENT_VERSION`, imported by both the dashboard and the
server. A draft review (`draft_reviewed`) records it, and a review is current
only when the recorded version equals the server's exactly.

- `src/test/phone-statement-version.test.ts` fingerprints the statement text
  for the 16 combinations of optional intake details and fails if the text
  changes without a new version, or a new version comes without a change.
  `server/test/statementVersion.test.ts` checks that its input fixtures are
  exactly the server's projections and that both sides use the same version.
- The version covers the statement's content, not its styling. Dates in the
  statement are formatted by the browser's `Intl` support (en-GB,
  Africa/Lagos); the tests run in Node, and other browsers are assumed, not
  proven, to format them identically.
- A database holding a version newer than the running release supports
  freezes status changes (`server_outdated`) until a compatible release runs.
  The dashboard disables changes whenever its own version differs from the
  server's.

## Permissions

- Linux and macOS: the data directory is created `0700` and the database file
  `0600`; an existing VoxCase file and its WAL are tightened to `0600`.
  Backups are `0600` in a `0700` folder.
- Windows: permissions are not changed. Files inherit the ACL of their folder.
  The default location assumes the repository is inside the user's profile,
  which by default only that user and administrators can read. If you use
  `VOXCASE_DB_PATH`, choose a folder protected the same way.

## Backups

```bash
cd server
npm run db:backup     # builds, then backs up; stop the server first
```

- Refuses while the server is running (it cannot get the lock).
- Runs the same read-only preflight as the server first, so a refused
  database is never opened for writing and is left unchanged.
- Uses SQLite's online backup API, writes `voxcase-<UTC timestamp>.db`
  (never overwriting an existing file), converts the copy to a single
  self-contained file, then reopens it read-only and checks the application
  id, the schema version and everything under "Database verification".
  The source database is verified the same way before it is copied. If any step fails, the partial file
  is removed and the command exits with code 1; it never reports a failed
  backup as a success.
- Prints the backup's file name, never a full path.
- VoxCase never deletes backups. Remove old ones yourself.
- **Same-disk limitation:** backups sit next to the database. They protect
  against a bad migration, a damaged file or a mistaken change, not against
  losing the disk or the machine. Copy them elsewhere for that.

### Restoring a backup

1. Stop the server.
2. Move the current `server/data/voxcase.db` (and any `voxcase.db-wal` next to
   it) somewhere safe; do not delete it until the restore is confirmed.
3. Copy the chosen backup to `server/data/voxcase.db` (or your
   `VOXCASE_DB_PATH`).
4. Start the server. It checks the file, switches it back to WAL and runs any
   pending migrations (making a fresh backup first).

## Limitations

- One server process per database file; no replication or remote access.
- Backups are manual and on the same disk.
- The case/outcome crash gap described above.
- Status changes are recorded with one shared token: they show that the token
  was used, not who used it. Rotating it needs a restart.
- `event_id` and the triggers stop changes made through SQL with the schema in
  place. They do not prove the file was never altered: anyone who can write
  the file can rebuild it consistently. Verification refuses inconsistent
  tampering only.
- Timestamps come from the server clock, which is trusted as set.
- A frozen server (`server_outdated`) refuses every status change; the only
  ways out are running a compatible release or restoring a backup.
- Preflight and lock are two steps. If another program changed the file
  between them (in the milliseconds of startup, which already breaks the
  one-process rule), the check under the lock still refuses an invalid file,
  so it is never used. In that one case, though, the file has already been
  opened for writing, and closing that connection may checkpoint its `-wal`.
  `node:sqlite` exposes no way to stop the checkpoint on close.
- If another program opens the database at the moment the preflight removes
  the empty `-shm` it created, that program can be left with a `-shm` other
  processes cannot see. This also needs a second process during startup, and
  preflight only removes the file while it is still empty.
- An interrupted write in rollback mode (a `-journal`) is refused rather than
  recovered; see "Read-only preflight".
- The abrupt-kill test proves that committed data survives a killed process
  and the file reopens cleanly. It does not prove behaviour on power loss,
  which also depends on the disk and operating system honouring flushes.
- Real deployments need an always-on host with a persistent disk; free hosts
  with ephemeral file systems would lose the database.

## Planned changes (Phase 2G design, not implemented)

Nothing in this section is implemented. The server still uses schema version 2
and the shared `DASHBOARD_TOKEN` exactly as described above.

The proposed design for named staff accounts, sealed backups, restore
reconciliation, activation and the external activation register is in
[`docs/phase-2g-design-record.md`](phase-2g-design-record.md). It is a draft
for review: recovery path B-1 is proposed and not approved, none of decisions
D-1 to D-6 is approved (D-2 and D-3 have proposed answers; D-1, D-4, D-5 and D-6
are unresolved), and the release that would activate any of it (PR 7) is blocked until
the production acceptance gates in its section C3 pass. Its test results come
from an isolated model, not from this server, and are not production evidence.
