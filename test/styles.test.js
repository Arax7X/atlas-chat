import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// jsdom does no layout, so these check that the rules are still there.
const css = readFileSync("app/globals.css", "utf8");

describe("styles", () => {
  it("wraps long words inside a message", () => {
    expect(css).toContain(".bubble { overflow-wrap: anywhere; }");
  });
});
