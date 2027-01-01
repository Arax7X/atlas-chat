import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ChatApp from "../components/ChatApp.jsx";
import { STORAGE_KEY } from "../lib/conversations.js";

afterEach(cleanup);

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, data };
}

function streamResponse(parts, { gate } = {}) {
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    async start(c) {
      for (const p of parts) {
        if (gate) await gate;
        c.enqueue(enc.encode(p));
      }
      c.close();
    },
  }), { headers: { "content-type": "text/plain" } });
}

// A fake server: GET reports the mode, POST answers with `reply(messages)`.
function fakeServer({ mode = { mode: "demo", model: null }, reply = () => ["Hello ", "**there**"], status = 200, error } = {}) {
  const calls = [];
  const fetchImpl = vi.fn(async (url, init = {}) => {
    if (!init.method) return Response.json(mode);
    const body = JSON.parse(init.body);
    calls.push(body);
    if (status !== 200) return Response.json({ error }, { status });
    return streamResponse(reply(body.messages, init), {});
  });
  return { fetchImpl, calls };
}

const setup = (opts = {}) => {
  const storage = opts.storage ?? memoryStorage();
  const server = opts.server ?? fakeServer();
  const user = userEvent.setup();
  render(<ChatApp storage={storage} fetchImpl={server.fetchImpl} now={() => new Date(2026, 11, 26, 12).getTime()} />);
  return { user, storage, ...server };
};

const box = () => screen.getByLabelText("Message");
const log = () => screen.getByRole("log", { name: "Messages" });

