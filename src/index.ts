#!/usr/bin/env bun
import { loadPricing } from "./pricing";
import { aggregateWindow, buildWindows, renderWindow, toJson, type Window } from "./report";
import { collectClaudeFiles, scanClaude, type ScanStats } from "./sources/claude";
import { collectCodexFiles, scanCodex } from "./sources/codex";
import { Store } from "./store";
import { localDay } from "./types";

const HELP = `ai-usage — rollup of local AI harness token usage and API-equivalent cost

Scans Claude Code (~/.claude/projects) and Codex CLI (~/.codex/sessions) logs,
persists daily aggregates in ~/.local/share/ai-usage/usage.db so totals survive
log pruning, and prints per-harness usage tables.

Usage:
  ai-usage                     default report (today / last 7 days / MTD / all time)
  ai-usage --since YYYY-MM-DD [--until YYYY-MM-DD]   custom window
  ai-usage --json              machine-readable output
  ai-usage --help

Costs are API list-price equivalents (LiteLLM pricing data); actual spend under
a subscription plan differs.`;

function parseArgs(argv: string[]) {
  const args = { json: false, since: null as string | null, until: null as string | null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") args.json = true;
    else if (a === "--since") args.since = argv[++i] ?? null;
    else if (a === "--until") args.until = argv[++i] ?? null;
    else if (a === "--help" || a === "-h") {
      console.log(HELP);
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${a}\n`);
      console.log(HELP);
      process.exit(1);
    }
  }
  const dayRe = /^\d{4}-\d{2}-\d{2}$/;
  for (const d of [args.since, args.until]) {
    if (d !== null && !dayRe.test(d)) {
      console.error(`Invalid date (expected YYYY-MM-DD): ${d}`);
      process.exit(1);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const started = performance.now();

  const store = new Store();
  const stats: ScanStats = { parsed: 0, cached: 0 };

  const claudeFiles = collectClaudeFiles();
  const codexFiles = collectCodexFiles();
  store.removeMissingFiles(new Set([...claudeFiles, ...codexFiles]));
  scanClaude(store, claudeFiles, stats);
  scanCodex(store, codexFiles, stats);
  store.mergeDaily();

  const rows = store.getDaily();
  const pricing = await loadPricing();

  const today = localDay(new Date().toISOString())!;
  const minDay = rows.length ? rows[0].day : null;

  let windows: Window[];
  if (args.since || args.until) {
    windows = [
      {
        name: "Custom",
        since: args.since,
        until: args.until ?? today,
      },
    ];
  } else {
    windows = buildWindows(today, minDay);
  }

  const reports = windows.map((w) => aggregateWindow(rows, w, pricing));

  if (args.json) {
    console.log(JSON.stringify(toJson(reports), null, 2));
  } else {
    console.log();
    for (const r of reports) {
      console.log(renderWindow(r));
    }
    const ms = Math.round(performance.now() - started);
    console.log(
      `Scanned ${stats.parsed} new/changed log files (${stats.cached} unchanged, cached) in ${ms}ms.`,
    );
    console.log(
      "Costs are API list-price equivalents; actual spend under a subscription differs.",
    );
  }
}

main();
