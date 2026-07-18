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

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse a canonical YYYY-MM-DD calendar date using UTC calendar fields. */
export function parseDay(value: string): Date | null {
  const match = DAY_RE.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(0);
  parsed.setUTCHours(0, 0, 0, 0);
  parsed.setUTCFullYear(year, month - 1, day);

  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return parsed;
}

/** Return whether a value is a real calendar date in canonical YYYY-MM-DD form. */
export function isValidDay(value: string): boolean {
  return parseDay(value) !== null;
}

function formatUtcDay(value: Date): string {
  const year = String(value.getUTCFullYear()).padStart(4, "0");
  const month = String(value.getUTCMonth() + 1).padStart(2, "0");
  const day = String(value.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Shift a canonical calendar date by a whole number of days. */
export function shiftDay(day: string, days: number): string {
  const parsed = parseDay(day);
  if (!parsed) throw new RangeError(`Invalid calendar date: ${day}`);
  if (!Number.isInteger(days)) throw new RangeError(`Day shift must be an integer: ${days}`);

  parsed.setUTCDate(parsed.getUTCDate() + days);
  return formatUtcDay(parsed);
}

/** Compare two canonical calendar dates, returning -1, 0, or 1. */
export function compareDays(a: string, b: string): number {
  const left = parseDay(a);
  const right = parseDay(b);
  if (!left) throw new RangeError(`Invalid calendar date: ${a}`);
  if (!right) throw new RangeError(`Invalid calendar date: ${b}`);
  return Math.sign(left.getTime() - right.getTime());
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
