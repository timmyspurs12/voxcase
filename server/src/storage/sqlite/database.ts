/**
 * The only module that imports node:sqlite (Node 26 Release Candidate API).
 * Everything else uses this small wrapper, so a future change to the built-in
 * module, or a switch to another SQLite binding, stays in this one file.
 *
 * Security notes:
 * - Every value is bound as a parameter of a prepared statement. exec() is for
 *   static SQL only (DDL and PRAGMAs written in the source).
 * - Extension loading is disabled when the connection is created and cannot
 *   be turned on afterwards; SQLite's defensive flag is on.
 * - Nothing here subscribes to the 'sqlite.db.query' diagnostics channel or
 *   reads statement.expandedSQL, either of which would expose bound values.
 */
import { DatabaseSync, backup as sqliteBackup } from "node:sqlite";
import { pathToFileURL } from "node:url";

export type SqlParameter = null | number | bigint | string;
export type SqlRow = Readonly<Record<string, unknown>>;

export interface PreparedStatement {
  get(...params: SqlParameter[]): SqlRow | undefined;
  all(...params: SqlParameter[]): SqlRow[];
  run(...params: SqlParameter[]): { changes: number };
}

/** How long a statement waits for a lock held by another connection before failing. */
export const BUSY_TIMEOUT_MS = 2000;

export interface ConnectionSettings {
  readonly journalMode: string;
  /** 2 = FULL. */
  readonly synchronous: number;
  readonly foreignKeys: boolean;
  readonly trustedSchema: boolean;
  readonly secureDelete: boolean;
  /** Needed so INSERT OR REPLACE's implicit deletes fire the append-only triggers. */
  readonly recursiveTriggers: boolean;
  readonly busyTimeoutMs: number;
  readonly lockingMode: string;
  readonly extensionLoadingDisabled: boolean;
}

export interface OpenOptions {
  /** Open read-only (backup verification). Default false. */
  readonly readOnly?: boolean;
  /**
   * Hold the database file exclusively for the life of the connection, so no
   * other process can read or write it. Default true for writable connections.
   */
  readonly exclusive?: boolean;
}

/** The primary SQLite result code of an error thrown by node:sqlite (e.g. 5 = BUSY, 11 = CORRUPT, 26 = NOTADB). */
export function sqliteResultCode(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const errcode = (error as { errcode?: unknown }).errcode;
  return typeof errcode === "number" ? errcode & 0xff : undefined;
}

export const SQLITE_BUSY = 5;
export const SQLITE_LOCKED = 6;
export const SQLITE_READONLY = 8;
export const SQLITE_CORRUPT = 11;
export const SQLITE_NOTADB = 26;

/** Raised when the connection can no longer be trusted (a ROLLBACK failed). */
export class ConnectionUnusableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConnectionUnusableError";
  }
}

type NotPromise<T> = T extends PromiseLike<unknown> ? never : T;

