// Validates what the browser sends and builds the request for an
// OpenAI-compatible chat completions API.

export const MAX_MESSAGES = 30;
export const MAX_CHARS = 8000;
// Replies are often longer than a typed message, and a follow-up may be about their end.
export const MAX_REPLY_CHARS = 64000;

export function validateMessages(body) {
  const messages = body?.messages;
  if (!Array.isArray(messages) || messages.length === 0) throw new Error("Send at least one message.");
  const clean = messages.map((m, i) => {
    if (!m || (m.role !== "user" && m.role !== "assistant")) throw new Error(`Message ${i + 1} needs a role of "user" or "assistant".`);
    if (typeof m.content !== "string") throw new Error(`Message ${i + 1} needs text content.`);
    return { role: m.role, content: m.content.slice(0, m.role === "user" ? MAX_CHARS : MAX_REPLY_CHARS) };
  });
  if (clean[clean.length - 1].role !== "user") throw new Error("The last message must be from the user.");
  if (!clean[clean.length - 1].content.trim()) throw new Error("The message is empty.");
  const recent = clean.slice(-MAX_MESSAGES);
  // The cut can leave a reply first, which strict models refuse: a chat has to start with the user.
  // A question that got no answer leaves two of yours in a row, and models that
  // expect turns to alternate would then refuse this chat from here on.
  const turns = [];
  for (const m of recent.slice(recent.findIndex((m) => m.role === "user"))) {
    const before = turns[turns.length - 1];
    if (before?.role === m.role) before.content += `\n\n${m.content}`;
    else turns.push({ ...m });
  }
  return turns;
}

export function buildPayload(messages, { model, system } = {}) {
  return {
    model: model || "gpt-4o-mini",
    stream: true,
    messages: [...(system ? [{ role: "system", content: system }] : []), ...messages],
  };
}

// Turns a server-sent events stream of chat completion chunks into text pieces.
export function createSseParser(onText) {
  let buffer = "";
  let done = false;
  let failed = false;
  let cut = false;
  return {
    get failed() {
      return failed;
    },
    get cut() {
      return cut;
    },
    get done() {
      return done;
    },
    feed(chunk) {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
          done = true;
          continue;
        }
        try {
          const json = JSON.parse(data);
          if (json.error) failed = true;
          if (json.choices?.[0]?.finish_reason === "length") cut = true;
          const text = json.choices?.[0]?.delta?.content ?? json.choices?.[0]?.message?.content;
          if (text) onText(text);
        } catch {
          // ignore keep-alives and partial junk
        }
      }
    },
  };
}

// Reply text from a non-streaming JSON response.
export function textFromJson(json) {
  return json?.choices?.[0]?.message?.content ?? json?.message ?? json?.response ?? "";
}
