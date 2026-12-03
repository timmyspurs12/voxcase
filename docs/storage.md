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
| `secure_delete` | `ON` | Deleted content is overwritten. |
| busy timeout | 2000 ms | Waits briefly for a lock, then fails. |
| Extension loading | disabled | Cannot be enabled on the connection. |
| Defensive flag | on | Blocks writes that could corrupt the file. |

SQL hygiene: every value is bound as a parameter of a prepared statement;
`exec()` runs only static DDL and PRAGMAs written in the source. Nothing
subscribes to SQLite diagnostics or reads expanded SQL. Logs never contain
stored values, readback lines, tokens or full paths.

## Schema (version 1)

`PRAGMA application_id = 1450145859` ("VoxC") marks a VoxCase file;
`PRAGMA user_version` is the schema version. Both tables are `STRICT`.

**`cases`**: one row per confirmed case, one column per field.

| Column | Notes |
| --- | --- |
| `case_number` | `INTEGER PRIMARY KEY AUTOINCREMENT`, starting at 3001. The reference is `VC-<case_number>`. AUTOINCREMENT means a number is never reused, even if the highest case is deleted. |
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

**Never stored:** audio, transcripts, phone numbers, prompts, unconfirmed
drafts, NIN, BVN or banking details, credentials or request payloads.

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
   the comparison: both tables `STRICT`; `cases.case_number` an `INTEGER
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
