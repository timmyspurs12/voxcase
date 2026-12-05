# VoxCase Phase 2G — design record (PR 1, documentation only)

Status: **proposed design for human review (PR 1, documentation only) — nothing in it is implemented.** Revision 13 (Focused-11: decisions D-1 to D-6 restored;
R-1 reproduced and corrected in the isolated model). Revision 12 was the Focused-10 consolidation.

PR 1 adds this document and a pointer in `docs/storage.md`. It changes no application, database, test or backend
code. Nothing described here is in the VoxCase server today: the server still runs schema version 2 as described in
`docs/storage.md`.

- **B-1** (source-unavailable recovery and the recovery-administrator authority model) is **proposed, not approved**.
- **PR 7 is blocked** until B-1 is approved and every production acceptance gate in section C3 passes.
- **None of D-1 to D-6 is approved** (register in section C2.1). D-2 and D-3 have proposed answers; D-1, D-4, D-5 and
  D-6 are unresolved. The original wording of D-5 could not be recovered from the available sources and is not
  reconstructed here.
- **R-1** (a lost publication response across a rotation or revocation) was reproduced in the Focused-11 model and
  corrected there (section A21). The correction is model evidence only; its production counterpart is gate G-13.

This record stands alone. Sections 2 and 3 contain the **complete executable SQL** of migrations 3 and 4. Every other
claim is either a design statement or a statement about the **isolated model**: a scratch implementation of the
offline commands and a model register backend, used only to test the design. The model is **not** VoxCase code and is
**not** production evidence.

## 0. How to read this record

### 0.1 Structure

| Part | Contents | Status of the text |
|---|---|---|
| A (sections A1–A21) | the consolidated Phase 2G architecture after Focused-10, one section per topic; A21 adds the Focused-11 R-1 analysis | governs where Part B differs |
| B (sections 1–9 and 11) | the detailed record carried over from revisions 10 and 11 and Focused-6 to Focused-8: the complete SQL, B-1 policy, case-number recovery, reconciliation, snapshot retention, phases, activation, trust anchor, publication, backend trust, and the Focused-10 section 8.6 | detailed reference; Focused-10 corrections are marked inline as **Focused-10 note** |
| C (sections C1–C6) | registers: control classification, open decisions, production acceptance gates, test and mutation evidence, test-class separation, change history | governs for status and evidence |

### 0.2 Status labels (mandatory)

Every important control carries exactly one of these labels. A label describes what has been **shown**, not what is
intended.

| Label | Meaning | What it does **not** mean |
|---|---|---|
| **[L1] Model-tested** | Implemented in the isolated model and exercised by at least one check in the model suites (section C4) | not production code; not tested on production infrastructure, storage, identity source or PKI |
| **[L2] Simulated** | Specified, and only an explicitly labelled simulation exists (for example the in-memory witness adapter) | the simulation is not durable, not independent and not evidence that a real component would behave the same |
| **[L3] Proposed** | Specified in this record; nothing implements it | — |
| **[L4] Production gate** | Must be demonstrated on the real component before PR 7 can be activated (section C3) | not satisfied by any model test |
| **[L5] Organisational decision** | Requires a decision, appointment or procedure by the organisation; open until recorded | software cannot satisfy it |

A control can have a model part and a production part. It then appears with two labels, for example
"**[L1]** in the model; **[L4]** on the real backend".

### 0.3 Things this record never claims

| This record does not claim that… | Because |
|---|---|
| a publication through the networked (mutual-TLS) backend is witness-confirmed | that backend has no witness: its handler passes none (section A21.6) |
| a local high-water file independently prevents coordinated rollback | it sits on the same host, file system and account as the register (section A15) |
| the in-memory simulated witness is durable or independent | it is an object inside the test process (section A15) |
| the unsigned backup receipt beside the artefact authenticates backup provenance | whoever can replace the artefact can replace the receipt (section A7) |
| the model evidence object is an independent archive | it is written by the backend into its own directory (section A14) |
| the backend clock is a trusted timestamp authority | the model has no trusted time source (section A13) |
| test person-ids prove distinct real-world people | the model has no identity source or verified enrolment (section A18) |
| model fsync tests demonstrate power-loss durability | power loss was never tested (section A17) |
| the model register backend is the production register service | it is a scratch single-writer service (section A11) |
| every earlier mutation is still detected | the Focused-9 probes E1–E10 were not rerun against Focused-10 or Focused-11 (section C4) |

### 0.4 Topic map

| Topic | Part A | Detail in Part B |
|---|---|---|
| Staff authentication and account roles | A1 | §2 (`staff_accounts`, `staff_setup_codes`) |
| Password and TOTP | A2 | §2 |
| Session lifecycle and revocation | A3 | §2 (`staff_sessions`) |
| Append-only staff activity attribution | A4 | §2, §3 |
| Migrations 3 and 4 | A5 | §2, §3, §9.1 |
| Activation and suspension | A6 | §8, §8.1 |
| Backup creation, completion receipts, restoration | A7 | §7.1, §8.6 |
| Restore reconciliation and case-number recovery | A8 | §5, §6 |
| Two-person approval and trust-root provisioning | A9 | §8.2, §8.3 |
| Signed checkpoints and hash chain | A10 | §8.1, §8.5 |
| Register-service authentication and authorisation | A11 | §8.4, §8.5 |
| Ordinary rotation and emergency revocation | A12 | §8.2, §8.3, §8.6 |
| Backend publication challenges and time | A13 | §8.6 |
| Evidence-object retention | A14 | §8.6 |
| High-water state and independent witness | A15 | §8.4, §8.5, §8.6 |
| Custodian recovery and B-1 | A16 | §4, §8.2 |
| Audit, credentials, host security, durability | A17 | §8.4, §8.5 |
| Person identity | A18 | §8.5, §8.6 |
| Production acceptance tests | A19, C3 | §8.4 (RB-1 to RB-24) |
| Findings recorded while consolidating | A20 | — |
| Lost publication response (R-1): commit boundaries, recovery, retry | A21 | §8.4, §8.6 |
| Open decisions D-1 to D-6 and others | C2 | §10 (replaced) |
# Part A — Consolidated architecture (Focused-10, with the Focused-11 R-1 analysis in A12.5 and A21)

## A1. Staff authentication and account roles

**Purpose.** Phase 2G replaces the shared `DASHBOARD_TOKEN` (which shows only that the token was used, not who used it;
see `docs/storage.md`) with named staff accounts. Accounts exist only after the PR 7 activation (section A6).

| Control | Design | Label |
|---|---|---|
| Account identity | `staff_accounts`: `account_id` assigned in sequence and never reused; `username` 3–32 characters `[a-z0-9._-]`, unique; `account_id`, `username` and `created_at` are immutable; accounts are never deleted | **[L1]** schema (guard and run suites) |
| Roles | `viewer`, `officer`, `administrator` (CHECK). Role changes are recorded as `role_changed` events with old and new value | **[L1]** schema; **[L3]** the routes that change roles (PR 7) |
| Status | `pending` (no credentials), `active` (password hash, encrypted TOTP seed and TOTP step all present), `disabled` | **[L1]** schema CHECKs |
| Last administrator | an active administrator cannot be demoted or disabled unless another active administrator with fewer than 100 failures exists (`staff_accounts_last_admin`) | **[L1]** |
| First administrator | `accounts:bootstrap` (offline) creates one pending administrator only after activation and publication, and only if no administrator exists; it prints a one-time setup code (128 random bits, base64url; only its SHA-256 is stored; valid 72 hours) | **[L1]** (activation suite B11, U6d) |
| Enrolment | `staff_setup_codes`: code hash, issue and expiry times, at most 10 failed attempts; the pending password hash, pending encrypted seed and setup token are set together or not at all; a token never outlives its code | **[L1]** schema; expiry rules modelled in the setup suite (a standalone model of the routes) |
| Setup codes and restore review | no setup code while a restore review is open; disabled accounts never receive codes; designated second approvers receive only the code whose hash is in the authorisation statement (section 5) | **[L1]** schema (recovery, guard suites) |
| Sign-in routes | PR 5 (API) and PR 6 (UI) | **[L3]** — not implemented in the model |

**Model scope.** The model implements the schema and the offline commands. It does not implement the HTTP sign-in,
setup or administration routes. The gate, setup and housekeeping suites are standalone models of route behaviour; they
re-implement the logic beside the schema and are not the routes PR 5–7 will ship.

## A2. Password and TOTP design

| Control | Design | Label |
|---|---|---|
| Password hash format | `password_hash` must start `$argon2id$v=19$m=` and be at most 200 characters (CHECK). The model's fixtures and its unknowable-credential generator use `m=65536,t=3,p=1` | **[L1]** format; **[L5]** final Argon2id parameters (the schema does not fix them) |
| Password length | the model's request-size arithmetic assumes a worst case of 256 code points (1,024 UTF-8 bytes) and notes that NFC normalisation can lengthen text | **[L3]** — minimum length, maximum length and normalisation rule are not fixed in the Focused-10 sources (open item C2-A1) |
| TOTP seed at rest | `totp_seed_enc` is a 48-byte encrypted blob. The design relies on authenticated decryption: random bytes of the same length fail to decrypt | **[L1]** length and presence; **[L3]** the encryption scheme and key custody (open item C2-A2) |
| TOTP step | 30-second steps. `totp_last_step` never decreases (`staff_accounts_totp_step_monotonic`) except on reset to pending, which also clears the seed; a code is accepted at most once per step | **[L1]** trigger; the gate model shows two sign-ins in the same step: the second is refused |
| Failed sign-ins | `failed_count` 0–100. In the gate model: no delay for counts 1–4; then 30 s, 60 s, 120 s, 240 s, 480 s; 900 s cap from 10. At 100 the password is disabled (`password_disabled_after_failures`) until re-enrolment; the fastest path from 0 to 100 needs 81,930 s of enforced delay | **[L1]** in the gate model (27 checks) |
| Concurrency | the gate model caps global Argon2 work at 2 concurrent hashes and per-identity waiters at 2; unknown usernames are throttled the same way and never stored | **[L1]** in the gate model |
| Offline recovery | `accounts:recover` replaces the credentials with unknowable values (random Argon2id tag and random 48 bytes), sets `failed_count = 100`, increments `credential_epoch`, ends sessions, records `staff_reenrolment`, and issues a setup code only for an active account with no open restore review | **[L1]** (recovery suite) |

## A3. Session lifecycle and revocation

| Control | Design | Label |
|---|---|---|
| Session record | `staff_sessions`: 22-character id, 32-byte secret hash (the secret itself is not stored), account, credential epoch, created, idle expiry, absolute expiry and last re-authentication | **[L1]** schema |
| Creation | only for an active account below 100 failures whose `credential_epoch` equals the session's (`staff_sessions_account_usable`) | **[L1]** |
| Immutability | only idle expiry and re-authentication time can change (`staff_sessions_fixed`); created ≤ re-authenticated; idle expiry ≤ absolute expiry | **[L1]** |
| Revocation by change | any change of role, status or credential epoch deletes every session of that account (`staff_accounts_end_sessions`) | **[L1]** |
| Revocation offline | `sessions:end-all` deletes all sessions and records one `sessions_ended_offline` event per affected account; reconciliation uses the same function | **[L1]** (recovery, reconcile suites) |
| Administrator re-authentication | administrator-session events must fall within 300 s of the session's last re-authentication (`account_events_actor_session`) | **[L1]** |
| Idle and absolute durations | the schema stores both but does not fix their values | **[L3]** — values not fixed in the Focused-10 sources (open item C2-A3) |
| Expired-row clean-up | housekeeping model: runs every 15 minutes; a failed run is reported (`housekeeping_failed`, `housekeeping_overdue` after 1 hour) and does not stop startup | **[L1]** in the housekeeping model; expiry is enforced at use, not by clean-up (setup suite) |

## A4. Append-only staff activity attribution

| Control | Design | Label |
|---|---|---|
| Account events | `account_events`: event id in sequence, kind from a fixed list, old and new value where the kind needs them, actor kind (`administrator_session`, `own_session`, `setup_code`, `offline_command`, `system`) and, for session actors, account, username, display name and session id | **[L1]** schema |
| Actor proof | a session-actor event is accepted only if that session exists, is unexpired, belongs to that active account with the current credential epoch, carries the account's current username and display name, and (for administrators) is within 300 s of re-authentication | **[L1]** (`account_events_actor_session`) |
| Append-only | `account_events` and (after migration 4) `case_events` refuse UPDATE and DELETE; `auth_log` refuses UPDATE only, because its rows are deleted by the row cap and retention | **[L1]** |
| Case status attribution | migration 4 rebuilds `case_events` with `authority` (`case_review_token` or `staff_session`) and, for staff, account id, username, display name and session id, all present or all absent; after the switch, `case_review_token` events are closed (`case_events_legacy_closed`) | **[L1]** (m4seal, run suites) |
| Sign-in log | `auth_log`: fixed kinds (sign-in succeeded, failed, delayed, signed out, session expired, setup failed, re-authentication failed, password disabled); a row cap (20,000 by default in the gate model) and 90-day retention in the housekeeping model | **[L1]** schema; cap and retention modelled |
| What attribution proves | that a row was written through a valid session at write time. It does **not** prove the file was never rebuilt by someone who can write it (see `docs/storage.md` limitations) | — |
## A5. Migration 3 and migration 4

| Item | Design | Label |
|---|---|---|
| Migration 3 | complete SQL in section 2. Applied by `migrate()` inside `BEGIN IMMEDIATE … COMMIT` after migration 2; ends with `PRAGMA user_version = 3`. Ships in PR 4 with accounts and sealing **refused by the database** until activation | **[L1]** SQL executes and reproduces the v3 fingerprint (record checker) |
| Migration 4 | complete SQL in section 3. Rebuilds `case_events` with actor columns (section A4), adds `schema_facts` and `status_change_activation`; ends with `PRAGMA user_version = 4`. Ships in PR 8/9 | **[L1]** |
| Pins | structural fingerprints of v1–v4 and object counts (v3: 29 tables, 111 triggers; v4: 31 tables, 121 triggers, including `sqlite_sequence`) in section 9.1 | **[L1]** checked by the record checker |
| Supported restore pairs | (3,3) during PR 4–8 and (4,4) after PR 9 | **[L1]** (pairs suite) |
| Focused-10 schema change | **none**. Focused-10 changed commands and the model backend only; migrations 3 and 4 are byte-identical to revision 11 / Focused-8 | **[L1]** (fingerprints unchanged) |
| Focused-11 schema change | **none**. Focused-11 changed the model backend's append, retry and recovery paths and the host's publication result only (section A21) | **[L1]** (fingerprint suite passes unchanged) |

## A6. Activation and suspension

**Activation** is the one-time offline step that turns on named accounts and sealed backups. Section 8 has the
per-release table; section 8.1 the full checks.

| Control | Design | Label |
|---|---|---|
| Dormant schema | before activation no staff account can exist and no backup can be sealed (`recovery_path_activation` empty) | **[L1]** |
| Activation request | `db:activation-request` records a random 32-byte **host challenge** with the file's lineage head in `activation_requests` (valid 24 hours on the host clock). Focused-10: if the lineage head exists it must name a **completed** backup, otherwise `activation_backup_incomplete` | **[L1]** |
| Activation command | `db:activate-recovery-path`: statement, signed checkpoint, register export and trust roots, all checked against the protected anchor before anything is written; one transaction writes the activation row and a `pending` publication row; then the marker; then publication is attempted | **[L1]** |
| Permanence | the activation row is written once and is permanent; rolling back from PR 7 to PR 4–6 on an activated file is refused | **[L1]** |

**Suspension states.** "Suspended" in this record means one of the following fail-closed states. Each is entered and
left only as stated.

| State | Entered by | While in it | Left by | Label |
|---|---|---|---|---|
| Account disabled | administrator action (`disabled` event) | no sign-in; sessions deleted; no setup code | an explicit, audited enable | **[L1]** schema; **[L3]** routes |
| Password disabled after 100 failures | the 100th failure | sign-in refused even with the right password | re-enrolment | **[L1]** gate model |
| Sealed backup copy | backup of an activated file | sealed-file backstops refuse case, authentication and account writes; startup refuses | reconciliation (section 6) | **[L1]** |
| Restore pending | T1 of a preserved-source reconciliation | every sealed-file backstop refuses writes; startup refuses | a `verified` source re-read (T2); `source_changed` is terminal | **[L1]** |
| Case-numbering hold | source-unavailable reconciliation | no case can be created | a two-person floor (section 5) | **[L1]** |
| Publication pending | the activation transaction | the database refuses staff accounts, new cases and new backups (`activation_publication_pending`); the service stays stopped | `db:publish-activation` reaching `published` (section A12 for rotations while pending) | **[L1]** |
| Recovery path not activated (PR 7 deployed) | deploying PR 7 | startup refuses | activation | **[L1]** |

## A7. Backup creation, completion receipts and restoration

### A7.1 Why completion evidence must live outside the backup (N1)

A backup artefact cannot contain its own completion row: writing that row would change the bytes whose digest the row
records. A database restored from backup *B* therefore never contains *B*'s completion row. Before Focused-10 this
made every restored backup impossible to activate (`db:activation-request` → `activation_backup_incomplete`;
`db:backup-complete` → `backup_receipt_without_completion_row`). This was reproduced with a genuine `db:backup`
artefact. Focused-10 adds an external **completion receipt** and a separate restore command.

### A7.2 Lifecycle of one backup id (as implemented in the model)

| Step | Command | Live database | Artefact | Receipt `<artefact>.receipt` | Restored database |
|---|---|---|---|---|---|
| 1 | `db:backup` registers | lineage row (random id, `registered_at`) committed **before** the copy | — | — | — |
| 2 | `db:backup` copies, seals where applicable, verifies, renames, re-verifies | — | contains the lineage row, not its own completion | — | — |
| 3 | completion (same command, or `db:backup-complete` on retry) | completion row (`backup_completions`) inserted in one transaction; receipt and legacy `.completion.json` staged (written and fsynced to temporary names) **before** COMMIT, renamed **after** | unchanged | written (mode 0444) | — |
| 4 | the artefact is copied into place | — | — | read later | lineage head is *B*; no completion row for *B* |
| 5 | `db:restore-complete --backup <artefact> [--receipt <file>]` | — | re-verified, every receipt fact re-derived from it | parsed; every field compared | completion row for *B* inserted with the **receipt's** `completed-at` |
| 6 | `db:activation-request` | — | — | — | captures lineage head *B*; refuses if *B* has no completion row |
| 7 | `db:activate-recovery-path` | — | — | — | the checkpoint must sign `database-lineage-head` *B* and `backup-artifact-sha256` = *B*'s completion digest |
| 8 | `db:publish-activation` | — | — | — | refuses `publication_wrong_backup` unless the file's unique lineage head is still *B* with that completion digest |

All rows: **[L1]** (focused10 F1-1 to F1-22; the revision-11 backup-completion tests in the snapshot suite).

### A7.3 The receipt

Canonical ASCII record, header `VoxCase backup completion receipt v1`, fields in this order: `deployment`, `backup-id`,
`artifact-sha256`, `artifact-bytes`, `schema-version`, `sealed`, `lineage-registered-at`, `lineage-entries`,
`lineage-sha256`, `completions-sha256`, `content-sha256`, `completed-at`.

- `deployment` comes from the protected trust anchor; `unbound` when no anchor is provisioned.
- `content-sha256` is a **logical** digest of every table's rows (order-independent), so a byte-different copy with the
  same content (for example after a journal-mode change on first open) has the same value.
- `completed-at` is host-clock metadata. It authorises nothing; it is copied into the restored completion row so every
  restore of the same artefact produces an identical row.

### A7.4 What `db:restore-complete` verifies, and what it refuses

Order: anchor deployment present (`trust_anchor_missing`); artefact passes the seven revision-11 checks; receipt present
(`backup_receipt_missing`) and canonical (`backup_receipt_invalid`); backup id (`backup_receipt_id_mismatch`);
artefact digest, size and content digest (`backup_receipt_artifact_mismatch`); schema, seal, lineage and completions
facts (`backup_receipt_lineage_mismatch`); deployment not `unbound` (`backup_receipt_deployment_unbound`) and equal to
the anchor's (`backup_receipt_wrong_deployment`); artefact not sealed (`backup_receipt_sealed`: sealed copies are
restored through reconciliation); the restored file's unique lineage head is the receipt's id
(`restored_database_not_this_backup`); an existing row must equal the receipt (`backup_completion_conflict`), otherwise
`recordedEarlier`; the restored file's logical content equals the artefact's (`restored_database_diverged`); then one
transaction inserts the row. Nothing is written after COMMIT. **[L1]** F1-5 to F1-13.

**Idempotency.** A repeated run with the row present and equal returns `recordedEarlier` and changes nothing (F1-14). An
interrupted run (failure injected before COMMIT) leaves no row and is simply repeated (F1-12, then F1-13). A second restore of the same
artefact into a fresh copy yields the identical row (F1-15). **[L1]**

**Note on "unchanged".** The refusal tests compare logical content, not bytes. A refused command still opens the file
read-write, which switches it to WAL mode and changes four header bytes (offsets 18, 19, 27 and 95: format versions,
change counter, version-valid-for). Table content is unchanged. **[L1]**

### A7.5 Live completion (`db:backup-complete`)

Every conflict is decided **before** the transaction: a different artefact for a completed id
(`backup_completion_conflict`), a receipt or legacy record that disagrees with the row (`backup_receipt_conflict`,
`completion_record_conflict`), or a receipt or record **without** a row (`backup_receipt_without_completion_row`,
`completion_record_without_completion_row`: that is a restored database and needs `db:restore-complete`). A failure
after COMMIT is reported as completed with `evidenceWritten: false` and an operator instruction to run the command
again; it is never reported as a failure for a committed row. A retry writes a missing receipt with the **original**
completion time. **[L1]** F1-17 to F1-20.

### A7.6 What this is not: the receipt is unsigned and adjacent

The receipt is **not signed** and is **stored beside the artefact**, in the same directory, written by the same account.
What the model verifies is **consistency**: that a receipt, an artefact and a restored database agree with each other and
with the protected anchor's deployment. That detects corruption, truncation, the wrong file, the wrong deployment, a
diverged copy and a replayed receipt for a different id. It does **not** detect a deliberate substitution: anyone who
can replace the artefact can write a matching receipt, because every field is derivable from the artefact. The receipt
therefore does **not** authenticate backup provenance.

**Required production solution [L4]:**
1. an independently authenticated receipt: signed by a backup-service key that the VoxCase host cannot use, or issued
   and held by the storage provider;
2. protected retention outside the backup's administrative boundary (for example object lock / WORM in a separately
   administered account), with its own retention period (D-3);
3. restore fetches the receipt from that location and verifies its signature or provider attestation before
   `db:restore-complete` accepts it;
4. recovery tests on the real storage with genuine backup artefacts: success, missing receipt, digest mismatch, id
   mismatch, corrupted receipt, repeated recovery, interrupted recovery, a second restore, and publication against a
   different backup (the model covers each of these with genuine artefacts; the production run must repeat them).

## A8. Restore reconciliation and case-number recovery

Unchanged by Focused-10. Summary only; sections 5 and 6 are authoritative.

| Control | Design | Label |
|---|---|---|
| Preserved-source reconciliation | immutable verified snapshot of the source; T1 commits receipt, unseal and `restore_pending`; T2 re-reads the source and records `verified` or terminal `source_changed`; startup refuses until verified | **[L1]** (snapshot suite on real files with separate writer processes; reconcile, pending, fingerprint suites) |
| No lock is claimed | a writer that starts after the lock probe is detected (rollback before COMMIT, exit 3 after) but cannot be prevented | **[L1]** |
| Source-unavailable reconciliation (B-1) | needs an out-of-database recovery-administrator authorisation statement; flags every restored case; sets the case-numbering hold | **[L1]** in the model; **[L5]** B-1 approval |
| Case-number floor | proposal by administrator A from independent evidence (reference and SHA-256); blind re-entry by a different, designated administrator B; floor > attested high ≥ known high-water | **[L1]** |
| Case history review | flagged cases accept no status change until a reviewer records what they verified against the current revision | **[L1]** |
| Snapshot retention | 30-day minimum (database), 90-day maximum (policy, reported by `db:status`), disposal only after a later completed backup | **[L1]** minimum and report; **[L5]** D-3 |
## A9. Two-person approval and trust-root provisioning

Sections 8.2 and 8.3 are authoritative for the ceremony and the anchor; section 8.5 for the v2 formats.

| Control | Design | Label |
|---|---|---|
| Trust roots | `VoxCase activation trust roots v2`: deployment, version, genesis line, one `approver: <key-id> \| <person-id> \| <name> \| <role> \| <Ed25519 SPKI base64>` per key; at least two different people; no key twice | **[L1]** |
| Protected anchor | `VoxCase activation trust anchor v2` at a fixed path, owned by root (or the configured owner), not writable by group or others, every ancestor protected; it pins the trust-roots digest, the genesis digest and the register service URL. Command-line and environment overrides are refused | **[L1]** (unprivileged tests with the test account as owner); **[L4]** root ownership on the production host |
| Two signatures | every checkpoint, rotation record and reapproval needs exactly two signature lines from two different key ids **and** two different person-ids (`checkpoint_signers_not_independent`) | **[L1]** |
| Key ceremony | approvers generate keys, give public keys and fingerprints in person or through the records system; the custodian assembles the file; each approver confirms their fingerprint in writing; the minute is filed | **[L5]** |
| Anchor changes | configuration management with two-person review; one reviewer is an approver | **[L5]** |
| Lost keys | one lost key: two remaining people sign a rotation; all but one lost: the organisation re-establishes the trust roots (section 8.2) | **[L5]** |
| Person-ids are only as good as enrolment | see section A18 | **[L4]** / **[L5]** |

## A10. Signed checkpoints and hash-chain construction

**Register entry and chain.** The register is a text file: header `VoxCase activation register v1`, a `deployment:`
line, then one line per entry:

`entry: <n> | <reference> | <kind> | <activated-at> | <lineage-head or none> | <release> | <statement-sha256> | <checkpoint-sha256> | <chain>`

- genesis value `G = SHA-256("VoxCase activation register v1|" + deployment)`;
- `chain(n) = SHA-256(chain(n−1) + "|" + the first eight fields joined by "|")`, lowercase hex.

A register that does not chain from its genesis is refused; references are unique; entry 1 is the only
`first_activation`; activation times strictly increase. **[L1]**

A hash chain proves internal consistency only. It does not prove that a register is genuine or complete: a forged
export can be chained too. Authenticity comes from the signed checkpoint (below) and, in production, from the records
system and an independent witness (section A15).

**Checkpoint formats.** Canonical ASCII, fixed field order, one byte form per value set (section 8.5).

| Version | Header | Fields |
|---|---|---|
| v2 (Focused-8) | `VoxCase activation register checkpoint v2` | `deployment`, `checkpoint-sequence`, `previous-checkpoint-sha256`, `register-entries`, `register-chain-head`, `latest-activation-reference`, `checkpoint-time`, `activation-challenge`, `database-lineage-head`, `backup-artifact-sha256`, `authorises-reference`, `authorises-kind`, `statement-sha256`, `authorises-release`, `release-build-sha256`, `trust-roots-version`, `trust-roots-sha256` |
| v3 (Focused-10) | `VoxCase activation register checkpoint v3` | v2 fields plus `register-challenge` (a backend-issued challenge, section A13) |

v2 remains parseable. A backend whose policy says the challenge is required refuses v2 for a **new** append
(`checkpoint_challenge_required`, F2-22). **[L1]**

**Two different challenges.** `activation-challenge` is issued by the **host database** (`db:activation-request`) and
binds the checkpoint to one database state. `register-challenge` is issued by the **register backend** and binds the
checkpoint to one register state and trust-roots version. They are independent and both are signed.

**Who verifies what.** The host verifies the checkpoint, its two signatures under the **current** anchor version, and
every binding before the activation commits (section 8.1). The backend verifies it again independently before append
(section 8.4) under its own trust roots and chain (section A12).

## A11. Register-service authentication and authorisation

Sections 8.4 and 8.5 are authoritative. Focused-10 adds operations and refusals but does not change authentication.

| Control | Design | Label |
|---|---|---|
| Transport | HTTPS only, TLS 1.3, mutual TLS; the client pins the register CA (not the system store) and refuses `http` even on loopback | **[L1]** model backend; **[L4]** RB-11 |
| Identity | client certificate from a dedicated register client CA naming `spiffe://voxcase/<deployment>/<role>`; roles `activation-publisher` (read, compare-and-append, challenge, evidence) and `register-reader` (read, evidence; never challenge or append) | **[L1]**; **[L4]** RB-9, RB-15 |
| Authorisation | per-register policy provisioned on the backend under two-person review: deployment, trust-roots pin, publisher and reader identities, revoked serials, and (Focused-10) whether a register challenge is required | **[L1]**; **[L5]** provisioning procedure |
| Operations | `read`, `compare-and-append`, and (Focused-10) `challenge` (issue, status, cancel; supersede on issue) and `evidence` (read one evidence object) | **[L1]** |
| Independent verification | the backend re-verifies the checkpoint, both signatures and every binding itself; a stolen publisher credential alone cannot add an entry | **[L1]**; **[L4]** RB-10, RB-12 |
| Refusals outside the request handler | 404s audited (503 if that audit fails); oversize bodies audited, process unhealthy if that audit fails; TLS-handshake audit failure makes the process unhealthy; restart recovery whose audit fails refuses to serve | **[L1]** F7-1 to F7-6 |
| Model backend | a scratch single-writer service (`regservice.mjs`) run as a separate process over mutual TLS on one Linux host | **[L1]** — it is **not** the production register service; the real backend is **[L4]** RB-1 to RB-24 and section A19 |

## A12. Ordinary rotation and emergency revocation

### A12.1 Records

| Record | Design | Label |
|---|---|---|
| Rotation record v1 | `VoxCase activation trust-roots rotation v1`: deployment, from-version and digest, to-version and digest, register service, `effective-at`, reason; signed by two approvers of the **previous** version | **[L1]** (treated as ordinary with no revocation) |
| Rotation record v2 (Focused-10) | v1 fields plus `rotation-kind` (`ordinary` or `emergency`) and `revoked-keys` (`none`, or an ascending comma list of key ids of the previous version). An ordinary rotation revokes none; an emergency rotation revokes at least one | **[L1]** |
| Retired versus revoked | a key left out by an ordinary rotation is **retired**: it stays valid for checkpoints already signed under its version. A key named in `revoked-keys` is **revoked**: never usable again | **[L1]** |
| Revocation rules | a revoked key must exist in the previous version, may not sign the rotation that revokes it, and may never reappear (by key id or public key) in that or any later version (`trust_anchor_unapproved` / `trust_roots_unapproved`) | **[L1]** F2-21 |
| `effective-at` | signed metadata; never used to decide order or validity | **[L1]** (no code path reads it for a decision) |

### A12.2 Transition boundaries

The activation passes these boundaries in order. "Rotation" below means the anchor and the backend both move from
version N to N+1.

| # | Boundary | What becomes fixed | If an **ordinary** rotation happens before the next boundary | If an **emergency** rotation happens before the next boundary |
|---|---|---|---|---|
| 1 | activation request created (host) | host challenge and lineage head in `activation_requests` (24 h, host clock) | nothing signed yet: continue under N+1 | same |
| 2 | backend challenge issued | backend challenge bound to deployment, register id, count, head, version N and its digest | the open challenge stays bound to N; a checkpoint signed under N+1 naming it is refused `challenge_mismatch`: issue a new challenge under N+1 (no `supersede` flag is needed, because the old challenge no longer matches the current version; issuing marks it superseded) | the challenge's status becomes `revoked`: issue a new one under N+1 |
| 3 | checkpoint signed (v3 under N) | the signed checkpoint and two signatures | the host refuses the activation `checkpoint_trust_roots_mismatch` with nothing committed (F2-35): re-sign under N+1 with a new backend challenge (F2-36) | same, and a revoked signer's key is not in N+1 |
| 4 | host activation commit | activation row and the immutable `pending` publication row (entry, checkpoint, signatures) | **historical acceptance** may apply (A12.3) | historical acceptance never applies: reapproval (A12.4) |
| 5 | backend append | register entry, evidence object, high-water mark, challenge consumed | the entry is already in the register: a retry is answered from the durable evidence under the roots recorded at receipt (A21.5) | the same; the committed entry is not undone, the retry reports `revokedSinceCommit`, and the revoked key authorises nothing new (A21.3) |
| 6 | witness confirmation | model: only the in-memory simulated adapter, in-process (section A15) | — | — |
| 7 | publication completion (host) | host read-back finds the exact entry; evidence object matches; row becomes `published` | no effect: later runs only check inclusion | no effect |

All rows **[L1]** except boundary 6 (**[L2]**) and the production behaviour of each boundary on real components (**[L4]**).

### A12.3 When an older trust-roots version remains acceptable (after commit, before append)

The backend accepts a checkpoint signed under version N while it is at a later version **only if all** of these hold:
1. version N is in the backend's **own** approved chain (never supplied by the request);
2. the checkpoint is **v3** and names a backend challenge issued for this register's exact count and head under
   version N (`historical_roots_need_register_challenge` otherwise);
3. that challenge is still **open**: not consumed by another entry, cancelled, superseded or expired;
4. **no emergency rotation** lies between N and the current version (`checkpoint_trust_roots_revoked` otherwise, even
   if neither signer was revoked: F2-15b);
5. **neither signer is revoked** anywhere in the chain (`checkpoint_signer_revoked`, F2-15).

The challenge record, written by the backend before the rotation, is what shows the approval predates the rotation. The
signer's `checkpoint-time` never does (F2-3). Historical acceptance **never overrides** an emergency revocation. **[L1]**
F2-9 to F2-13, F2-15, F2-15b.

**Operator caution (O13).** Issuing **any** new challenge for the register marks every open challenge superseded, and
after a rotation the old challenge no longer counts as open for the `challenge_open` refusal, so no `supersede` flag is
needed. A `db:register-challenge` issue made while a v3 publication is pending under an older version therefore ends
historical acceptance for that publication; only reapproval remains. The model behaves this way; whether to keep it is
part of C2-P3.

The host's pre-commit check stays strict (current version only, boundary 3): nothing is committed at that point, so
re-signing is the bounded path and no historical rule is needed on the host.

### A12.4 When reapproval is required, and how it works

Reapproval is required when A12.3 does not hold: a legacy v2 checkpoint (F2-2), an expired, cancelled or superseded
challenge (F2-13), or any emergency rotation (F2-15, F2-15b).

1. `db:register-challenge` issues a fresh backend challenge under the **current** version (F2-4).
2. Two persons holding **current, non-revoked** keys sign a reapproval record, header
   `VoxCase activation reapproval v1`, fields: `deployment`, `register`, `entry-number`, `entry-sha256`,
   `checkpoint-sha256`, `statement-sha256`, `authorises-reference`, `trust-roots-version`, `trust-roots-sha256`,
   `register-challenge`, `reapproval-time`, `reason` (at least 40 characters).
3. `db:publish-activation --reapproval … --reapproval-signatures … --trust-roots …` (and the chain arguments). The host
   checks the reapproval names the pending publication (`reapproval_does_not_match_publication`, F2-5); the backend
   checks it again independently (`reapproval_mismatch`, F2-5b; `reapproval_signature_invalid`, F2-18).
4. The entry and the original checkpoint are unchanged (the publication row is immutable). The original signatures
   must still verify under their own version, for integrity only; authority comes from the two current reapproval
   signatures and the fresh challenge. Revocation and the historical window are not relied on for the original
   checkpoint. The checkpoint's age is not judged once re-approved (F2-14).
5. The evidence object stores the original checkpoint, its signatures and the reapproval with its signatures (F2-6);
   the original challenge is marked `superseded` by the re-approved entry (F2-20).

A revoked key cannot reapprove: it is not in the current roots (F2-17, F2-18). **[L1]**

### A12.5 Retries after an append (lost reply) — R-1

Revision 12 recorded gap R-1 from code reading: in the Focused-10 model a retry of an append that had already been made
was answered `already_present` only after the **current** checkpoint, revocation and challenge rules, so a committed entry
could be refused after a later rotation. Focused-11 reproduced this and corrected the model:

- **Reproduced (Focused-10 source):** a legacy v2 checkpoint followed by an ordinary rotation was refused
  `register_checkpoint_rejected`; any checkpoint followed by an emergency rotation was refused
  `register_checkpoint_signer_revoked` or `register_checkpoint_trust_roots_revoked`; an interrupted append whose
  register rename had happened was quarantined by restart recovery; and a valid reapproval was refused `challenge_stale`,
  because its fresh challenge is bound to the count that already includes the entry.
- **Corrected (Focused-11 model):** the exact retry of a committed entry is recognised first and answered from the
  backend's durable evidence under the trust roots recorded at receipt; restart recovery rolls an interrupted append
  forward under those same roots. Neither path writes anything or grants new authority.

Section A21 gives the reproduction steps, root cause, commit boundaries, recovery state machine, retry security and
witness analysis. **[L1]** in the model (focused11); **[L4]** on the real backend (RB-27); semantics pending C2-P2 and
C2-P4.

### A12.6 How host and backend agree

| Item | Authority | Host | Backend |
|---|---|---|---|
| Captured trust-roots version and digest | signed in the checkpoint | must equal the anchor's current version before commit | must equal the version's roots in its own chain |
| Root digest per version | the chain from the genesis | verifies the chain from the protected anchor | verifies its own provisioned chain |
| Key validity | the version's roots | current version only (pre-commit, reapproval) | that version's roots; current version for reapproval |
| Rotation kind | signed rotation records | verifies records and the revoked-key rule | refuses historical acceptance across an emergency |
| Revocation status | union of `revoked-keys` | refuses revoked keys in any later roots | refuses revoked signers |
| Challenge state | backend | does not see it except through `db:register-challenge status` | issues, expires, cancels, supersedes, consumes |
| Publishability | both | entry, checkpoint and backup binding unchanged; read-back and evidence check | verification, challenge, register state |

## A13. Backend-issued publication challenges and time

### A13.1 The challenge (primary state-based replay protection)

