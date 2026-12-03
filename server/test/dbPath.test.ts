/**
 * Database location rules: the default path is found from the install
 * location, and VOXCASE_DB_PATH may not point at an in-memory database, a URI,
 * a relative path, or anywhere in the repository except server/data/.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { DatabasePathError, findInstallLayout, isWithin, resolveDatabaseLocation } from "../src/storage/dbPath.js";
import { fakeInstall, makeTempDir, removeTempDirs } from "./sqliteHelpers.js";

afterEach(() => removeTempDirs());

const here = path.dirname(fileURLToPath(import.meta.url));

function rejection(env: NodeJS.ProcessEnv, layout = fakeInstall()): DatabasePathError {
  try {
    resolveDatabaseLocation(env, layout);
  } catch (error) {
    expect(error).toBeInstanceOf(DatabasePathError);
    return error as DatabasePathError;
  }
  throw new Error("expected the path to be rejected");
}

describe("default location", () => {
  it("finds the real server directory from the module, independent of the working directory", () => {
    const layout = findInstallLayout();
    expect(layout.serverRoot).toBe(path.resolve(here, ".."));
    expect(layout.dataDirectory).toBe(path.join(layout.serverRoot, "data"));
    expect(layout.backupDirectory).toBe(path.join(layout.serverRoot, "data", "backups"));
  });

  it("finds the server directory from the compiled output location too", () => {
    const install = fakeInstall();
    const distModuleDir = path.join(install.serverRoot, "dist", "server", "src", "storage");
    fs.mkdirSync(distModuleDir, { recursive: true });
    const srcModuleDir = path.join(install.serverRoot, "src", "storage");
    fs.mkdirSync(srcModuleDir, { recursive: true });
    expect(findInstallLayout(distModuleDir).serverRoot).toBe(install.serverRoot);
    expect(findInstallLayout(srcModuleDir).serverRoot).toBe(install.serverRoot);
  });

  it("defaults to server/data/voxcase.db when VOXCASE_DB_PATH is unset or empty", () => {
    const install = fakeInstall();
    for (const env of [{}, { VOXCASE_DB_PATH: "" }]) {
      const location = resolveDatabaseLocation(env, install);
      expect(location.databasePath).toBe(path.join(install.dataDirectory, "voxcase.db"));
      expect(location.directory).toBe(install.dataDirectory);
      expect(location.backupDirectory).toBe(install.backupDirectory);
      expect(location.isDefault).toBe(true);
    }
  });

  it("does not create anything", () => {
    const install = fakeInstall();
    resolveDatabaseLocation({}, install);
    expect(fs.existsSync(install.dataDirectory)).toBe(false);
  });
});

describe("VOXCASE_DB_PATH", () => {
  it("accepts an absolute path outside the repository and a file inside server/data/", () => {
    const install = fakeInstall();
    const outside = path.join(makeTempDir(), "elsewhere", "cases.db");
    expect(resolveDatabaseLocation({ VOXCASE_DB_PATH: outside }, install)).toMatchObject({ databasePath: outside, isDefault: false });
    const inData = path.join(install.dataDirectory, "custom.db");
    expect(resolveDatabaseLocation({ VOXCASE_DB_PATH: inData }, install).databasePath).toBe(inData);
  });

  it("rejects in-memory databases, URIs, relative paths, NUL bytes and directories", () => {
    const abs = path.join(makeTempDir(), "x.db");
    const values = [
      ":memory:",
      ":memory:?cache=shared",
      "file::memory:",
      "file:x.db",
      `file:${abs}`,
      `file://${abs}`,
      "http://example.test/x.db",
      "x.db",
      "./data/x.db",
      "../x.db",
      `${abs}\0.txt`,
      `${path.dirname(abs)}${path.sep}`,
      ` ${abs}`,
    ];
    for (const value of values) expect(() => resolveDatabaseLocation({ VOXCASE_DB_PATH: value }, fakeInstall()), value).toThrow(DatabasePathError);
  });

  it("rejects public/, source, build output and other repository locations outside server/data/", () => {
    const install = fakeInstall();
    const inside = [
      ["public", "x.db"],
      ["src", "x.db"],
      ["dist", "x.db"],
      ["docs", "x.db"],
      ["x.db"],
      ["server", "x.db"],
      ["server", "src", "x.db"],
      ["server", "dist", "x.db"],
      ["server", "data"],
      ["server", "data", "backups", "x.db"],
      ["server", "data", "..", "src", "x.db"],
    ];
    for (const parts of inside) {
      const value = path.join(install.repoRoot, ...parts);
      expect(() => resolveDatabaseLocation({ VOXCASE_DB_PATH: value }, install), parts.join("/")).toThrow(DatabasePathError);
    }
  });

  it("resolves symbolic links before checking, so a link cannot smuggle the file into public/", () => {
    const install = fakeInstall();
    const outsideDir = makeTempDir();
    const link = path.join(outsideDir, "innocent");
    fs.symlinkSync(path.join(install.repoRoot, "public"), link, process.platform === "win32" ? "junction" : "dir");
    expect(() => resolveDatabaseLocation({ VOXCASE_DB_PATH: path.join(link, "x.db") }, install)).toThrow(/inside the repository/);
    // And a link into server/data/ is resolved and allowed.
    fs.mkdirSync(install.dataDirectory, { recursive: true });
    const dataLink = path.join(outsideDir, "data-link");
    fs.symlinkSync(install.dataDirectory, dataLink, process.platform === "win32" ? "junction" : "dir");
    expect(resolveDatabaseLocation({ VOXCASE_DB_PATH: path.join(dataLink, "x.db") }, install).databasePath).toBe(
      path.join(fs.realpathSync.native(install.dataDirectory), "x.db"),
    );
  });

  it("rejects an existing directory as the database file", () => {
    const install = fakeInstall();
    const dir = path.join(makeTempDir(), "a-directory.db");
    fs.mkdirSync(dir);
    expect(() => resolveDatabaseLocation({ VOXCASE_DB_PATH: dir }, install)).toThrow(/regular file/);
  });

  it("error messages name the rule, never the path", () => {
    const install = fakeInstall();
    const value = path.join(install.repoRoot, "public", "secret-name.db");
    const error = rejection({ VOXCASE_DB_PATH: value }, install);
    expect(error.message).toContain("VOXCASE_DB_PATH");
    expect(error.message).not.toContain("secret-name");
    expect(error.message).not.toContain(install.root);
  });

  it("isWithin handles siblings with a common prefix", () => {
    const base = path.join(makeTempDir(), "data");
    expect(isWithin(base, path.join(base, "x.db"))).toBe(true);
    expect(isWithin(base, `${base}-other${path.sep}x.db`)).toBe(false);
    expect(isWithin(base, path.dirname(base))).toBe(false);
  });
});

describe("Git ignores database files and backups", () => {
  const repoRoot = path.resolve(here, "..", "..");
  const hasGit = (() => {
    try {
      execFileSync("git", ["rev-parse", "--git-dir"], { cwd: repoRoot, stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  })();

  it.skipIf(!hasGit)("server/data/, *.db and SQLite side files are ignored", () => {
    const paths = [
      "server/data/voxcase.db",
      "server/data/voxcase.db-wal",
      "server/data/voxcase.db-shm",
      "server/data/voxcase.db-journal",
      "server/data/backups/voxcase-20261202T093000123Z.db",
      "server/data/backups/voxcase-20261202T093000123Z.db.partial",
      "elsewhere/cases.db",
      "elsewhere/cases.db-wal",
    ];
    for (const file of paths) {
      expect(() => execFileSync("git", ["check-ignore", "-q", "--no-index", file], { cwd: repoRoot }), file).not.toThrow();
    }
  });
});