describe("ChatApp", () => {
  it("shows the mode and a welcome screen with suggestions", async () => {
    setup();
    expect(await screen.findByText("Demo mode")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "How can I help you today?" })).toBeTruthy();
    expect(screen.getByText("Your conversations will appear here.")).toBeTruthy();
  });

  it("shows the connected model in live mode", async () => {
    setup({ server: fakeServer({ mode: { mode: "live", model: "gpt-4o-mini" } }) });
    expect(await screen.findByText("Connected · gpt-4o-mini")).toBeTruthy();
  });

  it("sends with Enter, streams the reply as Markdown and saves the conversation", async () => {
    const { user, calls, storage } = setup();
    await user.type(box(), "What is DNS?{Enter}");
    const reply = await screen.findByText("there");
    expect(reply.tagName).toBe("STRONG");
    expect(calls[0].messages).toEqual([{ role: "user", content: "What is DNS?" }]);
    expect(box().value).toBe("");
    await waitFor(() => expect(JSON.parse(storage.data[STORAGE_KEY])[0].title).toBe("What is DNS?"));
    const nav = screen.getByRole("navigation", { name: "Conversations" });
    expect(within(nav).getByText("Today")).toBeTruthy();
    expect(within(nav).getByRole("button", { name: "What is DNS?" })).toBeTruthy();
  });

  it("Shift+Enter adds a new line instead of sending", async () => {
    const { user, calls } = setup();
    await user.type(box(), "line one{Shift>}{Enter}{/Shift}line two");
    expect(box().value).toBe("line one\nline two");
    expect(calls).toHaveLength(0);
  });

  it("sends the whole conversation so the model has context", async () => {
    const { user, calls } = setup({ server: fakeServer({ reply: (m) => [`reply ${m.length}`] }) });
    await user.type(box(), "first{Enter}");
    await screen.findByText("reply 1");
    await user.type(box(), "second{Enter}");
    await screen.findByText("reply 3");
    expect(calls[1].messages.map((m) => m.content)).toEqual(["first", "reply 1", "second"]);
  });

  it("starts from a suggestion", async () => {
    const { user, calls } = setup();
    await user.click(screen.getByRole("button", { name: /Explain how DNS works/ }));
    await screen.findByText("there");
    expect(calls[0].messages[0].content).toBe("Explain how DNS works in simple terms");
  });

  it("shows the server's error and retries the same message", async () => {
    let fail = true;
    const server = fakeServer();
    const ok = server.fetchImpl.getMockImplementation();
    server.fetchImpl.mockImplementation(async (url, init = {}) => {
      if (init.method && fail) { fail = false; return Response.json({ error: "The chat API answered with status 429." }, { status: 502 }); }
      return ok(url, init);
    });
    const { user } = setup({ server });
    await user.type(box(), "hi{Enter}");
    expect((await screen.findByRole("alert")).textContent).toContain("status 429");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("there");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(log()).getAllByText("hi")).toHaveLength(1);
  });

  it("can stop a reply while it streams", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const fetchImpl = vi.fn(async (url, init = {}) => {
      if (!init.method) return Response.json({ mode: "demo" });
      return new Response(new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode("Partial answer"));
          let ended = false;
          init.signal.addEventListener("abort", () => { ended = true; c.error(new DOMException("Aborted", "AbortError")); });
          gate.then(() => { if (!ended) c.close(); });
        },
      }));
    });
    const { user } = setup({ server: { fetchImpl, calls: [] } });
    await user.type(box(), "long one{Enter}");
    await screen.findByText("Partial answer");
    await user.click(screen.getByRole("button", { name: "Stop generating" }));
    expect(await screen.findByRole("button", { name: "Send message" })).toBeTruthy();
    expect(screen.getByText("Partial answer")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    release();
  });

  it("reopens and deletes saved conversations", async () => {
    const saved = [
      { id: "a", title: "Trip plan", messages: [{ role: "user", content: "Plan Lisbon" }, { role: "assistant", content: "Day 1: Alfama" }], createdAt: 1, updatedAt: new Date(2026, 11, 26, 9).getTime() },
      { id: "b", title: "Old chat", messages: [{ role: "user", content: "old" }], createdAt: 1, updatedAt: new Date(2026, 11, 1).getTime() },
    ];
    const storage = memoryStorage({ [STORAGE_KEY]: JSON.stringify(saved) });
    const { user } = setup({ storage });
    const nav = screen.getByRole("navigation", { name: "Conversations" });
    expect(within(nav).getByText("Earlier")).toBeTruthy();
    await user.click(within(nav).getByRole("button", { name: "Trip plan" }));
    expect(screen.getByText("Day 1: Alfama")).toBeTruthy();
    await user.click(within(nav).getByRole("button", { name: "Delete Trip plan" }));
    expect(within(nav).queryByRole("button", { name: "Trip plan" })).toBeNull();
    expect(JSON.parse(storage.data[STORAGE_KEY]).map((c) => c.id)).toEqual(["b"]);
    expect(screen.getByRole("heading", { name: "How can I help you today?" })).toBeTruthy();
  });

  it("New conversation clears the screen but keeps history", async () => {
    const { user } = setup();
    await user.type(box(), "keep me{Enter}");
    await screen.findByText("there");
    await user.click(screen.getByRole("button", { name: "+ New conversation" }));
    expect(screen.queryByText("there")).toBeNull();
    expect(screen.getByRole("button", { name: "keep me" })).toBeTruthy();
  });

  it("exports the conversation as Markdown", async () => {
    const blobs = [];
    URL.createObjectURL = vi.fn((b) => { blobs.push(b); return "blob:x"; });
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const { user } = setup();
    expect(screen.getByRole("button", { name: "Export" }).disabled).toBe(true);
    await user.type(box(), "Export test{Enter}");
    await screen.findByText("there");
    await user.click(screen.getByRole("button", { name: "Export" }));
    expect(click.mock.contexts[0].download).toBe("export-test.md");
    const text = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsText(blobs[0]); });
    expect(text).toContain("**You:**\n\nExport test");
    click.mockRestore();
  });

  it("renders user text as plain text, never as HTML", async () => {
    const { user } = setup();
    await user.type(box(), "<b>not bold</b>{Enter}");
    await screen.findByText("there");
    expect(within(log()).getByText("<b>not bold</b>").tagName).toBe("P");
  });
});

const slow = () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const server = fakeServer();
  const inner = server.fetchImpl;
  server.fetchImpl = vi.fn(async (url, init = {}) => {
    if (!init.method) return inner(url, init);
    init.signal.addEventListener("abort", release);
    await gate;
    throw Object.assign(new Error("aborted"), { name: "AbortError" });
  });
  return server;
};
describe("leaving a waiting chat", () => {
  it("keeps the new conversation on screen", async () => {
    const { user } = setup({ server: slow() });
    await user.type(box(), "first question{Enter}");
    await user.click(screen.getByRole("button", { name: "+ New conversation" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "first question" })).toBeTruthy());
    expect(screen.getByRole("heading", { name: "How can I help you today?" })).toBeTruthy();
  });
});

