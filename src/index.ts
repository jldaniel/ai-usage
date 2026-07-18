#!/usr/bin/env bun
import { ArgsParseError, parseArgs } from "./args";
import { loadPricing } from "./pricing";
import {
  aggregateWindow,
  buildWindows,
  renderWindow,
  toJson,
  usageSourceNotice,
  type Window,
} from "./report";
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

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof ArgsParseError)) throw error;
    console.error(`${error.message}\n`);
    console.log(HELP);
    process.exitCode = 1;
    return;
  }

  if (args.help) {
    console.log(HELP);
    return;
  }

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
    const sourceNotice = usageSourceNotice(reports);
    if (sourceNotice) console.log(sourceNotice);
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