function isPromiseLike(value: unknown): boolean {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

export class SqliteConnection {
  private database: DatabaseSync | null;
  private unusable = false;
  readonly readOnly: boolean;

  private constructor(database: DatabaseSync, readOnly: boolean) {
    this.database = database;
    this.readOnly = readOnly;
  }

  /**
   * Open a connection and apply the per-connection settings. Nothing here
   * writes to the file: journal_mode (which is stored in the file) is set
   * separately by enableWal(), after the caller has identified the file.
   */
  static open(path: string, options: OpenOptions = {}): SqliteConnection {
    return SqliteConnection.create(path, options.readOnly ?? false, options.exclusive ?? !(options.readOnly ?? false));
  }

  /**
   * Open a database for inspection only, in a way that cannot write to any of
   * its files, and whose close never checkpoints (see preflight.ts for when
   * each mode applies):
   *
   * - "wal": the database, -wal and -shm are all opened read-only (URI
   *   parameters mode=ro and readonly_shm=1). If no other connection has the
   *   -shm open, SQLite does not trust it and reads committed transactions
   *   straight from the WAL file. Needs existing -wal and -shm files.
   * - "immutable": mode=ro and immutable=1. Reads the main file only, takes
   *   no locks and creates no files. Only correct when there is no -wal or
   *   rollback journal, so the main file holds every committed transaction.
   */
  static openForInspection(path: string, mode: "wal" | "immutable"): SqliteConnection {
    const uri = pathToFileURL(path);
    uri.search = mode === "wal" ? "?mode=ro&readonly_shm=1" : "?mode=ro&immutable=1";
    return SqliteConnection.create(uri, true, false);
  }

  private static create(path: string | URL, readOnly: boolean, exclusive: boolean): SqliteConnection {
    const database = new DatabaseSync(path, {
      readOnly,
      enableForeignKeyConstraints: true,
      enableDoubleQuotedStringLiterals: false,
      allowExtension: false,
      defensive: true,
      timeout: BUSY_TIMEOUT_MS,
    });
    try {
      if (exclusive) database.exec("PRAGMA locking_mode = EXCLUSIVE");
      database.exec("PRAGMA synchronous = FULL");
      database.exec("PRAGMA foreign_keys = ON");
      database.exec("PRAGMA trusted_schema = OFF");
      database.exec("PRAGMA secure_delete = ON");
      // Without this, the implicit delete of INSERT OR REPLACE would skip the
      // append-only DELETE triggers (schema version 2). Set on every connection.
      database.exec("PRAGMA recursive_triggers = ON");
    } catch (error) {
      database.close();
      throw error;
    }
    return new SqliteConnection(database, readOnly);
  }

  private get db(): DatabaseSync {
    if (this.database === null) throw new Error("The database connection is closed.");
    if (this.unusable) throw new ConnectionUnusableError("The database connection is unusable after a failed rollback.");
    return this.database;
  }

  get isOpen(): boolean {
    return this.database !== null;
  }

  get isTransaction(): boolean {
    return this.database !== null && this.database.isTransaction;
  }

  /** Switch the file to write-ahead logging. Stored in the file, so only call it for a VoxCase database. */
  enableWal(): void {
    const row = this.db.prepare("PRAGMA journal_mode = WAL").get();
    if (row?.journal_mode !== "wal") throw new Error("The database could not be switched to WAL journaling.");
  }

  /**
   * Take the write lock now. With locking_mode=EXCLUSIVE the lock is then
   * kept until the connection closes, so a second process (another server or
   * the backup command) cannot open the database meanwhile.
   */
  acquireLock(): void {
    this.db.exec("BEGIN IMMEDIATE");
    this.db.exec("COMMIT");
  }

  /** Run static SQL (DDL, PRAGMAs). Never build this string from data. */
  exec(sql: string): void {
    this.db.exec(sql);
  }

  prepare(sql: string): PreparedStatement {
    const statement = this.db.prepare(sql);
    return {
      get: (...params) => statement.get(...params) as SqlRow | undefined,
      all: (...params) => statement.all(...params) as SqlRow[],
      run: (...params) => ({ changes: Number(statement.run(...params).changes) }),
    };
  }

  /**
   * Run synchronous work in one BEGIN IMMEDIATE transaction. Commits only if
   * every statement succeeds; otherwise rolls back (including after a failed
   * COMMIT) and rethrows. Nested transactions and asynchronous work are refused.
   */
  immediate<T>(work: () => NotPromise<T>): T {
    const db = this.db;
    if (db.isTransaction) throw new Error("Nested transactions are not supported.");
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      if (isPromiseLike(result)) throw new TypeError("Transaction work must be synchronous.");
      db.exec("COMMIT");
      return result;
    } catch (error) {
      // A failed COMMIT (for example a deferred constraint) leaves the
      // transaction open; other errors may already have ended it.
      if (db.isTransaction) {
        try {
          db.exec("ROLLBACK");
        } catch {
          this.unusable = true;
          throw new ConnectionUnusableError("A failed transaction could not be rolled back; the connection was closed.");
        } finally {
          if (this.unusable) this.close();
        }
      }
      throw error;
    }
  }

  settings(): ConnectionSettings {
    const db = this.db;
    const value = (sql: string): unknown => {
      const row = db.prepare(sql).get();
      return row ? Object.values(row)[0] : undefined;
    };
    return {
      journalMode: String(value("PRAGMA journal_mode")),
      synchronous: Number(value("PRAGMA synchronous")),
      foreignKeys: Number(value("PRAGMA foreign_keys")) === 1,
      trustedSchema: Number(value("PRAGMA trusted_schema")) === 1,
      secureDelete: Number(value("PRAGMA secure_delete")) === 1,
      recursiveTriggers: Number(value("PRAGMA recursive_triggers")) === 1,
      busyTimeoutMs: Number(value("PRAGMA busy_timeout")),
      lockingMode: String(value("PRAGMA locking_mode")),
      extensionLoadingDisabled: this.extensionLoadingDisabled(),
    };
  }

  private extensionLoadingDisabled(): boolean {
    try {
      this.db.enableLoadExtension(true);
    } catch {
      return true;
    }
    this.db.enableLoadExtension(false);
    return false;
  }

  /** Copy the whole database to `path` with SQLite's online backup API. Resolves with the page count. */
  backupTo(path: string): Promise<number> {
    return sqliteBackup(this.db, path);
  }

  /**
   * Close once; later calls do nothing. A writable connection checkpoints the
   * WAL into the main file first (and SQLite itself checkpoints when the last
   * writable connection closes), so a writable connection is only ever opened
   * on a database that has passed the read-only preflight (preflight.ts).
   */
  close(): void {
    const database = this.database;
    if (database === null) return;
    this.database = null;
    try {
      if (!this.readOnly && !this.unusable && !database.isTransaction) database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch {
      // Committed data stays in the WAL and is recovered on the next open.
    } finally {
      database.close();
    }
  }
}
