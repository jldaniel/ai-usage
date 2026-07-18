import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
// Snapshot bundled into the binary at build time; refreshed via `bun run refresh-pricing`.
import fallback from "../data/pricing-fallback.json" with { type: "json" };

const PRICING_URL =
  "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface LiteLLMEntry {
  input_cost_per_token?: number;
  output_cost_per_token?: number;
  cache_read_input_token_cost?: number;
  cache_creation_input_token_cost?: number;
  litellm_provider?: string;
}

export interface ModelRates {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreate: number;
}

export class Pricing {
  private table: Record<string, LiteLLMEntry>;
  private cache = new Map<string, ModelRates | null>();

  constructor(table: Record<string, LiteLLMEntry>) {
    this.table = table;
  }

  resolve(model: string): ModelRates | null {
    if (this.cache.has(model)) return this.cache.get(model)!;
    const rates = this.lookup(model);
    this.cache.set(model, rates);
    return rates;
  }

  private lookup(model: string): ModelRates | null {
    const candidates = [
      model,
      `anthropic/${model}`,
      `openai/${model}`,
      `chatgpt/${model}`, // LiteLLM's prefix for codex-harness models
      model.replace(/-\d{8}$/, ""),
      `anthropic/${model.replace(/-\d{8}$/, "")}`,
    ];
    let entry: LiteLLMEntry | undefined;
    for (const c of candidates) {
      entry = this.table[c];
      if (entry?.input_cost_per_token !== undefined) break;
      entry = undefined;
    }
    if (!entry) {
      // last resort: any provider-prefixed key ending in /<model>
      for (const key of Object.keys(this.table)) {
        if (key.endsWith(`/${model}`) && this.table[key].input_cost_per_token !== undefined) {
          entry = this.table[key];
          break;
        }
      }
    }
    if (!entry) return null;
    const input = entry.input_cost_per_token ?? 0;
    return {
      input,
      output: entry.output_cost_per_token ?? 0,
      cacheRead: entry.cache_read_input_token_cost ?? input * 0.1,
      cacheCreate: entry.cache_creation_input_token_cost ?? input * 1.25,
    };
  }
}

export async function loadPricing(): Promise<Pricing> {
  const cacheDir = join(homedir(), ".cache", "ai-usage");
  const cachePath = join(cacheDir, "pricing.json");

  try {
    const st = statSync(cachePath);
    if (Date.now() - st.mtimeMs < CACHE_TTL_MS) {
      return new Pricing(JSON.parse(readFileSync(cachePath, "utf8")));
    }
  } catch {
    /* no cache */
  }

  try {
    const res = await fetch(PRICING_URL, { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const text = await res.text();
      const parsed = JSON.parse(text);
      mkdirSync(cacheDir, { recursive: true });
      writeFileSync(cachePath, text);
      return new Pricing(parsed);
    }
  } catch {
    /* offline — fall through */
  }

  // Stale cache beats the bundled snapshot; bundled snapshot beats nothing.
  try {
    return new Pricing(JSON.parse(readFileSync(cachePath, "utf8")));
  } catch {
    return new Pricing(fallback as Record<string, LiteLLMEntry>);
  }
}