| Property | Design | Label |
|---|---|---|
| Issuer | the register backend, on `challenge` with action `issue` (publisher identity); via `db:register-challenge` | **[L1]** |
| Binding | deployment, register id, entry count, chain head, trust-roots version and digest; 32 random bytes | **[L1]** |
| One open per register | a second issue while one is open (for the same count, head and version) is refused `challenge_open` unless `supersede` (F2-23, F2-24); any issue marks all open challenges superseded | **[L1]** |
| Cancel | `cancel` closes an open challenge (F2-25) | **[L1]** |
| Stale | the register moved after issue: `challenge_stale` (F2-33, F2-34) | **[L1]** |
| Other register | `challenge_unknown` (F2-32) | **[L1]** |
| Consumption | consumed with the append, after the high-water mark and before the intent is removed; restart recovery completes it from the intent (F2-29, F2-30) | **[L1]** |
| Retry | idempotent only if consumed by the same entry (F2-12, F2-31) | **[L1]** |
| Policy | `checkpoint-challenge: required` refuses a fresh append without one (F2-22) | **[L1]** |
| Store | a JSON file in the backend's state directory, fsynced, same administrative boundary as the register | **[L1]** model; **[L4]** a real backend's challenge store and its crash behaviour |

The challenge replaces any need for a trusted clock to decide **order** or **replay**: it is state-based. It is the
primary freshness control.

### A13.2 Expiry depends on the backend clock

Each challenge expires 24 hours after issue **as measured by the backend's clock**. That clock is not a trusted time
source:
- a backend clock that runs slow, or is set back, keeps an open challenge acceptable for longer than 24 real hours. The
  backend's `backend_clock_rollback` check compares the clock only with the **last append receipt** (5 minutes of
  allowance); it does not detect a clock set back after the challenge was issued but not before the last append;
- a backend clock that runs fast expires challenges early.

Expiry is therefore a coarse administrative bound, not evidence of when anything was signed, and it does not by itself
establish trustworthy signing time. **[L1]** expiry behaviour (F2-13); **[L4]** clock source and monitoring.

> Correction. The Focused-10 report and a comment in the model backend say clock-based expiry "can only refuse, never
> authorise", which is not accurate: a wrong clock can keep a challenge acceptable beyond its intended window. This record
> uses the corrected wording. The model comment is a code comment and is left unchanged by this documentation-only PR
> (finding O5, section A20).

### A13.3 Distinct times

| Time | Source | Signed? | Used for | Label |
|---|---|---|---|---|
| Statement `issued-at` | approvers (statement text) | in the statement digest, which the checkpoint signs | host refuses future, older than 7 days, or before the lineage head | **[L1]** host clock |
| Checkpoint `checkpoint-time` | signers' assertion | yes | host and backend refuse future (5 min skew), older than 24 h, earlier than the request; backend refuses not later than the last accepted checkpoint | **[L1]**; signer-asserted, never proof of order |
| Host request time (`activation_requests.requested_at`) | host clock | no | 24 h validity of the host challenge | **[L1]** |
| Backup `registered_at` / `completed_at` | host clock | no (receipt unsigned) | ordering checks in triggers; metadata | **[L1]** |
| Backend challenge `issuedAt` / `expiresAt` | backend clock | no | 24 h expiry (A13.2) | **[L1]** |
| Backend receipt `backendReceivedAt` / high-water `lastRx` | backend clock | no | clock-rollback check; evidence metadata | **[L1]** |
| Reapproval `reapproval-time` | signers' assertion | yes | refused only if in the future | **[L1]** |
| Rotation `effective-at` | signers' assertion | yes | not used | **[L1]** |
| External timestamp | — | — | none exists in the model | **[L3]** |

**The model has no trusted timestamp authority.** No unsigned time authorises publication; signed times are assertions
by the signers. Whether production needs a trusted time source (for example an RFC 3161 timestamp on evidence objects)
is open decision C2-T1. **[L5]**
## A14. Evidence retention (approval evidence archive)

### A14.1 What the model keeps

Before the register is written, the model backend writes one immutable evidence object per register position, JSON
with `format: "VoxCase register evidence v1"`:

| Field | Content |
|---|---|
| `deployment`, `register`, `position` | identity of the entry |
| `entry`, `entrySha256` | the final register entry and its digest |
| `checkpoint`, `checkpointSha256`, `checkpointFormat` | canonical checkpoint bytes (base64), digest, v2 or v3 |
| `checkpointSignatures` | both signature lines |
| `trustRootsVersion`, `trustRootsSha256` | the version and digest the checkpoint names |
| `signers` | key id and person-id of each signer |
| `registerChallenge` | the challenge value named by the checkpoint (or null) |
| `historicalRoots` | whether historical acceptance (A12.3) was used |
| `reapproval`, `reapprovalSignatures`, `reapprovalSigners`, `reapprovalTrustRootsVersion` | reapproval, if any |
| `verification` | `verified`, the backend's current trust-roots version and digest, policy version and digest |
| `backendReceivedAt` | backend clock (A13.3) |

The entry names only the checkpoint digest; the object names the entry by position and digest (no cycle). The object
survives deletion of the intent journal, a backend restart, and a host database restore (F5-1 to F5-5). Before writing
`published` the host fetches it and refuses `register_evidence_mismatch` unless position, entry digest, deployment,
checkpoint bytes, checkpoint digest and signature lines equal its pending row (F5-6, F5-7). **[L1]**

### A14.2 What it is not

The evidence object is written by the register backend into a directory **on the same host, filesystem and account**
as the register. Whoever administers that host can alter or delete it together with the register. F5-6 shows only that
the **host** notices an altered object; nothing detects a coordinated rewrite of register and evidence. **The local
evidence object is not an independent archive.** Evidence fsync is also not observable in the model (mutation G25,
section C4).

### A14.3 Required production archive **[L4]**

An approval evidence archive outside the register backend's administrative boundary, retained for the period set by
D-3 / C2-O3, holding for each publication:

| Required item | In the model evidence object? |
|---|---|
| canonical checkpoint bytes | yes |
| both checkpoint signature lines | yes |
| signer key ids and person-ids | yes |
| the **historical trust-root set** in force for the checkpoint (full roots text, not only version and digest) | **no** — version and digest only |
| the **signed rotation chain** from genesis to the version used (and to the current version) | **no** |
| the **challenge record** (issue time, binding, status, consuming entry), not only the value | **no** — value only; the record is in the backend's challenge store |
| reapproval and its signatures, if any | yes |
| the final register entry and its digest | yes |
| verification result | yes (backend's own statement) |
| the **publication receipt**: the host's read-back result and the time the host recorded `published` | **no** — the host records `published_at` and the entry digest in its own database only, and does not record the evidence digest (finding O7, section A20) |

## A15. High-water state and the independent witness

### A15.1 Local high-water mark

The backend keeps `<id>.hwm` (count, head, last checkpoint time, last receipt time), fsynced with every append. On every
request `stateCheck` refuses a register shorter than the mark or one whose head at the mark's count differs
(`register_rollback`) and a missing mark (`high_water_unavailable`, F4-1). **[L1]**

**Limit.** The mark is on the same host, filesystem and account as the register. It detects accidental truncation and a
partial restore. **It does not prevent or detect a coordinated rollback** of register and mark together: F3-5 shows such
a rollback is accepted and the entry appended again when no witness is configured.

### A15.2 Simulated witness: exact model sequence

The witness interface exists only as an optional in-process argument (`ctx.witness`) to the backend's
`compareAndAppend` function. **The mutual-TLS backend process does not pass a witness**: only direct, in-process calls in
the focused10 F3 tests use it. The adapter, `witness-sim.mjs`, is an **in-memory object in the test process** (same
user, machine and administrator), never backed by a file. It is **SIMULATED: not durable and not independent**. **[L2]**

Witness state per deployment and register: count, head, trust-roots version and digest, policy version and digest,
checkpoint sequence and digest. Operations: `read`, and `compareAndSet(expected {count, head}, next)` which succeeds only
if `expected` is current, `next.count = count + 1`, and no configuration version decreases.

Exact order in `compareAndAppend` (model, with `ctx.witness` present):

1. Health check (an unhealthy process answers 503 `backend_unhealthy`), configuration, register and high-water load
   (`stateCheck`), and entry parse.
2. **`witnessCheck`**: the witness must be readable and hold this register's state, and its count and head must equal the
   local high-water mark. Witness ahead → `witness_state_mismatch` (detail `witness_ahead_local_rollback`, F3-4); behind →
   `witness_state_mismatch` (detail `witness_behind`, F3-7); different head, a newer configuration version (F3-2) or a substituted configuration also →
   `witness_state_mismatch`; unreadable or empty → `witness_unavailable` (F3-1). All are 503, before anything is written.
3. Focused-11: if the request's entry is the line already committed at its position, the retry is answered from
   durable evidence (`retryFromEvidence`, section A21.5) and nothing below runs. Otherwise: reapproval, checkpoint,
   challenge, conflict, position, head, reference, genesis and time checks; `append_attempt` audit.
4. Durable local writes: intent → evidence object → register temporary file and fsync → rename → directory fsync →
   high-water mark → challenge consumed → intent removed.
5. **`witnessAdvance`**: `compareAndSet(previous count and head → new state)`; the acknowledgement must report the new
   count and head.
6. Only then the reply `appended`.

**Failure behaviour as implemented:**
- **Witness unreachable before the write** (step 2): refused, nothing written (F3-1).
- **Local append durable, witness acknowledgement fails** (step 5): reply 503 `witness_unavailable`; the process becomes
  unhealthy (every later request 503 until restart); the entry is in the local register but was never acknowledged as
  `appended` (F3-6). Restart recovery (`recoverAll`) does **not** consult the witness: the intent was already removed,
  so it reports `ok`. After restart every request is refused `witness_state_mismatch` (detail `witness_behind`) at step 2.
- **Recovery:** `reconcileWitness` pushes the next state only when local count = witness count + 1, the local register's
  head at the witness's count equals the witness's head, and the evidence object for the new position exists (F3-8);
  any other divergence is refused for the custodians (F3-9). `reconcileWitness` is an exported function called by the
  test; **no command, endpoint or startup step invokes it**.
- **Retry after reconciliation:** answered `already_present` by the idempotent path (F3-8).
- **Witness advanced but the local operation failed:** cannot arise from step 5 in the model as ordered (the witness is
  advanced only after the local writes completed). If the witness applied the update but the acknowledgement was lost
  or malformed, the model treats it as a failure (step 5 above); after restart witness and local state are equal and
  appends continue. If local state is later lost (for example power loss after acknowledgement), the witness is ahead
  and every append is refused `witness_state_mismatch` until custodians act. No test covers either case.

### A15.3 What the simulation does not establish

The simulated witness shows only the backend's call order and refusal codes against an object that behaves as
specified. It does **not** establish production crash consistency, durability, independence, authenticated updates
(the HMAC in the adapter is a stand-in), or behaviour across processes. The local high-water mark does not prevent
coordinated rollback.

### A15.4 Open protocol decision (C2-P1)

The exact production ordering is **not decided**. Decision C2-P1 must settle, with tests against the real witness:
1. where the witness compare-and-set sits in the append lifecycle (before the local write, after it as in the model,
   or as a two-phase prepare/commit);
2. what happens when the local append succeeds and the witness acknowledgement fails (including who runs
   reconciliation, when, and whether the backend stays unavailable meanwhile);
3. what happens when the witness advances and the local operation fails or is lost;
4. restart and retry behaviour, including the interaction with `already_present` and with the challenge already consumed;
5. recovery without accepting a stale head (neither a stale local state nor a stale witness);
6. a demonstration that no client is ever acknowledged before witness confirmation, on the real network path (the
   model shows this only in-process).

## A16. Custodian recovery and B-1

| Item | Design | Label |
|---|---|---|
| Custodian reset record | fields: deployment, register id, old and new count and head, reason, external incident reference, two custodian signatures by verified person-ids, witness sequence; audit entry on both backend and witness | **[L3]** specified, not built |
| Test helpers | `seedHighWater` and the witness's `simulatedGenesis` are single-person model setters, **not** production procedures | **[L1]** (test-only) |
| Register restore | a register that lags its high-water mark is refused until custodians act (section 8.4); production procedure needs the witness and the reset record | **[L4]** |
| B-1 | the source-unavailable reconciliation path (section 5) is a proposal awaiting approval by the named organisational owner; the authorisation statement's signatures are not verifiable by the software (B-1 limitation, section 8.2) | **[L5]** B-1 approval; **[L4]** before PR 7 |

## A17. Audit logging, credentials, host security and durability

| Control | Design | Label |
|---|---|---|
| Backend audit log | append-only JSONL, one line per request (and per refusal outside the handler, F7); an audit write failure refuses the request (`audit_unavailable`) or, after a write, makes the process unhealthy; recovery whose audit fails refuses to start | **[L1]**; **[L4]** RB-22, RB-23 (integrity: the log is on the same host and is not tamper-evident) |
| Host credentials | the register client key, certificate and CA are read from protected files (no-follow open, regular file, owner, mode, single link, protected ancestors); the key must be readable by its owner and at most the configured publisher group (never others); the directory is at most 0750 | **[L1]** with the test account as owner; **[L4]** RB-24 |
| Backend TLS key | the model backend reads `server-key.pem` from a directory given on its command line, with no ownership or mode check | **[L4]** TLS key permissions on the backend |
| Anchor and trust roots on the host | protected files as above; overrides refused | **[L1]**; **[L4]** root ownership |
| Check-then-use | protected files are read through a single open descriptor; the containing directories are checked by path. A window between the ancestor check and the open is not excluded | **[L4]** TOCTOU review |
| Durability (backend) | temporary file + fsync + rename + directory fsync for register, high-water mark, intent, evidence and challenge store; fail-stop on any failure | **[L1]** call order; the model cannot observe fsync (G25); **[L4]** RB-3 power-loss tests |
| Durability (host) | SQLite transactions; receipt staged and fsynced before COMMIT | **[L1]**; **[L4]** power loss |
| Release build digest | the checkpoint signs `release-build-sha256`; how operators compute and compare it is not defined in the model | **[L4]** build digest procedure |

**Model fsync tests do not prove power-loss durability.** They show the calls are made in the stated order and that a
failing call stops the process; they cannot show that data reaches stable storage.

## A18. Person identity in approvals

| Control | Design | Label |
|---|---|---|
| Person-id | `<source>:<id>` in each trust-roots key line and each statement approver line (`<name> \| <role> \| <person-id>`) | **[L1]** |
| Matching | the statement's two approvers must be the checkpoint's two signers **by person-id**; display names are not compared (F6-1 accepted with different spellings; F6-2 refused when a person-id differs) | **[L1]** |
| Independence | two signatures need two different person-ids as well as two keys | **[L1]** |
| Limit | the model has no identity source. It checks format and distinctness only; two person-ids that no source has verified are accepted (F6-3). **Test person-ids do not prove distinct humans** | **[L4]** verified enrolment from the source of record; **[L5]** which source is authoritative |

## A19. Production verification required before PR 7

The register service, witness, evidence archive, PKI, storage provider and identity source do not exist yet. Section C3
lists every production gate with its required evidence; the RB-1 to RB-24 table (section 8.4) is reproduced there
unchanged. Model tests (section C4) are **not** evidence for any RB gate (section C5).

## A20. Findings recorded while consolidating

These were found by reading the Focused-10 sources while writing revision 12. None were executed or fixed then. In
Focused-11, R-1 was reproduced and corrected in the isolated model (section A21); the others are unchanged. This PR is
documentation only.

| ID | Finding | Effect | Disposition |
|---|---|---|---|
| O1 | Record header says "revision 11 (focused-8)"; line 6 says the open decisions are in "section 10" | stale text | Part B note; §10 replaced by C2 |
| O2 | §8.1 shows trust roots v1 with `approver: id \| name \| role \| key`; the code reads trust roots v2 with a `version:` line and `approver: id \| person \| name \| role \| key` | stale text | Part B note; A9 is authoritative |
| O3 | §8.1 shows checkpoint v1; the code accepts v2 (17 fields) and v3 (v2 + `register-challenge`) | stale text | Part B note; A10 is authoritative |
| O4 | §8.1 says the statement approver field is "name and role"; the code matches `<name> \| <role> \| <person-id>` by person-id | stale text | Part B note; A18 is authoritative |
| O5 | §8.6 and a model backend comment say challenge expiry "can only refuse"; a slow or set-back backend clock can extend acceptance | inaccurate claim | corrected in A13.2 and a Part B note; the code comment is unchanged (code is out of scope) |
| O6 | §8.5 says the activation suite has 376 checks; the Focused-10 run counts 378 | stale count | Part B note; C4 is authoritative |
| O7 | the host verifies the evidence object but does not record its digest; `published` stores only `published_at` and the entry digest | evidence gap | production archive requirement (A14.3) |
| O8 | the record's append order (§8.4, §8.6) omits the witness step | incomplete text | A15.2 is authoritative |
| O9 | the mutual-TLS backend never passes a witness; only in-process tests do | scope of evidence | A15.2 |
| O10 | `reconcileWitness` has no command, endpoint or startup caller | missing procedure | C2-P1 |
| R-1 | a lost reply after a successful append was unrecoverable after an emergency rotation, or after an ordinary rotation with a v2 checkpoint (A12.5) | stranded activation (reproduced in Focused-11) | corrected in the model (A21); C2-P2, C2-P4 and G-13 remain open |
| O11 | password length and normalisation, TOTP seed encryption and key custody, and session durations are not fixed in the sources | unspecified | C2-A1 to C2-A3 |
| O13 | issuing a new backend challenge while a v3 publication is pending under an older trust-roots version supersedes its challenge and ends historical acceptance (A12.3) | operator can force reapproval unintentionally | C2-P3 |
| O12 | the p10-2 assumptions against `r6/m3.sql` were not re-checked in Focused-10; Focused-9 checks E1–E10 were not rerun | evidence not refreshed | C4 |

## A21. Lost publication response (R-1): commit boundaries, recovery and retry (Focused-11)

Everything in this section is **[L1] model-tested** in the isolated Focused-11 model (suite `focused11`, plus the
unchanged Focused-10 suites), except where it says **[L2]** (the in-process simulated witness) or names a production
gate (**[L4]**) or a decision (**[L5]**). The model is not VoxCase code, its backend is a scratch single-writer service
on one host, and no result below is production evidence. The recovery semantics in A21.3 and A21.4 are a **proposal**
for review (C2-P2, C2-P4); they are not approved.

### A21.1 Reproduction

Each case below is an independent fixture (its own workspace, database, backend process and port).

1. **Fixture.** A database restored from a genuine `db:backup` artefact (`db:restore-complete`), its own model backend
   (policy: checkpoint challenge required), a backend challenge issued under trust-roots version 1, a v3 checkpoint
   naming it, signed by `kemi-ade-2026` and `tunde-bello-2026`; the activation is committed while the backend is down,
   so the publication row is `pending`. Legacy variant: a v2 checkpoint without a challenge and a policy that does not
   require one.
2. **The append is made and the response is lost**, in one of these ways:
   - `lost`: the backend completes the append and answers `appended`; the answer never reaches the host (the request
     is sent outside the host command and its answer discarded);
   - `host_crash`: the host receives `appended` and stops before its local completion (injected `host_crashed_injected`
     at the host's `after_register_append` hook);
   - the backend process is killed at a durable boundary (`REGSVC_EXIT_AT` = `before_rename`, `after_rename`,
     `after_hwm`, `after_challenge`);
   - an injected storage error (`REGSVC_FAIL_AT` = `evidence_rename`, `register_rename`, `hwm_rename`,
     `challenge_rename`): the backend stays up, fail-stops (every later request `backend_unhealthy`) and answers 503.
3. **While the backend is down:** no change; an **ordinary** rotation v1 → v2; or an **emergency** rotation v1 → v2
   revoking a signer (`tunde-bello-2026`) or a non-signer (`ngozi-eze-2026`).
4. **Restart the backend** (restart recovery runs before anything is served) and **restart the host** (a fresh
   `db:publish-activation` invocation that reopens the database; the command keeps no state between invocations).
5. **Retry the exact publication** (the immutable row: same entry, checkpoint and signatures), then retry once more.

Scenario names in the tests: A = ordinary rotation after commit; B = emergency revocation after commit; C = rotation or
revocation **before** the append; D = each durable boundary with no change, an ordinary or an emergency rotation.

### A21.2 Results and root cause

The same `focused11` suite was run against an unmodified copy of the Focused-10 source (before) and against the
corrected Focused-11 source (after).

| Case (focused11 fixture) | Before (Focused-10 source) | After (Focused-11 model) |
|---|---|---|
| A, v3 checkpoint, `lost` or `host_crash`, ordinary rotation (`A[lost+ordinary]`, `A-hostcrash[host_crash+ordinary]`) | published, `appended=false` (already worked: the challenge was consumed by the entry) | published, `appended=false`, one entry |
| A, legacy v2 checkpoint, ordinary rotation (`A-legacy[lost+ordinary]`) | refused `register_checkpoint_rejected` (historical roots need a challenge): an **ordinary rotation stranded a committed activation** | published, `appended=false` |
| B, emergency revocation of a signer (`B-signer[lost+emergency_signer]`, `B-legacy[lost+emergency_signer]`) | refused `register_checkpoint_signer_revoked` | published, `appended=false`, `revokedSinceCommit=true` |
| B, emergency revocation of a non-signer (`B-other[lost+emergency_other]`) | refused `register_checkpoint_trust_roots_revoked` | published, `appended=false`, `revokedSinceCommit=true` |
| B, a valid reapproval by two non-revoked v2 keys with a fresh challenge (B-R1) | refused `challenge_stale` | refused `evidence_mismatch`: not needed and not accepted; the plain retry succeeds |
| D, register renamed, high-water mark not written, emergency (`D[after_rename+emergency_signer]`, `D-other[after_rename+emergency_other]`, `D-io[fail:hwm_rename+emergency_signer]`) | restart recovery **quarantined** the register (`recovery_checkpoint_checkpoint_signer_revoked` / `…_trust_roots_revoked`); every retry 503 | recovery `rolled_forward` under the receipt-time roots, audited with `revokedSinceReceipt`; retry published |
| D, legacy v2, register renamed, ordinary rotation (`D-legacy[after_rename+ordinary]`) | quarantined (`recovery_checkpoint_checkpoint_trust_roots_mismatch`) | `rolled_forward`; retry published |
| D, high-water mark written, challenge or intent step not finished, emergency (`D[after_hwm+emergency_signer]`, `D[after_challenge+emergency_signer]`, `D-legacy[after_hwm+emergency_signer]`, `D-io[fail:challenge_rename+emergency_signer]`) | recovery `completed`, then the retry refused `register_checkpoint_signer_revoked` | recovery `completed`; retry published |
| D, register never updated (`D[before_rename*]`, `D-io[fail:evidence_rename*]`, `D-io[fail:register_rename*]`) | recovery discards the intent; the retry is a new append: published with no change or after an ordinary rotation; refused after an emergency rotation | unchanged (correct: nothing was committed) |
| every case, before the retry | host row `pending` | host row `pending` (no false `published`) |

Totals for the suite: 186 of 268 checks passed against the Focused-10 source, 268 of 268 against the Focused-11 model.
Some of the 82 failures before are checks of fields that Focused-11 added (for example `witnessConfirmed`), not R-1
behaviour; the R-1 outcomes are the rows above.

**Root cause (model source, `regservice.mjs` and `prod.mjs`).**
1. `compareAndAppend` ran the **current-authority** checks — `verifyReapprovalReq`, then `verifyCheckpoint` (revoked
   signers, the historical-roots challenge rule, the emergency-rotation rule), then `challengeRefusal` — **before** it
   recognised a retry (`isRetry`, then `already_present`). A committed entry's retry was therefore judged as a new
   authorisation under trust roots installed after the commit.
2. `recoverAll`, for a register exactly one entry ahead of its high-water mark with a matching intent, re-verified the
   intent under the **current** configuration and quarantined the register when a later rotation refused it, although
   the entry was already in the register and had been verified at receipt.
3. A reapproval for a committed entry needs a fresh challenge, which is bound to the register's current count; that
   count already includes the entry, so `challengeRefusal` answered `challenge_stale`. No other path existed.
4. On the host, `publishActivation` correctly never marked the row `published` without a read-back and an evidence
   check, so the failure mode was a permanently pending publication, never a false `published`.

### A21.3 Revocation effective point; ordinary and emergency semantics

**Revocation effective point (model definition).** An emergency rotation to version V takes effect at the backend when
the backend first loads a verified chain that contains V. The backend's append is one serialised critical section and
every request first runs the high-water state check (which durably records a new trust-roots version), so every intent
that was durably written was verified under exactly one loaded version, recorded in the intent as
`verifiedTrustRootsVersion` and its digest. The rotation record's `effective-at` field is signer-asserted and is not
used: the model has no trusted clock (A13).

| | Pending approval (the register does **not** hold the entry) | Committed entry (the register holds the entry; A21.4) |
|---|---|---|
| Ordinary rotation | historical acceptance only with an open v3 challenge issued under the older version (A12.3; C-1, C-2); otherwise reapproval (C-3 to C-5) | the retry is answered from durable evidence under the receipt-time roots (`A[lost+ordinary]`, `A-legacy[lost+ordinary]`) |
| Emergency rotation | refused; an open challenge issued before it reports `revoked` (B-P1, B-P2, C-6, C-7); reapproval by current non-revoked keys with a fresh challenge (C-8, C-9) | the entry stays committed; the retry is answered from evidence and reports `revokedSinceCommit=true`, also in the audit detail `retry_from_evidence_revoked_since_commit` (`B-signer[lost+emergency_signer]` and others) |
| What the revoked key can still do | nothing | nothing new: a new append signed with it is refused `checkpoint_signer_revoked` (B-N1); a reapproval naming it is refused (B-N2, C-8); a retry consumes and needs no challenge (B-N3) |

Whether an entry committed under a key that is later revoked needs a custodian review, a register annotation or any
other action is **not decided** (C2-P4). The model only reports it.

### A21.4 Commit condition and the four states kept distinct

| State | Condition (model) | Recorded by | Authoritative evidence |
|---|---|---|---|
| **Register committed** | the register file containing the exact entry has been durably renamed into place, after the intent (with its receipt-time verification) was durably written | backend | the register file plus the intent, or once complete the register, the high-water mark and the evidence object |
| Register complete (the backend may answer `appended`) | in addition: directory fsync, high-water mark, challenge consumed, intent removed | backend | register, high-water mark, evidence object, challenge record |
| **Witness confirmed** | the witness acknowledged the new count and head | the witness | the witness's state. Networked backend: **never** (no witness, A21.6) |
| **Host database marked published** | the host re-read the register and found the exact entry at its position, and the evidence object matches the row's checkpoint and signatures | host | `activation_publication.status = 'published'` with the entry digest |
| **Response delivered** | the publication command's result reached the operator | the operator | the command output only; nothing durable |

Before the register is committed the publication is a **pending approval** and the current rules apply. The host's
result now keeps the states apart: `registerCommitted: true` and `witnessConfirmed: false` in every published result,
and `revokedSinceCommit` when the backend answered from evidence. No check marks a publication complete before its
condition holds: every case checks that the host row is still `pending` after the loss and after the backend restart
(checks -1 and -3 of each fixture).

### A21.5 Recovery state machine (exact, as corrected)

At restart, `recoverAll` runs before anything is served. Then the host retries.

| Durable state at restart | Authoritative | Restart recovery | Retry outcome | Tests |
|---|---|---|---|---|
| intent, possibly the staged evidence object, register **not** renamed (`before_rename`, `fail:evidence_rename`, `fail:register_rename`) | register and high-water mark: no entry | temporary files removed; intent and staged evidence for position n+1 discarded; result `ok` | a **new** append under the current rules: published (no change, ordinary rotation) or refused (emergency) | `D[before_rename*]`, `D-io[fail:evidence_rename*]`, `D-io[fail:register_rename*]` |
| register renamed, high-water mark not written (`after_rename`, `fail:hwm_rename`) | register file plus matching intent | re-verified under `verifiedTrustRootsVersion` (signatures, bindings, the revocations known then); register fsync, evidence object if missing, high-water mark, challenge consumed, intent removed; result `rolled_forward`, audited with `revokedSinceReceipt` | answered from evidence | `D[after_rename*]`, `D-io[fail:hwm_rename*]`, `D-other[after_rename+emergency_other]`, `D-legacy[after_rename+ordinary]` |
| as above, but the intent records no receipt-time roots (written before Focused-11) | register file plus intent | the earlier rule: re-verified under the current roots; quarantined if refused | 503 until custodians act | D-L1 |
| as above, but the recorded roots digest is not the chain's | — | quarantined `recovery_receipt_roots_not_in_chain` | 503 | D-L2 |
| entry and high-water mark written, challenge not consumed or intent not removed (`after_hwm`, `after_challenge`, `fail:challenge_rename`) | register, high-water mark and intent | evidence object if missing, challenge consumed, intent removed; result `completed` | answered from evidence | `D[after_hwm*]`, `D[after_challenge*]`, `D-io[fail:challenge_rename*]` |
| append complete, response lost (`lost`, `host_crash`) | register, high-water mark, evidence object | nothing to do | answered from evidence | `A[…]`, `B-…[lost+…]`, `A-hostcrash[host_crash+ordinary]` |
| anything else (register behind the high-water mark, more than one entry ahead, intent not matching) | — | quarantined | 503 | Focused-10 recovery and activation suites |

**The retry path (`retryFromEvidence`).** In `compareAndAppend` it runs after the health, quarantine, configuration
and high-water state checks (`stateCheck`), the publisher's mutual-TLS identity and role (in the handler), the
deployment, the entry format and its chain value, and the witness check where a witness is configured; and only when
the request's entry equals the line already at its position. It then requires, in order:
1. the position is covered by the high-water mark (otherwise 503 `register_state_unverified`). This repeats a condition
   `stateCheck` already refuses with the same reason, so it cannot be reached through `compareAndAppend` (mutant H2, C4);
2. the evidence object for the position exists (`evidence_missing`) and is consistent with the register line: format,
   deployment, register id, position, entry and its digest, checkpoint digest equal to the entry's
   (`evidence_mismatch`, detail `evidence_inconsistent`);
3. the request carries exactly the committed checkpoint bytes and signature lines, and no reapproval other than the
   committed one (`evidence_mismatch`, details `retry_not_the_committed_request`,
   `retry_reapproval_not_the_committed_one`);
4. the trust-roots version recorded at receipt is in the backend's own chain with the recorded digest (`evidence_mismatch`,
   detail `receipt_roots_not_in_chain`);
5. the checkpoint (and a committed reapproval) re-verify under the chain **as of that version**: signatures against the
   checkpoint's own version, field bindings, and the revocation and emergency rules known then (detail
   `receipt_time_reverification`); the evidence's recorded checkpoint roots match (detail `evidence_roots`);
6. the challenge that authorised the append, if any, is recorded as consumed **by this entry** (otherwise the challenge
   refusal, detail `retry_challenge_not_consumed_by_entry`, E-12).

It then answers `already_present` with the evidence digest, the receipt-time version and `revokedSinceCommit`. It writes
nothing: no challenge is needed, used or consumed, and register, challenge record, evidence objects and high-water
count and head are byte-for-byte unchanged (check -5 of each committed case; E-13). A **different** entry at a taken
position is not a retry: it goes through every current check and is refused (E-7: `checkpoint_signer_revoked`).

### A21.6 Retry security and the witness

| A retry must not bypass | Where the model enforces it | Tests |
|---|---|---|
| publisher authentication and deployment authorisation | handler: mutual TLS, role, deployment; then `wrong_deployment` | E-1, E-2, E-3 |
| exact entry and checkpoint matching | exact-line gate; byte comparison with the evidence object | E-4, E-5, E-6, E-7, E-10, B-R1 |
| historical trust-root validation and signature verification | receipt-time view of the backend's own chain; signatures re-verified | E-11, E-15, E-16 |
| binding of the challenge to the original publication | consumed by this entry | E-12; check -7 of each v3 case |
| chain and high-water consistency | `stateCheck` before the retry path; chain value from `expectedHead` | E-8, E-14 |
| emergency revocation policy | the committed entry is not undone; nothing new is authorised | B-N1, B-N2, B-P1, B-P2, C-6 to C-9; check -9 |
| the evidence itself | the backend refuses missing or inconsistent evidence; the host compares it again | E-9, E-10, E-17 (backend); E-18, E-20 (host); E-19 (restored evidence accepted) |
| the witness, where one is configured | the witness check runs before the retry path | W-2, W-4 (in-process, simulated) |

**Witness.** The networked handler calls `compareAndAppend` without a witness (W-5 checks the source), so no networked
publication is ever witness-confirmed and the host's result always says `witnessConfirmed: false`. In the model order
the witness acknowledgement sits after the challenge is consumed and before `appended` (A15.2). Both failure directions,
shown only in-process with the simulated adapter **[L2]**:
- **register ahead of the witness** (local commit made, witness update failed): 503 `witness_unavailable`, process
  unhealthy, never `appended` (W-1); after the restart the exact retry is refused `witness_state_mismatch` (detail
  `witness_behind`, W-2) until
  `reconcileWitness` pushes exactly the next state, after which the retry is answered `already_present` (W-3).
  `reconcileWitness` still has no caller (O10);
- **witness ahead** (a local rollback, or a local commit lost after the witness advanced): refused
  `witness_state_mismatch` (`witness_ahead_local_rollback`, W-4); no automated recovery exists.

Recovery with a real witness is **not** shown and stays a production gate (C2-P1, RB-30, G-3). No local file was used to
stand in for a witness.

### A21.7 Limits and test counts

- One Linux host and one account; backend restarts are process restarts; no power loss; the host restart is a new
  command invocation, not a new machine. Intents and evidence objects sit inside the backend's administrative boundary:
  whoever can alter them can alter the register (A14.2, A15.3). The retry path relies on the backend's own evidence
  exactly as much as on its register.
- `revokedSinceCommit` is reported, not acted on (C2-P4).
- `focused11`: **268 checks** in **38 independent test cases** (fixtures): 29 boundary cases (A, B, D, D-io, D-legacy,
  D-other), and B-P, three C fixtures, D-L1, D-L2, E, E-18 to E-20, and W. The B-N and B-R1 checks reuse the
  `B-signer[lost+emergency_signer]` fixture. A check can contain several conditions; conditions were not counted.
# Part B — Carried-over design record (revision 11 and Focused-10 section 8.6)

This part reproduces sections 1 to 9 and 11 of the Focused-10 design record
(`audit10/src/pr1-design-record.md`, MD5 prefix `125295b2`) **verbatim**, except:

- the record's title and status block is replaced by this paragraph (finding O1: it said "revision 11 (focused-8)" and
  pointed to section 10);
- section 10 is replaced by a pointer to Part C;
- each correction is marked inline as a **Focused-10 note** (quoted block) or, where a sentence was wrong, as bracketed
  text naming the note. Four in-place edits were made: the clock-expiry sentence in 8.6 (O5), the B-1 row in 9.3, and two
  rows of section 11. One formatting fix: the two `"|"` literals in the register-content row of section 8.2 are escaped
  so the table renders (no wording change).

**Part A governs wherever this part differs.** Section references inside this part ("section 8.1") refer to this
part's own numbering; references of the form A*n* and C*n* refer to Parts A and C.

## 1. What changed in revision 11

| Finding | Resolution | Where |
|---|---|---|
| R11-1 source race and persistent fail-closed state | No lock is claimed. A 4-state machine applies: S0 sealed, S1 committed-unverified, S2 verified, S3 source_changed (terminal). T1 commits the unseal, the receipt and `restore_pending` atomically. T2 re-reads the source after COMMIT. Startup and every mutating command refuse in S0, S1 and S3; the 16 + 2 sealed backstops cover the pending state too. A change after the last recheck cannot be ordered against COMMIT, so it permanently ends that attempt. The receipt covers the snapshot only. Each window has a defined consequence, and exits 0–4 have defined operator responses. | §6, `restore_pending`, `restore_source_verifications` |
| R11-2 independent second approver | The statement (v2) designates approvers by username and the SHA-256 of a code only they hold. Designations are recorded only while sealed, only for administrators in the backup, and never for the recovery administrator, an organisational approver or an account sharing the recovery administrator's display name. While the hold exists, only the statement's code can enrol them. Approval needs a designation, no role change since the receipt, and an approver different from the proposer. The evidence and audit trail are tabulated. With no eligible designated approver, case creation stays disabled. | §5, `recovery_second_approvers`, `staff_setup_codes_designated_approver`, `case_number_floors_insert` |
| R11-3 PR 4 vs PR 7 | Schema introduction is split from activation. PR 4 ships migration 3 with accounts and sealing refused by the database until the PR 7 release runs `db:activate-recovery-path`. A per-release table covers backup, restore, sign-in, intake and case management. | §8, `recovery_path_activation` |
| R11-4 snapshot retention (D-3) | Access, encryption, key custody, permissions, minimum retention (database), maximum retention (policy plus a `db:status` report), disposal record and order, orphans, secure-deletion limits including `-wal` and host backups, and proof after disposal. | §7, `restore_snapshot_disposals` |
| R11-3 activation trust anchor and publication | The trust-roots pin and register service come only from a protected anchor file, never from the command line or environment; anchor rotation needs two approvers of the previous trust roots. The activation commits a durable `pending` publication row holding the exact register entry; `db:publish-activation` asks the register backend for one serialised compare-and-append (deployment, count, head, reference, exact entry), verifies the entry by its own read-back, then records completion; a losing publisher stays pending with a deterministic conflict. No atomicity with the external register is claimed. Focused-6: HTTPS only with mutual TLS; deployment-scoped publisher and reader identities; credential provisioning, rotation and revocation; the backend verifies the signed checkpoint and both signatures against its own trust roots, so knowing the head is not enough; durability point, lost reply, read-after-write and replica rules; RB-1 to RB-11 (focused-8: RB-1 to RB-24) are mandatory PR 7 acceptance tests against the real backend. | §8.3, §8.4 |
| R11-3 focused-8: backend trust, state and evidence | Approver independence is by verified person-id, not key id or display name; trust roots, checkpoints, signatures and anchors have one canonical byte form; the checkpoint binds the release build, the trust-roots version and digest, and the backup artefact. The backend verifies the full rotation chain from a genesis pin, keeps a durable high-water mark of trust-roots version, policy version, register count and head, and refuses any rollback or substitution; its policy and trust roots must be owned by a configured account and not writable by others. Certificates must match an exact client profile (single URI SAN, clientAuth EKU, not a CA, digitalSignature only). Checkpoint time is checked against the backend clock, and backend clock rollback is refused. Appends are journalled (intent → register → high-water mark); a storage or audit failure makes the backend unhealthy until restart recovery rolls the append forward or quarantines the register. Every decision is written to an append-only audit log, and unauthorised TLS peers get a 403 answer. The publisher key must be owned by root, with group access only for the publisher group, through a path that has no writable or symlinked ancestor; the publisher must not run as root. The activation request captures a completed backup and its artefact digest. Real-backend tests RB-12 to RB-24 added. | §8.5 |
| R11-5 consistency audit | Policy versus enforcement (§9.2), five distinctions (§11), and the R9 count, object counts and pins (§9.1), all checked against this SQL and the command contract. | §9, §11 |

