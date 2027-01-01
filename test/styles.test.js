import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// jsdom does no layout, so these check that the rules are still there.
const css = readFileSync("app/globals.css", "utf8");

describe("styles", () => {
  it("wraps long words inside a message", () => {
    expect(css).toContain(".bubble { overflow-wrap: anywhere; }");
  });
});

describe("small and touch screens", () => {
  it("stacks the list above the chat on a narrow screen", () => {
    expect(css).toMatch(/@media \(max-width: 700px\) \{\s*\.app \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  });

  it("shows the delete button without hover", () => {
    expect(css).toMatch(/@media \(hover: none\) \{\s*\.history-delete \{ opacity: 1; \}/);
  });
});

describe("long titles", () => {
  it("cannot widen the chat column past the screen", () => {
    expect(css).toMatch(/\.conversation \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  });
});
