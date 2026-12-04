/**
 * Version of the phone complaint statement's content (phoneStatement.ts).
 *
 * A reviewed draft is recorded against this number, and a review is current
 * only when the recorded version equals it exactly. Increase it by one
 * whenever the statement's words or structure change; the fingerprint test
 * (src/test/phone-statement-version.test.ts) fails if the output changes
 * without a new version, or a new version is added without a change.
 *
 * It covers content only, not styling, and not how a browser formats dates
 * (see docs/storage.md, "Statement version").
 *
 * This file must stay import-free: the server imports it directly.
 */
export const PHONE_STATEMENT_VERSION = 1;