Revision 10 changes (authorisation statement, case-number floor, snapshot, schema pair) remain in force. Where revision 11
changes them, this text supersedes revision 10.

> **Focused-10 note (O4/A18).** Row R11-3 says approver independence is by *verified* person-id. In the model, "verified" means the person-id in the statement equals the signer's person-id in the trust roots and the two differ. No identity source verifies that a person-id belongs to a distinct human (focused10 F6-3); that is a production gate (A18).

## 2. Migration 3 — complete executable SQL

Applied by `migrate()` inside `BEGIN IMMEDIATE … COMMIT`, after migration 2. It ends with `PRAGMA user_version = 3`.

```sql m3
CREATE TABLE staff_accounts (
  account_id       INTEGER NOT NULL PRIMARY KEY CHECK (account_id >= 1),
  username         TEXT    NOT NULL UNIQUE
                   CHECK (length(username) BETWEEN 3 AND 32 AND username NOT GLOB '*[^a-z0-9._-]*'),
  display_name     TEXT    NOT NULL CHECK (length(display_name) BETWEEN 1 AND 64),
  role             TEXT    NOT NULL CHECK (role IN ('viewer', 'officer', 'administrator')),
  status           TEXT    NOT NULL CHECK (status IN ('pending', 'active', 'disabled')),
  password_hash    TEXT    CHECK (password_hash IS NULL OR (length(password_hash) <= 200 AND password_hash GLOB '$argon2id$v=19$m=*')),
  totp_seed_enc    BLOB    CHECK (totp_seed_enc IS NULL OR length(totp_seed_enc) = 48),
  totp_last_step   INTEGER CHECK (totp_last_step IS NULL OR totp_last_step >= 0),
  credential_epoch INTEGER NOT NULL CHECK (credential_epoch >= 0),
  failed_count     INTEGER NOT NULL CHECK (failed_count BETWEEN 0 AND 100),
  next_attempt_at  TEXT    CHECK (next_attempt_at IS NULL OR next_attempt_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  created_at       TEXT    NOT NULL CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  CHECK (status <> 'active'  OR (password_hash IS NOT NULL AND totp_seed_enc IS NOT NULL AND totp_last_step IS NOT NULL)),
  CHECK (status <> 'pending' OR (password_hash IS NULL AND totp_seed_enc IS NULL AND totp_last_step IS NULL))
) STRICT, WITHOUT ROWID;

CREATE TRIGGER staff_accounts_id_sequence BEFORE INSERT ON staff_accounts
WHEN NEW.account_id IS NOT (SELECT coalesce(max(account_id), 0) + 1 FROM staff_accounts)
BEGIN SELECT RAISE(ABORT, 'staff_accounts: account_id out of sequence'); END;

CREATE TRIGGER staff_accounts_no_delete BEFORE DELETE ON staff_accounts
BEGIN SELECT RAISE(ABORT, 'staff_accounts: never deleted'); END;

CREATE TRIGGER staff_accounts_identity_fixed BEFORE UPDATE OF account_id, username, created_at ON staff_accounts
WHEN NEW.account_id IS NOT OLD.account_id OR NEW.username IS NOT OLD.username OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'staff_accounts: identity is immutable'); END;

CREATE TRIGGER staff_accounts_last_admin BEFORE UPDATE OF role, status ON staff_accounts
WHEN OLD.role = 'administrator' AND OLD.status = 'active'
 AND (NEW.role IS NOT 'administrator' OR NEW.status IS NOT 'active')
 AND NOT EXISTS (SELECT 1 FROM staff_accounts WHERE account_id <> OLD.account_id
                 AND role = 'administrator' AND status = 'active' AND failed_count < 100)
BEGIN SELECT RAISE(ABORT, 'staff_accounts: last usable administrator'); END;

CREATE TABLE staff_sessions (
  session_id          TEXT    NOT NULL PRIMARY KEY CHECK (length(session_id) = 22 AND session_id NOT GLOB '*[^A-Za-z0-9_-]*'),
  secret_hash         BLOB    NOT NULL CHECK (length(secret_hash) = 32),
  account_id          INTEGER NOT NULL REFERENCES staff_accounts (account_id),
  credential_epoch    INTEGER NOT NULL CHECK (credential_epoch >= 0),
  created_at          TEXT    NOT NULL CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  idle_expires_at     TEXT    NOT NULL CHECK (idle_expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  absolute_expires_at TEXT    NOT NULL CHECK (absolute_expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  reauthenticated_at  TEXT    NOT NULL CHECK (reauthenticated_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  CHECK (created_at < idle_expires_at AND idle_expires_at <= absolute_expires_at AND created_at <= reauthenticated_at)
) STRICT, WITHOUT ROWID;
CREATE INDEX staff_sessions_account ON staff_sessions (account_id);
CREATE INDEX staff_sessions_absolute ON staff_sessions (absolute_expires_at);

CREATE TRIGGER staff_sessions_account_usable BEFORE INSERT ON staff_sessions
WHEN NOT EXISTS (SELECT 1 FROM staff_accounts WHERE account_id = NEW.account_id AND status = 'active'
                 AND failed_count < 100 AND credential_epoch = NEW.credential_epoch)
BEGIN SELECT RAISE(ABORT, 'staff_sessions: account cannot sign in'); END;

CREATE TRIGGER staff_sessions_fixed BEFORE UPDATE OF session_id, secret_hash, account_id, credential_epoch, created_at, absolute_expires_at ON staff_sessions
BEGIN SELECT RAISE(ABORT, 'staff_sessions: only idle and reauthentication times change'); END;

CREATE TRIGGER staff_accounts_end_sessions AFTER UPDATE OF role, status, credential_epoch ON staff_accounts
WHEN NEW.role IS NOT OLD.role OR NEW.status IS NOT OLD.status OR NEW.credential_epoch IS NOT OLD.credential_epoch
BEGIN DELETE FROM staff_sessions WHERE account_id = NEW.account_id; END;

CREATE TABLE staff_setup_codes (
  account_id             INTEGER NOT NULL PRIMARY KEY REFERENCES staff_accounts (account_id),
  code_hash              BLOB    NOT NULL CHECK (length(code_hash) = 32),
  issued_at              TEXT    NOT NULL CHECK (issued_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  code_expires_at        TEXT    NOT NULL CHECK (code_expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  failed_count           INTEGER NOT NULL CHECK (failed_count BETWEEN 0 AND 10),
  pending_password_hash  TEXT    CHECK (pending_password_hash IS NULL OR (length(pending_password_hash) <= 200 AND pending_password_hash GLOB '$argon2id$v=19$m=*')),
  pending_totp_seed_enc  BLOB    CHECK (pending_totp_seed_enc IS NULL OR length(pending_totp_seed_enc) = 48),
  setup_token_hash       BLOB    CHECK (setup_token_hash IS NULL OR length(setup_token_hash) = 32),
  setup_token_expires_at TEXT    CHECK (setup_token_expires_at IS NULL OR setup_token_expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  CHECK (issued_at < code_expires_at),
  CHECK (setup_token_expires_at IS NULL OR setup_token_expires_at <= code_expires_at),
  CHECK ((pending_password_hash IS NULL) = (pending_totp_seed_enc IS NULL)
     AND (pending_totp_seed_enc IS NULL) = (setup_token_hash IS NULL)
     AND (setup_token_hash IS NULL) = (setup_token_expires_at IS NULL))
) STRICT, WITHOUT ROWID;

CREATE TABLE account_events (
  event_id           INTEGER NOT NULL PRIMARY KEY CHECK (event_id >= 1),
  account_id         INTEGER NOT NULL REFERENCES staff_accounts (account_id),
  kind               TEXT    NOT NULL CHECK (kind IN ('created', 'setup_code_issued', 'setup_completed', 'role_changed',
                       'display_name_changed', 'disabled', 'enabled', 'password_changed', 'signed_out_everywhere',
                       'sessions_ended_by_administrator', 'password_disabled_after_failures', 'sign_in_delay_cleared',
                       'recovered_offline', 'sessions_ended_offline', 'credentials_invalidated_offline',
                       'restore_review_confirmed')),
  old_value          TEXT    CHECK (old_value IS NULL OR length(old_value) BETWEEN 1 AND 64),
  new_value          TEXT    CHECK (new_value IS NULL OR length(new_value) BETWEEN 1 AND 64),
  actor_kind         TEXT    NOT NULL CHECK (actor_kind IN ('administrator_session', 'own_session', 'setup_code', 'offline_command', 'system')),
  actor_account_id   INTEGER REFERENCES staff_accounts (account_id),
  actor_username     TEXT,
  actor_display_name TEXT,
  actor_session_id   TEXT    CHECK (actor_session_id IS NULL OR length(actor_session_id) = 22),
  recorded_at        TEXT    NOT NULL CHECK (recorded_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  CHECK ((actor_kind IN ('administrator_session', 'own_session')) = (actor_account_id IS NOT NULL)),
  CHECK ((actor_account_id IS NULL) = (actor_username IS NULL)
     AND (actor_username IS NULL) = (actor_display_name IS NULL)
     AND (actor_display_name IS NULL) = (actor_session_id IS NULL)),
  CHECK ((kind = 'role_changed'
          AND old_value IS NOT NULL AND new_value IS NOT NULL
          AND old_value IN ('viewer', 'officer', 'administrator')
          AND new_value IN ('viewer', 'officer', 'administrator')
          AND old_value <> new_value)
      OR (kind = 'display_name_changed'
          AND old_value IS NOT NULL AND new_value IS NOT NULL
          AND old_value <> new_value)
      OR (kind = 'restore_review_confirmed'
          AND old_value IS NULL AND new_value IS NOT NULL
          AND new_value IN ('viewer', 'officer', 'administrator'))
      OR (kind NOT IN ('role_changed', 'display_name_changed', 'restore_review_confirmed')
          AND old_value IS NULL AND new_value IS NULL))
) STRICT, WITHOUT ROWID;

CREATE TRIGGER account_events_sequence BEFORE INSERT ON account_events
WHEN NEW.event_id IS NOT (SELECT coalesce(max(event_id), 0) + 1 FROM account_events)
BEGIN SELECT RAISE(ABORT, 'account_events: event_id out of sequence'); END;

CREATE TRIGGER account_events_actor_session BEFORE INSERT ON account_events
WHEN NEW.actor_kind IN ('administrator_session', 'own_session') AND NOT EXISTS (
  SELECT 1 FROM staff_sessions s JOIN staff_accounts a ON a.account_id = s.account_id
  WHERE s.session_id = NEW.actor_session_id AND s.account_id = NEW.actor_account_id
    AND a.status = 'active' AND s.credential_epoch = a.credential_epoch
    AND (NEW.actor_kind = 'own_session' OR a.role = 'administrator')
    AND (NEW.actor_kind = 'administrator_session' OR NEW.account_id = NEW.actor_account_id)
    AND a.username = NEW.actor_username AND a.display_name = NEW.actor_display_name
    AND NEW.recorded_at >= s.created_at AND NEW.recorded_at < s.idle_expires_at AND NEW.recorded_at < s.absolute_expires_at
    AND (NEW.actor_kind = 'own_session'
         OR (NEW.recorded_at >= s.reauthenticated_at
             AND NEW.recorded_at < strftime('%Y-%m-%dT%H:%M:%fZ', s.reauthenticated_at, '+300 seconds'))))
BEGIN SELECT RAISE(ABORT, 'account_events: no active session for this actor'); END;

CREATE TRIGGER account_events_no_update BEFORE UPDATE ON account_events
BEGIN SELECT RAISE(ABORT, 'account_events: append-only'); END;

CREATE TRIGGER account_events_no_delete BEFORE DELETE ON account_events
BEGIN SELECT RAISE(ABORT, 'account_events: append-only'); END;

CREATE TABLE auth_log (
  log_id     INTEGER NOT NULL PRIMARY KEY CHECK (log_id >= 1),
  at         TEXT    NOT NULL CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  kind       TEXT    NOT NULL CHECK (kind IN ('sign_in_succeeded', 'sign_in_failed', 'sign_in_delayed', 'signed_out',
                       'session_expired', 'setup_failed', 'reauthentication_failed', 'password_disabled')),
  account_id INTEGER REFERENCES staff_accounts (account_id),
  session_id TEXT    CHECK (session_id IS NULL OR length(session_id) = 22)
) STRICT;
CREATE INDEX auth_log_at ON auth_log (at);

CREATE TRIGGER auth_log_no_update BEFORE UPDATE ON auth_log
BEGIN SELECT RAISE(ABORT, 'auth_log: rows are never edited'); END;

-- ===== Revision 7/8/9/10 additions (part of migration 3) =====

-- TOTP high-water mark never decreases (except a reset to pending, which also clears the seed).
CREATE TRIGGER staff_accounts_totp_step_monotonic BEFORE UPDATE OF totp_last_step ON staff_accounts
WHEN NEW.status IS NOT 'pending'
 AND ((NEW.totp_last_step IS NULL AND OLD.totp_last_step IS NOT NULL) OR NEW.totp_last_step < OLD.totp_last_step)
BEGIN SELECT RAISE(ABORT, 'staff_accounts: totp_last_step may not decrease'); END;

-- Re-enrolment: an account whose credentials were replaced with unknowable values (offline recovery, or a restore
-- without its source). It stays in its status, locked at 100 failures, until a new password and TOTP seed are enrolled.
CREATE TABLE staff_reenrolment (
  account_id  INTEGER NOT NULL PRIMARY KEY REFERENCES staff_accounts (account_id),
  reason      TEXT    NOT NULL CHECK (reason IN ('offline_recovery', 'restore_without_source')),
  required_at TEXT    NOT NULL CHECK (required_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z')
) STRICT, WITHOUT ROWID;

CREATE TRIGGER staff_reenrolment_requires_lockout BEFORE INSERT ON staff_reenrolment
WHEN NOT EXISTS (SELECT 1 FROM staff_accounts WHERE account_id = NEW.account_id
                 AND status IN ('active', 'disabled') AND failed_count = 100)
BEGIN SELECT RAISE(ABORT, 'staff_reenrolment: account must be active or disabled and locked at 100'); END;

CREATE TRIGGER staff_reenrolment_no_update BEFORE UPDATE ON staff_reenrolment
BEGIN SELECT RAISE(ABORT, 'staff_reenrolment: rows are never edited'); END;

CREATE TRIGGER staff_accounts_reenrolment_locked BEFORE UPDATE OF failed_count ON staff_accounts
WHEN NEW.failed_count < 100 AND EXISTS (SELECT 1 FROM staff_reenrolment WHERE account_id = OLD.account_id)
BEGIN SELECT RAISE(ABORT, 'staff_accounts: re-enrolment required before the lockout can clear'); END;

-- Restore review (source-unavailable restores only): every restored account except the designated recovery
-- administrator. While a row exists the account cannot receive a setup code and cannot become active. The row is
-- removed only after an administrator records restore_review_confirmed for the account's current role.
CREATE TABLE staff_restore_review (
  account_id      INTEGER NOT NULL PRIMARY KEY REFERENCES staff_accounts (account_id),
  restored_role   TEXT    NOT NULL CHECK (restored_role IN ('viewer', 'officer', 'administrator')),
  restored_status TEXT    NOT NULL CHECK (restored_status IN ('pending', 'active', 'disabled')),
  required_at     TEXT    NOT NULL CHECK (required_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z')
) STRICT, WITHOUT ROWID;

CREATE TRIGGER staff_restore_review_no_update BEFORE UPDATE ON staff_restore_review
BEGIN SELECT RAISE(ABORT, 'staff_restore_review: rows are never edited'); END;

CREATE TRIGGER staff_restore_review_confirmed BEFORE DELETE ON staff_restore_review
WHEN NOT EXISTS (SELECT 1 FROM account_events e JOIN staff_accounts a ON a.account_id = e.account_id
                 WHERE e.account_id = OLD.account_id AND e.kind = 'restore_review_confirmed'
                   AND e.actor_kind = 'administrator_session' AND e.new_value = a.role
                   AND e.event_id = (SELECT max(event_id) FROM account_events WHERE account_id = OLD.account_id))
BEGIN SELECT RAISE(ABORT, 'staff_restore_review: an administrator must confirm the current role first'); END;

CREATE TRIGGER staff_accounts_review_blocks_activation BEFORE UPDATE OF status ON staff_accounts
WHEN NEW.status = 'active' AND OLD.status IS NOT 'active'
 AND EXISTS (SELECT 1 FROM staff_restore_review WHERE account_id = OLD.account_id)
BEGIN SELECT RAISE(ABORT, 'staff_accounts: restored account must be reviewed before it can be active'); END;

CREATE TRIGGER account_events_review_confirmation BEFORE INSERT ON account_events
WHEN NEW.kind = 'restore_review_confirmed'
 AND (NEW.actor_kind IS NOT 'administrator_session' OR NEW.actor_account_id = NEW.account_id
      OR NEW.new_value IS NOT (SELECT role FROM staff_accounts WHERE account_id = NEW.account_id)
      OR NOT EXISTS (SELECT 1 FROM staff_restore_review WHERE account_id = NEW.account_id))
BEGIN SELECT RAISE(ABORT, 'account_events: review confirmation needs another administrator, the current role and an open review'); END;

-- Setup codes: first enrolment (pending) or re-enrolment (active, flagged), never while a restore review is open.
-- Disabled accounts never receive codes: an administrator must enable them first (an explicit, audited action).
CREATE TRIGGER staff_setup_codes_enrolment_only BEFORE INSERT ON staff_setup_codes
WHEN EXISTS (SELECT 1 FROM staff_restore_review WHERE account_id = NEW.account_id)
  OR (NOT EXISTS (SELECT 1 FROM staff_accounts WHERE account_id = NEW.account_id AND status = 'pending')
      AND NOT EXISTS (SELECT 1 FROM staff_accounts a JOIN staff_reenrolment r ON r.account_id = a.account_id
                      WHERE a.account_id = NEW.account_id AND a.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'staff_setup_codes: account is not awaiting enrolment'); END;

CREATE TRIGGER staff_accounts_disable_clears_setup AFTER UPDATE OF status ON staff_accounts
WHEN NEW.status = 'disabled' AND OLD.status IS NOT 'disabled'
BEGIN DELETE FROM staff_setup_codes WHERE account_id = NEW.account_id; END;

-- Backup lineage. Before every backup of a v3+ file the creating process appends a fresh random id here and commits;
-- the backup copy is then sealed with that id. A file descends from a backup iff it lists the id.
CREATE TABLE backup_lineage (
  backup_id     BLOB NOT NULL PRIMARY KEY CHECK (length(backup_id) = 16),
  registered_at TEXT NOT NULL CHECK (registered_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z')
) STRICT, WITHOUT ROWID;

CREATE TRIGGER backup_lineage_no_update BEFORE UPDATE ON backup_lineage
BEGIN SELECT RAISE(ABORT, 'backup_lineage: append-only'); END;

CREATE TRIGGER backup_lineage_no_delete BEFORE DELETE ON backup_lineage
BEGIN SELECT RAISE(ABORT, 'backup_lineage: append-only'); END;

-- Restore guard. seal_id is non-NULL only in backup copies (set by backup.ts on the .partial file before verification
-- and rename). It can be cleared only when a reconciliation receipt for that backup exists.
CREATE TABLE restore_guard (
  id      INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
  seal_id BLOB    CHECK (seal_id IS NULL OR length(seal_id) = 16)
) STRICT;
INSERT INTO restore_guard VALUES (1, NULL);

CREATE TRIGGER restore_guard_no_insert BEFORE INSERT ON restore_guard
BEGIN SELECT RAISE(ABORT, 'restore_guard: single fixed row'); END;

CREATE TRIGGER restore_guard_no_delete BEFORE DELETE ON restore_guard
BEGIN SELECT RAISE(ABORT, 'restore_guard: single fixed row'); END;

CREATE TRIGGER restore_guard_seal_not_replaced BEFORE UPDATE OF seal_id ON restore_guard
WHEN OLD.seal_id IS NOT NULL AND NEW.seal_id IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: a seal is cleared only by reconciliation'); END;

-- Reconciliation receipts (append-only).
CREATE TABLE restore_reconciliations (
  reconciliation_id                    INTEGER NOT NULL PRIMARY KEY CHECK (reconciliation_id >= 1),
  backup_id                            BLOB    NOT NULL UNIQUE REFERENCES backup_lineage (backup_id),
  mode                                 TEXT    NOT NULL CHECK (mode IN ('preserved_source', 'source_unavailable')),
  source_fingerprint                   BLOB    CHECK (source_fingerprint IS NULL OR length(source_fingerprint) = 32),
  source_schema_version                INTEGER CHECK (source_schema_version IS NULL OR source_schema_version >= 3),
  reconciled_at                        TEXT    NOT NULL CHECK (reconciled_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  accounts_total                       INTEGER NOT NULL CHECK (accounts_total >= 0),
  accounts_affected                    INTEGER NOT NULL CHECK (accounts_affected >= 0 AND accounts_affected <= accounts_total),
  sessions_ended                       INTEGER NOT NULL CHECK (sessions_ended >= 0),
  lost_status_changes_acknowledged     INTEGER CHECK (lost_status_changes_acknowledged IS NULL OR lost_status_changes_acknowledged >= 0),
  lost_activation_records_acknowledged INTEGER CHECK (lost_activation_records_acknowledged IS NULL OR lost_activation_records_acknowledged >= 0),
  account_events_after                 INTEGER NOT NULL CHECK (account_events_after >= 0),
  auth_log_after                       INTEGER NOT NULL CHECK (auth_log_after >= 0),
  actor_kind                           TEXT    NOT NULL CHECK (actor_kind = 'offline_command'),
  recovery_account_id                  INTEGER REFERENCES staff_accounts (account_id),
  accounts_disabled                    INTEGER CHECK (accounts_disabled IS NULL OR accounts_disabled >= 0),
  accounts_under_review                INTEGER CHECK (accounts_under_review IS NULL OR accounts_under_review >= 0),
  backup_schema_version                INTEGER NOT NULL CHECK (backup_schema_version IN (3, 4)),
  cases_flagged                        INTEGER CHECK (cases_flagged IS NULL OR cases_flagged >= 0),
  -- The only supported (backup, preserved source) pairs. (4,3) and anything else can never be recorded.
  CHECK ((mode = 'preserved_source'
          AND ((backup_schema_version = 3 AND source_schema_version IN (3, 4))
               OR (backup_schema_version = 4 AND source_schema_version = 4)))
      OR (mode = 'source_unavailable' AND source_schema_version IS NULL)),
  CHECK ((mode = 'source_unavailable') = (cases_flagged IS NOT NULL)),
  CHECK ((mode = 'preserved_source') = (source_fingerprint IS NOT NULL)),
  CHECK ((mode = 'source_unavailable') = (recovery_account_id IS NOT NULL)
     AND (recovery_account_id IS NULL) = (accounts_disabled IS NULL)
     AND (accounts_disabled IS NULL) = (accounts_under_review IS NULL)),
  CHECK ((source_fingerprint IS NULL) = (source_schema_version IS NULL)),
  CHECK (mode = 'preserved_source'
         OR (lost_status_changes_acknowledged IS NULL AND lost_activation_records_acknowledged IS NULL))
) STRICT;

CREATE TRIGGER restore_reconciliations_sequence BEFORE INSERT ON restore_reconciliations
WHEN NEW.reconciliation_id IS NOT (SELECT coalesce(max(reconciliation_id), 0) + 1 FROM restore_reconciliations)
BEGIN SELECT RAISE(ABORT, 'restore_reconciliations: id out of sequence'); END;

CREATE TRIGGER restore_reconciliations_requires_seal BEFORE INSERT ON restore_reconciliations
WHEN NEW.backup_id IS NOT (SELECT seal_id FROM restore_guard WHERE id = 1)
BEGIN SELECT RAISE(ABORT, 'restore_reconciliations: only while sealed with this backup'); END;

-- backup_schema_version must be the schema of the file the receipt is written into (the restored backup) at that
-- moment: 4 once migration 4 (which creates schema_facts) has run, else 3. Later migrations never rewrite the row.
CREATE TRIGGER restore_reconciliations_backup_version BEFORE INSERT ON restore_reconciliations
WHEN NEW.backup_schema_version IS NOT (CASE WHEN EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'schema_facts')
                                            THEN 4 ELSE 3 END)
BEGIN SELECT RAISE(ABORT, 'restore_reconciliations: backup_schema_version is not this file''s schema'); END;

CREATE TRIGGER restore_reconciliations_no_update BEFORE UPDATE ON restore_reconciliations
BEGIN SELECT RAISE(ABORT, 'restore_reconciliations: append-only'); END;

CREATE TRIGGER restore_reconciliations_no_delete BEFORE DELETE ON restore_reconciliations
BEGIN SELECT RAISE(ABORT, 'restore_reconciliations: append-only'); END;

-- Recovery-administrator authorisation (source-unavailable restores). The backup's role is necessary but never
-- sufficient: a signed statement held OUTSIDE this database, issued after the backup by two named approvers who are
-- not the recovery administrator, is required. The command verifies the statement's text and digest; this row
-- records the digest and durable reference so the exact document can be produced later.
CREATE TABLE recovery_authorisations (
  reconciliation_id   INTEGER NOT NULL PRIMARY KEY REFERENCES restore_reconciliations (reconciliation_id),
  account_id          INTEGER NOT NULL REFERENCES staff_accounts (account_id),
  statement_sha256    BLOB    NOT NULL CHECK (length(statement_sha256) = 32),
  statement_reference TEXT    NOT NULL CHECK (length(statement_reference) BETWEEN 3 AND 300),
  approver_1          TEXT    NOT NULL CHECK (length(approver_1) BETWEEN 3 AND 120),
  approver_2          TEXT    NOT NULL CHECK (length(approver_2) BETWEEN 3 AND 120),
  statement_issued_at TEXT    NOT NULL CHECK (statement_issued_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  CHECK (lower(approver_1) <> lower(approver_2))
) STRICT;

CREATE TRIGGER recovery_authorisations_insert BEFORE INSERT ON recovery_authorisations
WHEN NOT EXISTS (SELECT 1 FROM restore_reconciliations r
                 WHERE r.reconciliation_id = NEW.reconciliation_id AND r.mode = 'source_unavailable'
                   AND r.recovery_account_id = NEW.account_id
                   AND r.backup_id IS (SELECT seal_id FROM restore_guard WHERE id = 1)
                   AND NEW.statement_issued_at <= r.reconciled_at
                   AND NEW.statement_issued_at >= (SELECT registered_at FROM backup_lineage WHERE backup_id = r.backup_id))
  OR EXISTS (SELECT 1 FROM staff_accounts a WHERE a.account_id = NEW.account_id
             AND (lower(NEW.approver_1) IN (lower(a.username), lower(a.display_name))
                  OR lower(NEW.approver_2) IN (lower(a.username), lower(a.display_name))))
BEGIN SELECT RAISE(ABORT, 'recovery_authorisations: only for this sealed source-unavailable receipt, issued after the backup, by two approvers other than the recovery administrator'); END;

CREATE TRIGGER recovery_authorisations_no_update BEFORE UPDATE ON recovery_authorisations
BEGIN SELECT RAISE(ABORT, 'recovery_authorisations: append-only'); END;

CREATE TRIGGER recovery_authorisations_no_delete BEFORE DELETE ON recovery_authorisations
BEGIN SELECT RAISE(ABORT, 'recovery_authorisations: append-only'); END;

-- Revision 11: second approvers for the case-number floor, designated in the out-of-database authorisation statement.
-- Identity: the account existed (enrolled, active) in the restored backup, before the recovery. Authority: attested by
-- the two organisational approvers, not by the recovery administrator. Recorded only while still sealed, in the same
-- transaction as the authorisation, so nobody can add one afterwards. The approver enrols with a code whose SHA-256 is in
-- the statement and whose value only the approver holds: the recovery administrator never sees it.
CREATE TABLE recovery_second_approvers (
  reconciliation_id     INTEGER NOT NULL REFERENCES recovery_authorisations (reconciliation_id),
  account_id            INTEGER NOT NULL REFERENCES staff_accounts (account_id),
  restored_role         TEXT    NOT NULL CHECK (restored_role = 'administrator'),
  enrolment_code_sha256 BLOB    NOT NULL CHECK (length(enrolment_code_sha256) = 32),
  PRIMARY KEY (reconciliation_id, account_id)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER recovery_second_approvers_insert BEFORE INSERT ON recovery_second_approvers
WHEN NOT EXISTS (SELECT 1 FROM recovery_authorisations x JOIN restore_reconciliations r ON r.reconciliation_id = x.reconciliation_id
                 WHERE x.reconciliation_id = NEW.reconciliation_id AND r.mode = 'source_unavailable'
                   AND r.backup_id IS (SELECT seal_id FROM restore_guard WHERE id = 1)
                   AND x.account_id <> NEW.account_id)
  OR NOT EXISTS (SELECT 1 FROM staff_accounts a, recovery_authorisations x, restore_reconciliations r
                 WHERE a.account_id = NEW.account_id AND x.reconciliation_id = NEW.reconciliation_id AND r.reconciliation_id = x.reconciliation_id
                   AND a.status = 'active' AND a.role = NEW.restored_role AND a.password_hash IS NOT NULL
                   AND a.created_at <= (SELECT registered_at FROM backup_lineage WHERE backup_id = r.backup_id)
                   AND lower(x.approver_1) NOT IN (lower(a.username), lower(a.display_name))
                   AND lower(x.approver_2) NOT IN (lower(a.username), lower(a.display_name))
                   AND lower(a.display_name) <> (SELECT lower(ra.display_name) FROM staff_accounts ra WHERE ra.account_id = x.account_id))
BEGIN SELECT RAISE(ABORT, 'recovery_second_approvers: only while sealed, for an enrolled active account that existed in the backup and is neither the recovery administrator nor an organisational approver'); END;

CREATE TRIGGER recovery_second_approvers_no_update BEFORE UPDATE ON recovery_second_approvers
BEGIN SELECT RAISE(ABORT, 'recovery_second_approvers: append-only'); END;

CREATE TRIGGER recovery_second_approvers_no_delete BEFORE DELETE ON recovery_second_approvers
BEGIN SELECT RAISE(ABORT, 'recovery_second_approvers: append-only'); END;

CREATE TRIGGER restore_guard_unseal_requires_receipt BEFORE UPDATE OF seal_id ON restore_guard
WHEN OLD.seal_id IS NOT NULL AND NEW.seal_id IS NULL
 AND NOT EXISTS (SELECT 1 FROM restore_reconciliations r WHERE r.backup_id = OLD.seal_id
                 AND (r.mode = 'preserved_source'
                      OR ((SELECT held_by_backup FROM case_numbering_hold WHERE id = 1) IS OLD.seal_id
                          AND EXISTS (SELECT 1 FROM recovery_authorisations x
                                      WHERE x.reconciliation_id = r.reconciliation_id AND x.account_id = r.recovery_account_id))))
BEGIN SELECT RAISE(ABORT, 'restore_guard: no reconciliation receipt (and, without the source, hold and recovery authorisation) for this seal'); END;

CREATE TABLE restore_reconciliation_accounts (
  reconciliation_id INTEGER NOT NULL REFERENCES restore_reconciliations (reconciliation_id),
  account_id        INTEGER NOT NULL REFERENCES staff_accounts (account_id),
  action            TEXT    NOT NULL CHECK (action IN ('totp_step_carried', 'credentials_invalidated', 'review_only')),
  totp_step_before  INTEGER CHECK (totp_step_before IS NULL OR totp_step_before >= 0),
  totp_step_after   INTEGER CHECK (totp_step_after IS NULL OR totp_step_after >= 0),
  status_before     TEXT    CHECK (status_before IS NULL OR status_before IN ('pending', 'active', 'disabled')),
  status_after      TEXT    CHECK (status_after IS NULL OR status_after IN ('pending', 'active', 'disabled')),
  PRIMARY KEY (reconciliation_id, account_id),
  CHECK ((action = 'totp_step_carried') = (status_before IS NULL) AND (status_before IS NULL) = (status_after IS NULL)),
  CHECK (action <> 'totp_step_carried'
         OR (totp_step_after IS NOT NULL AND (totp_step_before IS NULL OR totp_step_after > totp_step_before)))
) STRICT, WITHOUT ROWID;

CREATE TRIGGER restore_reconciliation_accounts_latest BEFORE INSERT ON restore_reconciliation_accounts
WHEN NEW.reconciliation_id IS NOT (SELECT max(reconciliation_id) FROM restore_reconciliations)
  OR (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_reconciliation_accounts: only for the latest receipt, after unsealing'); END;

CREATE TRIGGER restore_reconciliation_accounts_no_update BEFORE UPDATE ON restore_reconciliation_accounts
BEGIN SELECT RAISE(ABORT, 'restore_reconciliation_accounts: append-only'); END;

CREATE TRIGGER restore_reconciliation_accounts_no_delete BEFORE DELETE ON restore_reconciliation_accounts
BEGIN SELECT RAISE(ABORT, 'restore_reconciliation_accounts: append-only'); END;

-- Revision 11: two-phase preserved-source reconciliation.
-- T1 (the reconciliation transaction) writes the receipt, unseals, carries steps, ends sessions and, as its LAST write,
-- sets restore_pending. After T1 commits, the command re-reads the preserved source. T2 then records one verification row:
--   'verified'       the source fingerprint read after T1 committed equals the receipt's (the snapshot's); clears pending.
--   'source_changed' it differs. Terminal: the row is append-only and unique per receipt, so pending can never be
--                    cleared and this restored file can never start. A missing or unreadable source records nothing:
--                    pending stays set (fail-closed) and the command can be re-run once the source is readable.
-- While restore_pending is set every sealed-file backstop below refuses writes. Startup does not depend on the backstop:
-- it refuses whenever the latest receipt is preserved_source without a 'verified' row.
CREATE TABLE restore_source_verifications (
  reconciliation_id       INTEGER NOT NULL PRIMARY KEY REFERENCES restore_reconciliations (reconciliation_id),
  outcome                 TEXT    NOT NULL CHECK (outcome IN ('verified', 'source_changed')),
  source_fingerprint_seen BLOB    NOT NULL CHECK (length(source_fingerprint_seen) = 32),
  verified_at             TEXT    NOT NULL CHECK (verified_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z')
) STRICT;

CREATE TABLE restore_pending (
  id                INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
  reconciliation_id INTEGER REFERENCES restore_reconciliations (reconciliation_id)
) STRICT;
INSERT INTO restore_pending VALUES (1, NULL);

CREATE TRIGGER restore_pending_no_insert BEFORE INSERT ON restore_pending
BEGIN SELECT RAISE(ABORT, 'restore_pending: single fixed row'); END;

CREATE TRIGGER restore_pending_no_delete BEFORE DELETE ON restore_pending
BEGIN SELECT RAISE(ABORT, 'restore_pending: single fixed row'); END;

CREATE TRIGGER restore_pending_set BEFORE UPDATE OF reconciliation_id ON restore_pending
WHEN NEW.reconciliation_id IS NOT NULL
 AND (OLD.reconciliation_id IS NOT NULL
      OR (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
      OR NEW.reconciliation_id IS NOT (SELECT max(reconciliation_id) FROM restore_reconciliations)
      OR NOT EXISTS (SELECT 1 FROM restore_reconciliations WHERE reconciliation_id = NEW.reconciliation_id AND mode = 'preserved_source')
      OR EXISTS (SELECT 1 FROM restore_source_verifications WHERE reconciliation_id = NEW.reconciliation_id))
BEGIN SELECT RAISE(ABORT, 'restore_pending: set only at the end of reconciling the latest preserved-source receipt'); END;

CREATE TRIGGER restore_pending_clear BEFORE UPDATE OF reconciliation_id ON restore_pending
WHEN OLD.reconciliation_id IS NOT NULL AND NEW.reconciliation_id IS NULL
 AND NOT EXISTS (SELECT 1 FROM restore_source_verifications
                 WHERE reconciliation_id = OLD.reconciliation_id AND outcome = 'verified')
BEGIN SELECT RAISE(ABORT, 'restore_pending: cleared only by a verified source re-read'); END;

CREATE TRIGGER restore_source_verifications_insert BEFORE INSERT ON restore_source_verifications
WHEN NEW.reconciliation_id IS NOT (SELECT reconciliation_id FROM restore_pending WHERE id = 1)
  OR NOT EXISTS (SELECT 1 FROM restore_reconciliations r WHERE r.reconciliation_id = NEW.reconciliation_id
                 AND r.mode = 'preserved_source' AND NEW.verified_at >= r.reconciled_at)
  OR (NEW.outcome = 'verified' AND NEW.source_fingerprint_seen IS NOT
      (SELECT source_fingerprint FROM restore_reconciliations WHERE reconciliation_id = NEW.reconciliation_id))
  OR (NEW.outcome = 'source_changed' AND NEW.source_fingerprint_seen IS
      (SELECT source_fingerprint FROM restore_reconciliations WHERE reconciliation_id = NEW.reconciliation_id))
BEGIN SELECT RAISE(ABORT, 'restore_source_verifications: only for the pending receipt; verified means the same fingerprint, source_changed a different one'); END;

CREATE TRIGGER restore_source_verifications_no_update BEFORE UPDATE ON restore_source_verifications
BEGIN SELECT RAISE(ABORT, 'restore_source_verifications: append-only'); END;

CREATE TRIGGER restore_source_verifications_no_delete BEFORE DELETE ON restore_source_verifications
BEGIN SELECT RAISE(ABORT, 'restore_source_verifications: append-only'); END;

-- Revision 11: completed-backup manifest. backup_lineage is registered BEFORE the copy starts (the id must be inside the
-- copy), so a lineage row proves only that a backup was attempted. A completion row is written only after the copy has
-- been made, sealed where applicable, verified, renamed to its final path and re-verified there. It binds the id to the
-- final artefact's SHA-256 and size, the schema version and the seal state. Retries after a crash between the rename and
-- this insert re-verify the final file (db:backup-complete). Append-only.
CREATE TABLE backup_completions (
  backup_id       BLOB    NOT NULL PRIMARY KEY REFERENCES backup_lineage (backup_id),
  artifact_sha256 BLOB    NOT NULL CHECK (length(artifact_sha256) = 32),
  artifact_bytes  INTEGER NOT NULL CHECK (artifact_bytes >= 512),
  schema_version  INTEGER NOT NULL CHECK (schema_version IN (3, 4)),
  sealed          INTEGER NOT NULL CHECK (sealed IN (0, 1)),
  completed_at    TEXT    NOT NULL CHECK (completed_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z')
) STRICT, WITHOUT ROWID;

CREATE TRIGGER backup_completions_insert BEFORE INSERT ON backup_completions
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR NOT EXISTS (SELECT 1 FROM backup_lineage b WHERE b.backup_id = NEW.backup_id AND b.registered_at <= NEW.completed_at)
  OR NEW.schema_version IS NOT (CASE WHEN EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'schema_facts') THEN 4 ELSE 3 END)
  OR NEW.sealed IS NOT (CASE WHEN EXISTS (SELECT 1 FROM recovery_path_activation) THEN 1 ELSE 0 END)
BEGIN SELECT RAISE(ABORT, 'backup_completions: only for a registered backup of this schema and seal state, after its registration'); END;

CREATE TRIGGER backup_completions_no_update BEFORE UPDATE ON backup_completions
BEGIN SELECT RAISE(ABORT, 'backup_completions: append-only'); END;

CREATE TRIGGER backup_completions_no_delete BEFORE DELETE ON backup_completions
BEGIN SELECT RAISE(ABORT, 'backup_completions: append-only'); END;

-- Revision 11 (D-3): disposal of a kept preserved-source snapshot. Allowed only for a VERIFIED reconciliation, at least
-- 30 days after verification, once a backup registered after verification has COMPLETED (backup_completions; a
-- lineage row alone never counts), and never while sealed or pending.
-- The receipt is never changed; proof mode reports the disposal and then needs the original source (if unchanged).
CREATE TABLE restore_snapshot_disposals (
  reconciliation_id    INTEGER NOT NULL PRIMARY KEY REFERENCES restore_source_verifications (reconciliation_id),
  snapshot_fingerprint BLOB    NOT NULL CHECK (length(snapshot_fingerprint) = 32),
  backup_after_id      BLOB    NOT NULL REFERENCES backup_completions (backup_id),
  disposed_at          TEXT    NOT NULL CHECK (disposed_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z')
) STRICT;

CREATE TRIGGER restore_snapshot_disposals_insert BEFORE INSERT ON restore_snapshot_disposals
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
  OR NOT EXISTS (SELECT 1 FROM restore_source_verifications v JOIN restore_reconciliations r ON r.reconciliation_id = v.reconciliation_id
                 WHERE v.reconciliation_id = NEW.reconciliation_id AND v.outcome = 'verified'
                   AND r.source_fingerprint = NEW.snapshot_fingerprint
                   AND NEW.disposed_at >= strftime('%Y-%m-%dT%H:%M:%fZ', v.verified_at, '+30 days')
                   AND EXISTS (SELECT 1 FROM backup_completions c JOIN backup_lineage b ON b.backup_id = c.backup_id
                               WHERE c.backup_id = NEW.backup_after_id AND b.registered_at > v.verified_at))
BEGIN SELECT RAISE(ABORT, 'restore_snapshot_disposals: only for a verified reconciliation, 30 days after verification, after a later COMPLETED backup'); END;

CREATE TRIGGER restore_snapshot_disposals_no_update BEFORE UPDATE ON restore_snapshot_disposals
BEGIN SELECT RAISE(ABORT, 'restore_snapshot_disposals: append-only'); END;

CREATE TRIGGER restore_snapshot_disposals_no_delete BEFORE DELETE ON restore_snapshot_disposals
BEGIN SELECT RAISE(ABORT, 'restore_snapshot_disposals: append-only'); END;

-- Revision 11: recovery-path activation. Migration 3 (PR 4) creates every table and trigger, but named accounts and
-- sealing stay DORMANT until the release that contains the complete recovery path (PR 7: account review, re-enrolment,
-- enabling reviewed accounts, designated second-person floor approval, case-history review) runs the offline command
-- db:activate-recovery-path. Before activation no staff account can exist (so no credential, session, TOTP step or
-- lockout state exists to protect) and no backup can be sealed (so no restore can be stranded without its recovery path).
CREATE TABLE recovery_path_activation (
  id           INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
  activated_at TEXT    NOT NULL CHECK (activated_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  release      TEXT    NOT NULL CHECK (length(release) BETWEEN 1 AND 64),
  -- An empty activation table never proves that a database is new. Every activation is authorised by an out-of-database
  -- statement (digest + durable reference) that names this file's latest backup id (lineage_head) and the kind:
  --   first_activation            : no VoxCase database in this deployment was ever activated (activation register);
  --   reactivation_after_restore  : an activated database was lost and this older, never-activated backup replaces it.
  --                                 It carries the previous activation time and an independently evidenced case-number
  --                                 high; the floor is applied and every older case is flagged in the same transaction.
  kind                  TEXT    NOT NULL CHECK (kind IN ('first_activation', 'reactivation_after_restore')),
  statement_sha256      BLOB    NOT NULL CHECK (length(statement_sha256) = 32),
  statement_reference   TEXT    NOT NULL CHECK (length(statement_reference) BETWEEN 3 AND 300),
  lineage_head          BLOB    CHECK (lineage_head IS NULL OR length(lineage_head) = 16),
  previous_activated_at TEXT    CHECK (previous_activated_at IS NULL OR previous_activated_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  attested_case_high    INTEGER,
  case_floor            INTEGER,
  -- The cases sqlite_sequence value read in the activation transaction BEFORE any floor is applied (NULL only if no
  -- sequence row exists). The trigger requires it to equal the live value at insert, and both the command and the
  -- trigger check the attested high against max(this value, every case number, 3000).
  case_sequence_before  INTEGER CHECK (case_sequence_before IS NULL OR case_sequence_before >= 0),
  -- The signed register checkpoint that authorised this activation (verified by the command against independently
  -- provisioned approver keys) and the one-time challenge from activation_requests that the checkpoint names.
  request_challenge     BLOB    NOT NULL CHECK (length(request_challenge) = 32),
  checkpoint_sha256     BLOB    NOT NULL CHECK (length(checkpoint_sha256) = 32),
  checkpoint_sequence   INTEGER NOT NULL CHECK (checkpoint_sequence >= 1),
  CHECK (kind <> 'first_activation' OR checkpoint_sequence = 1),
  CHECK (kind <> 'reactivation_after_restore' OR checkpoint_sequence >= 2),
  CHECK ((kind = 'first_activation' AND previous_activated_at IS NULL AND attested_case_high IS NULL AND case_floor IS NULL)
      OR (kind = 'reactivation_after_restore' AND lineage_head IS NOT NULL AND previous_activated_at IS NOT NULL
          AND attested_case_high IS NOT NULL AND case_floor IS NOT NULL AND case_floor > attested_case_high
          AND previous_activated_at < activated_at))
) STRICT;

CREATE TRIGGER recovery_path_activation_insert BEFORE INSERT ON recovery_path_activation
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
  OR EXISTS (SELECT 1 FROM staff_accounts)
  OR NEW.lineage_head IS NOT (SELECT backup_id FROM backup_lineage ORDER BY registered_at DESC, backup_id DESC LIMIT 1)
  OR NEW.case_sequence_before IS NOT (SELECT seq FROM sqlite_sequence WHERE name = 'cases')
  OR NOT EXISTS (SELECT 1 FROM activation_requests q
                 WHERE q.challenge = NEW.request_challenge AND q.lineage_head IS NEW.lineage_head
                   AND q.requested_at <= NEW.activated_at
                   AND NEW.activated_at <= strftime('%Y-%m-%dT%H:%M:%fZ', q.requested_at, '+1 day'))
  OR (NEW.kind = 'reactivation_after_restore'
      AND NEW.attested_case_high < max(coalesce(NEW.case_sequence_before, 3000), coalesce((SELECT max(case_number) FROM cases), 3000)))
BEGIN SELECT RAISE(ABORT, 'recovery_path_activation: only on an unsealed, verified file with no staff accounts, bound to its latest backup, its original case sequence and a challenge it issued within 24 hours; a re-activation needs an attested high at or above that sequence and every case number'); END;

CREATE TRIGGER recovery_path_activation_no_update BEFORE UPDATE ON recovery_path_activation
BEGIN SELECT RAISE(ABORT, 'recovery_path_activation: permanent'); END;

CREATE TRIGGER recovery_path_activation_no_delete BEFORE DELETE ON recovery_path_activation
BEGIN SELECT RAISE(ABORT, 'recovery_path_activation: permanent'); END;

-- Activation requests: a random challenge issued by THIS database file (db:activation-request) and recorded with its
-- lineage head at that moment. The two approvers sign a register checkpoint naming the challenge. Because the
-- challenge exists only in this file (a backup taken earlier lacks it; a backup taken later has a different lineage
-- head), a signed checkpoint can authorise one database state only, and cannot be replayed onto a restored copy.
CREATE TABLE activation_requests (
  challenge    BLOB NOT NULL PRIMARY KEY CHECK (length(challenge) = 32),
  lineage_head BLOB CHECK (lineage_head IS NULL OR length(lineage_head) = 16),
  requested_at TEXT NOT NULL CHECK (requested_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z')
) STRICT, WITHOUT ROWID;

CREATE TRIGGER activation_requests_insert BEFORE INSERT ON activation_requests
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
  OR EXISTS (SELECT 1 FROM recovery_path_activation)
  OR EXISTS (SELECT 1 FROM staff_accounts)
  OR NEW.lineage_head IS NOT (SELECT backup_id FROM backup_lineage ORDER BY registered_at DESC, backup_id DESC LIMIT 1)
BEGIN SELECT RAISE(ABORT, 'activation_requests: only on an unsealed, unactivated file with no staff accounts, for its latest backup'); END;

CREATE TRIGGER activation_requests_no_update BEFORE UPDATE ON activation_requests
BEGIN SELECT RAISE(ABORT, 'activation_requests: append-only'); END;

CREATE TRIGGER activation_requests_no_delete BEFORE DELETE ON activation_requests
BEGIN SELECT RAISE(ABORT, 'activation_requests: append-only'); END;

-- Publication of the activation's register entry to the EXTERNAL register. SQLite and the records system are never
-- updated atomically. The row is written 'pending' in the activation transaction and holds everything needed to
-- finish: the exact entry line, its SHA-256, the chain head it must follow, and the signed checkpoint with its
-- signatures. It becomes 'published' only after the application has read the exact entry back from the external
-- register (verified_entry_sha256 must equal entry_sha256). Until then the database refuses staff accounts, new cases
-- and new backups, so an unpublished activation has no effect outside this file.
CREATE TABLE activation_publication (
  id                    INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
  entry_number          INTEGER NOT NULL CHECK (entry_number >= 1),
  register_entry        TEXT    NOT NULL CHECK (register_entry GLOB 'entry: *' AND length(register_entry) BETWEEN 100 AND 2000),
  entry_sha256          BLOB    NOT NULL CHECK (length(entry_sha256) = 32),
  previous_chain_head   BLOB    NOT NULL CHECK (length(previous_chain_head) = 32),
  deployment            TEXT    NOT NULL CHECK (length(deployment) BETWEEN 3 AND 64),
  checkpoint            BLOB    NOT NULL CHECK (length(checkpoint) BETWEEN 1 AND 16384),
  checkpoint_signatures BLOB    NOT NULL CHECK (length(checkpoint_signatures) BETWEEN 1 AND 8192),
  status                TEXT    NOT NULL CHECK (status IN ('pending', 'published')),
  published_at          TEXT    CHECK (published_at IS NULL OR published_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  verified_entry_sha256 BLOB    CHECK (verified_entry_sha256 IS NULL OR length(verified_entry_sha256) = 32),
  CHECK ((status = 'pending' AND published_at IS NULL AND verified_entry_sha256 IS NULL)
      OR (status = 'published' AND published_at IS NOT NULL AND verified_entry_sha256 IS NOT NULL))
) STRICT;

CREATE TRIGGER activation_publication_insert BEFORE INSERT ON activation_publication
WHEN NEW.status IS NOT 'pending'
  OR NOT EXISTS (SELECT 1 FROM recovery_path_activation a WHERE a.checkpoint_sequence = NEW.entry_number)
  OR EXISTS (SELECT 1 FROM staff_accounts)
BEGIN SELECT RAISE(ABORT, 'activation_publication: only pending, for this activation''s checkpoint sequence, before any staff account'); END;

CREATE TRIGGER activation_publication_complete BEFORE UPDATE ON activation_publication
WHEN OLD.status IS NOT 'pending' OR NEW.status IS NOT 'published'
  OR NEW.verified_entry_sha256 IS NOT OLD.entry_sha256
  OR NEW.published_at < (SELECT activated_at FROM recovery_path_activation WHERE id = 1)
  OR NEW.id IS NOT OLD.id OR NEW.entry_number IS NOT OLD.entry_number OR NEW.register_entry IS NOT OLD.register_entry
  OR NEW.entry_sha256 IS NOT OLD.entry_sha256 OR NEW.previous_chain_head IS NOT OLD.previous_chain_head
  OR NEW.deployment IS NOT OLD.deployment OR NEW.checkpoint IS NOT OLD.checkpoint OR NEW.checkpoint_signatures IS NOT OLD.checkpoint_signatures
BEGIN SELECT RAISE(ABORT, 'activation_publication: only pending to published, with the exact entry verified, nothing else changed'); END;

CREATE TRIGGER activation_publication_no_delete BEFORE DELETE ON activation_publication
BEGIN SELECT RAISE(ABORT, 'activation_publication: permanent'); END;

CREATE TRIGGER cases_require_published_activation BEFORE INSERT ON cases
WHEN EXISTS (SELECT 1 FROM recovery_path_activation)
 AND NOT EXISTS (SELECT 1 FROM activation_publication WHERE status = 'published')
BEGIN SELECT RAISE(ABORT, 'cases: activation not yet published to the external register'); END;

CREATE TRIGGER backup_lineage_require_published_activation BEFORE INSERT ON backup_lineage
WHEN EXISTS (SELECT 1 FROM recovery_path_activation)
 AND NOT EXISTS (SELECT 1 FROM activation_publication WHERE status = 'published')
BEGIN SELECT RAISE(ABORT, 'backup_lineage: activation not yet published to the external register'); END;

CREATE TRIGGER staff_accounts_require_activation BEFORE INSERT ON staff_accounts
WHEN NOT EXISTS (SELECT 1 FROM recovery_path_activation)
  OR NOT EXISTS (SELECT 1 FROM activation_publication WHERE status = 'published')
  OR EXISTS (SELECT 1 FROM recovery_path_activation a
             WHERE a.kind = 'reactivation_after_restore'
               AND coalesce((SELECT seq FROM sqlite_sequence WHERE name = 'cases'), 0) < a.case_floor - 1)
  OR EXISTS (SELECT 1 FROM recovery_path_activation a, cases c
             WHERE a.kind = 'reactivation_after_restore' AND c.case_number < a.case_floor
               AND NOT EXISTS (SELECT 1 FROM case_history_review f WHERE f.case_number = c.case_number AND f.backup_id = a.lineage_head)
               AND NOT EXISTS (SELECT 1 FROM case_history_reviews r WHERE r.case_number = c.case_number AND r.backup_id = a.lineage_head))
BEGIN SELECT RAISE(ABORT, 'staff_accounts: named accounts are not activated in this database (or its activation is not yet published, or a re-activation left its floor unapplied or a case unflagged)'); END;

-- After a re-activation no case may take a number below the floor, whatever sqlite_sequence says (AFTER INSERT, so the
-- number assigned by AUTOINCREMENT is checked as well as an explicit one).
CREATE TRIGGER cases_reactivation_floor AFTER INSERT ON cases
WHEN EXISTS (SELECT 1 FROM recovery_path_activation a WHERE a.kind = 'reactivation_after_restore' AND NEW.case_number < a.case_floor)
BEGIN SELECT RAISE(ABORT, 'cases: case number below the re-activation floor'); END;

CREATE TRIGGER restore_guard_seal_requires_activation BEFORE UPDATE OF seal_id ON restore_guard
WHEN NEW.seal_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM recovery_path_activation)
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealing is not activated in this database'); END;

-- Case-numbering hold. Set by a source-unavailable reconciliation (the backup's sqlite_sequence may be below case
-- numbers already given to callers). While held no case can be created. Cleared only after two different
-- administrators record a floor above an independently evidenced high-water mark (proposal + blind confirmation), and
-- sqlite_sequence has been raised to floor - 1. Without reliable evidence the hold stays: case creation stays off.
CREATE TABLE case_numbering_hold (
  id             INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
  held_by_backup BLOB    CHECK (held_by_backup IS NULL OR length(held_by_backup) = 16),
  held_since     TEXT    CHECK (held_since IS NULL OR held_since GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  CHECK ((held_by_backup IS NULL) = (held_since IS NULL))
) STRICT;
INSERT INTO case_numbering_hold VALUES (1, NULL, NULL);

CREATE TRIGGER case_numbering_hold_no_insert BEFORE INSERT ON case_numbering_hold
BEGIN SELECT RAISE(ABORT, 'case_numbering_hold: single fixed row'); END;

CREATE TRIGGER case_numbering_hold_no_delete BEFORE DELETE ON case_numbering_hold
BEGIN SELECT RAISE(ABORT, 'case_numbering_hold: single fixed row'); END;

CREATE TRIGGER case_numbering_hold_set BEFORE UPDATE OF held_by_backup, held_since ON case_numbering_hold
WHEN NEW.held_by_backup IS NOT NULL
 AND (OLD.held_by_backup IS NOT NULL
      OR NEW.held_by_backup IS NOT (SELECT seal_id FROM restore_guard WHERE id = 1)
      OR NOT EXISTS (SELECT 1 FROM restore_reconciliations WHERE backup_id = NEW.held_by_backup AND mode = 'source_unavailable'))
BEGIN SELECT RAISE(ABORT, 'case_numbering_hold: set only by a source-unavailable reconciliation of the sealed backup'); END;

-- Proposal (administrator A): the attested highest case number ever issued, from evidence held outside this
-- database (durable reference + SHA-256 of the exact evidence file), and the floor above it.
CREATE TABLE case_number_floor_proposals (
  proposal_id          INTEGER NOT NULL PRIMARY KEY CHECK (proposal_id >= 1),
  backup_id            BLOB    NOT NULL REFERENCES restore_reconciliations (backup_id),
  attested_high        INTEGER NOT NULL CHECK (attested_high >= 3000),
  floor                INTEGER NOT NULL CHECK (floor >= 3001),
  evidence_reference   TEXT    NOT NULL CHECK (length(evidence_reference) BETWEEN 3 AND 300),
  evidence_sha256      BLOB    NOT NULL CHECK (length(evidence_sha256) = 32),
  evidence_description TEXT    NOT NULL CHECK (length(evidence_description) BETWEEN 20 AND 500),
  proposer_account_id   INTEGER NOT NULL REFERENCES staff_accounts (account_id),
  proposer_username     TEXT    NOT NULL,
  proposer_display_name TEXT    NOT NULL,
  proposer_session_id   TEXT    NOT NULL CHECK (length(proposer_session_id) = 22),
  proposed_at          TEXT    NOT NULL CHECK (proposed_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  CHECK (floor > attested_high)
) STRICT;

CREATE TRIGGER case_number_floor_proposals_insert BEFORE INSERT ON case_number_floor_proposals
WHEN NEW.proposal_id IS NOT (SELECT coalesce(max(proposal_id), 0) + 1 FROM case_number_floor_proposals)
  OR NEW.backup_id IS NOT (SELECT held_by_backup FROM case_numbering_hold WHERE id = 1)
  -- Evidence attesting a high BELOW numbers this file already holds is incomplete by construction.
  OR NEW.attested_high < max((SELECT seq FROM sqlite_sequence WHERE name = 'cases'), coalesce((SELECT max(case_number) FROM cases), 3000))
  OR NEW.floor <= max((SELECT seq FROM sqlite_sequence WHERE name = 'cases'), coalesce((SELECT max(case_number) FROM cases), 3000))
  OR NOT EXISTS (SELECT 1 FROM staff_sessions s JOIN staff_accounts a ON a.account_id = s.account_id
                 WHERE s.session_id = NEW.proposer_session_id AND s.account_id = NEW.proposer_account_id
                   AND a.status = 'active' AND a.role = 'administrator' AND s.credential_epoch = a.credential_epoch
                   AND a.username = NEW.proposer_username AND a.display_name = NEW.proposer_display_name
                   AND NEW.proposed_at >= s.created_at AND NEW.proposed_at < s.idle_expires_at AND NEW.proposed_at < s.absolute_expires_at
                   AND NEW.proposed_at >= s.reauthenticated_at
                   AND NEW.proposed_at < strftime('%Y-%m-%dT%H:%M:%fZ', s.reauthenticated_at, '+300 seconds'))
BEGIN SELECT RAISE(ABORT, 'case_number_floor_proposals: needs the current hold, an attested high and floor not below the known high-water mark, and a re-authenticated administrator'); END;

CREATE TRIGGER case_number_floor_proposals_no_update BEFORE UPDATE ON case_number_floor_proposals
BEGIN SELECT RAISE(ABORT, 'case_number_floor_proposals: append-only'); END;

CREATE TRIGGER case_number_floor_proposals_no_delete BEFORE DELETE ON case_number_floor_proposals
BEGIN SELECT RAISE(ABORT, 'case_number_floor_proposals: append-only'); END;

-- Approval (administrator B, a different account): B re-enters the attested high and the evidence digest they computed
-- themselves, without being shown A's values. Only an exact match against the LATEST proposal is accepted.
CREATE TABLE case_number_floors (
  floor_id                  INTEGER NOT NULL PRIMARY KEY CHECK (floor_id >= 1),
  proposal_id               INTEGER NOT NULL UNIQUE REFERENCES case_number_floor_proposals (proposal_id),
  backup_id                 BLOB    NOT NULL UNIQUE REFERENCES restore_reconciliations (backup_id),
  floor                     INTEGER NOT NULL CHECK (floor >= 3001),
  previous_high             INTEGER NOT NULL CHECK (previous_high >= 3000),
  confirmed_attested_high   INTEGER NOT NULL CHECK (confirmed_attested_high >= 3000),
  confirmed_evidence_sha256 BLOB    NOT NULL CHECK (length(confirmed_evidence_sha256) = 32),
  approver_account_id       INTEGER NOT NULL REFERENCES staff_accounts (account_id),
  approver_username         TEXT    NOT NULL,
  approver_display_name     TEXT    NOT NULL,
  approver_session_id       TEXT    NOT NULL CHECK (length(approver_session_id) = 22),
  recorded_at               TEXT    NOT NULL CHECK (recorded_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  CHECK (floor > previous_high AND floor > confirmed_attested_high)
) STRICT;

CREATE TRIGGER case_number_floors_insert BEFORE INSERT ON case_number_floors
WHEN NEW.floor_id IS NOT (SELECT coalesce(max(floor_id), 0) + 1 FROM case_number_floors)
  OR NEW.backup_id IS NOT (SELECT held_by_backup FROM case_numbering_hold WHERE id = 1)
  OR NEW.previous_high IS NOT max((SELECT seq FROM sqlite_sequence WHERE name = 'cases'), coalesce((SELECT max(case_number) FROM cases), 3000))
  OR NEW.proposal_id IS NOT (SELECT max(proposal_id) FROM case_number_floor_proposals WHERE backup_id = NEW.backup_id)
  OR NOT EXISTS (SELECT 1 FROM case_number_floor_proposals p WHERE p.proposal_id = NEW.proposal_id
                 AND p.floor = NEW.floor AND p.attested_high = NEW.confirmed_attested_high
                 AND p.evidence_sha256 = NEW.confirmed_evidence_sha256
                 AND p.proposer_account_id <> NEW.approver_account_id AND p.proposed_at <= NEW.recorded_at)
  OR NOT EXISTS (SELECT 1 FROM recovery_second_approvers d JOIN restore_reconciliations r ON r.reconciliation_id = d.reconciliation_id
                 WHERE d.account_id = NEW.approver_account_id AND r.backup_id = NEW.backup_id
                   AND NOT EXISTS (SELECT 1 FROM account_events e WHERE e.account_id = d.account_id
                                   AND e.kind = 'role_changed' AND e.event_id > r.account_events_after))
  OR NOT EXISTS (SELECT 1 FROM staff_sessions s JOIN staff_accounts a ON a.account_id = s.account_id
                 WHERE s.session_id = NEW.approver_session_id AND s.account_id = NEW.approver_account_id
                   AND a.status = 'active' AND a.role = 'administrator' AND s.credential_epoch = a.credential_epoch
                   AND a.username = NEW.approver_username AND a.display_name = NEW.approver_display_name
                   AND NEW.recorded_at >= s.created_at AND NEW.recorded_at < s.idle_expires_at AND NEW.recorded_at < s.absolute_expires_at
                   AND NEW.recorded_at >= s.reauthenticated_at
                   AND NEW.recorded_at < strftime('%Y-%m-%dT%H:%M:%fZ', s.reauthenticated_at, '+300 seconds'))
BEGIN SELECT RAISE(ABORT, 'case_number_floors: needs a designated second re-authenticated administrator confirming the latest proposal exactly'); END;

CREATE TRIGGER case_number_floors_no_update BEFORE UPDATE ON case_number_floors
BEGIN SELECT RAISE(ABORT, 'case_number_floors: append-only'); END;

CREATE TRIGGER case_number_floors_no_delete BEFORE DELETE ON case_number_floors
BEGIN SELECT RAISE(ABORT, 'case_number_floors: append-only'); END;

CREATE TRIGGER case_numbering_hold_clear BEFORE UPDATE OF held_by_backup, held_since ON case_numbering_hold
WHEN OLD.held_by_backup IS NOT NULL AND NEW.held_by_backup IS NULL
 AND NOT EXISTS (SELECT 1 FROM case_number_floors f WHERE f.backup_id = OLD.held_by_backup
                 AND (SELECT seq FROM sqlite_sequence WHERE name = 'cases') = f.floor - 1)
BEGIN SELECT RAISE(ABORT, 'case_numbering_hold: record a floor and raise the case sequence first'); END;

-- While the hold for a source-unavailable restore exists, a designated second approver can only ever receive the code
-- whose hash is in the authorisation statement (no administrator-issued code the issuer could read and use).
CREATE TRIGGER staff_setup_codes_designated_approver BEFORE INSERT ON staff_setup_codes
WHEN EXISTS (SELECT 1 FROM recovery_second_approvers d JOIN restore_reconciliations r ON r.reconciliation_id = d.reconciliation_id
             WHERE d.account_id = NEW.account_id
               AND r.backup_id IS (SELECT held_by_backup FROM case_numbering_hold WHERE id = 1)
               AND NEW.code_hash IS NOT d.enrolment_code_sha256)
BEGIN SELECT RAISE(ABORT, 'staff_setup_codes: a designated second approver enrols only with the code from the authorisation statement'); END;

CREATE TRIGGER cases_numbering_hold BEFORE INSERT ON cases
WHEN (SELECT held_by_backup FROM case_numbering_hold WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'cases: case numbering is on hold after a restore without its source'); END;

-- Case history review (source-unavailable restores). Every case present in the restored backup is flagged: its status
-- history may be missing changes made after the backup. A flagged case accepts no status change until a staff member
-- records what they verified, against the case's CURRENT revision and status. Acknowledging unknown history loss at
-- reconciliation never clears a flag.
CREATE TABLE case_history_review (
  case_number INTEGER NOT NULL PRIMARY KEY REFERENCES cases (case_number),
  backup_id   BLOB    NOT NULL REFERENCES backup_lineage (backup_id)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER case_history_review_insert BEFORE INSERT ON case_history_review
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (NEW.backup_id IS NOT (SELECT held_by_backup FROM case_numbering_hold WHERE id = 1)
      AND NOT (NEW.backup_id IS (SELECT lineage_head FROM recovery_path_activation WHERE id = 1 AND kind = 'reactivation_after_restore')
               AND NOT EXISTS (SELECT 1 FROM staff_accounts)))
BEGIN SELECT RAISE(ABORT, 'case_history_review: only by a source-unavailable reconciliation after unsealing, or by a re-activation'); END;

CREATE TRIGGER case_history_review_no_update BEFORE UPDATE ON case_history_review
BEGIN SELECT RAISE(ABORT, 'case_history_review: rows are never edited'); END;

CREATE TABLE case_history_reviews (
  review_id          INTEGER NOT NULL PRIMARY KEY CHECK (review_id >= 1),
  case_number        INTEGER NOT NULL REFERENCES cases (case_number),
  backup_id          BLOB    NOT NULL REFERENCES backup_lineage (backup_id),
  revision_seen      INTEGER NOT NULL CHECK (revision_seen >= 0),
  status_seen        TEXT    NOT NULL CHECK (status_seen IN ('Active', 'Awaiting', 'Ready', 'Documented')),
  verification_note  TEXT    NOT NULL CHECK (length(verification_note) BETWEEN 10 AND 500),
  actor_account_id   INTEGER NOT NULL REFERENCES staff_accounts (account_id),
  actor_username     TEXT    NOT NULL,
  actor_display_name TEXT    NOT NULL,
  actor_session_id   TEXT    NOT NULL CHECK (length(actor_session_id) = 22),
  reviewed_at        TEXT    NOT NULL CHECK (reviewed_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z')
) STRICT;

CREATE TRIGGER case_history_reviews_insert BEFORE INSERT ON case_history_reviews
WHEN NEW.review_id IS NOT (SELECT coalesce(max(review_id), 0) + 1 FROM case_history_reviews)
  OR NOT EXISTS (SELECT 1 FROM case_history_review WHERE case_number = NEW.case_number AND backup_id = NEW.backup_id)
  OR NEW.revision_seen IS NOT (SELECT coalesce(max(revision), 0) FROM case_events WHERE case_number = NEW.case_number)
  OR NEW.status_seen IS NOT coalesce((SELECT to_status FROM case_events WHERE case_number = NEW.case_number
                                      ORDER BY revision DESC LIMIT 1), 'Active')
  OR NOT EXISTS (SELECT 1 FROM staff_sessions s JOIN staff_accounts a ON a.account_id = s.account_id
                 WHERE s.session_id = NEW.actor_session_id AND s.account_id = NEW.actor_account_id
                   AND a.status = 'active' AND a.role IN ('officer', 'administrator') AND s.credential_epoch = a.credential_epoch
                   AND a.username = NEW.actor_username AND a.display_name = NEW.actor_display_name
                   AND NEW.reviewed_at >= s.created_at AND NEW.reviewed_at < s.idle_expires_at AND NEW.reviewed_at < s.absolute_expires_at)
BEGIN SELECT RAISE(ABORT, 'case_history_reviews: needs an open flag, the current revision and status, and an active staff session'); END;

CREATE TRIGGER case_history_reviews_no_update BEFORE UPDATE ON case_history_reviews
BEGIN SELECT RAISE(ABORT, 'case_history_reviews: append-only'); END;

CREATE TRIGGER case_history_reviews_no_delete BEFORE DELETE ON case_history_reviews
BEGIN SELECT RAISE(ABORT, 'case_history_reviews: append-only'); END;

CREATE TRIGGER case_history_review_cleared BEFORE DELETE ON case_history_review
WHEN NOT EXISTS (SELECT 1 FROM case_history_reviews r WHERE r.case_number = OLD.case_number AND r.backup_id = OLD.backup_id
                 AND r.revision_seen = (SELECT coalesce(max(revision), 0) FROM case_events WHERE case_number = OLD.case_number))
BEGIN SELECT RAISE(ABORT, 'case_history_review: record a history review for the current revision first'); END;

CREATE TRIGGER case_events_history_review_required BEFORE INSERT ON case_events
WHEN EXISTS (SELECT 1 FROM case_history_review WHERE case_number = NEW.case_number)
BEGIN SELECT RAISE(ABORT, 'case_events: case history must be reviewed after a restore without its source'); END;

-- Sealed-file backstop: while sealed, no case, authentication or account state can be written.
CREATE TRIGGER cases_sealed BEFORE INSERT ON cases
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER call_outcomes_sealed BEFORE INSERT ON call_outcomes
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER case_events_sealed BEFORE INSERT ON case_events
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER staff_restore_review_sealed BEFORE INSERT ON staff_restore_review
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER case_number_floors_sealed BEFORE INSERT ON case_number_floors
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER case_number_floor_proposals_sealed BEFORE INSERT ON case_number_floor_proposals
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER case_history_reviews_sealed BEFORE INSERT ON case_history_reviews
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER staff_sessions_sealed BEFORE INSERT ON staff_sessions
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER staff_accounts_sealed_insert BEFORE INSERT ON staff_accounts
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER staff_accounts_sealed_update BEFORE UPDATE ON staff_accounts
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER staff_setup_codes_sealed_insert BEFORE INSERT ON staff_setup_codes
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER staff_setup_codes_sealed_update BEFORE UPDATE ON staff_setup_codes
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER account_events_sealed BEFORE INSERT ON account_events
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER auth_log_sealed BEFORE INSERT ON auth_log
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER staff_reenrolment_sealed BEFORE INSERT ON staff_reenrolment
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

CREATE TRIGGER backup_lineage_sealed BEFORE INSERT ON backup_lineage
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;

PRAGMA user_version = 3;
```

