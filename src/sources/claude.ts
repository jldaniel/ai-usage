import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { FileEntry, Store } from "../store";
import { localDay } from "../types";

export interface ScanStats {
  parsed: number;
  cached: number;
}

const ROOT = join(homedir(), ".claude", "projects");

export function collectClaudeFiles(): string[] {
  const glob = new Bun.Glob("**/*.jsonl");
  const out: string[] = [];
  try {
    for (const rel of glob.scanSync({ cwd: ROOT })) {
      out.push(join(ROOT, rel));
    }
  } catch {
    // ~/.claude/projects doesn't exist — nothing to scan
  }
  return out;
}

export function scanClaude(store: Store, files: string[], stats: ScanStats): void {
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
    for (const line of text.split("\n")) {
      if (!line.includes('"usage"')) continue;
      let d: any;
      try {
        d = JSON.parse(line);
      } catch {
        continue;
      }
      if (d?.type !== "assistant") continue;
      const m = d.message;
      const u = m?.usage;
      if (!u) continue;
      const model = m.model;
      if (!model || model === "<synthetic>") continue;
      const day = localDay(d.timestamp);
      if (!day) continue;
      const key = m.id && d.requestId ? `${m.id}:${d.requestId}` : null;
      entries.push({
        key,
        day,
        model,
        tokens: {
          input: u.input_tokens ?? 0,
          output: u.output_tokens ?? 0,
          cacheCreate: u.cache_creation_input_tokens ?? 0,
          cacheRead: u.cache_read_input_tokens ?? 0,
        },
      });
    }
    store.ingestFile(path, "claude", mtime, st.size, entries);
    stats.parsed++;
  }
}
