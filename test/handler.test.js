// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildPayload, createSseParser, validateMessages } from "../lib/chat-request.js";
import { createChatHandler } from "../lib/handler.js";

const post = (body) => new Request("http://localhost/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const ask = { messages: [{ role: "user", content: "Hello there" }] };

function sse(events) {
  const enc = new TextEncoder();
  const chunks = events.map((e) => (e === "[DONE]" ? "data: [DONE]\n\n" : `data: ${JSON.stringify({ choices: [{ delta: { content: e } }] })}\n\n`));
  // split in awkward places to test buffering
  const joined = chunks.join("");
  const parts = [joined.slice(0, 17), joined.slice(17, 50), joined.slice(50)];
  return new Response(new ReadableStream({ start(c) { parts.forEach((p) => c.enqueue(enc.encode(p))); c.close(); } }), { headers: { "content-type": "text/event-stream" } });
}

describe("validateMessages", () => {
  it("accepts a conversation ending with the user", () => {
    expect(validateMessages(ask)).toEqual(ask.messages);
  });
  it.each([
    [{}, /at least one/],
    [{ messages: [{ role: "system", content: "x" }] }, /role/],
    [{ messages: [{ role: "user", content: 5 }] }, /text content/],
    [{ messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "yo" }] }, /last message/],
    [{ messages: [{ role: "user", content: "   " }] }, /empty/],
  ])("rejects bad input %#", (body, msg) => {
    expect(() => validateMessages(body)).toThrow(msg);
  });
  it("sends a long earlier reply back whole, so a follow-up can be about its end", () => {
    const reply = "x".repeat(20000) + "THE END";
    const messages = [{ role: "user", content: "hi" }, { role: "assistant", content: reply }, { role: "user", content: "explain the end" }];
    expect(validateMessages({ messages })[1].content).toBe(reply);
    expect(validateMessages({ messages: [messages[0], { role: "assistant", content: "x".repeat(70000) }, messages[2]] })[1].content).toHaveLength(64000);
  });
  it("never starts a shortened history with a reply", () => {
    const long = Array.from({ length: 31 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i}` }));
    expect(validateMessages({ messages: long })[0].role).toBe("user");
  });
  it("keeps only the most recent 30 messages and caps their length", () => {
    const many = Array.from({ length: 41 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: i === 40 ? "x".repeat(9000) : `m${i}` }));
    const out = validateMessages({ messages: many });
    expect(out).toHaveLength(29);
    expect(out[0]).toEqual({ role: "user", content: "m12" });
    expect(out.at(-1).content).toHaveLength(8000);
  });
});

describe("buildPayload", () => {
  it("adds the model, streaming and an optional system prompt", () => {
    expect(buildPayload(ask.messages, { model: "m", system: "Be brief." })).toEqual({ model: "m", stream: true, messages: [{ role: "system", content: "Be brief." }, ...ask.messages] });
    expect(buildPayload(ask.messages).model).toBe("gpt-4o-mini");
  });
});

describe("createSseParser", () => {
  it("joins text across split chunks and stops at [DONE]", () => {
    const out = [];
    const p = createSseParser((t) => out.push(t));
    p.feed('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\nda');
    p.feed('ta: {"choices":[{"delta":{"content":"lo"}}]}\n\n: keep-alive\n\ndata: [DONE]\n\n');
    expect(out.join("")).toBe("Hello");
    expect(p.done).toBe(true);
  });
});

describe("chat handler", () => {
  it("reports demo mode when no API is set", async () => {
    const h = createChatHandler({ getEnv: () => ({}) });
    expect(await (await h.GET()).json()).toEqual({ mode: "demo", model: null });
  });

  it("streams a demo reply that quotes the message", async () => {
    const h = createChatHandler({ getEnv: () => ({}), demoDelayMs: 0 });
    const res = await h.POST(post(ask));
    expect(res.headers.get("x-chat-mode")).toBe("demo");
    const text = await res.text();
    expect(text).toContain("You said: **Hello there**");
    expect(text).toContain("CHAT_API_URL");
  });

  it("rejects invalid JSON and invalid messages with 400", async () => {
    const h = createChatHandler({ getEnv: () => ({}) });
    const bad = await h.POST(post("{nope"));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/valid JSON/);
    expect((await h.POST(post({ messages: [] }))).status).toBe(400);
  });

  it("calls the configured API with the key on the server and streams its text", async () => {
    let sent;
    const fetchImpl = async (url, init) => { sent = { url, init }; return sse(["Hi", " there", "!", "[DONE]"]); };
    const env = { CHAT_API_URL: "https://api.example.com/v1/chat/completions", CHAT_API_KEY: "sk-secret", CHAT_MODEL: "test-model", CHAT_SYSTEM_PROMPT: "Be kind." };
    const h = createChatHandler({ getEnv: () => env, fetchImpl });
    const res = await h.POST(post(ask));
    expect(await res.text()).toBe("Hi there!");
    expect(res.headers.get("x-chat-mode")).toBe("live");
    expect(sent.url).toBe(env.CHAT_API_URL);
    expect(sent.init.headers.Authorization).toBe("Bearer sk-secret");
    expect(JSON.parse(sent.init.body)).toEqual({ model: "test-model", stream: true, messages: [{ role: "system", content: "Be kind." }, ...ask.messages] });
    expect(await (await h.GET()).json()).toEqual({ mode: "live", model: "test-model" });
  });

  it("never sends an Authorization header without a key (local servers)", async () => {
    let headers;
    const h = createChatHandler({ getEnv: () => ({ CHAT_API_URL: "http://localhost:11434/v1/chat/completions" }), fetchImpl: async (_, init) => { headers = init.headers; return sse(["ok", "[DONE]"]); } });
    await (await h.POST(post(ask))).text();
    expect(headers.Authorization).toBeUndefined();
  });

  it("accepts a non-streaming JSON reply", async () => {
    const h = createChatHandler({ getEnv: () => ({ CHAT_API_URL: "https://x" }), fetchImpl: async () => Response.json({ choices: [{ message: { content: "Whole answer" } }] }) });
    expect(await (await h.POST(post(ask))).text()).toBe("Whole answer");
  });

  it.each([
    [401, /CHAT_API_KEY/],
    [404, /CHAT_API_URL/],
    [429, /rate limiting/],
    [500, /status 500\.$/],
  ])("explains an upstream %i", async (status, msg) => {
    const h = createChatHandler({ getEnv: () => ({ CHAT_API_URL: "https://x", CHAT_API_KEY: "k" }), fetchImpl: async () => new Response("no", { status }) });
    const res = await h.POST(post(ask));
    expect(res.status).toBe(502);
    const { error } = await res.json();
    expect(error).toMatch(msg);
    expect(error).not.toContain("k\"");
  });

  it("handles a network failure without leaking details", async () => {
    const h = createChatHandler({ getEnv: () => ({ CHAT_API_URL: "https://x" }), fetchImpl: async () => { throw new Error("ECONNREFUSED 10.0.0.5"); } });
    const res = await h.POST(post(ask));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("Couldn't reach the chat API.");
  });
});

it("says so when the API reports an error in the middle of a reply", async () => {
  const sse = 'data: {"choices":[{"delta":{"content":"Half"}}]}\n\ndata: {"error":{"message":"quota for key sk-secret"}}\n\n';
  const { POST } = createChatHandler({
    getEnv: () => ({ CHAT_API_URL: "https://api.test/v1" }),
    fetchImpl: async () => new Response(sse, { headers: { "content-type": "text/event-stream" } }),
  });
  const request = new Request("http://app.test/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) });
  const text = await (await POST(request)).text();
  expect(text).toContain("Half");
  expect(text).toContain("incomplete");
  expect(text).not.toContain("sk-secret");
});

describe("replies cut at the model's length limit", () => {
  const env = () => ({ CHAT_API_URL: "http://api" });
  const stream = (reason) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "Half a" } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: reason }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  const reply = async (upstream) => (await createChatHandler({ getEnv: env, fetchImpl: async () => upstream }).POST(post(ask))).text();

  it("says so, streamed or not", async () => {
    expect(await reply(stream("length"))).toMatch(/^Half a\n\n\[.*length limit.*"continue"/);
    expect(await reply(Response.json({ choices: [{ message: { content: "Half a" }, finish_reason: "length" }] }))).toMatch(/length limit/);
  });
  it("adds nothing to a finished reply", async () => {
    expect(await reply(stream("stop"))).toBe("Half a");
    expect(await reply(Response.json({ choices: [{ message: { content: "All" }, finish_reason: "stop" }] }))).toBe("All");
  });
});

describe("a question that was never answered", () => {
  it("is sent together with the next one, so that turns still alternate", async () => {
    const { validateMessages } = await import("../lib/chat-request.js");
    const messages = [
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
      { role: "user", content: "first try" },
      { role: "user", content: "second try" },
    ];
    expect(validateMessages({ messages })).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
      { role: "user", content: "first try\n\nsecond try" },
    ]);
  });
});

it("refuses a body that another site could send without permission", async () => {
  let calls = 0;
  const h = createChatHandler({ getEnv: () => ({ CHAT_API_URL: "http://api.test", CHAT_API_KEY: "k" }), fetchImpl: async () => { calls += 1; return Response.json({ message: "hi" }); } });
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "text/plain; application/json"]) {
    const res = await h.POST(new Request("http://localhost/api/chat", { method: "POST", headers: { "Content-Type": type }, body: JSON.stringify(ask) }));
    expect(res.status).toBe(415);
  }
  expect(calls).toBe(0);
  const ok = await h.POST(new Request("http://localhost/api/chat", { method: "POST", headers: { "Content-Type": "Application/JSON; charset=utf-8" }, body: JSON.stringify(ask) }));
  expect(ok.status).toBe(200);
});