## 3. Migration 4 — complete executable SQL

Applied in PR 8/9 inside one transaction after migration 3; ends with `PRAGMA user_version = 4`. It rebuilds
`case_events` with actor columns. Every trigger on another table that references `case_events`
(`case_history_reviews_insert`, `case_history_review_cleared`) is dropped before the swap and re-created afterwards
with text identical to migration 3, and `case_events_history_review_required` is re-created on the new table.

```sql m4

CREATE TABLE schema_facts (id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1), legacy_event_cutoff INTEGER NOT NULL CHECK (legacy_event_cutoff >= 0)) STRICT;
INSERT INTO schema_facts VALUES (1, (SELECT coalesce(max(event_id),0) FROM case_events));
CREATE TRIGGER schema_facts_fixed_u BEFORE UPDATE ON schema_facts BEGIN SELECT RAISE(ABORT,'schema_facts: fixed'); END;
CREATE TRIGGER schema_facts_fixed_d BEFORE DELETE ON schema_facts BEGIN SELECT RAISE(ABORT,'schema_facts: fixed'); END;
CREATE TABLE case_events_v4 (
  event_id INTEGER NOT NULL UNIQUE CHECK (event_id >= 1),
  case_number INTEGER NOT NULL REFERENCES cases (case_number),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  from_status TEXT NOT NULL CHECK (from_status IN ('Active','Awaiting','Ready','Documented')),
  to_status TEXT NOT NULL CHECK (to_status IN ('Active','Awaiting','Ready','Documented')),
  reason TEXT NOT NULL CHECK (reason IN ('draft_reviewed','caller_input_needed','caller_got_in_touch','returned_for_review','caller_reported_sending','reopened')),
  statement_version INTEGER CHECK (statement_version IS NULL OR statement_version >= 1),
  authority TEXT NOT NULL CHECK (authority IN ('case_review_token','staff_session')),
  recorded_at TEXT NOT NULL CHECK (recorded_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
  account_id INTEGER REFERENCES staff_accounts (account_id),
  actor_username TEXT CHECK (actor_username IS NULL OR length(actor_username) BETWEEN 3 AND 32),
  actor_display_name TEXT CHECK (actor_display_name IS NULL OR length(actor_display_name) BETWEEN 1 AND 64),
  session_id TEXT CHECK (session_id IS NULL OR length(session_id) = 22),
  PRIMARY KEY (case_number, revision),
  CHECK (revision > 1 OR from_status = 'Active'),
  CHECK ((from_status='Active' AND to_status='Ready' AND reason='draft_reviewed') OR (from_status='Active' AND to_status='Awaiting' AND reason='caller_input_needed')
      OR (from_status='Ready' AND to_status='Awaiting' AND reason='caller_input_needed') OR (from_status='Awaiting' AND to_status='Active' AND reason='caller_got_in_touch')
      OR (from_status='Ready' AND to_status='Active' AND reason='returned_for_review') OR (from_status='Ready' AND to_status='Documented' AND reason='caller_reported_sending')
      OR (from_status='Documented' AND to_status='Active' AND reason='reopened')),
  CHECK ((reason = 'draft_reviewed') = (statement_version IS NOT NULL)),
  CHECK ((authority = 'staff_session') = (account_id IS NOT NULL)),
  CHECK ((account_id IS NULL AND actor_username IS NULL AND actor_display_name IS NULL AND session_id IS NULL)
      OR (account_id IS NOT NULL AND actor_username IS NOT NULL AND actor_display_name IS NOT NULL AND session_id IS NOT NULL))
) STRICT, WITHOUT ROWID;
INSERT INTO case_events_v4 (event_id,case_number,revision,from_status,to_status,reason,statement_version,authority,recorded_at)
  SELECT event_id,case_number,revision,from_status,to_status,reason,statement_version,authority,recorded_at FROM case_events ORDER BY event_id;
DROP TRIGGER case_history_reviews_insert;
DROP TRIGGER case_history_review_cleared;
DROP TABLE case_events;
ALTER TABLE case_events_v4 RENAME TO case_events;
CREATE TRIGGER case_history_reviews_insert BEFORE INSERT ON case_history_reviews
WHEN NEW.review_id IS NOT (SELECT coalesce(max(review_id), 0) + 1 FROM case_history_reviews)
  OR NOT EXISTS (SELECT 1 FROM case_history_review WHERE case_number = NEW.case_number AND backup_id = NEW.backup_id)
  OR NEW.revision_seen IS NOT (SELECT coalesce(max(revision), 0) FROM case_events WHERE case_number = NEW.case_number)
  OR NEW.status_seen IS NOT coalesce((SELECT to_status FROM case_events WHERE case_number = NEW.case_number
                                      ORDER BY revision DESC LIMIT 1), 'Active')
  OR NOT EXISTS (SELECT 1 FROM staff_sessions s JOIN staff_accounts a ON a.account_id = s.account_id
                 WHERE s.session_id = NEW.actor_session_id AND s.account_id = NEW.actor_account_id
                   AND a.status = 'active' AND a.role IN ('officer', 'administrator') AND s.credential_epoch = a.credential_epoch
                   AND a.username = NEW.actor_username AND a.display_name = NEW.actor_display_name
                   AND NEW.reviewed_at >= s.created_at AND NEW.reviewed_at < s.idle_expires_at AND NEW.reviewed_at < s.absolute_expires_at)
BEGIN SELECT RAISE(ABORT, 'case_history_reviews: needs an open flag, the current revision and status, and an active staff session'); END;
CREATE TRIGGER case_history_review_cleared BEFORE DELETE ON case_history_review
WHEN NOT EXISTS (SELECT 1 FROM case_history_reviews r WHERE r.case_number = OLD.case_number AND r.backup_id = OLD.backup_id
                 AND r.revision_seen = (SELECT coalesce(max(revision), 0) FROM case_events WHERE case_number = OLD.case_number))
BEGIN SELECT RAISE(ABORT, 'case_history_review: record a history review for the current revision first'); END;
CREATE TRIGGER case_events_revision_sequence BEFORE INSERT ON case_events
WHEN NEW.revision IS NOT (SELECT coalesce(max(revision), 0) + 1 FROM case_events WHERE case_number = NEW.case_number)
  OR NEW.from_status IS NOT coalesce((SELECT to_status FROM case_events WHERE case_number = NEW.case_number ORDER BY revision DESC LIMIT 1), 'Active')
BEGIN SELECT RAISE(ABORT, 'case_events: revision or status out of sequence'); END;
CREATE TRIGGER case_events_event_id_sequence BEFORE INSERT ON case_events
WHEN NEW.event_id IS NOT (SELECT coalesce(max(event_id), 0) + 1 FROM case_events)
BEGIN SELECT RAISE(ABORT, 'case_events: event_id out of sequence'); END;
CREATE TRIGGER case_events_statement_version_monotonic BEFORE INSERT ON case_events
WHEN NEW.statement_version IS NOT NULL AND (EXISTS (SELECT 1 FROM case_events WHERE event_id >= NEW.event_id) OR EXISTS (SELECT 1 FROM case_events WHERE statement_version > NEW.statement_version))
BEGIN SELECT RAISE(ABORT, 'case_events: statement version not monotonic'); END;
CREATE TRIGGER case_events_no_update BEFORE UPDATE ON case_events BEGIN SELECT RAISE(ABORT, 'case_events: append-only'); END;
CREATE TRIGGER case_events_no_delete BEFORE DELETE ON case_events BEGIN SELECT RAISE(ABORT, 'case_events: append-only'); END;
CREATE TRIGGER case_events_legacy_closed BEFORE INSERT ON case_events WHEN NEW.authority = 'case_review_token'
BEGIN SELECT RAISE(ABORT, 'case_events: the shared review token can no longer record changes'); END;
CREATE TRIGGER case_events_actor_session BEFORE INSERT ON case_events
WHEN NEW.authority = 'staff_session' AND NOT EXISTS (
  SELECT 1 FROM staff_sessions s JOIN staff_accounts a ON a.account_id = s.account_id
  WHERE s.session_id = NEW.session_id AND s.account_id = NEW.account_id
    AND a.status = 'active' AND a.role = 'officer' AND s.credential_epoch = a.credential_epoch
    AND a.username = NEW.actor_username AND a.display_name = NEW.actor_display_name
    AND NEW.recorded_at >= s.created_at AND NEW.recorded_at < s.idle_expires_at AND NEW.recorded_at < s.absolute_expires_at)
BEGIN SELECT RAISE(ABORT, 'case_events: no active officer session for this change'); END;
CREATE TABLE status_change_activation (
  activation_id      INTEGER NOT NULL PRIMARY KEY CHECK (activation_id >= 1),
  kind               TEXT    NOT NULL CHECK (kind IN ('activated', 'suspended')),
  actor_account_id   INTEGER NOT NULL REFERENCES staff_accounts (account_id),
  actor_username     TEXT    NOT NULL,
  actor_display_name TEXT    NOT NULL,
  actor_session_id   TEXT    NOT NULL CHECK (length(actor_session_id) = 22),
  recorded_at        TEXT    NOT NULL CHECK (recorded_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z')
) STRICT, WITHOUT ROWID;
CREATE TRIGGER status_change_activation_sequence BEFORE INSERT ON status_change_activation
WHEN NEW.activation_id IS NOT (SELECT coalesce(max(activation_id), 0) + 1 FROM status_change_activation)
  OR (NEW.kind IS (SELECT kind FROM status_change_activation ORDER BY activation_id DESC LIMIT 1)
      AND NOT (NEW.kind = 'activated' AND (SELECT max(recorded_at) FROM status_change_activation)
                                          <= coalesce((SELECT max(reconciled_at) FROM restore_reconciliations), '')))
  OR (NEW.kind = 'suspended' AND NOT EXISTS (SELECT 1 FROM status_change_activation))
  OR NEW.recorded_at < (SELECT max(recorded_at) FROM status_change_activation)
BEGIN SELECT RAISE(ABORT, 'status_change_activation: out of sequence'); END;
CREATE TRIGGER status_change_activation_actor BEFORE INSERT ON status_change_activation
WHEN NOT EXISTS (
  SELECT 1 FROM staff_sessions s JOIN staff_accounts a ON a.account_id = s.account_id
  WHERE s.session_id = NEW.actor_session_id AND s.account_id = NEW.actor_account_id
    AND a.status = 'active' AND a.role = 'administrator' AND s.credential_epoch = a.credential_epoch
    AND a.username = NEW.actor_username AND a.display_name = NEW.actor_display_name
    AND NEW.recorded_at >= s.created_at AND NEW.recorded_at < s.idle_expires_at AND NEW.recorded_at < s.absolute_expires_at
    AND NEW.recorded_at >= s.reauthenticated_at
    AND NEW.recorded_at < strftime('%Y-%m-%dT%H:%M:%fZ', s.reauthenticated_at, '+300 seconds'))
  OR (NEW.kind = 'activated' AND NOT EXISTS (
    SELECT 1 FROM staff_accounts WHERE role = 'officer' AND status = 'active' AND failed_count < 100))
BEGIN SELECT RAISE(ABORT, 'status_change_activation: needs a re-authenticated administrator and an active officer'); END;
CREATE TRIGGER status_change_activation_no_update BEFORE UPDATE ON status_change_activation
BEGIN SELECT RAISE(ABORT, 'status_change_activation: append-only'); END;
CREATE TRIGGER status_change_activation_no_delete BEFORE DELETE ON status_change_activation
BEGIN SELECT RAISE(ABORT, 'status_change_activation: append-only'); END;
CREATE TRIGGER case_events_activation_required BEFORE INSERT ON case_events
WHEN NEW.authority = 'staff_session'
 AND ((SELECT kind FROM status_change_activation ORDER BY activation_id DESC LIMIT 1) IS NOT 'activated'
      OR (SELECT max(recorded_at) FROM status_change_activation)
         <= coalesce((SELECT max(reconciled_at) FROM restore_reconciliations), ''))
BEGIN SELECT RAISE(ABORT, 'case_events: status changes are not activated'); END;
CREATE TRIGGER case_events_history_review_required BEFORE INSERT ON case_events
WHEN EXISTS (SELECT 1 FROM case_history_review WHERE case_number = NEW.case_number)
BEGIN SELECT RAISE(ABORT, 'case_events: case history must be reviewed after a restore without its source'); END;
CREATE TRIGGER case_events_sealed BEFORE INSERT ON case_events
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;
CREATE TRIGGER status_change_activation_sealed BEFORE INSERT ON status_change_activation
WHEN (SELECT seal_id FROM restore_guard WHERE id = 1) IS NOT NULL
  OR (SELECT reconciliation_id FROM restore_pending WHERE id = 1) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'restore_guard: sealed backup or unverified reconciliation; run db:restore-reconcile'); END;
PRAGMA user_version = 4;
```

