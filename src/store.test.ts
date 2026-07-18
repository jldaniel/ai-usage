import { afterEach, describe, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { Store, type FileEntry } from "./store";
import type { Tokens } from "./types";

const openStores: Store[] = [];

function createStore(): Store {
  const store = new Store(":memory:");
  openStores.push(store);
  return store;
}

function tokens(
  input: number,
  output = 0,
  cacheCreate = 0,
  cacheRead = 0,
): Tokens {
  return { input, output, cacheCreate, cacheRead };
}

function entry(
  key: string | null,
  tokenCounts: Tokens,
  day = "2026-07-18",
  model = "test-model",
): FileEntry {
  return { key, day, model, tokens: tokenCounts };
}

function tableCount(db: Database, table: string): number {
  const row = db.query(`SELECT COUNT(*) AS count FROM ${table}`).get() as {
    count: number;
  };
  return row.count;
}

afterEach(() => {
  for (const store of openStores.splice(0)) store.db.close();
});

describe("Store", () => {
  test("ingests and aggregates synthetic entries in memory", () => {
    const store = createStore();
    store.ingestFile("/synthetic/claude.jsonl", "claude", 10, 100, [
      entry("message-1", tokens(10, 2, 3, 4)),
      entry("message-2", tokens(5, 7, 11, 13)),
      entry(null, tokens(17, 19), "2026-07-19", "other-model"),
    ]);

    store.mergeDaily();

    expect(store.getDaily()).toEqual([
      {
        day: "2026-07-18",
        harness: "claude",
        model: "test-model",
        input: 15,
        output: 9,
        cacheCreate: 14,
        cacheRead: 17,
      },
      {
        day: "2026-07-19",
        harness: "claude",
        model: "other-model",
        input: 17,
        output: 19,
        cacheCreate: 0,
        cacheRead: 0,
      },
    ]);
  });

  test("counts duplicate Claude message keys only once", () => {
    const store = createStore();
    store.ingestFile("/synthetic/claude-a.jsonl", "claude", 1, 10, [
      entry("shared-message", tokens(10, 1)),
      entry("shared-message", tokens(100, 100)),
    ]);
    store.ingestFile("/synthetic/claude-b.jsonl", "claude", 2, 20, [
      entry("shared-message", tokens(1_000, 1_000)),
      entry("unique-message", tokens(5, 2)),
    ]);

    store.mergeDaily();

    expect(store.getDaily()).toEqual([
      {
        day: "2026-07-18",
        harness: "claude",
        model: "test-model",
        input: 15,
        output: 3,
        cacheCreate: 0,
        cacheRead: 0,
      },
    ]);
    expect(tableCount(store.db, "seen_messages")).toBe(2);
  });

  test("recognizes only matching file metadata as unchanged", () => {
    const store = createStore();
    store.ingestFile("/synthetic/codex.jsonl", "codex", 123, 456, [
      entry(null, tokens(8, 3)),
    ]);

    expect(store.fileUnchanged("/synthetic/codex.jsonl", 123, 456)).toBe(true);
    expect(store.fileUnchanged("/synthetic/codex.jsonl", 124, 456)).toBe(false);
    expect(store.fileUnchanged("/synthetic/codex.jsonl", 123, 457)).toBe(false);
    expect(store.fileUnchanged("/synthetic/missing.jsonl", 123, 456)).toBe(false);
  });

  test("replaces cached totals when a file changes", () => {
    const store = createStore();
    const path = "/synthetic/changing.jsonl";
    store.ingestFile(path, "claude", 1, 10, [
      entry("same-message", tokens(10, 20, 30, 40)),
      entry("removed-message", tokens(1, 2, 3, 4)),
    ]);
    store.ingestFile(path, "claude", 2, 20, [
      entry("same-message", tokens(50, 60, 70, 80)),
    ]);

    const rows = store.db
      .query(
        `SELECT input, output, cache_create, cache_read
         FROM file_daily WHERE path = ?`,
      )
      .all(path);
    expect(rows).toEqual([
      { input: 50, output: 60, cache_create: 70, cache_read: 80 },
    ]);
    expect(store.fileUnchanged(path, 2, 20)).toBe(true);
    expect(tableCount(store.db, "seen_messages")).toBe(1);
  });

  test("removes all cached state for missing files", () => {
    const store = createStore();
    const kept = "/synthetic/kept.jsonl";
    const missing = "/synthetic/missing.jsonl";
    store.ingestFile(kept, "claude", 1, 10, [
      entry("kept-message", tokens(3)),
    ]);
    store.ingestFile(missing, "claude", 1, 10, [
      entry("missing-message", tokens(100)),
    ]);

    store.removeMissingFiles(new Set([kept]));
    store.mergeDaily();

    expect(tableCount(store.db, "files")).toBe(1);
    expect(tableCount(store.db, "file_daily")).toBe(1);
    expect(tableCount(store.db, "seen_messages")).toBe(1);
    expect(store.fileUnchanged(kept, 1, 10)).toBe(true);
    expect(store.fileUnchanged(missing, 1, 10)).toBe(false);
    expect(store.getDaily()).toEqual([
      {
        day: "2026-07-18",
        harness: "claude",
        model: "test-model",
        input: 3,
        output: 0,
        cacheCreate: 0,
        cacheRead: 0,
      },
    ]);
  });

  test("never decreases persisted daily totals when source totals shrink", () => {
    const store = createStore();
    const path = "/synthetic/pruned.jsonl";
    store.ingestFile(path, "codex", 1, 100, [
      entry(null, tokens(100, 80, 60, 40)),
    ]);
    store.mergeDaily();

    store.ingestFile(path, "codex", 2, 50, [
      entry(null, tokens(10, 8, 6, 4)),
    ]);
    store.mergeDaily();

    expect(store.getDaily()).toEqual([
      {
        day: "2026-07-18",
        harness: "codex",
        model: "test-model",
        input: 100,
        output: 80,
        cacheCreate: 60,
        cacheRead: 40,
      },
    ]);
  });
});
