import type { Pricing } from "./pricing";
import type { DailyRow, Tokens } from "./types";
import { totalTokens } from "./types";

export interface Window {
  name: string;
  since: string | null; // inclusive YYYY-MM-DD, null = unbounded
  until: string; // inclusive
}

interface HarnessAgg {
  harness: string;
  models: string[];
  tokens: Tokens;
  cost: number;
  unknownModels: string[];
}

interface WindowReport {
  window: Window;
  harnesses: HarnessAgg[];
  total: HarnessAgg;
  firstDay: string | null;
}

export function buildWindows(today: string, minDay: string | null): Window[] {
  const shift = (day: string, days: number) => {
    const d = new Date(`${day}T12:00:00`);
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  };
  return [
    { name: "Today", since: today, until: today },
    { name: "Last 7 days", since: shift(today, -6), until: today },
    { name: "Month to date", since: `${today.slice(0, 7)}-01`, until: today },
    { name: "All time", since: minDay, until: today },
  ];
}

export function aggregateWindow(rows: DailyRow[], w: Window, pricing: Pricing): WindowReport {
  const inWindow = rows.filter(
    (r) => (w.since === null || r.day >= w.since) && r.day <= w.until,
  );
  const byHarness = new Map<string, Map<string, Tokens>>();
  for (const r of inWindow) {
    let models = byHarness.get(r.harness);
    if (!models) byHarness.set(r.harness, (models = new Map()));
    const t = models.get(r.model);
    if (t) {
      t.input += r.input;
      t.output += r.output;
      t.cacheCreate += r.cacheCreate;
      t.cacheRead += r.cacheRead;
    } else {
      models.set(r.model, {
        input: r.input,
        output: r.output,
        cacheCreate: r.cacheCreate,
        cacheRead: r.cacheRead,
      });
    }
  }

  const harnesses: HarnessAgg[] = [];
  for (const harness of [...byHarness.keys()].sort()) {
    const models = byHarness.get(harness)!;
    const agg: HarnessAgg = {
      harness,
      models: [...models.keys()].sort(),
      tokens: { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 },
      cost: 0,
      unknownModels: [],
    };
    for (const [model, t] of models) {
      agg.tokens.input += t.input;
      agg.tokens.output += t.output;
      agg.tokens.cacheCreate += t.cacheCreate;
      agg.tokens.cacheRead += t.cacheRead;
      const rates = pricing.resolve(model);
      if (rates) {
        agg.cost +=
          t.input * rates.input +
          t.output * rates.output +
          t.cacheRead * rates.cacheRead +
          t.cacheCreate * rates.cacheCreate;
      } else {
        agg.unknownModels.push(model);
      }
    }
    harnesses.push(agg);
  }

  const total: HarnessAgg = {
    harness: "TOTAL",
    models: [...new Set(harnesses.flatMap((h) => h.models))].sort(),
    tokens: { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 },
    cost: 0,
    unknownModels: [...new Set(harnesses.flatMap((h) => h.unknownModels))].sort(),
  };
  for (const h of harnesses) {
    total.tokens.input += h.tokens.input;
    total.tokens.output += h.tokens.output;
    total.tokens.cacheCreate += h.tokens.cacheCreate;
    total.tokens.cacheRead += h.tokens.cacheRead;
    total.cost += h.cost;
  }

  const firstDay = inWindow.length ? inWindow.reduce((m, r) => (r.day < m ? r.day : m), inWindow[0].day) : null;
  return { window: w, harnesses, total, firstDay };
}

// ---------- text rendering ----------

const fmt = (n: number) => n.toLocaleString("en-US");
const fmtCost = (c: number) =>
  "$" + c.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Greedy-wrap a comma-joined model list to lines of at most `width` chars. */
function wrapModels(models: string[], width: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const m of models) {
    if (cur === "") cur = m;
    else if (cur.length + 1 + m.length <= width) cur += `,${m}`;
    else {
      lines.push(cur);
      cur = m;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

export function renderWindow(report: WindowReport): string {
  const { window: w, harnesses, total } = report;
  const range =
    w.since === w.until
      ? w.until
      : `${w.since ?? report.firstDay ?? "?"} → ${w.until}`;
  const header = `${w.name} · ${range}`;
  if (harnesses.length === 0) return `${header}\n  (no usage)\n`;

  const cols = ["Harness", "Models", "Input", "Output", "Cache Create", "Cache Read", "Total Tokens", "Cost"];
  const MODEL_WIDTH = 30;

  type Cell = string[]; // multi-line cell
  const rows: Cell[][] = [];
  for (const h of [...harnesses, total]) {
    const star = h.unknownModels.length ? "*" : "";
    rows.push([
      [h.harness],
      wrapModels(h.models, MODEL_WIDTH),
      [fmt(h.tokens.input)],
      [fmt(h.tokens.output)],
      [fmt(h.tokens.cacheCreate)],
      [fmt(h.tokens.cacheRead)],
      [fmt(totalTokens(h.tokens))],
      [fmtCost(h.cost) + star],
    ]);
  }

  const widths = cols.map((c, i) =>
    Math.max(c.length, ...rows.map((r) => Math.max(...r[i].map((l) => l.length)))),
  );
  const rightAlign = [false, false, true, true, true, true, true, true];

  const sep = "+" + widths.map((w) => "-".repeat(w + 2)).join("+") + "+";
  const renderLine = (cells: string[]) =>
    "|" +
    cells
      .map((c, i) => {
        const pad = widths[i] - c.length;
        return rightAlign[i] ? ` ${" ".repeat(pad)}${c} ` : ` ${c}${" ".repeat(pad)} `;
      })
      .join("|") +
    "|";

  const out: string[] = [header, sep, renderLine(cols), sep];
  rows.forEach((row, idx) => {
    const height = Math.max(...row.map((c) => c.length));
    for (let l = 0; l < height; l++) {
      out.push(renderLine(row.map((c) => c[l] ?? "")));
    }
    // separator before the TOTAL row and at the end
    if (idx === rows.length - 2 || idx === rows.length - 1) out.push(sep);
    else out.push(sep);
  });
  if (total.unknownModels.length) {
    out.push(`* no pricing found for: ${total.unknownModels.join(", ")} (excluded from cost)`);
  }
  return out.join("\n") + "\n";
}

export function toJson(reports: WindowReport[]): object {
  return {
    generated_at: new Date().toISOString(),
    note: "Costs are API-list-price equivalents computed from LiteLLM pricing; subscription plans bill differently.",
    windows: reports.map((r) => ({
      name: r.window.name,
      since: r.window.since ?? r.firstDay,
      until: r.window.until,
      harnesses: [...r.harnesses, r.total].map((h) => ({
        harness: h.harness,
        models: h.models,
        input_tokens: h.tokens.input,
        output_tokens: h.tokens.output,
        cache_creation_tokens: h.tokens.cacheCreate,
        cache_read_tokens: h.tokens.cacheRead,
        total_tokens: totalTokens(h.tokens),
        cost_usd: Math.round(h.cost * 100) / 100,
        unpriced_models: h.unknownModels,
      })),
    })),
  };
}
