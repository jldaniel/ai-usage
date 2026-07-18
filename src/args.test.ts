import { describe, expect, test } from "bun:test";
import { ArgsParseError, parseArgs } from "./args";

describe("parseArgs", () => {
  test("returns defaults for an empty invocation", () => {
    expect(parseArgs([])).toEqual({ json: false, since: null, until: null, help: false });
  });

  test("accepts JSON and a complete custom range", () => {
    expect(parseArgs(["--json", "--since", "2024-02-29", "--until", "2026-07-18"])).toEqual({
      json: true,
      since: "2024-02-29",
      until: "2026-07-18",
      help: false,
    });
  });

  test("accepts either range boundary by itself", () => {
    expect(parseArgs(["--since", "2026-07-18"])).toMatchObject({
      since: "2026-07-18",
      until: null,
    });
    expect(parseArgs(["--until", "2026-07-18"])).toMatchObject({
      since: null,
      until: "2026-07-18",
    });
  });

  test.each(["--help", "-h"])("represents %s in the result", (option) => {
    expect(parseArgs([option])).toEqual({
      json: false,
      since: null,
      until: null,
      help: true,
    });
  });

  test.each([
    { argv: ["--since"] },
    { argv: ["--until"] },
    { argv: ["--since", "--json"] },
    { argv: ["--until", "--help"] },
  ])("rejects a missing option value: $argv", ({ argv }) => {
    expect(() => parseArgs(argv)).toThrow(ArgsParseError);
    expect(() => parseArgs(argv)).toThrow(/Missing value for --(?:since|until)/);
  });

  test.each([
    ["2026-02-29", "--since"],
    ["2026-13-01", "--since"],
    ["2026-04-31", "--until"],
    ["2026-7-18", "--until"],
  ])("rejects invalid calendar date %s", (date, option) => {
    expect(() => parseArgs([option, date])).toThrow(ArgsParseError);
    expect(() => parseArgs([option, date])).toThrow(
      `Invalid date for ${option} (expected a real date in YYYY-MM-DD format): ${date}`,
    );
  });

  test("rejects a reversed range", () => {
    expect(() =>
      parseArgs(["--since", "2026-07-20", "--until", "2026-07-18"]),
    ).toThrow("Invalid date range: --since 2026-07-20 is later than --until 2026-07-18.");
  });

  test("rejects unknown arguments", () => {
    expect(() => parseArgs(["--wat"])).toThrow(ArgsParseError);
    expect(() => parseArgs(["--wat"])).toThrow("Unknown argument: --wat");
  });
});
