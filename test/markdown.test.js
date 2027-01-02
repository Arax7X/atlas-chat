import { describe, expect, it } from "vitest";
import { parseBlocks, parseInline } from "../lib/markdown.js";

describe("parseInline", () => {
  it("finds code, bold, italic and links", () => {
    expect(parseInline("Use `npm test`, **always**, *maybe* [docs](https://example.com/a)")).toEqual([
      { type: "text", text: "Use " },
      { type: "code", text: "npm test" },
      { type: "text", text: ", " },
      { type: "bold", text: "always" },
      { type: "text", text: ", " },
      { type: "italic", text: "maybe" },
      { type: "text", text: " " },
      { type: "link", text: "docs", href: "https://example.com/a" },
    ]);
  });

  it("keeps asterisks in sums and file patterns", () => {
    for (const text of ["2 * 3 * 4 = 24", "a*b*c", "copy *.js and *.ts"]) {
      expect(parseInline(text)).toEqual([{ type: "text", text }]);
    }
    expect(parseInline("a *very good* idea, *x*.")).toContainEqual({ type: "italic", text: "very good" });
  });

  it("leaves unsafe link schemes as plain text", () => {
    expect(parseInline("[click](javascript:alert(1))")).toEqual([{ type: "text", text: "[click](javascript:alert(1))" }]);
  });

  it("formats what is inside bold, italic and link text", () => {
    expect(parseInline("**Run `npm test` first**")).toEqual([
      { type: "bold", text: "Run `npm test` first", children: [{ type: "text", text: "Run " }, { type: "code", text: "npm test" }, { type: "text", text: " first" }] },
    ]);
    const [bold] = parseInline("**[docs](https://example.com)**");
    expect(bold.children).toEqual([{ type: "link", text: "docs", href: "https://example.com" }]);
    const [link] = parseInline("[`fetch`](https://example.com)");
    expect(link.children).toEqual([{ type: "code", text: "fetch" }]);
  });

  it("keeps HTML as text", () => {
    expect(parseInline("<img src=x onerror=alert(1)>")).toEqual([{ type: "text", text: "<img src=x onerror=alert(1)>" }]);
  });
});

describe("parseBlocks", () => {
  it("parses paragraphs, lists and fenced code", () => {
    const blocks = parseBlocks("Intro line\ncontinues\n\n- one\n- two\n\n1. first\n2. second\n\n```js\nconst a = 1;\n\nconsole.log(a);\n```\nAfter");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "list", "list", "code", "paragraph"]);
    expect(blocks[0].inline).toEqual([{ type: "text", text: "Intro line continues" }]);
    expect(blocks[1]).toMatchObject({ ordered: false, items: [[{ type: "text", text: "one" }], [{ type: "text", text: "two" }]] });
    expect(blocks[2].ordered).toBe(true);
    expect(blocks[3]).toEqual({ type: "code", lang: "js", text: "const a = 1;\n\nconsole.log(a);" });
  });

  it("treats an unclosed fence as code to the end (common while streaming)", () => {
    expect(parseBlocks("```py\nprint(1)")).toEqual([{ type: "code", lang: "py", text: "print(1)" }]);
  });
});

it("opens fences with any language name, indented or not", () => {
  expect(parseBlocks("```c#\nvar x;\n```")).toEqual([{ type: "code", lang: "c#", text: "var x;" }]);
  expect(parseBlocks('```py title="a"\nx\n```')[0].lang).toBe("py");
  expect(parseBlocks("  ```\nx\n  ```")).toEqual([{ type: "code", lang: "", text: "x" }]);
});

it("keeps balanced brackets inside a link address", () => {
  expect(parseInline("[a](https://en.wikipedia.org/wiki/X_(y))")).toEqual([
    { type: "link", text: "a", href: "https://en.wikipedia.org/wiki/X_(y)" },
  ]);
});

it("remembers where a numbered list starts", () => {
  const blocks = parseBlocks("1. a\n\n2. b");
  expect(blocks.map((b) => b.start ?? 1)).toEqual([1, 2]);
});

describe("headings", () => {
  it("reads # lines as headings and leaves hashtags alone", () => {
    expect(parseBlocks("## Steps ##\nDo this\n#hashtag")).toEqual([
      { type: "heading", level: 2, inline: [{ type: "text", text: "Steps" }] },
      { type: "paragraph", inline: [{ type: "text", text: "Do this #hashtag" }] },
    ]);
  });
});

