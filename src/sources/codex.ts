import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { FileEntry, Store } from "../store";
import { localDay } from "../types";
import type { ScanStats } from "./claude";

const ROOT = join(homedir(), ".codex");

/**
 * Rollout files live under sessions/YYYY/MM/DD/ and may be moved to
 * archived_sessions/. Dedupe by basename, preferring the sessions copy.
 */
export function collectCodexFiles(): string[] {
  const byName = new Map<string, string>();
  const scan = (dir: string, preferred: boolean) => {
    const glob = new Bun.Glob("**/rollout-*.jsonl");
    try {
      for (const rel of glob.scanSync({ cwd: dir })) {
        const path = join(dir, rel);
        const name = basename(path);
        if (preferred || !byName.has(name)) byName.set(name, path);
      }
    } catch {
      // directory doesn't exist
    }
  };
  scan(join(ROOT, "archived_sessions"), false);
  scan(join(ROOT, "sessions"), true);
  return [...byName.values()];
}

export function scanCodex(store: Store, files: string[], stats: ScanStats): void {
  for (const path of files) {
    let st;
    try {
      st = statSync(path);
    } catch {
      continue;
    }
    const mtime = Math.floor(st.mtimeMs);
    if (store.fileUnchanged(path, mtime, st.size)) {
      stats.cached++;
      continue;
    }

    const entries: FileEntry[] = [];
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    const lines = text.split("\n");
    // Token counts can precede the first turn_context; seed from the first one.
    let model = "unknown";
    for (const line of lines) {
      if (!line.includes('"turn_context"')) continue;
      try {
        const d = JSON.parse(line);
        if (d?.type === "turn_context" && d.payload?.model) {
          model = d.payload.model;
          break;
        }
      } catch {
        /* ignore */
      }
    }
    for (const line of lines) {
      if (line.includes('"turn_context"')) {
        try {
          const d = JSON.parse(line);
          if (d?.type === "turn_context" && d.payload?.model) model = d.payload.model;
        } catch {
          /* ignore */
        }
        continue;
      }
      if (!line.includes('"token_count"')) continue;
      let d: any;
      try {
        d = JSON.parse(line);
      } catch {
        continue;
      }
      const p = d?.payload;
      if (p?.type !== "token_count") continue;
      const last = p.info?.last_token_usage;
      if (!last) continue;
      const day = localDay(d.timestamp);
      if (!day) continue;
      const cached = last.cached_input_tokens ?? 0;
      const input = Math.max(0, (last.input_tokens ?? 0) - cached);
      entries.push({
        key: null, // codex events carry no stable id; per-file replace handles re-parses
        day,
        model,
        tokens: {
          input,
          output: last.output_tokens ?? 0, // includes reasoning tokens
          cacheCreate: 0, // OpenAI doesn't report or charge cache writes
          cacheRead: cached,
        },
      });
    }
    store.ingestFile(path, "codex", mtime, st.size, entries);
    stats.parsed++;
  }
}