describe("search", () => {
  it("narrows the list", async () => {
    const { user } = setup();
    await user.type(box(), "about cats{Enter}");
    await screen.findByRole("button", { name: "about cats" });
    await user.type(screen.getByLabelText("Search conversations"), "zebra");
    expect(screen.getByText("Nothing matches.")).toBeTruthy();
  });
});

describe("deleting a waiting chat", () => {
  it("does not come back", async () => {
    const { user, storage } = setup({ server: slow() });
    await user.type(box(), "doomed{Enter}");
    await user.click(screen.getByRole("button", { name: "+ New conversation" }));
    await user.click(await screen.findByRole("button", { name: "Delete doomed" }));
    expect(screen.queryByRole("button", { name: "doomed" })).toBeNull();
    expect(storage.data[STORAGE_KEY]).toBe("[]");
  });

  it("keeps a reply going when the open chat is clicked in the list", async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    let turn = 0;
    const server = fakeServer();
    server.fetchImpl.mockImplementation(async (url, init = {}) => {
      if (!init.method) return Response.json({ mode: "demo", model: null });
      turn += 1;
      return streamResponse([`Answer ${turn}`], turn === 2 ? { gate } : {});
    });
    const { user } = setup({ server });
    await user.type(box(), "First question{Enter}");
    await screen.findByText("Answer 1");
    await user.type(box(), "Second question{Enter}");
    await user.click(screen.getByRole("button", { name: "First question" }));
    expect(within(log()).getByText("Second question")).toBeTruthy();
    release();
    expect(await screen.findByText("Answer 2")).toBeTruthy();
  });

  it("does not overwrite chats saved or deleted by another tab", async () => {
    const chat = (id, title) => ({ id, title, messages: [{ role: "user", content: title }], createdAt: 1, updatedAt: 1 });
    const storage = memoryStorage({ [STORAGE_KEY]: JSON.stringify([chat("old", "Old chat")]) });
    const { user } = setup({ storage });
    await screen.findByRole("button", { name: "Old chat" });
    storage.setItem(STORAGE_KEY, JSON.stringify([chat("other", "Other tab chat")]));
    await user.type(box(), "Mine{Enter}");
    await screen.findByText("there");
    await waitFor(() => expect(JSON.parse(storage.data[STORAGE_KEY]).map((c) => c.title)).toEqual(["Mine", "Other tab chat"]));
    expect(screen.queryByRole("button", { name: "Old chat" })).toBeNull();
  });

  it("shows changes another tab makes to the list and the open chat", async () => {
    const { user, storage } = setup();
    await user.type(box(), "Mine{Enter}");
    await screen.findByText("there");
    await waitFor(() => expect(storage.data[STORAGE_KEY]).toContain("there"));
    const [mine] = JSON.parse(storage.data[STORAGE_KEY]);
    mine.messages.push({ role: "user", content: "Written elsewhere" });
    storage.setItem(STORAGE_KEY, JSON.stringify([mine]));
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY })); });
    expect(within(log()).getByText("Written elsewhere")).toBeTruthy();
  });

  it("does not send a message that the server would cut short", async () => {
    const { user, calls } = setup();
    await user.click(box());
    await user.paste("x".repeat(8002));
    expect(screen.getByRole("alert").textContent).toContain("2 characters over the limit of 8,000");
    await user.keyboard("{Enter}");
    expect(calls).toHaveLength(0);
    expect(box().value).toHaveLength(8002);
    expect(screen.getByRole("button", { name: "Send message" }).disabled).toBe(true);
    await user.type(box(), "{Backspace}{Backspace}{Enter}");
    await screen.findByText("there");
    expect(calls[0].messages[0].content).toHaveLength(8000);
  });
});

describe("full storage", () => {
  it("warns that the chat is not saved, and stops warning once saving works", async () => {
    const storage = memoryStorage();
    const write = storage.setItem;
    let full = true;
    storage.setItem = (k, v) => {
      if (full) throw new Error("QuotaExceeded");
      write(k, v);
    };
    const { user } = setup({ storage });
    await user.type(box(), "one{Enter}");
    expect(await screen.findByText(/would not save/)).toBeTruthy();

    full = false;
    await user.type(box(), "two{Enter}");
    await waitFor(() => expect(screen.queryByText(/would not save/)).toBeNull());
  });
});