## 4. Recovery administrator authorisation (B-1, R10-1, R11-2) — policy

**Rule.** An administrator role in a restored backup proves only that the person *was* an administrator when the backup
was taken. The missing source could contain a later demotion, disablement or revocation. Source-unavailable recovery
therefore needs a current authorisation from outside the database. Without one, `db:restore-reconcile
--source-unavailable` refuses with `recovery_authorisation_required`, and the database stays sealed.

**Evidence: the authorisation statement.** This is a UTF-8 text file kept in the organisation's document store (the
store must not be the VoxCase host). A signed paper original can be referenced from it.

```text
VoxCase recovery administrator authorisation v2
backup-id: <32 hex — printed by db:status / by the refused command>
recovery-administrator: <username>
issued-at: <YYYY-MM-DDTHH:MM:SS.sssZ>
approver: <full name> | <organisational role>
approver: <full name> | <organisational role>
basis: <≥ 40 characters: how identity and CURRENT authority were verified (e.g. HR record, access-control register,
        in-person ID check) and that no later demotion, disablement or revocation is known>
second-approver: <username> | <SHA-256 of that person's enrolment code, 64 hex>   (0 to 3 lines; section 5)
```

**Approval process.**
1. The operator runs the command without a statement. It refuses and prints the backup id.
2. Two approvers prepare the statement: people with organisational authority over staff access (for example, the
   operations director and the data protection officer).
   - Neither may be the recovery administrator.
   - They must be two different people.
   - They verify the person's identity and current authority from records outside VoxCase.
3. The file is stored in the document store, which gives it a durable reference. Each approver independently computes
   its SHA-256.
4. The operator runs the command with `--authorisation-statement <file> --authorisation-sha256 <hex>
   --authorisation-reference <ref>`.

**What the software verifies, and what it cannot.**
- *Verified:*
  - the operator's SHA-256 matches the file;
  - the exact format, with each field once and exactly two approver lines;
  - the backup id is the sealed backup's;
  - the administrator is the named account, and is an active administrator in the backup;
  - issued-at is at or after the backup's `registered_at`, not in the future, and at most 7 days old;
  - the approvers are distinct (case-insensitive) and neither matches the administrator's username or display name;
  - the basis is at least 40 characters;
  - 0–3 `second-approver` lines: distinct usernames, distinct 64-hex digests, never the recovery administrator.
    Eligibility of each named account is then enforced by the database (section 5).
- *Recorded:* `recovery_authorisations` stores the receipt id, account, digest, reference, both approvers and issued-at.
  It is append-only, and can only be inserted while the database is sealed for this source-unavailable receipt.
- *Not verifiable:* signatures, and whether the approvers really approved. That is the organisational control this
  statement documents. The stored digest and reference let auditors produce and check the exact document later.

**Effects (unchanged from revision 9).**
- The recovery administrator stays active administrator, gets new unknowable credentials, is locked at 100 and flagged
  for re-enrolment, and receives the only one-time code (72 h).
- All other accounts are disabled or under review.
- Last-administrator protection is unchanged.

## 5. Case-number continuity, second approver and case history (R10-2, R11-2)

**Hold.** A source-unavailable reconciliation sets `case_numbering_hold` and does nothing else to numbering. While the
hold exists, the database refuses every case insert, and phone intake gets the database error.

**Acceptable independent evidence of the highest case number ever issued.** The evidence must be an artefact that
exists outside this database and its backups, and covers activity up to the time the lost source stopped being used.
- *Acceptable:*
  - the organisation's outgoing correspondence register (letters or emails to callers that quote case numbers);
  - a ticketing or CRM system that received case numbers;
  - a dated export or printout of the dashboard made after the backup.
- *Not acceptable:*
  - the restored database;
  - any backup older than the loss;
  - memory;
  - one administrator's assertion without an artefact.
- *Floor policy:* round the floor up to the next multiple of 1,000 above the attested high. Numbers are only
  identifiers, so a gap costs nothing, while reuse could misdirect a caller. The software enforces only
  `floor > attested_high ≥ known high-water mark`.

**Verification and approval (PR 7 routes).**
1. *Proposal (administrator A).* A records the attested high, the floor, a durable evidence reference, the evidence's
   SHA-256 and a 20–500 character description. A must have re-authenticated within the last 300 s.
   - The database refuses an attested high below the case numbers the file already holds, a floor not above it, and
     any proposal while no hold exists.
2. *Approval (administrator B).* B must be a different account, must be a **designated second approver** (below) with no
   `role_changed` event since the receipt, and must also have re-authenticated within the last 300 s.
   - B obtains the evidence independently, computes its SHA-256 and re-enters the attested high and digest *without*
     seeing A's values.
   - Only an exact match against the *latest* proposal is accepted. A mismatch returns `confirmation_mismatch` without
     saying which field differed.
3. The approval transaction records the floor, sets the sequence to `floor − 1` and clears the hold.
4. Proposals and floors are append-only, with actor snapshots.

**Designated second approver (R11-2).** B's identity and authority are established *before* the recovery and outside
the database, by the same two organisational approvers who sign the authorisation statement:

1. *Before the recovery.* Each intended approver B generates an enrolment code privately (at least 128 bits, for example
   `openssl rand -base64 24`), keeps it, and gives only its SHA-256 to the organisational approvers. The approvers verify
   B's identity and current authority the same way as for the recovery administrator, and add a
   `second-approver: <username> | <sha256>` line to the statement. The recovery administrator A never sees B's code.