describe("code inside a list", () => {
  it("drops the fence's own indent but keeps the code's", () => {
    const blocks = parseBlocks("1. Run:\n\n   ```py\n   if x:\n       go()\n   ```");
    expect(blocks[1]).toEqual({ type: "code", lang: "py", text: "if x:\n    go()" });
  });
});

describe("tables", () => {
  const plain = (cell) => cell.map((t) => t.text).join("");

  it("reads a header, alignments and rows", () => {
    const [intro, table, after] = parseBlocks("Compare:\n| Name | Size |\n|:-----|-----:|\n| `a\\|b` | 2 |\n| short |\n\nDone.");
    expect(intro.type).toBe("paragraph");
    expect(table.align).toEqual([null, "right"]);
    expect(table.header.map(plain)).toEqual(["Name", "Size"]);
    expect(table.rows.map((r) => r.map(plain))).toEqual([["a|b", "2"], ["short", ""]]);
    expect(table.rows[0][0]).toEqual([{ type: "code", text: "a|b" }]);
    expect(after.type).toBe("paragraph");
  });

  it("works without outer pipes", () => {
    expect(parseBlocks("a | b\n--- | :-:\n1 | 2")[0]).toMatchObject({ type: "table", align: [null, "center"] });
  });

  it("leaves other lines with pipes or dashes alone", () => {
    for (const text of ["ls | grep x\nthen read it", "a | b\n---", "| a | b |\n|---|"]) {
      expect(parseBlocks(text).map((b) => b.type)).toEqual(["paragraph"]);
    }
  });
});

describe("long and tilde fences", () => {
  it("keeps the ``` blocks inside a four backtick fence as text", () => {
    const blocks = parseBlocks("````markdown\nRun:\n```bash\nnpm start\n```\n````\nAfter");
    expect(blocks[0]).toEqual({ type: "code", lang: "markdown", text: "Run:\n```bash\nnpm start\n```" });
    expect(blocks[1].type).toBe("paragraph");
  });

  it("shows a tilde fence as code", () => {
    expect(parseBlocks("~~~python\nprint('**hi**')\n~~~")).toEqual([{ type: "code", lang: "python", text: "print('**hi**')" }]);
  });
});

describe("wrapped list items", () => {
  it("keeps an indented line with its item and the list in one piece", () => {
    const blocks = parseBlocks("- item one\n  that wraps\n- item two\n\nAfter");
    expect(blocks[0].items).toEqual([[{ type: "text", text: "item one that wraps" }], [{ type: "text", text: "item two" }]]);
    expect(blocks.map((b) => b.type)).toEqual(["list", "paragraph"]);
  });

  it("does not swallow an indented code block or sub-list", () => {
    expect(parseBlocks("1. Run\n   ```\n   npm test\n   ```").map((b) => b.type)).toEqual(["list", "code"]);
    const [list, ...rest] = parseBlocks("1. Run\n   - quietly");
    expect(rest).toEqual([]);
    expect(list.items).toEqual([[{ type: "text", text: "Run" }]]);
    expect(list.nested[0][0].type).toBe("list");
  });
});

describe("quotes and dividing lines", () => {
  it("reads a quote, with the formatting inside it", () => {
    expect(parseBlocks("> **Note:** first\n> - a\n\nAfter")[0]).toMatchObject({ type: "quote", blocks: [{ type: "paragraph" }, { type: "list" }] });
  });

  it("reads ---, *** and * * * as dividing lines, not text or bullets", () => {
    expect(parseBlocks("a\n\n---\n***\n* * *").map((b) => b.type)).toEqual(["paragraph", "rule", "rule", "rule"]);
    expect(parseBlocks("a | b\n--- | ---\n1 | 2")[0].type).toBe("table");
  });
});

describe("plus bullets", () => {
  it("reads lines that start with + as a list", () => {
    expect(parseBlocks("+ one\n+ two")[0]).toMatchObject({ type: "list", ordered: false, items: [[{ text: "one" }], [{ text: "two" }]] });
    expect(parseBlocks("1 + 2 = 3")[0].type).toBe("paragraph");
  });
});