describe("copying a reply", () => {
  it("copies the whole reply with its formatting", async () => {
    const { user } = setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    await user.type(box(), "hi{Enter}");
    await user.click(await screen.findByRole("button", { name: "Copy reply" }));
    expect(write).toHaveBeenCalledWith("Hello **there**");
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });
  it("is not offered while the reply is still arriving", async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const fetchImpl = async (url, init = {}) => {
      if (!init.method) return Response.json({ mode: "demo", model: null });
      const enc = new TextEncoder();
      return new Response(new ReadableStream({
        async start(c) {
          c.enqueue(enc.encode("Partial"));
          await gate;
          c.close();
        },
      }));
    };
    const { user } = setup({ server: { fetchImpl, calls: [] } });
    await user.type(box(), "hi{Enter}");
    await screen.findByText("Partial");
    expect(screen.queryByRole("button", { name: "Copy reply" })).toBeNull();
    await act(async () => release());
    expect(await screen.findByRole("button", { name: "Copy reply" })).toBeTruthy();
  });
});

describe("following a reply", () => {
  it("stops scrolling once the reader has scrolled up, until they send again", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    let push;
    let end;
    const fetchImpl = async (url, init = {}) => {
      if (!init.method) return Response.json({ mode: "demo", model: null });
      return new Response(new ReadableStream({
        start(c) {
          push = (t) => c.enqueue(new TextEncoder().encode(t));
          end = () => c.close();
        },
      }));
    };
    const { user } = setup({ server: { fetchImpl, calls: [] } });
    await user.type(box(), "long{Enter}");
    await act(async () => push("one "));
    Object.defineProperties(log(), {
      scrollHeight: { value: 2000, configurable: true },
      clientHeight: { value: 500, configurable: true },
      scrollTop: { value: 300, configurable: true, writable: true },
    });
    act(() => { log().dispatchEvent(new Event("scroll")); });
    scroll.mockClear();
    await act(async () => push("two "));
    expect(scroll).not.toHaveBeenCalled();
    await act(async () => end());
    await user.type(box(), "again{Enter}");
    expect(scroll).toHaveBeenCalled();
    await act(async () => end());
    delete Element.prototype.scrollIntoView;
  });
});

describe("reloading while a reply arrives", () => {
  it("keeps the question, and the part of the reply that had arrived", async () => {
    let push;
    let end;
    const fetchImpl = async (url, init = {}) => {
      if (!init.method) return Response.json({ mode: "demo", model: null });
      return new Response(new ReadableStream({
        start(c) {
          push = (t) => c.enqueue(new TextEncoder().encode(t));
          end = () => c.close();
        },
      }));
    };
    const { user, storage } = setup({ server: { fetchImpl, calls: [] } });
    const saved = () => JSON.parse(storage.data[STORAGE_KEY])[0].messages.map((m) => m.content);
    await user.type(box(), "slow one{Enter}");
    await waitFor(() => expect(saved()).toEqual(["slow one"]));
    await act(async () => push("half an ans"));
    act(() => { window.dispatchEvent(new Event("pagehide")); });
    expect(saved()).toEqual(["slow one", "half an ans"]);
    await act(async () => end());
  });
});

describe("undoing a delete", () => {
  it("brings the chat back, on screen and in storage", async () => {
    const { user, storage } = setup();
    await user.type(box(), "precious{Enter}");
    await screen.findByText("there");
    await user.click(screen.getByRole("button", { name: "Delete precious" }));
    expect(storage.data[STORAGE_KEY]).toBe("[]");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(within(log()).getByText("there")).toBeTruthy();
    expect(JSON.parse(storage.data[STORAGE_KEY])[0].title).toBe("precious");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});

describe("keyboard focus around a delete", () => {
  it("moves to Undo, then to the message box", async () => {
    const { user } = setup();
    await user.type(box(), "focus me{Enter}");
    await screen.findByText("there");
    screen.getByRole("button", { name: "Delete focus me" }).focus();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Undo" }));
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(box());
  });
});
