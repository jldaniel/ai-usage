import { describe, expect, test } from "bun:test";
import { Pricing } from "./pricing";
import {
  aggregateWindow,
  buildWindows,
  renderWindow,
  toJson,
  usageSourceNotice,
  type Window,
} from "./report";
import type { DailyRow } from "./types";

const pricing = new Pricing({
  "anthropic/known-model": {
    input_cost_per_token: 0.1,
    output_cost_per_token: 0.2,
    cache_creation_input_token_cost: 0.4,
    cache_read_input_token_cost: 0.3,
  },
});

const row = (
  day: string,
  harness: string,
  model: string,
  input: number,
  output = 0,
  cacheCreate = 0,
  cacheRead = 0,
): DailyRow => ({ day, harness, model, input, output, cacheCreate, cacheRead });

describe("report windows", () => {
  test("defines inclusive default windows", () => {
    expect(buildWindows("2026-07-18", "2025-12-31")).toEqual([
      { name: "Today", since: "2026-07-18", until: "2026-07-18" },
      { name: "Last 7 days", since: "2026-07-12", until: "2026-07-18" },
      { name: "Month to date", since: "2026-07-01", until: "2026-07-18" },
      { name: "All time", since: "2025-12-31", until: "2026-07-18" },
    ]);
  });

  test("aggregates the inclusive range by harness and model", () => {
    const window: Window = {
      name: "Last 7 days",
      since: "2026-07-12",
      until: "2026-07-18",
    };
    const report = aggregateWindow(
      [
        row("2026-07-11", "claude", "known-model", 100),
        row("2026-07-12", "claude", "known-model", 10, 2, 1, 3),
        row("2026-07-18", "claude", "known-model", 5, 1, 2, 4),
        row("2026-07-18", "codex", "unpriced-model", 7),
        row("2026-07-19", "claude", "known-model", 100),
      ],
      window,
      pricing,
    );

    expect(report.firstDay).toBe("2026-07-12");
    expect(report.harnesses.map((h) => h.harness)).toEqual(["claude", "codex"]);
    expect(report.harnesses[0].tokens).toEqual({
      input: 15,
      output: 3,
      cacheCreate: 3,
      cacheRead: 7,
    });
    expect(report.harnesses[0].cost).toBeCloseTo(5.4);
    expect(report.harnesses[1].unknownModels).toEqual(["unpriced-model"]);
    expect(report.total.tokens).toEqual({
      input: 22,
      output: 3,
      cacheCreate: 3,
      cacheRead: 7,
    });
    expect(report.total.cost).toBeCloseTo(5.4);
    expect(report.total.unknownModels).toEqual(["unpriced-model"]);
  });
});

describe("report rendering", () => {
  const customWindow: Window = {
    name: "Custom",
    since: "2026-07-12",
    until: "2026-07-18",
  };
  const report = aggregateWindow(
    [
      row("2026-07-12", "claude", "known-model", 10, 2, 1, 3),
      row("2026-07-18", "codex", "unpriced-model", 7),
    ],
    customWindow,
    pricing,
  );

  test("renders totals and flags unpriced models", () => {
    const rendered = renderWindow(report);
    expect(rendered).toContain("Custom · 2026-07-12 → 2026-07-18");
    expect(rendered).toMatch(/TOTAL\s+\|/);
    expect(rendered).toContain("23");
    expect(rendered).toContain("$2.70*");
    expect(rendered).toContain(
      "* no pricing found for: unpriced-model (excluded from cost)",
    );
  });

  test("keeps the JSON report schema and totals", () => {
    const json = toJson([report]) as {
      windows: Array<{
        name: string;
        since: string | null;
        until: string;
        harnesses: Array<Record<string, unknown>>;
      }>;
    };
    expect(json.windows).toHaveLength(1);
    expect(json.windows[0]).toEqual({
      name: "Custom",
      since: "2026-07-12",
      until: "2026-07-18",
      harnesses: [
        {
          harness: "claude",
          models: ["known-model"],
          input_tokens: 10,
          output_tokens: 2,
          cache_creation_tokens: 1,
          cache_read_tokens: 3,
          total_tokens: 16,
          cost_usd: 2.7,
          unpriced_models: [],
        },
        {
          harness: "codex",
          models: ["unpriced-model"],
          input_tokens: 7,
          output_tokens: 0,
          cache_creation_tokens: 0,
          cache_read_tokens: 0,
          total_tokens: 7,
          cost_usd: 0,
          unpriced_models: ["unpriced-model"],
        },
        {
          harness: "TOTAL",
          models: ["known-model", "unpriced-model"],
          input_tokens: 17,
          output_tokens: 2,
          cache_creation_tokens: 1,
          cache_read_tokens: 3,
          total_tokens: 23,
          cost_usd: 2.7,
          unpriced_models: ["unpriced-model"],
        },
      ],
    });
  });
});

describe("usage source notice", () => {
  const window: Window = {
    name: "Custom",
    since: "2026-07-18",
    until: "2026-07-18",
  };

  test("identifies a report containing only Claude Code usage", () => {
    const report = aggregateWindow(
      [row("2026-07-18", "claude", "known-model", 1)],
      window,
      pricing,
    );
    expect(usageSourceNotice([report])).toBe(
      "Report includes Claude Code usage only; no Codex usage was found.",
    );
  });

  test("identifies a report containing only Codex usage", () => {
    const report = aggregateWindow(
      [row("2026-07-18", "codex", "known-model", 1)],
      window,
      pricing,
    );
    expect(usageSourceNotice([report])).toBe(
      "Report includes Codex usage only; no Claude Code usage was found.",
    );
  });

  test("identifies an empty report", () => {
    const report = aggregateWindow([], window, pricing);
    expect(usageSourceNotice([report])).toBe(
      "No Claude Code or Codex usage was found for this report.",
    );
  });

  test("does not add a notice when both sources are represented", () => {
    const report = aggregateWindow(
      [
        row("2026-07-18", "claude", "known-model", 1),
        row("2026-07-18", "codex", "known-model", 1),
      ],
      window,
      pricing,
    );
    expect(usageSourceNotice([report])).toBeNull();
  });
});
