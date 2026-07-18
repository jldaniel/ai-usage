import { compareDays, isValidDay } from "./types";

export interface Args {
  json: boolean;
  since: string | null;
  until: string | null;
  help: boolean;
}

export class ArgsParseError extends Error {
  override name = "ArgsParseError";
}

function optionValue(argv: string[], index: number, option: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("-")) {
    throw new ArgsParseError(`Missing value for ${option} (expected YYYY-MM-DD).`);
  }
  return value;
}

function validateDate(option: string, value: string | null): void {
  if (value !== null && !isValidDay(value)) {
    throw new ArgsParseError(
      `Invalid date for ${option} (expected a real date in YYYY-MM-DD format): ${value}`,
    );
  }
}

/** Parse CLI options without printing output or changing process state. */
export function parseArgs(argv: string[]): Args {
  const args: Args = { json: false, since: null, until: null, help: false };

  for (let i = 0; i < argv.length; i++) {
    const argument = argv[i];
    if (argument === "--json") {
      args.json = true;
    } else if (argument === "--since") {
      args.since = optionValue(argv, i, argument);
      i++;
    } else if (argument === "--until") {
      args.until = optionValue(argv, i, argument);
      i++;
    } else if (argument === "--help" || argument === "-h") {
      args.help = true;
    } else {
      throw new ArgsParseError(`Unknown argument: ${argument}`);
    }
  }

  validateDate("--since", args.since);
  validateDate("--until", args.until);
  if (args.since !== null && args.until !== null && compareDays(args.since, args.until) > 0) {
    throw new ArgsParseError(
      `Invalid date range: --since ${args.since} is later than --until ${args.until}.`,
    );
  }

  return args;
}
