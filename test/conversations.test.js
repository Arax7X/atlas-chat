import { describe, expect, it } from "vitest";
import {
  DEFAULT_TITLE,
  STORAGE_KEY,
  addMessage,
  createConversation,
  fileName,
  groupByDay,
  loadConversations,
  removeConversation,
  saveConversations,
  setLastContent,
  titleFrom,
  toMarkdown,
  upsert,
} from "../lib/conversations.js";

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, data };
}

describe("titles", () => {
  it("uses the first non-empty line, shortened", () => {
    expect(titleFrom("\n  Plan a trip to Lisbon  \nmore")).toBe("Plan a trip to Lisbon");
    const long = titleFrom("x".repeat(80));
    expect(long).toHaveLength(48);
    expect(long.endsWith("…")).toBe(true);
    expect(titleFrom("   ")).toBe(DEFAULT_TITLE);
  });

  it("is set from the first user message only", () => {
    let c = createConversation(1, "a");
    c = addMessage(c, { role: "user", content: "First question" }, 2);
    c = addMessage(c, { role: "assistant", content: "Answer" }, 3);
    c = addMessage(c, { role: "user", content: "Second question" }, 4);
    expect(c.title).toBe("First question");
    expect(c.messages).toHaveLength(3);
    expect(c.updatedAt).toBe(4);
  });
});

describe("editing", () => {
  it("replaces the last message's text while streaming", () => {
    let c = addMessage(createConversation(1, "a"), { role: "assistant", content: "" });
    c = setLastContent(c, "Hel");
    c = setLastContent(c, "Hello");
    expect(c.messages).toEqual([{ role: "assistant", content: "Hello" }]);
  });

  it("upserts newest first and removes by id", () => {
    const a = { ...createConversation(1, "a"), updatedAt: 1 };
    const b = { ...createConversation(2, "b"), updatedAt: 2 };
    let list = upsert(upsert([], a), b);
    expect(list.map((c) => c.id)).toEqual(["b", "a"]);
    list = upsert(list, { ...a, updatedAt: 3 });
    expect(list.map((c) => c.id)).toEqual(["a", "b"]);
    expect(removeConversation(list, "a").map((c) => c.id)).toEqual(["b"]);
  });
});

describe("groupByDay", () => {
  it("groups into Today, Yesterday and Earlier", () => {
    const now = new Date(2026, 11, 26, 18, 0).getTime();
    const at = (d, h) => new Date(2026, 11, d, h).getTime();
    const groups = groupByDay([
      { id: "t", updatedAt: at(26, 9) },
      { id: "y", updatedAt: at(25, 23) },
      { id: "e", updatedAt: at(20, 12) },
    ], now);
    expect(groups.map((g) => [g.label, g.items.map((c) => c.id)])).toEqual([["Today", ["t"]], ["Yesterday", ["y"]], ["Earlier", ["e"]]]);
  });
});

describe("storage", () => {
  it("round-trips conversations and skips empty ones", () => {
    const s = memoryStorage();
    const full = addMessage(createConversation(1, "full"), { role: "user", content: "hi" }, 5);
    saveConversations(s, [createConversation(9, "empty"), full]);
    expect(loadConversations(s).map((c) => c.id)).toEqual(["full"]);
  });

  it("ignores broken or tampered data", () => {
    expect(loadConversations(memoryStorage({ [STORAGE_KEY]: "{oops" }))).toEqual([]);
    const tampered = JSON.stringify([{ id: "x", title: 5, messages: [{ role: "system", content: "evil" }, { role: "user", content: "ok" }] }, { nope: true }]);
    const out = loadConversations(memoryStorage({ [STORAGE_KEY]: tampered }));
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe(DEFAULT_TITLE);
    expect(out[0].messages).toEqual([{ role: "user", content: "ok" }]);
  });

  it("reports when storage is full or blocked", () => {
    const s = { getItem: () => null, setItem: () => { throw new Error("QuotaExceeded"); } };
    expect(saveConversations(s, [addMessage(createConversation(), { role: "user", content: "x" })])).toBe(false);
  });
});

describe("toMarkdown", () => {
  it("exports a readable transcript", () => {
    let c = addMessage(createConversation(1, "a"), { role: "user", content: "What is 2+2?" });
    c = addMessage(c, { role: "assistant", content: "4" });
    expect(toMarkdown(c)).toBe("# What is 2+2?\n\n**You:**\n\nWhat is 2+2?\n\n**Assistant:**\n\n4\n");
  });
});

it("cuts a long title between characters, not inside one", () => {
  const title = titleFrom("a".repeat(46) + "😀😀😀");
  expect(title).toBe("a".repeat(46) + "😀…");
});

it("keeps late last night under Yesterday after a 25 hour day", () => {
  const before = process.env.TZ;
  process.env.TZ = "Europe/Amsterdam";
  try {
    const now = new Date(2026, 9, 26, 12).getTime();
    const early = new Date(2026, 9, 25, 0, 30).getTime();
    expect(groupByDay([{ updatedAt: early }], now)[0].label).toBe("Yesterday");
  } finally {
    process.env.TZ = before;
  }
});

describe("fileName", () => {
  it("keeps non-English letters in the export name", () => {
    expect(fileName("Café — plan")).toBe("café-plan.md");
    expect(fileName("Привіт, світ!")).toBe("привіт-світ.md");
    expect(fileName("???")).toBe("conversation.md");
  });
});
