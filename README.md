# ai-usage

CLI rollup of local AI harness token usage and API-equivalent cost, in the
style of Theo's usage tracker. Prints per-harness tables (Input / Output /
Cache Create / Cache Read / Total Tokens / Cost) for today, the last 7 days,
month-to-date, and all time.

## Sources

- **Claude Code** — `~/.claude/projects/**/*.jsonl` assistant-message `usage`
  blocks, deduped by `(message.id, requestId)` across files.
- **Codex CLI** — `~/.codex/{sessions,archived_sessions}/**/rollout-*.jsonl`
  `token_count` events (`last_token_usage`), with the model tracked from
  `turn_context` events. `input` excludes cached tokens; cached tokens are
  reported as Cache Read (OpenAI doesn't report/charge cache writes).

## How it works

- Per-file aggregates are cached in SQLite (`~/.local/share/ai-usage/usage.db`)
  keyed by `(path, mtime, size)`, so only new/changed logs are reparsed —
  warm runs take ~20ms.
- Daily totals are persisted with a monotonic max-merge, so **all-time numbers
  survive Claude Code's ~30-day transcript pruning**. History accrues from
  whenever you first run the tool.
- Pricing comes from LiteLLM's `model_prices_and_context_window.json`, fetched
  with a 24h cache in `~/.cache/ai-usage/` and falling back to the snapshot
  bundled at build time (`data/pricing-fallback.json`, refresh with
  `bun run refresh-pricing`). Models without pricing (e.g. `codex-auto-review`)
  are flagged with `*` and excluded from cost.

> Costs are API list-price equivalents. Actual spend under a subscription plan
> (Claude Max, ChatGPT Pro) differs — treat the Cost column as "what this usage
> would cost at API rates."

## Usage

```sh
ai-usage                                  # default report
ai-usage --since 2026-07-01 --until 2026-07-15
ai-usage --json | jq .
```

## Build & install

```sh
bun run build   # compiles dist/ai-usage
bun run link    # symlinks it into ~/.local/bin
```