2. *During the recovery, while still sealed.* The reconcile transaction inserts one `recovery_second_approvers` row per
   line. `recovery_second_approvers_insert` refuses the whole run (exit 2, still sealed) unless the account existed in the
   backup (`created_at` ≤ the backup's `registered_at`), was an active administrator with a password there, is not the
   recovery administrator, does not share the recovery administrator's display name (case-insensitive), and does not
   match an organisational approver's name. The table is append-only.
3. *After the recovery.* B is disabled or under review, locked at 100 and flagged like every other account. No session
   can exist for B. Becoming eligible needs these steps, in order:
   - A confirms B's review, explicitly enables B and installs B's code (`issueDesignatedApproverCode`). These are
     mechanical steps that A performs.
   - The authority for those steps comes from the statement, not from A:
     - while the hold exists, `staff_setup_codes_designated_approver` refuses any setup code for B whose hash is not
       the statement's;
     - an ordinary code that A would know is refused by the database;
     - enrolment with any other code is refused (`setup_code_mismatch`).
   - Only the person holding B's code can complete the enrolment. A is therefore never the sole authority on both sides:
     the organisational approvers chose B, and only B can become B.
4. *What A cannot do.*
   - An administrator that A creates or promotes after the recovery is never designated. Rows can only be inserted while
     sealed, and `case_number_floors_insert` requires a designation.
   - Demoting and re-promoting B disqualifies B, because of the role-change check.
   - Approval without B's live session is refused.
   - A cannot approve A's own proposal: `case_number_floors_insert` requires the approver to be a different account
     from the proposer.

**Same person, two accounts.** The database refuses a designated account that is the recovery administrator's account
or carries the same display name. It **cannot** detect one human who holds two differently named administrator
accounts in the backup. Ruling that out is part of the organisational approvers' identity check, and the statement's
`basis` must record it. This limit is policy, not enforcement.

**Evidence, identity checks, authorisation and audit trail for B.**

| Step | Evidence or check | Recorded as |
|---|---|---|
| B's identity and current authority | the organisational approvers verify them from HR records, the access-control register or an in-person ID check; they also confirm that B is not the recovery administrator | the statement `basis`; the statement digest and reference in `recovery_authorisations` |
| B's enrolment secret | generated by B; only its SHA-256 is in the statement | `recovery_second_approvers.enrolment_code_sha256` |
| Designation | inserted in the sealed reconcile transaction, together with the receipt and authorisation | a `recovery_second_approvers` row (append-only) |
| Review, enable, code install | performed by A in an administrator session with re-authentication | `account_events`: `restore_review_confirmed`, `enabled`, `setup_code_issued` (actor: A's administrator session) |
| Enrolment | B's own code | `account_events` `setup_completed` (actor `setup_code`) |
| Approval | B's live session, re-authenticated within 300 s; blind re-entry of the evidence values | a `case_number_floors` row with B's actor snapshot and session |

**No reliable evidence, no designated approver, or no designated approver who can enrol?** The hold stays and case
creation stays disabled. This also applies when a second active administrator exists but was not designated. There is
no override and no offline floor command. The only way forward is a new authorisation statement and a fresh restore and
reconciliation of the sealed backup to a new file.

**Case history flags.** In the same transaction, every case in the restored backup gets a `case_history_review` row,
and the receipt records `cases_flagged`.
- **Status changes.** A flagged case accepts no status change (409 `case_history_review_required`; the database also
  refuses).
- **Display.** The API returns `historyReview: { required: true, reason: "restored_without_source" }` *next to*, never
  inside, the CaseRecord. The dashboard and case view show it prominently.
- **Clearing a flag.** An active officer or administrator records a `case_history_reviews` row against the case's
  *current* revision and status, with a 10–500 character note of what they verified (for example, a call back to the
  caller). Only then can the flag be deleted.
- **What does not clear a flag.** `--acknowledge-unknown-history-loss` never clears one, and neither does the hold or the
  floor. A review records only what was verified; it does not claim the history is complete.

## 6. Preserved source: snapshot and two-phase reconciliation (R10-3, R11-1)

### 6.1 Lock or freeze: not claimed

No verified cross-platform lock covers the whole snapshot and reconcile.
- SQLite file locks are advisory on Linux and macOS. A process that ignores them, or opens the file without SQLite, is
  not stopped.
- Windows mandatory byte-range locks were **not run or verified**.

The design therefore does not rely on a lock or freeze. It relies on a stable snapshot as the only input, plus a
persistent fail-closed state. The probe is a best-effort detector of a running VoxCase server, which holds
`locking_mode=EXCLUSIVE`. **Snapshot verification proves that the copy equals the source at one moment. It never proves
that the source stopped changing, and S2 (`verified`) is never evidence that the source is immutable** (section 6.7).

### 6.2 States of the restored file

| State | Seal | Receipt | `restore_pending` | Verification row | Startup | Mutating offline commands |
|---|---|---|---|---|---|---|
| S0 sealed | set | none | NULL | none | refused `restored_backup_not_reconciled` | refused (reconcile exempt) |
| S1 committed, unverified | NULL | yes | = receipt | none | refused `restore_source_unverified` | refused `reconciliation_unverified` (reconcile = verify-only) |
| S2 verified | NULL | yes | NULL | `verified` | ok (or `ok_case_numbering_on_hold`) | allowed |
| S3 source changed (terminal) | NULL | yes | = receipt | `source_changed` | refused `restore_source_changed` | refused; reconcile returns exit 3 without writing |

**Transitions.** Only these are possible:
- S0 → S1: transaction T1;
- S1 → S2 or S1 → S3: transaction T2;
- S1 → S1: a crash, or a failed re-read.

The database enforces them:
- `restore_pending` can be set only while unsealed, for the latest unverified preserved-source receipt;
- it can be cleared only by a `verified` row with the receipt's fingerprint;
- verification rows are append-only and one per receipt;
- the 16 sealed backstops of migration 3 and the 2 of migration 4 fire on `seal_id IS NOT NULL OR restore_pending IS NOT NULL`.

A source-unavailable receipt never sets `restore_pending`, because there is no source to verify.

### 6.3 Timeline: when each thing becomes true

1. **Probe** (step 1 of the run).
   - Refuse if the source is missing, is not SQLite, has a `-journal`, or is not in WAL mode.
   - If a `-wal` exists, open the source `?mode=ro&readonly_shm=1`, never `immutable=1`. A busy or locked result is
     reported as `source_in_use`.
   - If there is no `-wal`, nothing is opened.
2. **Snapshot verified** (step 2).
   - Compute fingerprint A of the source: main file plus the authoritative WAL prefix. `-shm` is never read.
   - Copy the main file and `-wal` with `COPYFILE_EXCL` into a fresh 0700 directory.
   - Compute fingerprints B (source) and C (copy). The snapshot counts as **verified** only when A = B = C.
   - Make the copy 0444.
   - From here on, inspection, evaluation, the receipt and identity checks read only the snapshot.
3. **T1** (`BEGIN IMMEDIATE` on the restored file):
   - Write the receipt (`source_fingerprint` = A).
   - Clear the seal.
   - End all sessions.
   - Carry TOTP steps.
   - Run post-verification.
   - Re-fingerprint the snapshot: a change gives `snapshot_changed`.
   - Re-fingerprint the source: a change gives `source_changed_before_commit`.
   - Set `restore_pending` to this receipt.
   - **COMMIT.** The unseal and the receipt become durable here, together with `restore_pending`, never one without the
     others.
4. **Source verified** (T2, after COMMIT).
   - Read the source fingerprint twice. If the reads differ, report `source_changing` and write nothing (exit 4).
   - Otherwise insert `verified` (the fingerprint equals A, and the pending row is cleared) or `source_changed`.

### 6.4 Source change by window

| When the source changes | Detected by | Consequence for this attempt | Restored file | Next step |
|---|---|---|---|---|
| Before the command starts | nothing to detect | none. The snapshot, receipt and verification all describe the changed source. | S2 | none |
| During snapshot creation | A ≠ B or A ≠ C | invalid; refused (exit 1); snapshot discarded | S0, unchanged | **new snapshot**: re-run the same command once writers stop |
| During T1, up to the source recheck | the source recheck | invalid; rolled back (exit 2); snapshot discarded | S0, unchanged | **new snapshot**: re-run once writers stop |
| After the recheck, before COMMIT, at COMMIT, or after COMMIT before T2's read | T2 re-read ≠ A | **permanently prevents this attempt**. Before vs after COMMIT cannot be determined, so both are treated the same. | S3, terminal | restore the sealed backup to a **new** file; reconcile against the quiescent source |
| After T2's `verified` read | proof mode only (`source_mismatch`) | none for this attempt. The writes are after the data cutoff: they are **not** in the restored database and not covered by the receipt. | S2 | the response in section 6.7. The receipt is never read as covering the change. |

### 6.5 Exit codes and operator response

| Exit | Verdict | State after | Deterministic operator response |
|---|---|---|---|
| 0 | `RECONCILED`, `ALREADY_RECONCILED`, `RECONCILED_CREDENTIALS_INVALIDATED` | S2 (or source-unavailable, unsealed) | start the service |
| 1 | refusal, e.g. `source_in_use`, `source_changed_during_snapshot`, `NOT_ELIGIBLE` | S0 unchanged, or S2 for proof checks | fix the named cause; re-run |
| 2 | `FAILED_ROLLED_BACK`, e.g. `source_changed_before_commit`, `snapshot_changed` | S0 unchanged | stop every writer of the source; re-run (a new snapshot is taken) |
| 3 | `SOURCE_CHANGED_AFTER_SNAPSHOT` | S3 terminal | (1) stop every process that can write the preserved source; (2) keep this restored file and its snapshot for audit and delete neither; (3) restore the sealed backup again to a **new** file; (4) re-run `db:restore-reconcile` against the quiescent source |
| 4 | `RECONCILED_SOURCE_VERIFICATION_INCOMPLETE` | S1 | make the source readable and quiescent; re-run the **same** command. It only verifies, and ends at 0, or at 3 if the source changed. |

`db:status` reports `reconciliationPending` and the verification rows. PR 1 must copy this table into `docs/storage.md`
and the CLI contract.

### 6.6 Tests (scratch model; real files and separate processes on Linux only)

- *Real file-backed, separate writer processes:*
  - source changes before the command;
  - changes during snapshot copying;
  - changes during T1 at two points;
  - changes after the recheck and before COMMIT, at two points;
  - changes immediately after COMMIT;
  - changes after verification: the later write is present in the original source and absent from the restored
    database; proof against the changed source returns exit 1 `source_mismatch` with the section 6.7 response and an
    unchanged receipt; proof against the archived snapshot returns `ALREADY_RECONCILED`.
- *Crash and restart:*
  - SIGKILL during snapshot creation, then a new process re-runs: still sealed, the orphan snapshot directory is
    ignored, and a new snapshot is taken;
  - SIGKILL after COMMIT, then a new process re-runs verify-only: exit 0;
  - SIGKILL after COMMIT, then a writer, then a re-run: exit 3;
  - SIGKILL before the verification write;
  - an unreadable source at the re-read: exit 4, then a retry gives 0.
- *Scratch model:* the state matrix, the startup gates and the mutating-command refusals.
- *Windows:* **not run.** This is a PR 4 gate before activation is possible.

### 6.7 Data cutoff and source changes after verification

**The snapshot is the data cutoff of the restored database.** Everything the restored file contains from the preserved
source comes from snapshot A. A write to the original source after the snapshot, including a legitimate one by a writer
the operator failed to stop, is **not** in the restored database and is never imported later. S2 records only that
the source still matched A at the T2 re-read. It is not evidence that the source stays unchanged, and nothing in this
design makes the source immutable.

| Step | Who | Enforced? |
|---|---|---|
| Stop every writer of the original source (VoxCase server, scripts, sync tools, backup agents that write) **before** the run and keep them stopped | operator | policy. The probe detects only a running VoxCase server. |
| After exit 0: archive the preserved source with its `-wal` in a 0700 directory, files 0444 (0400 where the host allows), owned by the VoxCase service account, on the encrypted volume; never start a service on it | operator | policy; the command prints this duty with the cutoff fingerprint |
| Keep the archived source under the section 7 retention (it holds the same personal data as the snapshot) | operator | policy |

**Response when proof later reports `source_mismatch`** (exit 1, `RECEIPT_DOES_NOT_PROVE_RECONCILIATION`; the command
prints these steps):
1. The restored database is unaffected. It still reflects the cutoff; do not stop or roll it back for this reason.
2. Stop every process that can write the original source.
3. Re-run the proof against the archived snapshot. Expected: `ALREADY_RECONCILED`. If the snapshot was disposed, the
   result is `source_mismatch_snapshot_disposed_by_policy` (section 7) and the receipt plus the `verified` row are the
   record.
4. Treat the later writes in the original source as a **divergent copy**. Identify them by comparison with the snapshot.
   Anything still needed (for example a case update a caller was told about) is re-entered through the normal audited
   routes, attributed to the person who re-enters it. It is never merged, reconciled or replayed into the restored
   database.
5. Never reconcile against the divergent copy, never start a service on it, and keep it archived like the source.

## 7. Snapshot retention and privacy (D-3, R11-4)

A snapshot is a full copy of the live database at reconcile time, so it holds the same personal data (case records,
caller details, staff credential hashes and TOTP seeds).

| Control | Rule | Enforced by |
|---|---|---|
| Location | `restore-snapshots/` beside the database file, on the same encrypted volume | application |
| Permissions | directory 0700, files 0444, created with `COPYFILE_EXCL`; never opened read-write, so no `-shm` is created | application (POSIX modes). On Windows, ACL inheritance from the data directory is policy. |
| Who can access | only the VoxCase service account, which runs the server and the offline commands, plus the named operators who run restores, via `sudo -u` to that account; no group or other access; administrators of the web application have no access | host policy |
| Encryption at rest | full-volume encryption (LUKS, BitLocker or the provider's encrypted disk) for the data directory, covering the database, `-wal`, backups and snapshots | host policy (D-3, D-5) |
| Key custody | the volume key is held by the host's key service or escrowed with two named people (for example the operations director and the DPO); never stored on the same volume; recovery-key use is logged by the host | host policy |
| Minimum retention | not disposable while S0, S1 or S3; disposable only after `verified`, at least 30 days after `verified_at`, and after a backup registered later has been **completed** (section 7.1) | database (`restore_snapshot_disposals_insert`, foreign key to `backup_completions`); the command also re-verifies the backup file against its completion row |
| Maximum retention | dispose within 90 days of verification unless a legal hold is recorded; `db:status` lists overdue receipts (`snapshotDisposalDue`); nothing is deleted automatically | report: application; deadline: policy |
| Disposal | `db:restore-snapshot-dispose` names the completed backup file (`--backup`), re-verifies it, then writes an append-only row (receipt, snapshot fingerprint, completed backup, time) **first**, then removes the main file, its `-wal` copy and the directory. It refuses if that directory holds any other file. A crash in between leaves the row and the files, and re-running removes the files. **Disposal never authorises deleting the completed backup or its completion record**; no command deletes backups. | database + application |
| Orphans | a crash during snapshot creation leaves a directory bound to no receipt; it is never reused; the operator deletes it after confirming the restored file is still sealed | policy |
| S3 and abandoned attempts | the snapshot is never disposable through the command (the file is blocked); keep it with the abandoned restored file for audit; delete both together by hand under the same 90-day policy | database refuses; manual deletion is policy |
| Secure deletion | **not claimed.** Unlinking does not erase data on SSDs or on copy-on-write or snapshotting file systems. Host file-level backups or volume snapshots may hold further copies of the snapshot and its `-wal`. `restore-snapshots/` must be excluded from host file backups, or those backups must carry the same access, encryption and 90-day retention. Confidentiality after deletion relies on encryption at rest. | host policy |

**When a snapshot is no longer needed.**
- *For recovery:* once a later backup is **completed** and its file still verifies, because that backup contains the
  reconciled state. A registered backup that never completed proves nothing: its file may be missing, partial or
  unsealed.
- *For proof:* once 30 days have passed since verification. After that the receipt, the `verified` row (with its
  fingerprint) and the disposal row are the durable record.

**Proof after disposal.**
- Against the original, unchanged source: `ALREADY_RECONCILED`.
- Against a changed source: `source_mismatch_snapshot_disposed_by_policy` (exit 1, never success). The record shows a
  verified run and a policy disposal, but the reconciliation can no longer be re-proved.

### 7.1 Backup completion (required before disposal)

`backup_lineage` is written **before** the copy (the copy must contain its own id), so a lineage row means only that a
backup was attempted. Completion is a separate append-only manifest, `backup_completions`, written in the live database
only at the end:

1. register the id in `backup_lineage` (commit);
2. copy with the SQLite online backup API to `<final>.partial` (the final path and the partial must not exist);
3. switch the copy to rollback-journal mode and seal it with its own id (only once the recovery path is activated);
4. verify the partial: regular file, SQLite header, rollback-journal mode, no `-wal` or `-journal` beside it, exact
   schema fingerprint, `integrity_check`, lineage head = this id, seal state matches activation, file unchanged during
   the check;
5. rename to the final path (no overwrite);
6. verify the **final** file again and compare its SHA-256 with step 4;
7. insert `backup_completions` (backup id, SHA-256 of the final file, size, schema version, sealed, time). The file is
   verified once more before COMMIT.

| Failure | What remains | Completion | Disposal | Operator response |
|---|---|---|---|---|
| copy fails | lineage row only | none | refused | fix the cause; take a new backup (new id) |
| process dies during or after the copy | lineage row + `.partial` | none; `db:backup-complete` refuses a `.partial` path | refused | delete the `.partial`; take a new backup |
| seal or verification fails | lineage row; the partial is deleted | none | refused | fix the cause; new backup |
| rename fails | lineage row; the partial is deleted | none | refused | fix the cause; new backup |
| process dies after the rename, before step 7 | lineage row + final file | none | refused (`no_completed_backup_after_verification`) | run `db:backup-complete --backup <final>`. It re-runs step 4 on the final file and records completion; re-running it is idempotent. If the file does not verify, it is not a backup: keep the snapshot and take a new backup. |
| success | final file + completion row | yes | allowed (after 30 days) | — |

`db:status` lists `backupsWithoutCompletion`. At disposal the command re-verifies the named file and requires its
SHA-256 and size to equal the completion row; a missing, moved, truncated or modified file keeps the snapshot.

**Where the completion evidence lives.**
- `backup_completions` is a table in the **live** database. Its row for backup N is written only after N's final file
  has been verified (step 6), so backup N itself never contains its own completion row (the copy was taken in step 2).
- Immediately after the row commits, the command writes `<final>.completion.json` (0444) beside the artefact, with the
  same id, SHA-256, size, schema version, seal state and time. It is a copy, not the authority; a mismatch with an
  existing record refuses (`completion_record_conflict`), and `db:backup-complete` rewrites a missing one from the row.
- **If the live database is later lost:**
  - the completion rows of backups 1 … N−1 survive inside backup N (and every later backup), because each backup copies
    the live table;
  - the evidence for the newest backup N survives only as the artefact itself (re-verifiable at any time: exact schema,
    integrity, seal = lineage head) **plus** its `.completion.json`, provided the operator copied both off-host
    together (operator control);
  - snapshots belong to the lost database; nothing about them needs completion evidence afterwards. A database restored
    from backup N starts with no snapshot and needs a new completed backup before it could dispose of any later one.

| Layer | What it guarantees |
|---|---|
| Database constraints | a completion row only for a registered id, not before registration, with the schema version and seal state of this database, at most once, never edited or deleted; disposal only with a completion row whose backup was registered after `verified_at`, 30 days after verification, never sealed or pending |
| Application file verification | the seven steps above; refusal of `.partial` paths, sidecar `-wal`/`-journal`, wrong journal mode, wrong schema, failed integrity, wrong seal, a file changing during checks; at disposal: the named file re-verified and equal to its row, and the snapshot directory holding nothing else; a new backup never overwrites an existing one |
| Operator controls | copying each artefact and its `.completion.json` off-host; backup retention; restore drills; deleting failed `.partial` files; never deleting a completed backup because a snapshot was disposed |

**Tests (real file-backed; crashes are real child-process exits; Linux only):** copy failure; process exit after the
copy (partial left, hand-renamed partial refused); seal failure; verification failure; rename failure; process exit
after the rename, then `db:backup-complete` (recorded, completion record written, then idempotent); success (row and
completion record agree); a new backup never overwrites a completed one; the newest backup carries the earlier
backup's row but not its own; disposal refused for each incomplete case, for a modified, truncated or missing completed
file, before 30 days, and while the snapshot directory holds another file; allowed only with a completed, re-verified
backup, after which both completed backups and their completion records are byte-identical.

## 8. Phases: schema introduction vs sealing activation (R11-3)

**Everything that must be deployable before sealing is activated:**

| Feature | Ships in |
|---|---|
| Restore check, reconcile (preserved source, two-phase), `db:status` diagnostics, source-unavailable reconcile (B-1), `accounts:recover`, `sessions:end-all` | PR 4 (offline; dormant until activation) |
| Account review and approval (`restore_review_confirmed` per role; demoted or disabled accounts never regain privileges) | PR 7 |
| Administrator recovery and re-enrolment (setup codes, designated-approver codes) | PR 4 offline + PR 7 routes |
| Explicit enabling of reviewed accounts (never automatic; only the reviewed role) | PR 7 |
| Two-person case-number floor proposal and approval by a designated approver | PR 7 |
| Case-history review and flag resolution | PR 7 |
| Sign-in, so that re-enrolled staff can act at all | PR 5 API + PR 6 UI |

Migration 3 ships in PR 4 so that its schema can be reviewed on its own. `recovery_path_activation` is empty until the PR
7 release runs `db:activate-recovery-path`. That command is offline and mutating, needs a challenge from `db:activation-request`, a statement, a register export and a checkpoint signed by two approvers (section 8.1),
is recorded once and is permanent. Until then the database refuses every staff account and every seal.

| Release | Backup | Restore | Sign-in | Phone intake | Case management | Safe? |
|---|---|---|---|---|---|---|
| PR 1–3 (v2) | v2 backup as today | v2 procedure as today | none (`DASHBOARD_TOKEN` read-only) | as today | as today (2F rules) | yes |
| PR 4 (m3, dormant) | **plain, unsealed** v3 copy (`restore_guard_seal_requires_activation`), completion row with `sealed = 0` and `.completion.json`; `db:backup-complete` for retries | v2-style procedure (no seal, no accounts to protect), same documented limits as today | none: accounts refused by the database | as today | as today | yes. Startup refuses an activated file (`release_predates_recovery_path`). |
| PR 5–6 (auth API, sign-in UI) | plain copy, completion recorded | v2-style | routes exist but always fail generically (no account can exist) | as today | as today | yes |
| PR 7 deployed, **not activated** | — | — | — | — | — | startup refuses (`recovery_path_not_activated`, or `unactivated_database_in_activated_deployment` beside a marker). The service stays stopped until activation. |
| PR 7 activated (after B-1 approval, PR 7 route verification, trust roots provisioned, and a challenge, statement, register export and two-signature checkpoint that pass section 8.1, all under the protected trust anchor of section 8.3; the register entry published and verified, section 8.4) | **sealed**, completion row with `sealed = 1` | sealed procedure: restore-check, reconcile, two-phase verification, recovery routes | yes | yes; refused while a numbering hold exists (only after a source-unavailable recovery) | 2F rules; restored-case flags block status changes | yes |
| PR 8–9 (m4, switch) | sealed | as PR 7, with v4 pairs | yes | yes | officer writes after the PR 9 activation checks | yes |
| PR 10 | sealed | as PR 7 | yes | yes | `DASHBOARD_TOKEN` retired | yes |

**Rules.**
- No release enables sealing while the recovery path is incomplete. The database enforces this (no seal without an
  activation row), and so does each release's startup gate.
- Rolling back from PR 7 to PR 4–6 on an activated file is refused, so PR 7 must be fixed forward.
- Restoring a pre-activation (unsealed) backup on PR 7+ gives a file with no staff accounts and an empty activation
  table. An empty table is never accepted as proof that the file is new: see section 8.1.

### 8.1 Activation authorisation (pre-activation backup restored after activation)

**Problem.** After activation, an older backup taken before activation has an empty `recovery_path_activation` table,
exactly like a new database. If it were activated as new, case numbers given to callers after that backup would be
reused, and the cases it holds would look complete. A hash-chained register export proves only that it is internally
consistent, not that it is genuine or complete: a forged empty export is internally consistent too. Activation therefore
needs a **register checkpoint signed by two independent approvers**, verified against public keys provisioned outside
the host.

**Inputs** (flag names are proposals):
1. `db:activation-request` on the restored or new file. It records a random 32-byte challenge in `activation_requests`
   with the file's lineage head, and prints the challenge, lineage head, case sequence, highest case number and a
   valid-until time (24 hours).
2. `db:activate-recovery-path --statement <file> --statement-sha256 <hex> --statement-reference <ref>
   --register <export> --checkpoint <file> --checkpoint-signatures <file> --trust-roots <file>
   --release <label>` (after a trust-roots rotation also `--previous-trust-roots`, `--trust-rotation` and
   `--trust-rotation-signatures`, section 8.3). The pin and the register service are **never** command or environment
   input: they come only from the protected trust anchor (section 8.3). `--trust-roots-sha256`, `--anchor-path` and the
   other override names, `--register-store`, `--register-service`, `VOXCASE_ACTIVATION_TRUST_SHA256` and `VOXCASE_ACTIVATION_ANCHOR` are refused.

| Statement field | Value |
|---|---|
| header | `VoxCase recovery-path activation v1` |
| `kind` | `first-activation` or `reactivation-after-restore` |
| `deployment` | the deployment id of the register, the checkpoint and the trust roots |
| `activation-reference` | the new register reference; must equal `--statement-reference`; never used before |
| `database-lineage-head` | this file's latest backup id (printed by `db:activation-request`), or `none` |
| `release` | the release label |
| `issued-at` | not in the future, not older than 7 days, not before the lineage head was registered |
| `approver` | exactly two, distinct (name and organisational role); must be the two people who signed the checkpoint |
| `basis` | at least 40 characters: what was checked |
| re-activation only | `previous-activation` (time of the latest register entry), `attested-case-high`, `evidence-sha256`, `evidence-reference`, `case-floor` (> attested high) |

> **Focused-10 note (O4).** The `approver` row above is stale. The Focused-8/10 code requires each approver line as `<name> | <role> | <person-id>` and matches the two approvers to the two signers by person-id; display names are not compared (A18).

The register entry count and chain head moved from the statement into the signed checkpoint.

> **Focused-10 note (O3).** The v1 checkpoint below is superseded. The code accepts checkpoint v2 (17 fields, adding `backup-artifact-sha256`, `authorises-release`, `release-build-sha256`, `trust-roots-version` and `trust-roots-sha256`) and v3 (v2 plus `register-challenge`). Section A10 is authoritative.

**Signed register checkpoint.** A text file, header `VoxCase activation register checkpoint v1`, then exactly these
fields in this order:

| Field | Value |
|---|---|
| `deployment` | the deployment id; must equal the trust roots' |
| `checkpoint-sequence` | register entries + 1 (1 only for a first activation) |
| `previous-checkpoint-sha256` | the checkpoint digest stored in the latest register entry, or `none` |
| `register-entries`, `register-chain-head`, `latest-activation-reference` | the register as both approvers read it in the records system (`none` if empty) |
| `checkpoint-time` | later than the latest entry; not in the future; at most 24 hours old at activation; not before the challenge |
| `activation-challenge` | printed by `db:activation-request` on this file |
| `database-lineage-head` | printed by the same command |
| `authorises-reference`, `authorises-kind`, `statement-sha256` | the one activation it authorises |

The signature file has exactly two lines, `signature: <key id> <base64 Ed25519 signature of the exact checkpoint
bytes>`. The two key ids must differ, belong to two different people in the trust roots, and both signatures must
verify.

> **Focused-10 note (O2).** The v1 trust-roots format below is superseded by trust roots v2: a `version:` line and `approver: <key id> | <person-id> | <name> | <role> | <base64 SPKI>`. Section A9 is authoritative.

**Trust roots.** A text file: `VoxCase activation trust roots v1`, `deployment: <id>`, `genesis: none` or
`genesis: <reference> <checkpoint-sha256>` (register entry 1, written when the file is re-issued after the first
activation), then one line per approver, `approver: <key id> | <name> | <role> | <base64 SPKI Ed25519 public key>`, with
at least two different people and no key listed twice. The command uses the file only if its SHA-256 equals the pin in
the protected trust anchor (section 8.3).

**Command order.** Nothing is written until every check passes:
0. no override argument or variable (`trust_anchor_override_refused`, `register_store_override_refused`); the protected
   anchor present, protected, well-formed, approved and of this deployment (section 8.3);
1. trust roots present, equal to the anchor's pin, file well-formed (`trust_roots_missing`, `trust_roots_unavailable`,
   `trust_roots_pin_mismatch`, `trust_roots_invalid`);
2. checkpoint well-formed; two signature lines; two different key ids of two different people; both known; both verify
   (`checkpoint_missing`, `checkpoint_invalid`, `checkpoint_signatures_invalid`, `checkpoint_signers_not_independent`,
   `checkpoint_signer_unknown`, `checkpoint_signature_invalid`, `checkpoint_wrong_deployment`);
3. the statement checks of the table above;
4. the checkpoint authorises exactly this statement digest, reference, kind and lineage head; the statement's approvers are
   the signers; the time is valid (`checkpoint_does_not_authorise_this_statement`, `checkpoint_wrong_database`,
   `statement_approvers_not_signers`, `checkpoint_in_future`, `checkpoint_stale`);
5. the export equals the checkpoint: entry count, chain head, latest reference and previous checkpoint digest
   (`register_export_does_not_match_checkpoint`); sequence = entries + 1 and later than the latest entry
   (`checkpoint_sequence_invalid`); export readable, well-formed, chained, unambiguous, of this deployment; reference
   unused (`activation_reference_reused`); a first activation only with zero entries, no marker and `genesis: none`
   (`deployment_previously_activated`); a re-activation needs entries, names the latest entry's time, and entry 1 must
   match a set genesis (`activation_register_has_no_prior_activation`, `previous_activation_mismatch`,
   `register_genesis_mismatch`); a local marker must match the latest entry (`activation_register_inconsistent`);
6. the challenge exists in this file for its current lineage head, at most 24 hours old (`activation_challenge_unknown`,
   `activation_challenge_expired`);
7. one transaction: read the original case sequence, insert the row (with challenge, checkpoint digest and sequence), then
   raise the sequence to the floor and flag older cases (re-activation), and insert the `pending` publication row that
   holds the exact register entry (fixed before the transaction; it carries the checkpoint digest);
8. after COMMIT: write the deployment marker, then publish the entry to the external register and verify it (section 8.4).

**Original case sequence** (unchanged). In the activation transaction the command reads the `cases` `sqlite_sequence`
value once, before anything changes, and stores it in `case_sequence_before` (NULL only if no sequence row exists). The
command and the trigger apply the **same** rule to that **same** value:
- the trigger requires `case_sequence_before` to equal the live sequence at insert (the floor is applied only after the
  activation row, in the same transaction);
- for a re-activation both require `attested_case_high ≥ max(case_sequence_before, max(case_number), 3000)`, so a
  sequence above the highest case (or below it) cannot be bypassed;
- after the row: the command raises the sequence to `case_floor − 1` and flags every case below the floor. The database
  refuses any staff account while the sequence is below `case_floor − 1` or a case below the floor is unflagged, and
  refuses any new case numbered below the floor (`cases_reactivation_floor`, AFTER INSERT, so automatic and explicit
  numbers are both checked).

| Check | Database-enforced | Application-enforced | Organisational control |
|---|---|---|---|
| Authorisation exists | `kind`, statement digest, reference, challenge, checkpoint digest (32 bytes) and checkpoint sequence NOT NULL; sequence 1 for a first activation, ≥ 2 for a re-activation; CHECK ties the re-activation fields to the kind | statement present, digest, format, age, two distinct approvers equal to the signers, basis length, reference | approvers really approved; statement filed under its reference |
| Bound to this file and moment | `lineage_head` = latest `backup_lineage` id; the challenge must be in `activation_requests` with the same lineage head, issued at most 1 day before and not after `activated_at`; requests only before activation, with no accounts, unsealed, nothing pending, for the latest backup; requests append-only | checkpoint names the challenge and lineage head; challenge at most 24 hours old | no raw copies of the file between request and activation (limit L4) |
| Register state is genuine | — | two Ed25519 signatures by two different people listed in trust roots whose SHA-256 equals the pin read from the protected trust anchor (never from the command line or environment); export equal to the checkpoint | key custody; who can write the anchor; approvers read the real register before signing (limits L2, L3) |
| Original sequence | `case_sequence_before` = live sequence; attested high ≥ max(it, every case, 3000) | same value read once; same comparison before writing | evidence behind the attested high |
| Floor and history | no account until the sequence ≥ floor − 1 and every older case is flagged; no case number below the floor; re-activation flags only before any account | floor and flags written in the activation transaction | what reviewers check |
| Prior activations | — | sequence = entries + 1; previous checkpoint digest; reference unused; first activation only with zero entries, no marker, `genesis: none`; marker matches | the command publishes each entry through the anchor's register service by compare-and-append and verifies it (section 8.4); the custodian copies it to the second location and, after the first activation, re-issues the trust roots by an approved rotation |

**Replay of an older checkpoint.**

| Replayed | Refused by |
|---|---|
| older checkpoint + the current export | `register_export_does_not_match_checkpoint` (count, head, latest reference) |
| older checkpoint + its own (now truncated) export, on another file or a restored copy | `activation_challenge_unknown`: the challenge exists only in the file that issued it; the trigger refuses it too |
| the same, on the file that used it | `already_activated` |
| the same, more than 24 hours later | `checkpoint_stale` (or `activation_challenge_expired`) |
| the same, on the same host after a restore | `activation_register_inconsistent` (marker names a later entry) |
| older checkpoint with a new statement | `checkpoint_does_not_authorise_this_statement` |
| an unregistered raw copy taken after the request and before activation, within 24 hours | **not refused** (limit L4). Operator rule: only registered backups between request and activation; a registered backup changes the lineage head and voids the challenge |

**One first activation per deployment.** The genesis checkpoint has sequence 1, zero entries, `latest-activation-reference:
none`, `previous-checkpoint-sha256: none` and authorises `first_activation`. The command accepts a first activation
only with zero entries, no local marker and `genesis: none`. After the first activation the custodian re-issues the trust
roots with `genesis: <reference> <checkpoint digest>`, and the anchor moves to the next version by an approved rotation
(section 8.3).
From then on a first activation is refused even if both approvers sign a genesis checkpoint over an empty export (test
NH4), and every re-activation's export must begin with that entry. Residual: until the trust roots are re-issued, two
approvers who sign a false genesis checkpoint can still authorise a second first activation (limit L3).

**Tests (scratch model on real files, in-process, Linux):** see the activation suite in section 9.3.

### 8.2 Activation register, checkpoints and trust roots (custody organisational, verification cryptographic)

The register is the only record of prior activations that survives the loss of the host. The database does not hold
it. The command accepts an export only when it equals a checkpoint signed by two approvers whose keys are in the pinned
trust roots. The pin comes from the protected trust anchor (section 8.3). Who holds the keys and who can write the anchor
remain organisational controls.

| Aspect | Rule |
|---|---|
| Location | the organisation's document-management or records system, outside the VoxCase host, its volume and its backup storage; a second copy (signed PDF or export) in a separately administered location. Checkpoints, signature files and statements are filed next to the register |
| Owner | a named register custodian (proposed: the data protection officer), with the operations director as deputy; neither is the operator who runs the activation |
| Access | append: custodian only, after the checkpoint is signed and the activation has run; read: approvers and the operators who run restores; no deletion or edit rights for anyone |
| Content | header `VoxCase activation register v1`, the deployment id, then one entry per activation: number, reference, kind, activation time, lineage head, release, statement SHA-256, checkpoint SHA-256, chain value. `chain_n = SHA-256(chain_{n−1} + "\|" + the eight fields)`; `chain_0 = SHA-256(header + "\|" + deployment)` |
| Integrity | append-only; a mistake is corrected by a later annotation; versioning switched on; after each append the custodian records the new chain head in the second copy |
| References | unique per deployment, never reused, also after a failed or abandoned activation (annotated void) |
| Retention | at least as long as any restorable backup of the deployment exists, and for the life of the deployment; checkpoints, signature files and trust-roots versions are kept as long as the register |
| Fail closed | register, checkpoint, signatures or trust roots missing, invalid or conflicting (two different checkpoints with one sequence, export ≠ checkpoint, copies disagree, marker not matched) ⇒ no activation. There is no override |

| Approver keys and trust roots | Rule |
|---|---|
| Approvers | at least two different people named in the trust roots (proposed: operations director, data protection officer, deputy operations director; to be confirmed). Never the operator who runs the activation. The custodian may be one signer, never both |
| Key generation | each approver generates an Ed25519 key pair on a device they control (hardware token, or an encrypted key file with a passphrase), never on the VoxCase host; the private key never leaves their custody |
| Provisioning | each approver gives the public key and its SHA-256 fingerprint to the custodian in person or through the records system; the custodian assembles the trust-roots file; each approver confirms their fingerprint in writing; the file's SHA-256 is the pin |
| Surviving loss of host and database | (1) the records system, with the register; (2) the second register location; (3) the anchor (pin, version, register service, approval) in the deployment's configuration management, off-host, from which every host's protected anchor is provisioned; (4) a printed fingerprint sheet signed by the approvers. A new host takes the file from (1) or (2), the pin from (3), and compares both with (4) |
| Rotation | section 8.3: a rotation record naming the old and new SHA-256, signed by two approvers of the current file, and an anchor of the next version naming the record's SHA-256; the command verifies both. The genesis line is carried over; old versions are kept. The re-establishment ceremony below is the only other way |
| Checkpoint issuing | the custodian drafts the checkpoint from the register as it stands, the challenge and lineage head printed by `db:activation-request`, and the statement digest; each approver checks the register's count and chain head themselves, then signs the exact bytes |
| One checkpoint per sequence | the custodian never issues two different checkpoints with the same sequence while one is unused and unexpired; an abandoned activation voids its reference, and a new checkpoint for that sequence names a new challenge |

**New-host procedure** (the marker is gone):
1. Install the release. Configuration management provisions the protected anchor (section 8.3). Take the trust-roots
   file (and, for an anchor version above 1, its rotation record, signatures and the previous file) from the records system;
   compare the anchor's pin and the file with the printed fingerprint sheet. Any difference stops here.
2. Restore the file; run `db:status`; record its lineage head, sequence and highest case number, and that its activation
   table is empty and it has no staff accounts.
3. Run `db:activation-request` and record the challenge and valid-until time. Until activation, copy the file only by
   registered backups (a registered backup voids the challenge: repeat this step).
4. The custodian exports the register; the operator verifies the chain end-to-end and compares the head with the second
   copy. Any difference: the register is inconsistent; stop.
5. If the register has any entry, this is a re-activation: the approvers obtain independent evidence of the highest case
   number given out (section 5), set the attested high and a floor above it; the previous activation is the latest
   entry's time. A first activation is possible only with zero entries and `genesis: none`.
6. The custodian issues a new, unused reference; the approvers sign the statement; the custodian drafts the checkpoint
   (sequence = entries + 1); both approvers verify the register and sign it.
7. The operator runs `db:activate-recovery-path` with every input; the command fails closed.
8. The command publishes the entry through the register service and verifies it (section 8.4); if it reports `pending`, the
   operator runs `db:publish-activation` until it reports `published`. The custodian records the new chain head in the
   second copy. After a first activation, the trust roots are re-issued with the genesis line by an approved rotation.
9. The used checkpoint is now history: the next activation needs sequence n + 1 over the longer register, a new
   challenge and a new reference.

**Recovery when a checkpoint or keys are unavailable.** In every case the command refuses until the inputs exist; there
is no override and no single-person path.

| Situation | Response |
|---|---|
| Checkpoint lost before use | issue a new checkpoint (and a new challenge if the old one is older than 24 hours); the old one expires unused |
| Checkpoint lost after use | nothing is needed for later activations (the register entry holds its digest); record the loss as an annotation |
| Two different checkpoints for one sequence | register inconsistent: no activation until the custodian and approvers resolve it, annotate the register, and sign a fresh checkpoint naming a fresh challenge |
| One approver key lost | if at least two other people remain in the trust roots, they sign the rotation to a file without that key; otherwise as below |
| Both (all but one) approver keys lost | no activation. The organisation re-establishes the trust roots: its accountable officer appoints the approvers in writing; new keys are generated; fingerprints are confirmed in person and minuted; the minute, the new file and its pin are filed in the records system and configuration management; the old pin is retired. The register is unchanged, so the first checkpoint under the new roots must still equal the full register (a re-activation if any entry exists), and the genesis line is carried over |
| Key compromise suspected | as lost; in addition every checkpoint signed after the suspected time is void, activations since then are reviewed and the register is annotated |
| Trust-roots file or anchor lost everywhere | no activation until re-established as above; a missing, invalid or unapproved anchor is always a refusal |
| Register lost everywhere | no activation. The custodian reconstructs it from filed statements, checkpoints (each names the previous checkpoint digest and chain head) and markers; the reconstructed chain head must equal the head in the last filed checkpoint. If it cannot be reconstructed with certainty, no activation is possible with this command; the organisation records its decision as an open item |

**Limits (tested as LIMIT checks).** L1 (focused-2: a forged empty export was accepted) is **closed**: the export must
equal a checkpoint signed with keys from the pinned trust roots. The focused-3 gap (the pin was command input, so an
operator could pin their own keys) is **closed** (section 8.3, tests T1–T7). Remaining:
- **L2:** whoever can write the protected trust anchor (root on the host, or the configuration-management pipeline)
  can pin their own keys. Mitigation: the operator runs activation without root; anchor changes need two-person review
  in configuration management; new hosts compare the anchor with the printed sheet.
- **L3:** two approvers (or two compromised keys) who sign a false checkpoint are believed. Mitigation: each approver
  checks the register independently; key custody; the genesis line after the first activation.
- **L4:** an unregistered raw copy taken between `db:activation-request` and activation can be activated with the same
  artefacts within 24 hours. Mitigation: operator rule of step 3.
- **L5:** concurrent publication. The focused-4 client checked and then wrote the register file itself, and two hosts
  could leave two `entry: 1` lines. That protocol is **replaced**: the client never writes the register, and the
  backend performs one serialised compare-and-append (section 8.4). Against the model backend, two simultaneous host
  processes always give exactly one entry (test U12). **Remaining:** the real records system has not been tested. Its
  serialisation (transaction, conditional write or single writer) and the same concurrency test are PR 7 gates.

> **Focused-10 note (A12).** The rotation record above is v1. Focused-10 adds rotation record v2 (`rotation-kind`, `revoked-keys`) and the retired-versus-revoked distinction; v1 records are read as ordinary rotations with no revocation. Section A12 is authoritative.

### 8.3 Trust anchor: where the pin comes from

**Problem.** If the trust-roots SHA-256 is command input, whoever runs the command can supply their own public keys
together with their hash, sign their own checkpoint and activate. The pin would then authenticate nothing.

**Rule.** In production the pin, the trust-roots version and the register service come **only** from the protected
trust anchor, a file at a fixed path compiled into the release: `/etc/voxcase/activation-anchor.conf`. The path is not
configurable from the command line or the environment. The process entry point always uses the production anchor
location; another location can be passed only by in-process test code, never through the command entry point.

| Anchor field | Value |
|---|---|
| header | `VoxCase activation trust anchor v2` (focused-8; v1 anchors are refused) |
| `deployment` | the deployment id; must equal the trust roots' and the checkpoint's (`trust_anchor_wrong_deployment`) |
| `version` | 1 for the trust roots set up at the key ceremony; n + 1 after each approved rotation |
| `genesis-trust-roots-sha256` | SHA-256 of the version-1 trust roots set up at the key ceremony; never changes. For version 1 it must equal `trust-roots-sha256` |
| `trust-roots-sha256` | the pin: SHA-256 of the exact trust-roots file |
| `register-service` | endpoint of the register backend: `https://…/v1/registers/<id>` only; plain `http` is refused everywhere, including loopback (`register_service_not_https`); a file path is refused (section 8.4) |
| `approval` | version 1: `ceremony <minute reference>`; version above 1: `rotation <SHA-256 of the rotation record>` |

**Application-enforced checks** (every failure is a refusal; there is no override):

| Check | Refusal |
|---|---|
| any of `trustRootsSha256`, `trustAnchor`, `anchor`, `anchorPath`, `anchorOwnerUid`, `anchorSha256` supplied, or `VOXCASE_ACTIVATION_TRUST_SHA256` / `VOXCASE_ACTIVATION_ANCHOR` set, even with the correct value | `trust_anchor_override_refused` |
| `registerStore` or `registerService` supplied | `register_store_override_refused` |
| anchor file or its directory missing or unreadable | `trust_anchor_missing` |
| anchor not a regular file, a symlink, not owned by root (uid 0), or writable by group or others; the same for its directory | `trust_anchor_unprotected` |
| wrong header, field order or values; pin not 64 hex characters; store path not absolute; approval malformed | `trust_anchor_invalid` |
| version 1 without a ceremony reference; version above 1 without a rotation that verifies (below) | `trust_anchor_unapproved` |
| Windows (the ACL check is not implemented) | `trust_anchor_unsupported_platform` |
| trust-roots file not equal to the pin | `trust_roots_pin_mismatch` |

**Rotation (two-person approval, verified by the command).** A new trust-roots version comes into effect only when:
1. the custodian assembles the new trust-roots file, carrying over the genesis line;
2. the custodian drafts a rotation record: header `VoxCase activation trust-roots rotation v1`, then `deployment`,
   `from-version`, `from-trust-roots-sha256`, `to-version`, `to-trust-roots-sha256`, `register-service`, `effective-at`,
   `reason` (at least 10 characters);
3. two different approvers listed in the **previous** trust roots sign the exact record bytes (signature file of two
   lines, as for checkpoints);
4. configuration management deploys the anchor with `version` n + 1, the new pin, and `approval: rotation <record
   SHA-256>`. The change needs two-person review in configuration management.

At activation under a version above 1, the command needs `--trust-chain` (every trust-roots version and rotation step from
version 1; focused-8), `--previous-trust-roots`, `--trust-rotation` and `--trust-rotation-signatures`. It requires: the record's SHA-256 equals the anchor's approval; the previous file equals the
record's `from-trust-roots-sha256`; both signatures verify against two different people in the previous file; deployment,
versions (n − 1 to n), new pin and register service equal the anchor's. The new file must keep the previous file's
genesis line (`trust_roots_genesis_dropped`). Old files, records and signatures are kept in the records system.

**What this proves and what it does not.** Focused-8: the command verifies the **whole chain** from the genesis pin: version
1 must hash to `genesis-trust-roots-sha256`, and every later version must be approved by two different people of the
version before it (`trust_roots_genesis_mismatch`, `trust_anchor_unapproved`). A fabricated previous file therefore no
longer verifies (test Y6). The backend verifies the same chain from its own genesis pin (section 8.5). The check still
does not protect against someone who can write both the anchor and its genesis pin (limit L2).

**Organisational controls (not enforced by the command).**
- The operator who runs activation has no root on the host and cannot change configuration management alone.
- Anchor changes go through configuration management with two-person review. One reviewer is an approver; neither is
  the operator.
- Every anchor version, with its ceremony minute or rotation record, is filed in the records system. The printed
  fingerprint sheet lists every version's pin.
- New-host provisioning: configuration management writes the anchor (owner root, mode 0644, directory 0755). Before the
  first activation on that host, the operator and an approver compare its pin with the printed sheet.

**Tests (activation suite).** T1: attacker public keys plus the matching attacker hash as a command argument → refused.
T2: the same through the process entry point (argv). T3: no anchor → refused. T4: an attacker anchor path → refused.
T5/T5b: a command-line pin beside a genuine anchor, even the correct one → refused. T6: the environment variable →
refused. T7: attacker keys under the genuine anchor → `trust_roots_pin_mismatch`. T8–T15: unprotected, wrong owner,
symlink, malformed, unapproved, Windows, wrong deployment. T16–T23: missing, self-approved, attacker-signed, substituted
or mismatching rotations, and a dropped genesis line. T24: an approved version 2 → accepted. T25: a genuine version 1 →
accepted. The tests run unprivileged, with the owner set to the test account. Root ownership on a real host is a PR 7
gate.

### 8.4 Publication to the external register (pending state and compare-and-append)

**Problem.** The activation commits in SQLite; the register entry is written to an external system. The two cannot
be committed atomically, and this design does not claim they are. A crash, an unavailable register or a failed write
can leave a committed activation with no register entry. Two hosts can also try to publish the same next sequence. A
client that reads the register, checks it, then writes to it is not atomic: two clients can both pass the check before
either writes.

**Durable local mechanism.** The activation transaction also inserts the single `activation_publication` row (`id = 1`,
`status = 'pending'`) with:
- the exact register entry, built before the transaction (number, reference, kind, time, lineage head, release,
  statement digest, checkpoint digest, chain value);
- its SHA-256 and the register's previous chain head;
- the deployment, and the signed checkpoint bytes and signature file.

The row commits with the activation or not at all. Its triggers allow only pending → published, once, and nothing else
in the row ever changes. A conflict therefore cannot rewrite the entry, its sequence, its checkpoint or its
signatures. After COMMIT the command writes the deployment marker and publishes. `db:publish-activation` runs the same
publication in any later process.

**Register backend contract (required of the real records system; PR 7 gate).** The application never writes the
register. The backend named by the anchor (`register-service`) must offer two operations:

| Operation | Request | Result |
|---|---|---|
| `read` | — | the complete register text, entry count, chain head, deployment; or `rejected` with `register_chain_invalid` or `register_not_found` |
| `compare-and-append` | `deployment`, `expectedCount`, `expectedHead`, `reference`, `entry`, `checkpoint` (the signed bytes), `checkpointSignatures` (the two signature lines) | one of the results below, decided and applied as **one serialised operation** |

Both operations require an authenticated and authorised caller (see "Who may call the backend" below); otherwise `forbidden` and no change.

The backend checks, in this order, inside one serialised operation:
1. The register parses and its chain verifies from the genesis, and it ends with a line end. Otherwise:
   `rejected register_chain_invalid`.
2. The deployment equals the register's. Otherwise: `rejected wrong_deployment`.
3. The entry is well-formed: number = `expectedCount + 1`, its reference is `reference`, and its chain value is computed
   from `expectedHead`. Otherwise: `rejected entry_invalid`.
4. The signed checkpoint verifies against the backend's own trust roots and binds this entry (see "Independent
   verification by the backend" below). Otherwise: `rejected checkpoint_invalid`, `checkpoint_mismatch`,
   `checkpoint_signature_invalid` or `genesis_violation`.
5. If the register already has an entry with that number: `already_present` when it is byte-identical, else
   `conflict sequence_taken`.
6. If the register has fewer than `expectedCount` entries: `behind`.
7. If the register's head differs from `expectedHead`: `conflict head_mismatch`.
8. If the reference is already used: `conflict reference_used`.
9. The checkpoint's latest activation reference and previous-checkpoint digest must equal the register's last entry,
   and entry 1 must match a genesis line if the backend's trust roots have one. Otherwise: `rejected
   checkpoint_mismatch` or `genesis_violation`.
10. The register with the entry appended must still be a valid register (kinds, time order, unique references).
    Otherwise: `rejected entry_invalid`.
11. Write the new register durably (the durability point below), which advances the head, then reply `appended` with
    the new count and head.

The backend makes no change for any result except `appended`. Acceptable real implementations: a transactional
records service, a conditional write on a version or ETag (compare-and-swap), or one genuinely serialised writer.

**Who may call the backend (focused-6).** Knowing the expected count and head must never be enough to add an entry.
Two independent controls apply, and both are required: the caller must hold a publisher credential for this deployment,
and the request must carry a checkpoint that two approvers signed and that the backend verifies itself.

*Transport.* The backend serves HTTPS only, TLS 1.3, with mutual TLS. It has no plain-HTTP listener. The client refuses
an anchor whose `register-service` is not `https` (`register_service_not_https`), including loopback. Plain HTTP is
refused because without it:
- nothing authenticates the backend: anyone on the path could answer `appended` and serve a register that contains the
  entry, so the host's own read-back would succeed against a forged register;
- nothing authenticates the caller;
- requests can be read and altered in transit.

The client verifies the backend's certificate against a pinned register CA, not the system trust store, and checks the
host name (`register_service_untrusted`).

*Identity.*
- Each host holds a client certificate issued by a dedicated register client CA. This is not a public web CA.
- The certificate names a workload identity in its URI subject alternative name: `spiffe://voxcase/<deployment>/<role>`.
- Roles: `activation-publisher` (read and compare-and-append) and `register-reader` (read only, for custodian audits).
- An equivalent workload-identity system is acceptable if it has the same properties:
  - a per-host key that never leaves the host;
  - a short lifetime;
  - revocation;
  - an identity scoped to the deployment;
  - no shared bearer secret.

*Authorisation.* The backend holds an access policy per register. The custodian provisions it on the backend under
two-person review in configuration management. A client never supplies it. The policy states:
- the register's deployment and the SHA-256 pin of the backend's own copy of the trust roots;
- the publisher identities and the reader identities;
- revoked certificate serials.

For each request the backend checks, in this order:

| Check | Refusal |
|---|---|
| TLS 1.3 and a client certificate that chains to the client CA and is within its validity period | focused-8: the handshake completes and the request is answered `403 client_certificate_missing`, `_untrusted`, `_expired` or `_not_yet_valid`, with an audit entry (no bare reset) |
| the certificate profile (section 8.5) | `forbidden identity_ambiguous`, `certificate_not_client_auth`, `certificate_is_ca`, `certificate_key_usage_invalid` |
| a URI identity of the required form | `forbidden no_identity` |
| the serial is not revoked | `forbidden credential_revoked` |
| the identity's deployment equals the register's | `forbidden identity_wrong_deployment` |
| the identity is listed in the policy | `forbidden identity_not_authorised` |
| `compare-and-append` needs a publisher; `read` accepts a reader or a publisher | `forbidden read_only_identity` |

A refusal changes nothing. A policy or trust-roots copy that is missing or does not match its pin refuses every
operation with `backend_misconfigured`. The backend must log every authentication and authorisation refusal (identity,
serial, reason; never request bodies) for the custodian. Focused-8: the model backend writes every decision to an
append-only audit log (section 8.5); if it cannot, it refuses (`audit_unavailable`).

*Credential lifecycle.*
- **Provisioning.** The key is generated on the host and never leaves it. The custodian checks that the host belongs to
  the deployment before the client CA issues the certificate. Configuration management installs the CA file, the
  certificate and the key in `/etc/voxcase/register-client`. The directory and files are owned by root and not writable
  by group or others, and the key is not readable by others; focused-8 tightens this (section 8.5: publisher group, no
  writable or symlinked ancestor, no symlinked key, publisher not root, Windows refused). Otherwise the activation is refused before anything is
  written (`register_client_credentials_missing`, `register_client_credentials_unprotected`). A command-line or
  environment value for any of them is refused (`register_store_override_refused`).
- **Lifetime and rotation.** Certificates are short-lived. The organisation sets the lifetime; 30 days or less is
  proposed. A new certificate with a new serial is issued before expiry, and the old serial is revoked after the switch.
  An expired certificate is refused at the handshake.
- **Revocation.** The serial goes on the backend's revocation list and takes effect on the next request. The model
  re-reads the policy on every request. A real backend must state its bound, whether through a CRL, OCSP or a lifetime
  short enough to serve as revocation.
- **Client CA key.** Held offline by the custodian (organisational).

A stolen publisher credential alone cannot add an entry (independent verification below). The thief could replay a
genuine pending publication, which is idempotent and is exactly what the approvers authorised, or deny service. Revoke
the credential and investigate.

*Independent verification by the backend.* `compare-and-append` also carries the signed checkpoint and its two
signatures, as stored in the pending row. The backend verifies them against its own copy of the trust roots, which is
pinned by its policy and does not depend on the host:
- the checkpoint's SHA-256 equals the entry's checkpoint field;
- the checkpoint describes exactly this request: deployment; sequence = `expectedCount + 1`; register entries =
  `expectedCount`; chain head = `expectedHead`; reference, kind, statement digest and lineage head equal to the entry's;
- the checkpoint time is not after the entry's activation time and at most 24 hours before it;
- exactly two signature lines, from two different key ids belonging to two different people, each a valid Ed25519
  signature over the exact checkpoint bytes from a key in the backend's trust roots;
- at append time, the checkpoint's latest activation reference and previous-checkpoint digest equal the register's last
  entry;
- a genesis line in the backend's trust roots forbids `first_activation` and requires entry 1 to match it.

Failures give `rejected checkpoint_invalid`, `checkpoint_mismatch`, `checkpoint_signature_invalid` or
`genesis_violation`. The client reports all of them as `register_checkpoint_rejected`.

The backend cannot check:
- that the challenge was issued by the database (the host's triggers do that);
- the statement's content (it sees only the digest);
- whether the approvers checked what they signed (L3).

When the trust roots rotate, the custodian provisions the new copy and its pin on the backend in the same two-person
change as the anchor (section 8.3). Focused-8: the backend verifies every rotation record itself from its genesis pin and
refuses a rollback or substitution of its trust roots (section 8.5).

> **Focused-10 note (O8/R-1).** Focused-10 changed the append order to intent → evidence object → register (temporary file, fsync, rename, directory fsync) → high-water mark → challenge consumed → intent removed → (only when a witness adapter is passed in-process) witness compare-and-set → `appended`. The mutual-TLS model backend passes no witness (O9). The lost-reply retry below holds for the cases tested; gap R-1 (A12.5) records two cases where it appears not to after a rotation. Section A15.2 is authoritative for the order.

**Durability, lost replies and read-after-write.**
- **Durability point.** The backend may reply `appended` only after the entry is durable in the authoritative register,
  meaning it survives a process crash and a power loss. In a real records system that means committed to its durable log,
  or synchronously replicated as that system defines a durable commit. The model performs: the temporary file written
  and fsynced, renamed over the register, the directory fsynced, then the high-water mark replaced the same way. Only then
  is the reply sent. This sequence is the model's **intended** durability point on a local Linux file system; process
  crashes before and after the rename are tested, and injected fsync, directory-sync and rename failures (section 8.5)
  are tested. Power loss is **not** tested, so the model does not demonstrate power-loss durability (RB-3).
- **Lost reply.** If the append is durable but the reply is lost, the client sees `register_store_unavailable` and stays
  pending. Its retry sends the identical request and gets `already_present`, and nothing is appended twice.
- **Read-back.** The client's own read-back is mandatory whatever the reply. Only an exact entry found at its original
  position in a chain that verifies records `published`.
- **Read-after-write.** A `read` that follows an `appended` reply must include the entry. If reads come from replicas or
  caches, they must be linearizable: served by the primary, by a quorum, or with a read-your-writes token. A stale read
  fails safe: `register_verification_failed`, still pending, retry later.
- **Replicas and caches.** `compare-and-append` must run against the single authoritative copy, as a conditional write
  on the primary or a quorum. It must never run against a replica or cache, because two writers could then both win.
  Neither operation's responses may be cached (`no-store`). Failover must neither lose an acknowledged append nor elect
  a second winner.

**Client protocol** (`publishActivation`):
1. Check that the row matches the activation (entry digest, checkpoint digest, deployment); otherwise
   `publication_record_corrupt`. Load the client credentials (above).
2. Call `compare-and-append` over mutual TLS with the stored values, including the stored checkpoint and signatures.
   These are never recomputed from the current register.
3. Map the result:

   | Result | Outcome |
   |---|---|
   | `appended`, `already_present` | continue |
   | `conflict sequence_taken` | `register_conflict_sequence_taken` |
   | `conflict head_mismatch` | `register_conflict_head_mismatch` |
   | `conflict reference_used` | `register_conflict_reference_used` |
   | `behind` | `register_store_behind` |
   | `rejected` (chain, deployment, not found) | `register_store_inconsistent` |
   | `rejected entry_invalid` | `register_entry_rejected` |
   | `rejected` checkpoint or genesis reasons | `register_checkpoint_rejected` |
   | `forbidden` (403), or the backend refusing this host's certificate during the handshake | `register_access_denied` |
   | the backend's certificate not from the pinned CA, expired or for another name | `register_service_untrusted` |
   | `rejected backend_misconfigured`, `backend_unhealthy`, `storage_failure`, `audit_unavailable` or any state refusal of section 8.5 (503), no or bad reply, connection reset, or timeout (10 s) | `register_store_unavailable` |

   Focused-8: the backend requests but does not require a client certificate during the handshake, then answers an
   unauthorised peer with `403` and a reason, and audits it. The host therefore reports `register_access_denied` for a
   certificate from another CA (W22) rather than a connection reset.

4. Read the register itself and verify the whole chain locally, the deployment, and the exact entry at its original
   position. Later entries may follow it. Otherwise `register_verification_failed`. The backend's reply alone is never
   trusted.
5. Only then update the row to `published` with `published_at` and the verified digest.

Retries are idempotent. An entry that is already in the register (whether this host's earlier attempt wrote it, or the
reply was lost) gives `already_present`, so nothing is appended. This holds even after other hosts have appended later
entries.

**Model backend used in the tests** (scratch, not a production component). A separate Node process owns a directory of
register files and is their only writer. It serves HTTPS with mutual TLS on loopback, using test certificates made with
OpenSSL 3.0 (separate server, client and attacker CAs), and applies the policy, revocation list and independent checkpoint
verification above:
- each `compare-and-append` runs as one synchronous section (read, verify, compare, write temporary file, fsync, rename,
  fsync directory) with no await, so the process cannot interleave two requests;
- a second process on the same directory is refused by an exclusive lock file, and a stale lock after a crash also
  refuses until the custodian removes it;
- durability is an atomic rename on a local Linux file system, journalled by an intent file and followed by the high-water
  mark (section 8.5).

Not tested: power loss, network file systems, several machines sharing one directory, replicas, and the organisation's records system.

**States and policy.**

| State | Database | Startup | Commands | Operator response |
|---|---|---|---|---|
| no activation | no staff accounts or seals (section 8) | refused (PR 7) | activation allowed | — |
| `pending` | no staff account, no new case, no backup registration (triggers) | `activation_publication_pending` | `db:publish-activation` only; `db:backup` and the other mutating commands refused; another activation → `already_activated`; diagnostics allowed | run `db:publish-activation` until it reports `published`; on the codes below, call the custodian |
| `published` | normal rules | normal checks | normal | the custodian copies the entry and new chain head to the second location |

| Refusal while pending | Meaning | Response |
|---|---|---|
| `register_store_unavailable` | backend not reachable, or no reply (the write may or may not have happened) | restore the backend; retry. A retry is safe either way |
| `register_store_behind` | the register lacks earlier entries (an old copy is being served) | restore the current register; retry |
| `register_store_inconsistent` | the register does not verify, ends in a fragment, or belongs to another deployment | custodian investigates and annotates; retry |
| `register_conflict_sequence_taken` | another entry holds this number (another activation published first) | this activation can never complete. The file stays refused; it never served accounts, cases or backups. Restore again and re-activate with a new checkpoint |
| `register_conflict_head_mismatch` | the register has this many entries but a different history (it was replaced) | custodian investigates: either the register or the checkpoint is wrong; no activation until resolved |
| `register_conflict_reference_used` | the reference is already in the register | as sequence taken; the reference is void |
| `register_verification_failed` | the backend claimed success but the entry is not in the register read back | treat the backend as faulty; custodian investigates |
| `register_access_denied` | the backend refused this host's identity (not provisioned, wrong deployment, read-only, revoked) | custodian checks the backend log and the host's credential; re-issue or correct the policy; retry |
| `register_service_untrusted` | the service's certificate is not from the pinned register CA (or expired, or for another name) | do not retry against it; custodian investigates a possible impersonation or a CA change |
| `register_checkpoint_rejected` | the backend's own verification of the checkpoint failed | custodian compares the backend's trust roots with the anchor's pin; if they match, the checkpoint is not genuine: investigate |
| `register_service_not_https`, `register_client_credentials_missing`, `register_client_credentials_unprotected` | refused before anything is written | correct the configuration-managed anchor or credential directory |
| `publication_record_corrupt` | the row does not match the activation | treat the file as damaged; restore from a backup |

A locally `published` row whose entry is no longer in the register (an older register copy restored) gives
`register_publication_missing` from `db:publish-activation`. Startup does not contact the register, so this is detected
by that command or by the next activation, whose export must match the signed checkpoint.

**Failure injection, restart and concurrency (activation suite).**

| Case | Test | Result |
|---|---|---|
| failure before local commit | U1, U1b | rolled back: no activation, publication row or marker; the register untouched; retry succeeds once |
| crash immediately after commit | U2–U2g (separate process, exit 137) | activation and pending row committed, checkpoint and signatures byte-identical; startup, bootstrap, backup and direct case insert refused |
| register unavailable | U3–U3f (backend process stopped, then restarted; U3e/U3f: a rolled-back register copy is refused until the custodian re-baselines) | committed and pending; retry refused while unavailable; published once after restart; another restored copy on the same host refused |
| partial register write | U4–U4d (backend killed after writing its temporary file, before the rename); U4e | register byte-identical, no fragment; host pending; retry after restart appends once. A fragment written outside the backend makes it refuse (U4e) |
| register written, local completion fails | U5–U5c (host killed after the verified append); U5d–U5e (backend killed after the rename, reply lost) | pending; retry gets `already_present`, appends nothing, records completion |
| successful retry after restart | U6–U6d (new process) | appended once, verified, published; a second retry is a no-op |
| new-host recovery after a completed activation | U7–U7c | first activation on the new host refused; re-activation published as entry 2 |
| conflicting entry at the same sequence | U8–U8c | `register_conflict_sequence_taken`, deterministic on retry; row byte-identical; refused at startup |
| recovery after register advancement | U13–U13d | A appends entry 1 and crashes before completion; B publishes entry 2; A's retry finds its exact entry at position 1 of a valid 2-entry chain, appends nothing, records completion |
| changed prior head | U14, U14b | `register_conflict_head_mismatch`; register and row unchanged |
| broken chain | U15 | backend refuses (`register_chain_invalid`) → `register_store_inconsistent`; nothing appended |
| backend lies | U10 | reply `appended` without a write → the host's own read-back fails → not published |
| two publishers on one database file | U11 | the second process cannot open the file (exclusive SQLite lock) |
| **two hosts at the same instant** | U12–U12c (8 rounds; two independent host processes started at the same instant; backend critical section widened to 300 ms) | every round: both requests in flight together (start times 0–8 ms apart); exactly one `appended`; the other `register_conflict_sequence_taken`, pending, row byte-identical; register holds one entry 1. The winner varied between the two hosts |
| backend rules | V1–V12 (in-process calls of the model backend's core) | wrong deployment, unchained entry, wrong reference, append, idempotent repeat, sequence taken, head mismatch, reference used, behind, time order, fragment, missing line end, broken chain |
| single writer | V13–V15 (processes) | a second backend refused; a stale lock refuses until removed |
| override and misuse | U9–U9e | unactivated file; command-line register store or service refused; an anchor naming a file path instead of a service → `trust_anchor_invalid` |
| transport and authentication | W0–W4 (backend process) | each negative test reads the backend before and after, checks the exact status and reason, the register and high-water mark byte-identical, and the matching audit entry: plain HTTP gets no HTTP response; no client certificate, an attacker-CA certificate and an expired certificate get `403` with their reason |
| authorisation | W5–W9 | no URI identity, another deployment's publisher, an unlisted identity, a reader publishing, another deployment's reader reading, a revoked serial: each `forbidden` with its reason; a rotated certificate for the same identity is accepted |
| independent verification (valid publisher credential, correct count and head) | W10–W17 | no checkpoint; checkpoint signed with an attacker's keys under the approvers' key ids; one signature; the same signature twice; one character changed; genuine checkpoint replayed for another entry; wrong checkpoint digest; backend trust roots different from the host's: each rejected, register byte-identical |
| backend misconfigured | W18 | trust-roots copy not matching the policy pin → 503; host stays pending |
| client side | W19–W26 | impersonating service (certificate from another CA) → `register_service_untrusted`; host with only a reader credential, another deployment's credential, or a credential from another CA cannot publish; command-line credential paths refused; plain-http anchor → `register_service_not_https`; missing or unprotected credential files refuse the activation before anything is written; W24 the genuine publication then succeeds and the register holds exactly that one entry |

**Mutation checks.** Making the model backend check, then await, then write (a check-then-append race) fails U12 and U12c. V1–V12
also fail under that change, but only because they call the backend's core synchronously. Removing the head, sequence,
deployment, reference or line-end check, the lock, the client's read-back, or its conflict handling each fails at least
one named test. One mutant is equivalent: accepting the exact entry at any position cannot differ, because every entry
carries its number and the parser enforces numbering.

Focused-6 mutation checks (13). Each of these breaks at least one named W test:
- skipping authorisation;
- removing the read/publish separation, the identity deployment check or the revocation check;
- removing checkpoint verification or signature verification;
- accepting one signature or one signer;
- removing the checkpoint-to-entry binding;
- accepting connections without a client certificate;
- removing the backend's trust-roots pin check;
- a client that accepts any server certificate;
- a client that allows plain http (also caught by a contract check);
- a client that skips the credential-protection check.

**Classification.** These are **model-backend** tests: real separate processes, real files and real TLS on Linux,
against the scratch service. None ran against the organisation's register. A passing model test is not production
verification. RB-1 to RB-24 below are the mandatory PR 7 acceptance tests.

**Real-backend acceptance tests (mandatory PR 7 gate; none run).** No real backend exists yet. The model results
above are **not** production verification. Each test below must pass against the organisation's backend on its actual
storage and deployment topology before PR 7 can activate anything:

| Id | Test | Required result |
|---|---|---|
| RB-1 | two publishers, separate hosts, same expected sequence and head, at least 20 rounds with overlapping request windows proven by timestamps | every round: exactly one `appended`; the other gets a deterministic conflict that repeats on retry; the loser's row is byte-identical; the register holds one entry at that sequence |
| RB-2 | backend killed after the durability point, before the reply | client `register_store_unavailable`, pending; after restart the retry gets `already_present`; one copy of the entry |
| RB-3 | power loss or hard reset of the backend host (or storage) just after an `appended` reply was observed; and again just before | after the reset: first case, the entry is present; second case, either absent or present whole, never partial or corrupt |
| RB-4 | retry after the register has advanced: A appends and crashes before completion; B appends the next entry; A retries | `already_present` at A's original position; nothing appended; both chains verify |
| RB-5 | duplicate reference at a new sequence; different entry at a taken sequence | `reference_used`; `sequence_taken`; register unchanged |
| RB-6 | unavailability and recovery: backend unreachable, then restored | `register_store_unavailable` and pending while down; published exactly once after recovery |
| RB-7 | two service instances or hosts sharing the authoritative register: concurrent compare-and-append through different instances; read through instance B right after `appended` from instance A | one winner as in RB-1; the read includes the entry |
| RB-8 | failover of the register's primary during compare-and-append (if replicated) | no acknowledged append lost; never two winners |
| RB-9 | authentication and authorisation: no certificate, foreign CA, expired, revoked, wrong deployment, unlisted identity, reader publishing | all refused; register byte-identical; each refusal logged for the custodian |
| RB-10 | independent verification: missing checkpoint, attacker-signed, one signature, same approver twice, altered checkpoint, replay for another entry, wrong checkpoint digest, backend trust roots differing from the host's | all rejected; register byte-identical |
| RB-11 | transport: plain HTTP to every backend address; a server certificate not from the pinned CA | no plaintext service; client `register_service_untrusted` |
| RB-12 | one person holding two keys (two key ids, one person-id) signs both lines of a checkpoint | rejected by host and backend; register byte-identical |
| RB-13 | trust-roots rotation v1 → v2 → v3 provisioned on the backend; then v2 restored over v3; then v3 replaced by another file of the same version; then a v2 whose rotation record is signed by a fabricated previous file | rotation accepted from the genesis pin; each rollback, substitution or fabricated chain refused with every operation; register byte-identical |
| RB-14 | access policy: writable by others, owned by another account, a symlink; an older policy version restored after a revocation | each refused; the revoked credential stays refused |
| RB-15 | certificates: CA leaf, no clientAuth EKU, anyEKU, two URI SANs, keyCertSign only, a cross-deployment SAN | each refused with its reason and audited |
| RB-16 | checkpoints with CRLF, trailing space, leading zero, padded base64, unknown or reordered fields | rejected (canonical form) |
| RB-17 | checkpoint naming another release build, another trust-roots version or digest, another backup artefact | rejected |
| RB-18 | backend clock: checkpoint in the future beyond 5 minutes, older than 24 hours, older than the last accepted checkpoint; backend clock set back | each rejected; the clock rollback refuses every operation |
| RB-19 | storage faults on the real storage: fsync, directory-sync and rename failures injected around the durability point | the reply is never `appended`; retries never `already_present` until recovery; recovery rolls forward a verified append or quarantines |
| RB-20 | backend restarted after a kill right after the register write, before the state update | recovery re-verifies and rolls forward before serving; the host retry gets `already_present` |
| RB-21 | the register replaced by an older copy or one entry ahead of the state with no journal | quarantined; reads refused; the host never reports `register_publication_missing` from the rolled-back copy |
| RB-22 | audit log unwritable | every operation refused (`audit_unavailable`); no append without an audit entry |
| RB-23 | audit log content after RB-9 to RB-22 | one entry per decision, with peer certificate digest, serial, issuer and SAN; no request body, checkpoint bytes, signature or key material |
| RB-24 | host credentials on the production host: key group, writable or symlinked ancestors, symlinked key, publisher running as root, Windows | each refused before anything is written |

### 8.5 Focused-8: backend trust, state and evidence

Focused-7 found that approver independence was by key id, that the backend accepted a rolled-back or substituted trust-roots
copy or policy, that a directory-sync failure was retried as `already_present`, and gaps in certificate profile,
canonical form, signed fields, clock checks, client-key protection and audit evidence. This section states the rules that
replace those parts of sections 8.2 to 8.4. Where they differ, this section governs.

**Formats (one canonical byte form).** Trust roots, checkpoints, signature files, anchors, rotation records and the
release manifest are printable ASCII with LF line ends, exactly one final LF, no blank, leading-space or trailing-space
lines, and no doubled spaces; fields in a fixed order; hexadecimal lowercase; base64 must round-trip exactly (no altered
padding bits). A file that does not re-serialise to its own bytes is refused (`trust_roots_invalid`,
`checkpoint_invalid`, `checkpoint_signatures_invalid`, `trust_anchor_invalid`).

| File | Focused-8 content |
|---|---|
| trust roots v2 | header `VoxCase activation trust roots v2`; `deployment`, `version`, `genesis: none` or `genesis: <reference> <sha256>`; one `approver: <key-id> \| <person-id> \| <name> \| <role> \| <Ed25519 SPKI base64>` line per key, key ids ascending and unique. A person-id is the organisation's verified identifier (`^[a-z][a-z0-9]{1,15}:[a-z0-9][a-z0-9-]{2,31}$`, for example `hris:e1001`); the display name is never compared. At least two distinct person-ids. Only Ed25519 keys |
| checkpoint v2 | 17 fields: the focused-6 fields plus `backup-artifact-sha256` (`none` only when the lineage head is `none`), `authorises-release`, `release-build-sha256`, `trust-roots-version` and `trust-roots-sha256` |
| signatures | exactly two lines `signature: <key-id> <base64>`; two different key ids **and** two different person-ids (`checkpoint_signers_not_independent`) |
| anchor v2 | section 8.3, with `genesis-trust-roots-sha256` |
| release manifest v1 | header `VoxCase release manifest v1`; `release`, `build-sha256`; at a fixed path written by configuration management, owned by root, not writable by group or others (`release_manifest_missing`, `_unprotected`, `_mismatch`); the checkpoint must authorise exactly that release and build (`checkpoint_wrong_release`) |

**Activation request and lineage.** `db:activation-request` refuses a lineage head whose backup is not completed
(`activation_backup_incomplete`) and two lineage rows with the same registration time (`backup_lineage_ambiguous`; never
resolved by id order). The checkpoint names the completed artefact's digest (`checkpoint_wrong_backup_artifact`). A
newer backup cannot be registered while publication is pending (database trigger), so the published entry always names
the request-captured backup id.

**Backend state.** The backend holds, in its `config/` directory, owned by a configured service account, not writable by group or others,
not a symlink and with one link:
- `<id>.genesis`: the deployment and the SHA-256 of trust-roots version 1;
- `<id>.roots/vN.trust-roots`, and for N ≥ 2 `vN.rotation` and `vN.rotation.sig`: the full chain, verified from the
  genesis on every request;
- `<id>.policy` v2: `policy-version`, `publisher:`, `reader:` and `revoked: <issuer sha256> <serial>` lines.

It also keeps a **high-water mark** written only by itself (`state/<id>.hwm`): trust-roots version and digest, policy
version and digest, register count and head, last accepted checkpoint time and last receipt time. Before authorising and
again after loading the register, every request is refused with 503 if:

| Condition | Reason |
|---|---|
| high-water mark missing or malformed | `high_water_unavailable` |
| trust-roots version below the mark; same version, other digest | `trust_roots_rollback`, `trust_roots_substituted` |
| policy version below the mark (for example to un-revoke); same version, other digest | `policy_rollback`, `policy_substituted` |
| register shorter than the mark, or its head at the mark's count differs | `register_rollback` |
| register ahead of the mark with no journalled append | `register_state_unverified` (quarantine) |
| backend clock more than 5 minutes before the last receipt | `backend_clock_rollback` |

A higher trust-roots or policy version that verifies advances the mark. A deliberate re-baseline (for example after
restoring the register from the records system) is a custodian action under two-person review, never automatic.

**Certificate profile.** A client certificate is accepted only with exactly one URI SAN `spiffe://voxcase/<deployment>/<role>`
and no other SAN or duplicate extension (`identity_ambiguous`), extended key usage clientAuth and not anyExtendedKeyUsage
(`certificate_not_client_auth`), basic constraints not a CA (`certificate_is_ca`), and key usage digitalSignature only
(`certificate_key_usage_invalid`). Revocation is by issuer digest and serial.

**Time.** The backend uses its own clock: a checkpoint more than 5 minutes in the future (`checkpoint_in_future`), older
than 24 hours (`checkpoint_expired`), or not later than the last accepted checkpoint (`checkpoint_backdated`) is
rejected; an entry time outside the checkpoint window is `entry_time_invalid`.

> **Focused-10 note (O8).** Focused-10 adds the evidence object (after the intent) and challenge consumption (after the high-water mark) to this sequence; restart recovery completes both. See A15.2.

**Durability and recovery.** An append writes an intent record, then the register (temporary file, fsync, rename,
directory fsync), then the high-water mark, then removes the intent. Any failure in that sequence answers 503
`storage_failure` and marks the process **unhealthy**: every later request, including the retry, gets
`backend_unhealthy`, never `already_present`. On restart, recovery runs before the service listens: an intent whose
register entry is present and re-verifies is rolled forward (fsync, high-water mark); an intent not executed is discarded;
a register ahead of the mark without an intent, or behind it, is quarantined. Each outcome is audited.

**Audit.** `audit/audit.jsonl` is append-only and fsynced per entry. It holds one entry per decision: time, event, register,
result and reason, and the peer's certificate SHA-256, serial, issuer SHA-256 and SAN. It never holds a request body,
checkpoint bytes, signatures or key material. If an entry cannot be written, the request is refused
(`audit_unavailable`); after a register write, the backend also becomes unhealthy.

**Host credentials.** The publisher key must be a regular file (opened without following symlinks), owned by root, not
writable by group or others, and readable by group only when its group is the configured publisher group. Its directory
and every ancestor must be owned by root and not writable by group or others (sticky root-owned directories excepted),
with no symlink on the path. The publisher may not run as root (`register_client_runs_as_root`), and Windows is refused
(`register_client_unsupported_platform`).

**Tests (activation suite, model backend).** W0–W26 rebuilt (each negative test checks the backend answered before and
after, the exact status and reason, the register and high-water mark byte-identical, and the audit entry); X0–X36 backend
(person-ids and roots, rotation, policy, certificate profile, canonical form, signed fields, time, clock rollback, audit
failure, storage faults, restart recovery, quarantine and register rollback); Y1–Y25 host (person independence, roots
format, full chain, canonical form, release, credentials, lineage). The activation suite has 376 checks.

> **Focused-10 note (O6/C4).** The Focused-10 run counts **378** checks in the activation suite, not 376. The focused-8 mutation table below records a focused-8 result; it was not re-run as such in Focused-10, and this document does not claim that every earlier mutant is still detected. The Focused-10 probe (31 mutants) is in section C4.

**Mutation checks (focused-8, 24, all detected).** Each mutation was applied alone to a copy of the sources, and the
activation suite failed:

| Id | Disabled control | Failing tests |
|---|---|---|
| M1 | one person, two keys | C10 X1 Y1 Y1b; the suite then stops |
| M2 | backend trust-roots rollback | X8 X9b |
| M3 | backend trust-roots substitution | X7 |
| M4 | backend config writable by others | X10 X24 X24b X25 X25b X26 |
| M5 | policy rollback (un-revoke) | X13 X24 X24b X25 X25b X26 |
| M6 | revocation ignored | W9 W19 W20 W21 W22 X13 X24 X24b and 3 more |
| M7 | storage failure does not mark the backend unhealthy | X30 X31 X32 |
| M8 | EKU clientAuth not required | X17 X24 X24b X25 X25b X26 |
| M9 | CA leaf accepted | X18 X24 X24b X25 X25b X26 |
| M10 | ambiguous identity accepted | X15 X16 X16b X24 X24b X25 X25b X26 |
| M11 | canonical lines not enforced (padded, blank or doubled-space lines accepted) | Y5d Y5e; the suite then stops |
| M12 | base64 round-trip not enforced | X21 X24 X24b X25 X25b X26 Y10; the suite then stops |
| M13 | release/build binding ignored | Y11; the suite then stops |
| M14 | backend clock rollback ignored | X28 |
| M15 | checkpoint in future accepted | X25b |
| M16 | backdated checkpoint accepted | X27b X29 |
| M17 | any public key accepted (length, prefix and type checks removed) | X2c X2d Y4 Y4b Y4c |
| M17b | 44-byte non-Ed25519 key accepted (prefix and type checks removed) | Y4c |
| M18 | client key group not checked | Y15 Y16 |
| M19 | audit failure ignored | X29b |
| M20 | register rollback (count) ignored | U3e |
| M21 | publisher may run as root | Y17 |
| M22 | register directory-sync failure swallowed | X30 X30b |
| M23 | append intent not journalled (restart recovery cannot re-verify) | U5e X30b X31b X32b X33 X35 |

Three mutants are **equivalent** and are not counted: removing the key-type check alone (the 44-byte length and the
Ed25519 SPKI prefix already refuse every other key; M17 and M17b remove them together), removing the round-trip in
fixed-order records alone (once the canonical line rules and per-field validation pass, re-serialisation is the identity),
and skipping a directory fsync without failing (only power loss can observe it; RB-3 and RB-19). Where a row says that the suite
then stops, the mutant let a later shared fixture activate, so the remaining checks could not run.

**Still not shown by the model.** Power-loss durability, a network or replicated file system, the organisation's records
system, real HRIS person-ids, and the production owner accounts (tests use the test account, with `sudo` for the
root-owned cases). These are RB-12 to RB-24.

### 8.6 Focused-10: restored-backup completion, pending rotation, freshness, witness and evidence

Focused-9 found that a restored backup could never activate (N1), that a trust-root rotation while publication was pending
stranded the activation, that the backend high-water mark shares the register's administrative boundary, that no
trusted time exists, that approval evidence did not survive the intent journal, and that approvers were matched by
display name. This section governs where it differs from sections 7.1 and 8.1 to 8.5. Everything here is a **model**
result; the production gates are listed at the end of the section.

**N1 cause.** A backup artefact cannot contain its own completion row: writing the row changes the bytes the row
attests. A restored copy of backup *B* therefore always lacks *B*'s completion, so `db:activation-request` refused
`activation_backup_incomplete` and `db:backup-complete` refused `backup_receipt_without_completion_row`. Completion
evidence must live outside the artefact.

**Backup-completion receipt.** `db:backup` writes `<artefact>.receipt` (mode 0444, canonical ASCII, header
`VoxCase backup completion receipt v1`) with: deployment (from the protected anchor, or `unbound`), backup id,
artefact SHA-256 and bytes, schema version, sealed, lineage registered-at / entry count / digest, digest of the
completion rows inside the artefact, logical content digest, and completed-at. Completed-at is metadata: it is copied
into the restored completion row and authorises nothing.

Lifecycle of one backup id:

| Step | Live database | Artefact | Receipt | Restored database |
|---|---|---|---|---|
| `db:backup` registers | lineage row (id, registered-at) | — | — | — |
| copy, seal, verify | — | contains the lineage row, not its completion | — | — |
| completion | completion row committed only after the receipt is staged; a failure after COMMIT reports `evidenceWritten:false`, never an error for a committed row | unchanged | written beside the artefact | — |
| restore copy | — | — | read | the lineage head is *B*, no completion row for *B* |
| `db:restore-complete` | — | re-hashed | parsed, every field compared | completion row for *B* inserted with the receipt's completed-at |
| `db:activation-request` | — | — | — | captures lineage head *B*; the request, checkpoint (`database-lineage-head`, `backup-artifact-sha256`) and publication carry *B* |
| `db:publish-activation` | — | — | — | refuses `publication_wrong_backup` if the file's lineage head is no longer *B* |

`db:restore-complete` refusals, each leaving the database content unchanged: `backup_receipt_missing`, `_invalid`,
`_id_mismatch`, `_artifact_mismatch` (artefact or content digest), `_lineage_mismatch`, `_deployment_unbound`,
`_wrong_deployment`, `_sealed`; `restored_database_not_this_backup`, `restored_database_diverged`,
`backup_completion_conflict`. Repeating it is idempotent (`recordedEarlier`). An interrupted run (crash before COMMIT)
leaves no row and is retried. `db:backup-complete` decides conflicts before its transaction
(`backup_receipt_conflict`, `completion_record_without_completion_row`) and a retry writes a missing receipt with the
original completion time.

*Limitation (production gate):* the receipt is **unsigned and stored beside the artefact**. Anyone who can replace the
artefact can replace the receipt. It detects corruption and mix-ups, not a deliberate substitution. Production needs
the receipt signed by a backup-service key outside the host's control, or held by the storage provider
(object lock / WORM) and fetched from there on restore.

**Pending rotation: cause.** Host (`checkActivation`) and backend (`verifyCheckpoint`) both required the checkpoint's
trust-roots version to equal the current one, and there was no cancel or reapproval path: after an ordinary rotation a
pending publication was refused forever, a new request gave `already_activated`, and `db:backup` gave
`activation_publication_pending`.

**Rotation and revocation protocol.**

- Rotation record v2 adds `rotation-kind` (`ordinary` | `emergency`) and `revoked-keys`. A revoked key id or public key
  may never reappear in any later root set (`trust_roots_unapproved`).
- *Before commit* the host keeps strict equality: a rotation between signing and activation is refused
  `checkpoint_trust_roots_mismatch` with nothing committed, and the approvers re-sign under the current roots.
- *After commit (pending)* the backend accepts a checkpoint under an older version **only** if: the roots come from the
  backend's own approved chain (never from the request); the checkpoint is format v3 and names a backend register
  challenge issued for this register's exact count and head that is still open (not expired, cancelled, superseded or
  consumed by another entry); no **emergency** rotation lies between that version and the current one; and no signer
  is revoked. The challenge record — written by the backend before the rotation — is what proves order. A signer's
  checkpoint-time never does.
- Otherwise the explicit operator procedure is **reapproval**: `db:register-challenge` (issue, under the current
  roots), then two persons holding current keys sign a reapproval record (`VoxCase activation reapproval v1`: deployment,
  register, entry number and digest, checkpoint digest, statement digest, reference, current version and digest,
  challenge, time, reason of at least 40 characters), passed to `db:publish-activation`. The host checks it names the
  pending publication (`reapproval_does_not_match_publication`) and the backend checks it again independently
  (`reapproval_mismatch`, `reapproval_signature_invalid`). Revoked keys are not current keys, so they cannot reapprove.
- Emergency revocation: the original approval is dead (`register_checkpoint_signer_revoked` or
  `register_checkpoint_trust_roots_revoked`); its challenge reports `revoked`; the request is replaced only by
  reapproval. Nothing is left without a procedure.

What host and backend agree on: the backend is authoritative for the register chain, challenge state, current roots
and revocation set; the host verifies the roots chain from its protected anchor and refuses roots it cannot chain; the
published evidence object records the version, digest, signer key and person ids, historical-roots flag and any
reapproval, and the host compares it before marking the publication complete.

**Time and freshness decision.** No trusted wall clock is introduced. Freshness comes from the backend's one-use
challenge, bound to deployment, register id, count, head and trust-roots version, included in the signed checkpoint
(v3) and consumed atomically with compare-and-append (append order: intent → evidence object → register → high-water
mark → consume challenge → remove intent; restart recovery completes the last steps). A retry of an acknowledged
append is answered by the idempotent path only when the challenge was consumed by the same entry. Issue while one is
open is refused `challenge_open` unless `supersede`; `cancel` closes it; a register that advanced makes it
`challenge_stale`. Expiry (24 hours) uses the **backend's** clock [corrected by Focused-10 note O5: a fast backend clock expires a
challenge early; a slow or set-back clock keeps it acceptable for longer than intended, still subject to a valid
challenge, signatures and the exact head; expiry is not evidence of signing time]. Times kept
distinct: checkpoint-time (signer, signed but unverified), request time (host clock), backup registered/completed times
(host clock, metadata), challenge issued/expires (backend clock), register receipt time (backend clock); no external
timestamp exists in the model. No unsigned time authorises publication. Policy `challengeRequired` makes a fresh append
without a challenge fail `checkpoint_challenge_required`.

> **Focused-10 note (O5).** The sentence above about clock-based expiry is corrected in this copy (see the bracketed text). Expiry depends on the backend clock; a slow or set-back clock can keep a challenge acceptable beyond 24 real hours, and expiry does not establish signing time. Section A13.2 is authoritative.

**Independent high-water protection.** The backend's high-water file lives on the same host, filesystem and account as
the register. It detects accidental rollback and partial restores; it does **not** detect a coordinated rollback of
register, high-water file and state by anyone administering that host. A production witness must be a separate service
with its own administrators and backups that stores, per deployment and register id: count, head, trust-roots version
and digest, policy version and digest, checkpoint sequence and digest. Interface: authenticated `read` and
`compareAndSet(expected, next)`, monotonic (count never decreases; same count requires the same head), atomic, with the
backend acknowledging a client only after the witness acknowledged. Outage: appends refuse `witness_unavailable`;
a backend whose register is ahead of the witness after a crash pushes only the exact next state (`reconcileWitness`);
a witness **ahead** of the register is reported `witness_state_mismatch` (coordinated rollback detected) and needs
custodians. Evidence a real witness must provide: signed acknowledgements with its own sequence, an append-only log
exportable to auditors, an independent backup, and two-person-authorised restore. The model adapter is an in-memory
object labelled **SIMULATED**; it performs no file-system access and proves only the backend's call ordering.

> **Focused-10 note (O9/O10).** In the model, "acknowledging a client only after the witness acknowledged" holds only for in-process calls with the simulated adapter; the mutual-TLS backend passes no witness, and no command or startup step calls `reconcileWitness`. The production ordering is open decision C2-P1.

*Custodian reset record* (specified, not built): deployment, register id, old and new count/head, reason, external
incident reference, two custodian signatures by verified person-ids, witness sequence, and an audit entry on both
backend and witness. No single-person test helper is a production procedure.

**Approval evidence.** Before append the backend writes an immutable evidence object per position
(`VoxCase register evidence v1`): entry and its digest, checkpoint bytes and both signature lines, format, version and
digest, signer key ids and person ids, register challenge, historical-roots flag, any reapproval with its signatures and
signers. The entry references the checkpoint digest only; the object references the entry by position and digest (no
cycle). It survives intent-journal deletion, backend restart and host database restore. The host fetches it after
inclusion and refuses `register_evidence_mismatch` if it does not match the pending row. It is stored under the same
administrative boundary as the register: independent archive and backup are a production gate.

> **Focused-10 note (A14).** The evidence object does not hold the full historical trust-root set, the signed rotation chain, the challenge record or a host publication receipt; those are required of the production archive (A14.3).

**Person identity.** Statement approver lines are `Name | Role | person-id` (`<source>:<id>`); duplicate detection and
signer matching use person-ids, so a display-name spelling change is accepted and two names for one person are refused.
Person-ids are only as good as enrolment: the model has no identity source, so two person-ids are not evidence of two
people (production gate: verified enrolment from the HR source of record).

**Audit outside the handler.** 404s are audited (503 if the audit write fails); oversize bodies are audited (the
process becomes unhealthy if that write fails); a failed TLS-handshake audit marks the process unhealthy; a failed
recovery audit makes startup exit 4 (`refused recovery_audit_unavailable`).

**Model tests.** `focused10.mjs` F1–F7 (genuine `db:backup` files, real separate-process backend over mutual TLS).
**Not shown by the model:** a real witness, identity source, PKI, register backend, storage provider (object lock), or
power loss; evidence fsync is not observable (mutation G25 survives).

## 9. Cross-checks and enforcement audit

### 9.1 Pins and counts

- **R9 timestamp columns.** 31 columns in schema v4:
  - 25 included: the revision 9 sixteen, plus `recovery_authorisations.statement_issued_at`,
    `case_number_floor_proposals.proposed_at`, `case_history_reviews.reviewed_at`,
    `restore_source_verifications.verified_at`, `restore_snapshot_disposals.disposed_at`,
    `recovery_path_activation.activated_at`, `backup_completions.completed_at`, `activation_requests.requested_at` and
    `activation_publication.published_at`;
  - 5 excluded future deadlines;
  - 1 bounded by an included column: `recovery_path_activation.previous_activated_at` (CHECK: earlier than
    `activated_at`);
  - the derived TOTP bound is also included.
- **Objects** (including `sqlite_sequence`): v3 has 29 tables and 111 triggers; v4 has 31 tables and 121 triggers.
- **Structural schema fingerprints** (SHA-256 of the sorted `(type, name, tbl_name, sql)` rows; one shared constant for
  PR 4, PR 8, PR 9 and the tests):
  - v1 `bf605032c2a51d56a341c19f69eb2aba4e1899e71340adf85cc2f13a59976096`
  - v2 `011beba8362499f89beb0c90189d0f1f95293e5bca142b083ae3382e099fa568`
  - v3 `16b58ecd49157e7aec529d53028f432b4a8615a3a1a3d32cd59e7740280a6e53`
  - v4 `322bf6175eb420b2bd787c92979686241bfeeb4e1136ff97a27291debef3974a`

### 9.2 Policy versus enforced controls

| Requirement | Database-enforced | Application-enforced | Policy only |
|---|---|---|---|
| No startup or mutation until reconciled and verified | sealed backstops (seal or pending); state transitions | `startupPreflight`; `openForCommand` | — |
| The receipt covers the snapshot only | fingerprints NOT NULL; `verified` must equal the receipt's | double re-read; proof compares the stored fingerprint | — |
| Recovery administrator's current authority | authorisation only while sealed; unseal requires it | statement format, digest, age ≤ 7 days, approver distinctness | that approvers truly approved; signatures |
| Designated second approver | sealed-only insert; in the backup; not the recovery administrator, an approver or someone with the recovery administrator's display name; statement code only; no role change; not the proposer | statement parsing | B keeps the code private; one human with two accounts |
| Floor from independent evidence | floor > attested ≥ high-water mark; exact match; re-authentication within 300 s | blind re-entry | evidence quality; rounding to 1,000 |
| Restored history | status changes refused while flagged; review at the current revision | flag shown next to the CaseRecord | what the reviewer checked |
| Snapshot retention | 30 days, verified, later **completed** backup; append-only disposal | 0700/0444; record before unlink; overdue report | access, encryption, key custody, 90-day deadline, host backups, erasure |
| Activation order | no accounts or seals before activation; activation permanent | startup gate per release | B-1 approval before activation |
| Backup completion | completion only for a registered id, after registration, matching schema and seal state, once; append-only | copy, seal, verify, rename, re-verify; completion record beside the file; `db:backup-complete` retry; disposal re-verifies the file and deletes only the snapshot directory | off-host copies of artefact and completion record, retention, restore drills |
| Activation authorisation | digest, reference, kind, lineage head, challenge issued by this file for its lineage head within 1 day, checkpoint digest and sequence, original sequence, floor and flags | protected anchor (owner, mode, no symlink, format, approval, rotation signatures, deployment) and its pin; no override inputs; two Ed25519 signatures by two people; export = checkpoint; statement and checkpoint checks; marker | key custody; who can write the anchor (L2); approvers reading the real register; truth of the statement; no raw copies in the request window |
| Register publication | the pending row (exact entry, digest, previous chain head, checkpoint and signatures) commits with the activation; one row; only pending → published, with the verified digest equal to the entry's; permanent; no staff account, case or backup registration until published | the client never writes the register; HTTPS only, mutual TLS with a pinned register CA and protected client credentials; one compare-and-append with the stored count, head, reference, entry, checkpoint and signatures; its own read-back and chain verification before completion; startup, `db:backup` and other mutating commands refused while pending; `db:publish-activation` retry | backend (model only until PR 7): authentication, deployment-scoped publisher and reader roles, revocation, independent checkpoint and two-signature verification against its own trust roots, serialisation, durability point. Organisational: credential issuance and revocation, backend policy and trust-roots provisioning, client CA key custody, availability, copying to the second location |
| Data cutoff | — | cutoff printed; proof reports `source_mismatch` with the response | stopping writers; archiving the source 0700/0444; handling the divergent copy |

### 9.3 Consistency review (this revision)

| Item | Checked against | Result |
|---|---|---|
| Migration fingerprints | built migrations, the SQL blocks in this record, the shared pin constant, the m4 suite | v3 and v4 reproduce the pins from the record's SQL alone; one value in code, tests and record |
| Backup-completion workflow | section 7.1 steps, `db:backup`, `db:backup-complete`, the trigger | steps 1–7 match the code order; completion only after the final file verifies; retry idempotent |
| Snapshot-disposal trigger | section 7 table, `restore_snapshot_disposals_insert`, the command | 30 days, `verified`, completed backup registered after `verified_at`, unsealed and not pending; the command adds file re-verification and the directory check; neither deletes backups |
| Activation statement | section 8.1 table, the parser, the test helper | same fields; first activation rejects re-activation fields; register count and head now in the checkpoint, not the statement |
| Signed checkpoint and trust roots | section 8.1 tables, `loadCheckpoint`, `loadTrustRoots`, the test helper | same field order; two lines of signatures; genesis line; pin check before anything else is read |
| Trust anchor | section 8.3, `loadTrustAnchor`, `refuseTrustOverrides`, the CLI entry point, the test helper | same fields and approval forms; overrides refused before anything else is read; the process entry point never passes another anchor location (contract check) |
| Publication | section 8.4, `activation_publication` triggers, `publishActivation`, the model backend, `startupPreflight`, `db:backup`, `db:publish-activation` | entry fixed before the transaction and stored with it; backend check order as listed; completion only after the client's own read-back; the publication client contains no file-system calls and speaks only HTTPS with mutual TLS (contract checks); backend authorisation and checkpoint verification order as listed; the same pending test in database, startup and commands |
| Challenge binding | section 8.1, `activation_requests` triggers, the command | the same challenge and lineage head checked by command and trigger; 24 hours / 1 day |
| Original sequence | section 8.1, the command, the trigger | the same stored value and the same comparison in both; floor enforced afterwards by accounts and cases triggers |
| PR 4 / PR 7 release table | sections 7.1, 8, 8.1 | PR 4 records unsealed completions; PR 7 activation needs B-1, route verification, the protected anchor, trust roots, challenge, statement, register, signed checkpoint and verified publication |
| B-1 | section C2 (was section 10) | still **not approved** |

| Test class | Suites |
|---|---|
| Scratch model (in-memory or in-process on real files) | every suite except snapshot; the activation suite runs the command and direct SQL on real files in one process |
| Real file-backed, separate processes (Linux) | snapshot: writer processes, crash-and-restart, backup crashes as child-process exits; activation U2, U4, U5, U6, U11, U12 and U13: activation and publication in separate Node processes killed with exit 137 at the named point, restarted in a new process |
| Model register backend (separate process, Linux, mutual TLS) | activation U-series, V13–V15, W0–W26, X0–X36 and Y1–Y25: the scratch single-writer service, including the concurrency test U12 and the authentication, authorisation and independent-verification tests; V1–V12 call its core in-process |
| Real register backend | none: RB-1 to RB-24 are mandatory PR 7 acceptance tests |
| Real VoxCase repository | none |
| Windows | not run |

## 10. Open items (replaced)

> **Focused-10 note (O1).** The revision-11 list of open items is replaced by section C2 (open decisions) and
> section C3 (production gates) of this document. Nothing in it was dropped: each item is mapped in the
> traceability table (`review/traceability.md`).

## 11. Distinctions this design keeps

| Not the same as | Why |
|---|---|
| Snapshot verified ≠ source immutable | A = B = C proves that one copy equals one moment. Later changes are caught only by the T2 re-read; changes after that are after the data cutoff, outside the receipt and not in the restored database. |
| Backup registered ≠ backup completed | A lineage row is written before the copy. Only a completion row for a file that still verifies lets a snapshot be disposed. |
| Snapshot disposal ≠ backup deletion | Disposal removes the snapshot directory only. The completed backup it relied on is kept; no command deletes backups. |
| Hash chain ≠ authenticity | A chain proves only internal consistency; a forged export can be chained too. The command believes an export only when it equals a checkpoint signed by two people whose keys are in the pinned trust roots. |
| Pin on the command line ≠ trust anchor | Whoever supplies a key file can supply its hash. The pin is believed only from the protected anchor, which the operator cannot write. |
| Check-then-append ≠ compare-and-append | Reading the register and then writing it lets two clients both pass the check. Only one serialised operation that compares and appends gives a single winner. |
| Model backend ≠ real register | The scratch service shows the protocol works; it does not show the organisation's records system serialises appends. |
| Network access plus the expected head ≠ authority to append | The backend requires a publisher credential for this deployment and verifies the two approvers' signatures itself; a valid credential without a genuine checkpoint adds nothing. |
| `appended` reply ≠ published | The host records completion only after its own read-back finds the exact entry; a lost or false reply leaves it pending. |
| Display name or key id ≠ person | Two keys can belong to one person. Independence is by verified person-id (Focused-10 note: the model checks person-id format and distinctness only; verified enrolment is a production gate, A18). |
| Policy file ≠ policy state | A restored older policy file looks valid. The backend's high-water mark refuses a rollback or substitution of the policy alone (Focused-10 note: it does not detect a coordinated rollback of register, high-water mark and policy on the same host; that needs an independent witness, A15). |
| Rename-and-fsync in the model ≠ power-loss durability | Process crashes were tested; power loss was not. The real backend's durability point is an RB-3 gate. |
| Committed locally ≠ published | The activation commits before the external write. Until the entry is read back from the register, the database stays pending and refuses accounts, cases and backups. |
| Signed checkpoint ≠ truth | Signatures prove who vouched for the register state, not that they checked it. Approvers' independent checks and key custody remain organisational (L3). |
| Empty activation table ≠ new database | A pre-activation backup looks the same. Activation needs a statement bound to the file's lineage head, and a re-activation applies a floor and flags older cases. |
| Exit code ≠ startup protection | Exits 3 and 4 are informational. `restore_pending` and the backstops block startup and mutation even after a crash with no exit at all. |
| Backup administrator role ≠ current recovery authority | The role is necessary. Authority comes from the out-of-database statement, and the second approver is designated in that statement before recovery. |
| Acknowledged history loss ≠ complete history | `--acknowledge-unknown-history-loss` clears no flag. Each case needs a review recording what was actually verified. |
| Schema introduction ≠ sealing activation | PR 4 creates the schema with sealing and accounts refused by the database. Only the PR 7 activation enables them. |
# Part C — Registers

## C1. Control classification

One row per important control. "Model evidence" names checks in section C4; it is never production evidence (C5).

| # | Control | Label(s) | Model evidence | Production gate |
|---|---|---|---|---|
| 1 | Named accounts, roles and statuses in the schema | L1 | guard, run, recovery | — (PR 5–7 routes: L3) |
| 2 | Last-administrator protection | L1 | guard | — |
| 3 | Argon2id hash format | L1; parameters L5 | run, gate | C2-A1 |
| 4 | Password length and normalisation | L3 | — (request-size arithmetic only, run) | C2-A1 |
| 5 | TOTP step monotonic, one code per step | L1 | guard, gate | — |
| 6 | TOTP seed encryption and key custody | L3 | length only | C2-A2 |
| 7 | Failure delay, cap, disable at 100 | L1 (standalone model) | gate (27) | route tests in PR 5 |
| 8 | Sessions bound to credential epoch; deleted on role/status/epoch change | L1 | guard, recovery | — |
| 9 | Session idle and absolute durations | L3 | — | C2-A3 |
| 10 | Administrator re-authentication within 300 s | L1 | guard | — |
| 11 | Append-only `account_events` and `case_events` (v4); `auth_log` never edited | L1 | guard, m4seal, run | — |
| 12 | Session-actor proof for account events | L1 | guard | — |
| 13 | Migrations 3 and 4 executable, fingerprints pinned | L1 | record checker, fingerprint, pairs | — |
| 14 | Dormant schema until activation; activation permanent | L1 | activation, run | — |
| 15 | Publication-pending suspension | L1 | activation, focused10 F2 | RB-6 |
| 16 | Backup lineage before copy; completion only after verification | L1 | snapshot | RB-25 (proposed) |
| 17 | Completion receipt (unsigned, adjacent) and `db:restore-complete` | L1; provenance L4 | focused10 F1-1 to F1-22 | RB-25, RB-26 (proposed) |
| 18 | Restore reconciliation (preserved source, T1/T2) | L1 | snapshot, reconcile, pending, fingerprint | — |
| 19 | Source-unavailable reconciliation (B-1) | L1 model; L5 approval | recovery, reconcile | B-1 approval |
| 20 | Case-number floor (two administrators, blind re-entry) | L1 | recovery, guard | — |
| 21 | Snapshot retention minimum and report | L1; policy L5 | snapshot (D-3 checks) | D-3 |
| 22 | Trust roots v2 with person-ids; two-person signatures | L1 | activation, focused10 F6 | RB-12 |
| 23 | Protected trust anchor; overrides refused | L1 (test-account owner); root ownership L4 | activation Y-series | RB-24 |
| 24 | Key ceremony and anchor change review | L5 | — | C2-O1 |
| 25 | Register hash chain | L1 | activation | — |
| 26 | Signed checkpoint v2/v3 bindings (release, build, roots, backup artefact, challenge) | L1 | activation, focused10 F1-16, F2 | RB-10, RB-16, RB-17 |
| 27 | Register-service mutual TLS, SPIFFE roles, policy | L1 | activation W/X series | RB-9, RB-11, RB-14, RB-15 |
| 28 | Independent checkpoint verification by the backend | L1 | activation X-series, focused10 F2 | RB-10 |
| 29 | Rotation v2: ordinary vs emergency, revoked keys never return | L1 | focused10 F2-15 to F2-21 | RB-13 |
| 30 | Historical acceptance after an ordinary rotation (challenge-bound) | L1 | focused10 F2-9 to F2-13 | RB-27 (proposed) |
| 31 | Reapproval by two current non-revoked keys | L1 | focused10 F2-4 to F2-8, F2-14, F2-17 to F2-20 | RB-27 (proposed) |
| 32 | Lost reply after an append across a rotation (R-1): the exact retry answered from durable evidence under the receipt-time roots, writing nothing | L1 (Focused-11 model); production L4 | focused11 A, B, D, E (A21) | RB-27 (proposed), G-13, C2-P2, C2-P4 |
| 33 | Backend-issued challenge (bind, one open, cancel, supersede, consume, stale) | L1 | focused10 F2-22 to F2-34 | RB-28 (proposed) |
| 34 | Challenge expiry on the backend clock | L1; clock source L4 | focused10 F2-13 | RB-18, RB-28 (proposed) |
| 35 | Trusted timestamp authority | L3 (none exists) | — | C2-T1 |
| 36 | Evidence object per position, host comparison | L1 | focused10 F5-1 to F5-8 | — |
| 37 | Independent approval evidence archive | L4 | — | RB-29 (proposed) |
| 38 | Local high-water mark (accidental rollback) | L1 | activation, focused10 F4-1 | RB-21 |
| 39 | Witness check and compare-and-set in the append path | L2 (in-process simulation) | focused10 F3-0 to F3-9 | RB-30 (proposed), C2-P1 |
| 40 | Independent durable witness | L4 | — | RB-30 (proposed) |
| 41 | Custodian reset record | L3 | — | RB-31 (proposed), C2-O2 |
| 42 | Backend audit log, fail-closed, refusals outside the handler | L1; integrity L4 | activation X29b, focused10 F7 | RB-22, RB-23 |
| 43 | Host register credentials protected | L1 (test-account owner) | activation Y15–Y17 | RB-24 |
| 44 | Backend TLS key protection | L4 | — (no check in the model) | RB-32 (proposed) |
| 45 | Durable write order and fail-stop | L1 (call order only) | activation X30–X33, focused10 F2-29 | RB-2, RB-3, RB-19, RB-20 |
| 46 | Power-loss durability | L4 | — | RB-3 |
| 47 | Person-id matching of approvers to signers | L1 | focused10 F6-1, F6-2; activation | — |
| 48 | Verified enrolment of person-ids | L4; source L5 | F6-3 shows the limit | RB-33 (proposed), C2-O4 |
| 49 | Release build digest procedure | L4 | — | C3 G-11 |
| 50 | Restart recovery of an interrupted append under the receipt-time roots (roll forward, never under later roots) | L1 (Focused-11 model) | focused11 D, D-io, D-L1, D-L2 | RB-27 (proposed), RB-19 |
| 51 | Register commitment kept distinct from witness confirmation in the publication result (`registerCommitted`, `witnessConfirmed: false`) | L1 (Focused-11 model) | focused11 check -8 of each published case, W-5 | C2-P1, G-3 |
| 52 | Witness confirmation of networked publications | L3 (none: the networked backend passes no witness) | focused11 W-5 shows the absence | RB-30 (proposed), G-3 |

## C2. Open decisions

None of these is decided by this document. "Owner" is the role that must decide; no person is named because none is
named in the sources.

### C2.1 Decisions D-1 to D-6

**Status: none of D-1 to D-6 is approved.** "Proposed" means a written answer exists in this record and awaits a
decision; "unresolved" means no answer exists. No original Phase 2G review report was found: not in the repository,
its pull requests (#5, #6, #7, #11), its issues, or the Focused-6 to Focused-10 workspaces. The questions below
(except D-5) are worded as the Focused-11 request states them; for D-5 only the subject is known, and its original
wording **cannot be recovered** from the available sources. Nothing below is reconstructed beyond what is cited.

| ID | Original question | Proposed answer | Status | Depends on | Production implications |
|---|---|---|---|---|---|
| D-1 | Whether `ActivityEntry.revision?` is optional, including for legacy and intake activity | none. Facts only: `ActivityEntry` (`src/types/case.ts`, lines 66–72) has `title`, `caseId`, `at` and an optional `flagged`, and **no `revision`**; the client parser (`src/api/phoneCases.ts`, `parseActivity`) keeps only `title`, `caseId` and `at`; the server's intake activity (`server/src/intake/caseRecord.ts`, line 140) is `{ title, caseId, at }`, and its header says server bookkeeping (revision, statement version) is not put on the `CaseRecord`. Revisions exist server-side for case review (`server/src/review/transitions.ts`, `server/src/api/cases.ts`) | **unresolved** | the case-event history of migration 4 (legacy `case_review_token` events are closed after migration 4, `case_events_legacy_closed`); phone intake under a publication hold (refused with a database error, section 8) | whichever answer is chosen must say what legacy and intake entries carry, since they have no revision today; a required field would need a defined value or exemption for them. No PR may add the field until this is decided |
| D-2 | Whether TOTP is required for every staff role, including viewer | **yes, implied by the proposed schema**: the roles are viewer, officer and administrator, and `staff_accounts` allows status `active` only with a password hash, a TOTP seed and a TOTP step (migration 3 CHECK; A1), with no exemption by role. No separate written decision exists | **proposed** (by the schema design; not approved) | C2-A2 (TOTP seed encryption and key custody); PR 5 sign-in routes | if approved as designed, every viewer needs an enrolled authenticator before activation; if viewers are exempted, migration 3's CHECK and the A1 rules must change before PR 1 merges |
| D-3 | Actor snapshots, and restore-snapshot privacy and retention | **restore snapshots** (section 7): location, 0700/0444 permissions, access only by the service account and named operators; full-volume encryption and key custody as host policy; disposable only after `verified`, at least 30 days after it **and** after a later backup has been **completed**; disposal within 90 days of verification unless a legal hold is recorded (`db:status` reports `snapshotDisposalDue`; nothing is deleted automatically); `db:restore-snapshot-dispose --backup` writes an append-only row first and then removes the files; S3 and abandoned snapshots are deleted by hand under the same 90-day policy; secure deletion is **not** claimed. **Actor snapshots** (the actor username and display name copied into append-only `case_events`, `account_events` and `auth_log` rows): **no** retention, erasure or privacy rule exists in the sources | **proposed** for restore snapshots; **unresolved** for actor snapshots | C2-O3 (receipt and evidence-archive retention); D-5 (host policy for encryption and key custody); the legal-hold procedure, which is not defined | the 30-day minimum and the completed-backup rule are enforced by the database in the model **[L1]**; the 90-day maximum, access, encryption and key custody are policy that the deployment must evidence; append-only actor fields cannot be erased by any current command, so an erasure obligation, if one applies, needs a design before production |
| D-4 | The source, licensing and maintenance of the password blocklist | none. No blocklist, source, licence or update procedure exists in the repository or the record | **unresolved** | C2-A1 (password length and normalisation) | PR 5 cannot implement a blocklist check until a source, its licence and an update owner are chosen |
| D-5 | Production host and deployment requirements (subject only; **original wording not recoverable**) | none. The record cites D-5 once, with D-3, as "host policy" for encryption at rest (section 7). Related unnumbered statements: `server/README.md` (lines 219, 221) and `docs/storage.md` (lines 7–10, 392) | **unresolved** | D-3; the host requirements of A17 (G-8, G-10, G-12) | no production host may be chosen or described as approved until D-5 is restated by its owner and decided. Nothing in this record states it |
| D-6 | Administrator passkeys (WebAuthn), and the proposed library | none. No passkey, WebAuthn or library is named in the repository or the record | **unresolved** | D-2; the administrator re-authentication rule (A1) | administrators use password and TOTP in the current design; adding passkeys would change the account schema and PR 5, and the library must be chosen and reviewed first |

### C2.2 Protocol decisions

| ID | Decision | Why open | Evidence needed to close |
|---|---|---|---|
| C2-P1 | **Witness ordering.** Where the witness compare-and-set sits; local append succeeds but witness acknowledgement fails; witness advances but local operation fails or is lost; restart and retry; recovery without accepting a stale head (local or witness); who invokes reconciliation; proof that no client is acknowledged before witness confirmation | the model shows one ordering, in-process only, with a simulated witness (A15.2); no reconciliation caller exists (O10) | a written protocol; tests on the real witness and backend for each failure point, including crash at each step and lost acknowledgements; RB-30 |
| C2-P2 | **Lost reply across a rotation (R-1).** Whether the Focused-11 model semantics are adopted for production: the exact retry of a committed entry is answered from the backend's durable evidence under the roots recorded at receipt, writing nothing and needing no challenge; restart recovery rolls forward under those roots (A21) | reproduced and corrected in the model only (focused11, [L1]); not reviewed; the real backend has no such path | review and acceptance of A21.3 to A21.5; the same behaviour on the real backend and storage (RB-27), including every durable boundary of A21.5 |
| C2-P4 | **Committed under a later-revoked key.** What, if anything, follows when a retry or recovery reports `revokedSinceCommit` / `revokedSinceReceipt` (custodian review, register annotation, re-publication, or nothing) | the model only reports it (A21.3); no rule exists | a written rule and, if it requires an action, a test |
| C2-P3 | Whether historical acceptance (A12.3) should be kept or replaced by mandatory reapproval after every rotation | it adds a rule on the backend; reapproval alone would be simpler | organisational review of the trade-off |

### C2.3 Time

| ID | Decision | Evidence needed |
|---|---|---|
| C2-T1 | Whether production needs a trusted time source (for example a timestamp authority over evidence objects), and the backend clock source and monitoring | the decision; if adopted, its integration and tests; RB-18 |

### C2.4 Account parameters not fixed in the sources

| ID | Decision | Evidence needed |
|---|---|---|
| C2-A1 | Password minimum and maximum length, normalisation rule; Argon2id parameters | the values, recorded in this document before PR 5 |
| C2-A2 | TOTP seed encryption scheme and key custody | the scheme, key storage and rotation procedure |
| C2-A3 | Session idle and absolute durations | the values |

### C2.5 Organisational decisions

| ID | Decision | Evidence needed |
|---|---|---|
| B-1 | approve the source-unavailable recovery path and authority model (sections 4, 5) | written approval by the named owner |
| C2-O1 | key ceremony, custodian appointment and anchor change review | appointed custodians; ceremony minutes |
| C2-O2 | custodian reset authority for register and witness | appointed custodians; reset procedure using the record in A16 |
| C2-O3 | retention periods and locations for backup receipts and approval evidence archives (with D-3) | the decision and the storage arrangement |
| C2-O4 | authoritative identity source for person-ids and the enrolment procedure | the source of record and procedure |
| C2-O5 | who provisions the register-service policy, PKI and backend trust roots | the named roles |

## C3. Production acceptance gates (PR 7)

PR 7 cannot activate anything until every gate below passes on the real components. **No model test satisfies any
gate.** None has been run.

### C3.1 Real-backend acceptance tests RB-1 to RB-24 (verbatim from section 8.4)

| Id | Test | Required result |
|---|---|---|
| RB-1 | two publishers, separate hosts, same expected sequence and head, at least 20 rounds with overlapping request windows proven by timestamps | every round: exactly one `appended`; the other gets a deterministic conflict that repeats on retry; the loser's row is byte-identical; the register holds one entry at that sequence |
| RB-2 | backend killed after the durability point, before the reply | client `register_store_unavailable`, pending; after restart the retry gets `already_present`; one copy of the entry |
| RB-3 | power loss or hard reset of the backend host (or storage) just after an `appended` reply was observed; and again just before | after the reset: first case, the entry is present; second case, either absent or present whole, never partial or corrupt |
| RB-4 | retry after the register has advanced: A appends and crashes before completion; B appends the next entry; A retries | `already_present` at A's original position; nothing appended; both chains verify |
| RB-5 | duplicate reference at a new sequence; different entry at a taken sequence | `reference_used`; `sequence_taken`; register unchanged |
| RB-6 | unavailability and recovery: backend unreachable, then restored | `register_store_unavailable` and pending while down; published exactly once after recovery |
| RB-7 | two service instances or hosts sharing the authoritative register: concurrent compare-and-append through different instances; read through instance B right after `appended` from instance A | one winner as in RB-1; the read includes the entry |
| RB-8 | failover of the register's primary during compare-and-append (if replicated) | no acknowledged append lost; never two winners |
| RB-9 | authentication and authorisation: no certificate, foreign CA, expired, revoked, wrong deployment, unlisted identity, reader publishing | all refused; register byte-identical; each refusal logged for the custodian |
| RB-10 | independent verification: missing checkpoint, attacker-signed, one signature, same approver twice, altered checkpoint, replay for another entry, wrong checkpoint digest, backend trust roots differing from the host's | all rejected; register byte-identical |
| RB-11 | transport: plain HTTP to every backend address; a server certificate not from the pinned CA | no plaintext service; client `register_service_untrusted` |
| RB-12 | one person holding two keys (two key ids, one person-id) signs both lines of a checkpoint | rejected by host and backend; register byte-identical |
| RB-13 | trust-roots rotation v1 → v2 → v3 provisioned on the backend; then v2 restored over v3; then v3 replaced by another file of the same version; then a v2 whose rotation record is signed by a fabricated previous file | rotation accepted from the genesis pin; each rollback, substitution or fabricated chain refused with every operation; register byte-identical |
| RB-14 | access policy: writable by others, owned by another account, a symlink; an older policy version restored after a revocation | each refused; the revoked credential stays refused |
| RB-15 | certificates: CA leaf, no clientAuth EKU, anyEKU, two URI SANs, keyCertSign only, a cross-deployment SAN | each refused with its reason and audited |
| RB-16 | checkpoints with CRLF, trailing space, leading zero, padded base64, unknown or reordered fields | rejected (canonical form) |
| RB-17 | checkpoint naming another release build, another trust-roots version or digest, another backup artefact | rejected |
| RB-18 | backend clock: checkpoint in the future beyond 5 minutes, older than 24 hours, older than the last accepted checkpoint; backend clock set back | each rejected; the clock rollback refuses every operation |
| RB-19 | storage faults on the real storage: fsync, directory-sync and rename failures injected around the durability point | the reply is never `appended`; retries never `already_present` until recovery; recovery rolls forward a verified append or quarantines |
| RB-20 | backend restarted after a kill right after the register write, before the state update | recovery re-verifies and rolls forward before serving; the host retry gets `already_present` |
| RB-21 | the register replaced by an older copy or one entry ahead of the state with no journal | quarantined; reads refused; the host never reports `register_publication_missing` from the rolled-back copy |
| RB-22 | audit log unwritable | every operation refused (`audit_unavailable`); no append without an audit entry |
| RB-23 | audit log content after RB-9 to RB-22 | one entry per decision, with peer certificate digest, serial, issuer and SAN; no request body, checkpoint bytes, signature or key material |
| RB-24 | host credentials on the production host: key group, writable or symlinked ancestors, symlinked key, publisher running as root, Windows | each refused before anything is written |

### C3.2 Additions proposed by this consolidation (RB-25 to RB-33)

These numbers are **proposed** additions for review; they cover Focused-10 controls that RB-1 to RB-24 predate.

| Id | Test | Required result |
|---|---|---|
| RB-25 | backup receipt authentication: a receipt signed by (or held by) a service outside the VoxCase host's control; restore with a forged receipt written by the host account | the forged receipt is refused; only the independently authenticated receipt is accepted |
| RB-26 | recovery on the real storage with genuine artefacts: success, missing receipt, digest mismatch, id mismatch, corrupted receipt, repeated recovery, interrupted recovery, a second restore, publication against a different backup | each outcome as in A7.4 and focused10 F1, on the real storage |
| RB-27 | ordinary and emergency rotation while publication is pending, against the real backend, including restart of host and backend and the lost-reply cases of R-1 at each durable boundary of A21.5 | no activation stranded; exactly one entry; no `published` before the entry is re-read and its evidence matches; historical acceptance never crosses an emergency rotation; a revoked key authorises nothing new |
| RB-28 | challenge store on the real backend: issue, supersede, cancel, consume, stale, expiry with a skewed and a set-back backend clock, crash at each step | outcomes as in A13.1; the clock behaviour is measured and documented |
| RB-29 | approval evidence archive outside the backend's administrative boundary holding every item in A14.3; deletion or alteration attempted by the backend administrator | the archive keeps the original; the attempt is detected or prevented |
| RB-30 | independent witness: coordinated rollback of register and high-water state by the backend administrator; witness outage; each failure point of C2-P1 | rollback detected; no client acknowledged before witness confirmation; recovery never accepts a stale head |
| RB-31 | custodian reset with the two-person record of A16, audited on backend and witness | reset only with two verified custodians; both audits present |
| RB-32 | backend TLS private key and state directory permissions on the production host | refused or alarmed when readable by others, writable by others, or symlinked |
| RB-33 | verified enrolment: two person-ids for one human; an unenrolled person-id | refused |

### C3.3 Other production gates

| Gate | Required evidence | Related |
|---|---|---|
| G-1 B-1 approved | written approval | C2.5 |
| G-2 independently authenticated backup receipt with protected retention | RB-25, RB-26 | A7.6 |
| G-3 independent witness and custodian reset | RB-30, RB-31, C2-P1 closed | A15, A16 |
| G-4 independent evidence archive | RB-29 | A14.3 |
| G-5 verified person enrolment | RB-33, C2-O4 | A18 |
| G-6 real register backend, challenge store and clock | RB-1 to RB-24, RB-27, RB-28 | A11–A13 |
| G-7 PKI for the register client CA and backend | RB-9, RB-15, C2-O5 | A11 |
| G-8 power-loss durability | RB-3 | A17 |
| G-9 audit integrity outside the backend host | RB-22, RB-23 and an integrity mechanism | A17 |
| G-10 check-then-use review of protected-file reads on the production host | review record | A17 |
| G-11 release build digest procedure | written procedure; a test with a wrong build | A17 |
| G-12 TLS key permissions | RB-32 | A17 |
| G-13 R-1 resolved on the real backend | C2-P2 and C2-P4 closed; RB-27 passed on the real backend and storage (the Focused-11 model fix is not production evidence) | A12.5, A21 |
| G-14 Windows: refused until an ACL check exists | — | §8.3 |

## C4. Test and mutation evidence (isolated model, Focused-11)

### C4.1 Counts

Run: `runall11.sh` in the isolated Focused-11 model workspace (audit11, a copy of the Focused-10 workspace with the R-1
correction), Node 26, Linux; summary `logs/summary.txt`. **1,651 checks passed, 0 failed, 0 suites with a non-zero
exit, across 20 suites** (1,288 in the 18 carried-over suites, 95 in `focused10`, 268 in `focused11`). The SHA-256 of
every model source file was recorded before and after the run and is identical. The Focused-10 run (revision 12)
counted 1,383 across 19 suites; the 1,383 checks of those 19 suites still pass unchanged on the corrected source.

| Suite | Checks passed | `PASS` lines | Distinct test-id labels | Notes |
|---|---:|---:|---:|---|
| activation | 378 | 378 | 371 | W23 repeats 4 times and W26 5 times; label prefixes A, B, C, L, NH, O, Q, R, S, T, U, V, W (W0–W26), X (X0–X36), Y (Y1–Y25) |
| guard | 200 | 200 | — | lines carry requirement tags (R10-2, R11-3 …), not test ids |
| recovery | 124 | 124 | — | requirement tags |
| run | 94 | 0 | — | counted by a single summary line, "final schema checks: 94 passed" |
| snapshot | 88 | 88 | — | requirement and BK tags |
| contract | 66 | 66 | — | requirement tags |
| restore | 65 | 65 | — | requirement tags |
| pending | 61 | 61 | — | |
| reconcile | 48 | 48 | — | |
| diag | 31 | 31 | — | unlabelled |
| gate | 27 | 27 | — | unlabelled; standalone model |
| m4seal | 26 | 26 | — | |
| pairs | 23 | 23 | — | |
| fingerprint | 21 | 21 | — | unlabelled |
| bypass | 12 | 12 | — | unlabelled |
| housekeeping | 12 | 12 | — | unlabelled; standalone model |
| setup | 8 | 8 | — | unlabelled; standalone model |
| filecheck | 4 | 4 | — | unlabelled |
| focused10 | 95 | 95 | 95 | F1 29, F2 38, F3 10, F4 1, F5 8, F6 3, F7 6 |
| focused11 | 268 | 268 | 268 | A 8, A-legacy 7, A-hostcrash 8, B-signer 9, B-other 9, B-legacy 8, B-N 3, B-R 1, B-P 2, C 9, D 96, D-legacy 17, D-other 10, D-io 54, D-L 2, E 20, W 5 |
| **Total** | **1,651** | 1,557 | | |

**focused11 test cases.** 268 checks in **38 independent test cases** (each with its own workspace, database, backend
process and port): 29 boundary cases (A ×3, B ×3, D ×12, D-legacy ×2, D-other ×1, D-io ×8), and B-P, C-ordinary,
C-legacy, C-emergency, D-L1, D-L2, E (E-1 to E-17), E-18 to E-20, and W. The B-N and B-R1 checks run on the
`B-signer[lost+emergency_signer]` fixture after its own checks. Run against an unmodified copy of the Focused-10 source,
the same suite gives 186 passed and 82 failed (A21.2).

### C4.2 Checks, assertions, labels and test cases are different things

- A **check** is one counted pass/fail result printed by a suite. The 1,651 figure counts checks.
- An **assertion** is a condition inside a check; one check often tests several conditions (for example status, reason,
  unchanged register and audit entry). Assertions were not counted.
- A **label** is the identifier printed with a check (W23, F2-15, `D[after_rename+ordinary]-4`). Labels are not unique
  in every suite, and several suites print requirement tags rather than test ids.
- An **independent test case** has its own fixture and does not depend on the outcome of another. Many checks share a
  fixture built by earlier checks (for example the F2 sequence, and activation checks after which "the suite then
  stops" on failure). Independent test cases were counted for `focused11` only (38, above); 1,651 is not a count of
  test cases.

### C4.3 Mutation probe (Focused-11)

`probe11.mjs`: each mutation applied alone to a copy of the corrected sources; each mutant runs `focused10` and
`focused11` (and a third suite where named); results in `probe11-results.log`. G1 to G30 and G1b are the Focused-10
mutants re-run against the corrected source; H1 to H20 mutate the Focused-11 code.
**51 mutants: 48 detected, 2 redundant (G14, H2), 1 unobservable (G25).**

| Id | Mutation | Result | Failing checks |
|---|---|---|---|
| G1 | receipt content-digest comparison removed (artefact sha kept) | detected | F1-8e F1-12 F1-13 |
| G1b | restored-database divergence check removed | detected | F1-11 |
| G2 | db:backup-complete accepts a receipt without a row (restored database) | detected | F1-4 |
| G3 | restore: receipt deployment not compared with the anchor | detected | F1-9b |
| G4 | restore: receipt backup id not compared | detected | F1-7 |
| G5 | restore: completion time from the restore clock, not the receipt | detected | F1-13 F1-14 F1-15 |
| G6 | restore: lineage head not compared with the receipt's backup | detected | F1-10 |
| G7 | backend: historical roots accepted across an emergency rotation | detected | F2-15b B-P2 |
| G8 | backend: revoked checkpoint signers not refused | detected | F2-15 B-N1 C-6 C-7 D[before_rename+emergency_signer]-4 D-L1 D-io[fail:evidence_rename+emergency_signer]-4 D-io[fail:register_rename+emergency_signer]-4 |
| G9 | backend: historical roots without a register challenge | detected | F2-2 F2-3 F2-4 F2-5 F2-5b F2-6 F2-8 C-3 |
| G10 | backend: challenge count/head binding removed | detected | F2-34 |
| G11 | backend: challenge never consumed | detected | F2-8 F2-12 A[lost+ordinary]-4 A[lost+ordinary]-7 A[lost+ordinary]-8 A[lost+ordinary]-10 A-hostcrash[host_crash+ordinary]-4 A-hostcrash[host_crash+ordinary]-7 |
| G12 | backend: challenge expiry removed | detected | F2-13 |
| G13 | backend: issuing never supersedes the open challenge | detected | F2-24 F2-26 F2-27 F2-28 F2-29 F2-30 |
| G14 | backend: reapproval revoked-signer check removed | redundant (survived) | none |
| G15 | backend: reapproval entry/statement binding removed | detected | F2-5b F2-6 F2-7 |
| G16 | host: evidence content not compared (fetch kept) | detected | E-20 |
| G17 | host: publication not bound to the captured backup | detected | F1-21 |
| G18 | host: statement approvers compared by display name again | detected | F6-1 F6-2 |
| G19 | backend: witness-ahead (coordinated rollback) check removed | detected | F3-4 W-4 |
| G20 | backend: witness never advanced | detected | F3-3 F3-4 F3-5 F3-6 F3-8 W-1 W-3 |
| G21 | service: 404 answered without audit | detected | F7-1 F7-2 |
| G22 | service: TLS handshake audit failure ignored | detected | F7-5 |
| G23 | service: recovery audit failure ignored | detected | F7-6 |
| G24 | chain: revoked key may reappear in the next roots | detected | F2-21 |
| G25 | evidence file fsync skipped (durableReplace shared; injection point kept) | unobservable (survived) | none |
| G26 | recovery: completed-append branch removed | detected | F2-30 F2-31 F5-8 D[after_hwm]-2 D[after_hwm]-4 D[after_hwm]-7 D[after_hwm]-8 D[after_hwm]-10 |
| G27 | live completion: receipt/row disagreement not checked | detected | F1-20 |
| G28 | live completion: legacy record without row allowed (commit-then-throw ordering) | detected | F1-17 F1-18 F1-19 |
| G29 | statement: approver person-id distinctness removed | detected | A14 |
| G30 | backend: challenge required by policy not enforced | detected | F2-22 F2-26 F2-27 F2-28 F2-29 F2-30 |
| H1 | R-1 fix: committed-entry retry path removed (old order: current-authority checks first) | detected | A-legacy[lost+ordinary]-4 A-legacy[lost+ordinary]-8 A-legacy[lost+ordinary]-10 B-signer[lost+emergency_signer]-4 B-signer[lost+emergency_signer]-8 B-signer[lost+emergency_signer]-9 B-signer[lost+emergency_signer]-10 B-other[lost+emergency_other]-4 |
| H2 | retry: high-water coverage check removed | redundant (survived) | none |
| H3 | retry: evidence internal consistency (register line, digests, deployment, position) removed | detected | E-17 |
| H4 | retry: request bytes not compared with the evidence | detected | E-4 E-5 E-6 E-10 |
| H5 | retry: reapproval in the request not compared with the committed one | detected | B-N2 B-R1 |
| H6 | retry: receipt-time roots digest not compared with the chain | detected | E-15 |
| H7 | retry: checkpoint signatures not re-verified | detected | E-11 |
| H8 | retry: verified under the CURRENT roots instead of the receipt-time roots | detected | A-legacy[lost+ordinary]-4 A-legacy[lost+ordinary]-8 A-legacy[lost+ordinary]-10 B-signer[lost+emergency_signer]-4 B-signer[lost+emergency_signer]-8 B-signer[lost+emergency_signer]-9 B-signer[lost+emergency_signer]-10 B-other[lost+emergency_other]-4 |
| H9 | retry: challenge binding (consumed by this entry) not checked | detected | E-12 |
| H10 | retry: revokedSinceCommit never reported | detected | B-signer[lost+emergency_signer]-9 B-other[lost+emergency_other]-9 B-legacy[lost+emergency_signer]-9 D[after_rename+emergency_signer]-9 D[after_hwm+emergency_signer]-9 D[after_challenge+emergency_signer]-9 D-legacy[after_hwm+emergency_signer]-9 D-other[after_rename+emergency_other]-9 |
| H11 | retry: evidence's recorded checkpoint roots not compared | detected | E-16 |
| H12 | recovery: roll-forward under the CURRENT roots (pre-fix rule) | detected | D[after_rename+ordinary]-2 D[after_rename+ordinary]-4 D[after_rename+ordinary]-6 D[after_rename+ordinary]-7 D[after_rename+ordinary]-8 D[after_rename+ordinary]-10 D[after_rename+emergency_signer]-2 D[after_rename+emergency_signer]-4 |
| H13 | recovery: recorded receipt-time roots digest not compared | detected | D-L2 |
| H14 | intent does not record the receipt-time roots | detected | D[after_rename+emergency_signer]-2 D[after_rename+emergency_signer]-4 D[after_rename+emergency_signer]-6 D[after_rename+emergency_signer]-7 D[after_rename+emergency_signer]-8 D[after_rename+emergency_signer]-9 D[after_rename+emergency_signer]-10 D-legacy[after_rename+ordinary]-2 |
| H15 | host claims witness confirmation for the networked backend | detected | A[lost+ordinary]-8 A-legacy[lost+ordinary]-8 A-hostcrash[host_crash+ordinary]-8 B-signer[lost+emergency_signer]-8 B-other[lost+emergency_other]-8 B-legacy[lost+emergency_signer]-8 D[after_rename]-8 D[after_rename+ordinary]-8 |
| H16 | cfgAsOf: later rotations not cut off | detected | B-signer[lost+emergency_signer]-4 B-signer[lost+emergency_signer]-8 B-signer[lost+emergency_signer]-9 B-signer[lost+emergency_signer]-10 B-legacy[lost+emergency_signer]-4 B-legacy[lost+emergency_signer]-8 B-legacy[lost+emergency_signer]-9 B-legacy[lost+emergency_signer]-10 |
| H17 | cfgAsOf: later revocations kept (revoked ids from the full chain) | detected | B-signer[lost+emergency_signer]-4 B-signer[lost+emergency_signer]-8 B-signer[lost+emergency_signer]-9 B-signer[lost+emergency_signer]-10 B-legacy[lost+emergency_signer]-4 B-legacy[lost+emergency_signer]-8 B-legacy[lost+emergency_signer]-9 B-legacy[lost+emergency_signer]-10 |
| H18 | retry path taken for ANY entry at a taken position (exact-entry gate removed) | detected | F2-33 E-7 |
| H19 | recovery: revokedSinceReceipt never recorded | detected | D[after_rename+emergency_signer]-2 D-other[after_rename+emergency_other]-2 D-io[fail:hwm_rename+emergency_signer]-2 |
| H20 | host: revokedSinceCommit not passed through | detected | B-signer[lost+emergency_signer]-9 B-other[lost+emergency_other]-9 B-legacy[lost+emergency_signer]-9 D[after_rename+emergency_signer]-9 D[after_hwm+emergency_signer]-9 D[after_challenge+emergency_signer]-9 D-legacy[after_hwm+emergency_signer]-9 D-other[after_rename+emergency_other]-9 |

- **G14 redundant.** Removing the backend's revoked-signer check for reapprovals is not observable because a revoked key
  is not in the current roots, so the reapproval signature check already refuses it (F2-17, F2-18). It is not counted as
  detected.
- **G25 unobservable.** Skipping the evidence-file fsync cannot be observed without power loss (RB-3); it survived.
- **H2 redundant.** Removing the retry path's high-water coverage check (`n > hwm.count`) is not observable: `stateCheck`
  runs first and refuses `register_state_unverified` whenever the register is ahead of the high-water mark, and the
  retry path is entered only for a position the register already holds. It is not counted as detected.

### C4.4 What was not rerun or not re-checked

- The Focused-9 checks **E1–E10 were not rerun** against Focused-10 or Focused-11 (they are unrelated to the focused11
  checks E-1 to E-20).
- The focused-8 mutation table (M1–M23, section 8.5) was **not** re-executed as such. This document does **not** claim that
  every earlier mutant is still detected.
- The Focused-10 patch p10-2's assumptions against `r6/m3.sql` were **not re-checked**.
- Power loss, a second machine, a real witness and the real register backend: not tested. Windows: not run. The real
  VoxCase repository: not tested.

## C5. Test-class separation

| Class | What it shows | What it does not show |
|---|---|---|
| Scratch model, in-process (most suites) | the schema, triggers and offline commands behave as specified on real SQLite files | production code paths; HTTP routes |
| Standalone route models (gate, setup, housekeeping) | the specified delay, expiry and housekeeping rules are internally consistent | that PR 5–7 routes implement them |
| Real files, separate processes (snapshot; activation U-series) | crash and concurrent-writer behaviour on one Linux host | power loss; network file systems |
| Model register backend, separate process, mutual TLS (activation W/X/Y, focused10, focused11) | the protocol and refusals against a scratch single-writer service | the production register service, its storage, serialisation, PKI or clock |
| In-process simulated witness (focused10 F3, focused11 W) | the backend's call order and refusal codes | a durable, independent witness; crash consistency |
| **RB-1 to RB-33 (production gates)** | — none run — | — |

Model tests are **never** cited as evidence for an RB gate, and RB gates are never counted in the 1,651.

## C6. Change history

| Revision | Content |
|---|---|
| 10, 11 | migrations 3 and 4, B-1 proposal, reconciliation, snapshot retention, phases (sections 1–9) |
| Focused-6 to Focused-8 | activation authorisation, trust anchor, publication, backend trust and evidence (sections 8.1–8.5) |
| Focused-10 | restored-backup receipt and `db:restore-complete`; rotation v2 and reapproval; backend challenges; simulated witness interface; evidence objects; person-id matching; audit outside the handler (section 8.6) |
| 12 | consolidation into Part A; labels; findings O1–O13 and R-1; open-decision register; proposed RB-25 to RB-33. Documentation only; no code changed |
| 13 (this draft) | Focused-11: D-1 to D-6 register restored (none approved; D-5 wording not recoverable); R-1 reproduced and corrected in the isolated model; recovery state machine, revocation effective point, commitment versus witness confirmation (A21); C2-P4; suite and mutation results re-run (C4). Documentation only in this PR; no VoxCase code changed |