describe("bare web addresses", () => {
  it("become links without the punctuation that follows", () => {
    expect(parseInline("See https://example.com/a_(b), then (http://x.io/p?q=1).").filter((t) => t.type === "link").map((t) => t.href))
      .toEqual(["https://example.com/a_(b)", "http://x.io/p?q=1"]);
  });
  it("are left alone inside code and are not doubled inside a link", () => {
    expect(parseInline("`https://example.com`")).toEqual([{ type: "code", text: "https://example.com" }]);
    expect(parseInline("[https://a.com](https://a.com)")).toEqual([{ type: "link", text: "https://a.com", href: "https://a.com" }]);
  });
});

describe("nested lists", () => {
  it("keeps an indented list inside its item and the numbering unbroken", () => {
    const blocks = parseBlocks("1. one\n   - a\n     - deep\n   - b\n2. two");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].items).toHaveLength(2);
    const inner = blocks[0].nested[0][0];
    expect(inner.items).toHaveLength(2);
    expect(inner.nested[0][0].items[0]).toEqual([{ type: "text", text: "deep" }]);
  });
});

describe("bold around asterisks", () => {
  it("stays bold when it holds a * or code with stars in it", () => {
    for (const text of ["O(n*m)", "Use `*args` here", "`**kwargs`", "very *important* step"]) {
      expect(parseInline(`**${text}**`)).toMatchObject([{ type: "bold", text }]);
    }
    expect(parseInline("**/*.js and **/*.ts, 2 ** 3 ** 4")).toEqual([{ type: "text", text: "**/*.js and **/*.ts, 2 ** 3 ** 4" }]);
  });
});

describe("addresses in Chinese and Japanese text", () => {
  it("ends the link at full-width punctuation and curly quotes", async () => {
    const { parseInline } = await import("../lib/markdown.js");
    const href = (text) => parseInline(text).find((t) => t.type === "link").href;
    expect(href("詳しくは https://example.com/a。次の文です")).toBe("https://example.com/a");
    expect(href("（https://example.com）を参照")).toBe("https://example.com");
    expect(href("see https://example.com/b，然后")).toBe("https://example.com/b");
    expect(href("“https://example.com/c”")).toBe("https://example.com/c");
    expect(href("https://ja.wikipedia.org/wiki/東京")).toBe("https://ja.wikipedia.org/wiki/東京");
    expect(href("https://ja.wikipedia.org/wiki/佐々木")).toBe("https://ja.wikipedia.org/wiki/佐々木");
  });
});

describe("very deep quotes", () => {
  it("are cut off instead of overflowing the stack", () => {
    const blocks = parseBlocks(`${">".repeat(20000)} hi`);
    let depth = 0;
    for (let b = blocks[0]; b?.type === "quote"; b = b.blocks[0]) depth++;
    expect(depth).toBe(20);
  });
});

describe("escaped marks", () => {
  it("shows the mark without its backslash and without formatting", async () => {
    const { parseInline } = await import("../lib/markdown.js");
    expect(parseInline("2 \\* 3 \\* 4 and \\_\\_init\\_\\_ \\# \\` \\~")).toEqual([{ type: "text", text: "2 * 3 * 4 and __init__ # ` ~" }]);
    expect(parseInline("**a \\* b**")).toEqual([{ type: "bold", text: "a \\* b", children: [{ type: "text", text: "a * b" }] }]);
    // Code, LaTeX and Windows paths keep their backslashes.
    expect(parseInline("`a \\* b` \\[x\\] C:\\new")).toEqual([
      { type: "code", text: "a \\* b" },
      { type: "text", text: " \\[x\\] C:\\new" },
    ]);
  });
});

it("does not turn a wrapped line that opens with a year into a list", () => {
  expect(parseBlocks("The year was\n1984. It was cold.").map((b) => b.type)).toEqual(["paragraph"]);
  expect(parseBlocks("The steps:\n3. Run it").map((b) => b.type)).toEqual(["paragraph", "list"]);
  expect(parseBlocks("Do this\n1. Run it").map((b) => b.type)).toEqual(["paragraph", "list"]);
  expect(parseBlocks("3. Third\n4. Fourth")[0]).toMatchObject({ type: "list", start: 3 });
});

it("reads a link that carries a title", () => {
  expect(parseInline('[docs](https://example.com/a "The docs") here')).toEqual([
    { type: "link", text: "docs", href: "https://example.com/a" },
    { type: "text", text: " here" },
  ]);
  expect(parseInline("[b](https://example.com/b 'B')")).toEqual([{ type: "link", text: "b", href: "https://example.com/b" }]);
});
