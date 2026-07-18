export interface Tokens {
  input: number;
  output: number;
  cacheCreate: number;
  cacheRead: number;
}

export interface DailyRow extends Tokens {
  day: string; // YYYY-MM-DD, local timezone
  harness: string;
  model: string;
}

export function emptyTokens(): Tokens {
  return { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 };
}

export function addTokens(a: Tokens, b: Tokens): void {
  a.input += b.input;
  a.output += b.output;
  a.cacheCreate += b.cacheCreate;
  a.cacheRead += b.cacheRead;
}

export function totalTokens(t: Tokens): number {
  return t.input + t.output + t.cacheCreate + t.cacheRead;
}

/** Convert an ISO timestamp to a YYYY-MM-DD day string in the local timezone. */
export function localDay(ts: string): string | null {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
