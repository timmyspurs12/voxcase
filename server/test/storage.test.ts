/**
 * The shared storage contract, run against both repositories, plus
 * InMemoryRepository specifics.
 */
import { afterEach, describe, expect, it } from "vitest";
import { InMemoryRepository } from "../src/storage/memory.js";
import { runRepositoryContract } from "./storageContract.js";
import { openTempStore, removeTempDirs, sid, validCase } from "./sqliteHelpers.js";

afterEach(() => removeTempDirs());

runRepositoryContract("InMemoryRepository", () => ({ repo: new InMemoryRepository(), close: () => undefined }));

runRepositoryContract("SqliteRepository", async () => {
  const store = await openTempStore();
  return { repo: store.repository, close: () => store.connection.close() };
});

describe("InMemoryRepository", () => {
  it("can start numbering elsewhere for tests", async () => {
    const repo = new InMemoryRepository({ firstCaseNumber: 5000 });
    expect((await repo.createConfirmedCase(validCase(sid()))).case.id).toBe("VC-5000");
  });
});
