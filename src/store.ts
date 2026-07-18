import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { DailyRow, Tokens } from "./types";

export interface FileEntry {
  key: string | null; // dedup key, or null when the entry cannot be deduped
  day: string;
  model: string;
  tokens: Tokens;
}

export class Store {
  db: Database;

  constructor(path?: string) {
    if (!path) {
      const dir = join(homedir(), ".local", "share", "ai-usage");
      mkdirSync(dir, { recursive: true });
      path = join(dir, "usage.db");
    }
    this.db = new Database(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS files (
        path TEXT PRIMARY KEY,
        mtime INTEGER NOT NULL,
        size INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS file_daily (
        path TEXT NOT NULL,
        day TEXT NOT NULL,
        harness TEXT NOT NULL,
        model TEXT NOT NULL,
        input INTEGER NOT NULL,
        output INTEGER NOT NULL,
        cache_create INTEGER NOT NULL,
        cache_read INTEGER NOT NULL,
        PRIMARY KEY (path, day, harness, model)
      );
      CREATE TABLE IF NOT EXISTS seen_messages (
        key TEXT PRIMARY KEY,
        path TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_seen_path ON seen_messages(path);
      CREATE TABLE IF NOT EXISTS daily (
        day TEXT NOT NULL,
        harness TEXT NOT NULL,
        model TEXT NOT NULL,
        input INTEGER NOT NULL,
        output INTEGER NOT NULL,
        cache_create INTEGER NOT NULL,
        cache_read INTEGER NOT NULL,
        PRIMARY KEY (day, harness, model)
      );
    `);
  }

  fileUnchanged(path: string, mtime: number, size: number): boolean {
    const row = this.db
      .query("SELECT mtime, size FROM files WHERE path = ?")
      .get(path) as { mtime: number; size: number } | null;
    return row !== null && row.mtime === mtime && row.size === size;
  }

  /**
   * Record a freshly parsed file: clears prior rows for the path, re-claims
   * dedup keys (an entry whose key is already owned by another file is not
   * counted), aggregates to (day, model), and stores the per-file rows.
   */
  ingestFile(
    path: string,
    harness: string,
    mtime: number,
    size: number,
    entries: FileEntry[],
  ): void {
    const tx = this.db.transaction(() => {
      this.db.query("DELETE FROM file_daily WHERE path = ?").run(path);
      this.db.query("DELETE FROM seen_messages WHERE path = ?").run(path);

      const claim = this.db.query(
        "INSERT INTO seen_messages(key, path) VALUES (?, ?) ON CONFLICT(key) DO NOTHING",
      );
      const agg = new Map<string, Tokens>();
      for (const e of entries) {
        if (e.key !== null) {
          const res = claim.run(e.key, path);
          if (res.changes === 0) continue; // duplicate owned by another file
        }
        const k = `${e.day} ${e.model}`;
        const t = agg.get(k);
        if (t) {
          t.input += e.tokens.input;
          t.output += e.tokens.output;
          t.cacheCreate += e.tokens.cacheCreate;
          t.cacheRead += e.tokens.cacheRead;
        } else {
          agg.set(k, { ...e.tokens });
        }
      }

      const ins = this.db.query(
        `INSERT INTO file_daily(path, day, harness, model, input, output, cache_create, cache_read)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const [k, t] of agg) {
        const sp = k.indexOf(" ");
        const day = k.slice(0, sp);
        const model = k.slice(sp + 1);
        ins.run(path, day, harness, model, t.input, t.output, t.cacheCreate, t.cacheRead);
      }

      this.db
        .query(
          `INSERT INTO files(path, mtime, size) VALUES (?, ?, ?)
           ON CONFLICT(path) DO UPDATE SET mtime = excluded.mtime, size = excluded.size`,
        )
        .run(path, mtime, size);
    });
    tx();
  }

  /** Drop cached state for files that no longer exist on disk. */
  removeMissingFiles(existing: Set<string>): void {
    const paths = (this.db.query("SELECT path FROM files").all() as { path: string }[]).map(
      (r) => r.path,
    );
    const gone = paths.filter((p) => !existing.has(p));
    if (gone.length === 0) return;
    const tx = this.db.transaction(() => {
      for (const p of gone) {
        this.db.query("DELETE FROM files WHERE path = ?").run(p);
        this.db.query("DELETE FROM file_daily WHERE path = ?").run(p);
        this.db.query("DELETE FROM seen_messages WHERE path = ?").run(p);
      }
    });
    tx();
  }

  /**
   * Fold current scanned totals into the persistent daily table.
   * Merge rule is max() per column: scanned totals only shrink when source
   * logs get pruned, so max preserves history beyond log retention.
   */
  mergeDaily(): void {
    this.db.exec(`
      INSERT INTO daily(day, harness, model, input, output, cache_create, cache_read)
      SELECT day, harness, model,
             SUM(input), SUM(output), SUM(cache_create), SUM(cache_read)
      FROM file_daily
      GROUP BY day, harness, model
      ON CONFLICT(day, harness, model) DO UPDATE SET
        input = MAX(daily.input, excluded.input),
        output = MAX(daily.output, excluded.output),
        cache_create = MAX(daily.cache_create, excluded.cache_create),
        cache_read = MAX(daily.cache_read, excluded.cache_read);
    `);
  }

  getDaily(): DailyRow[] {
    const rows = this.db
      .query(
        "SELECT day, harness, model, input, output, cache_create, cache_read FROM daily ORDER BY day",
      )
      .all() as {
      day: string;
      harness: string;
      model: string;
      input: number;
      output: number;
      cache_create: number;
      cache_read: number;
    }[];
    return rows.map((r) => ({
      day: r.day,
      harness: r.harness,
      model: r.model,
      input: r.input,
      output: r.output,
      cacheCreate: r.cache_create,
      cacheRead: r.cache_read,
    }));
  }
}
