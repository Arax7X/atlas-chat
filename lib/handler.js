// The /api/chat route, written without Next.js so it can be tested directly.
import { buildPayload, createSseParser, textFromJson, validateMessages } from "./chat-request.js";
import { chunkText, demoReply } from "./demo.js";

// A reply that stops at the model's length limit would otherwise look finished.
const CUT_NOTE = '\n\n[The reply reached the length limit of the model, so it is incomplete. Send "continue" for the rest.]';

const TEXT_HEADERS = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" };

function textStream(pieces, delayMs = 0) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      for (const piece of pieces) {
        controller.enqueue(encoder.encode(piece));
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      }
      controller.close();
    },
  });
}

export function createChatHandler({ getEnv = () => process.env, fetchImpl = (...a) => fetch(...a), demoDelayMs = 15 } = {}) {
  async function GET() {
    const env = getEnv();
    return Response.json({ mode: env.CHAT_API_URL ? "live" : "demo", model: env.CHAT_API_URL ? env.CHAT_MODEL || "gpt-4o-mini" : null });
  }

  async function POST(request) {
    // Any web page can post plain text here without asking the browser first, and
    // each request is paid for with this server's key. JSON from another site needs
    // a permission this route never gives, so nothing else is accepted.
    if (!/^application\/json\s*(;|$)/i.test(request.headers.get("content-type") ?? "")) {
      return Response.json({ error: "Send the request as application/json." }, { status: 415 });
    }

    let messages;
    try {
      messages = validateMessages(await request.json());
    } catch (error) {
      return Response.json({ error: error instanceof SyntaxError ? "The request body isn't valid JSON." : error.message }, { status: 400 });
    }

    const env = getEnv();
    if (!env.CHAT_API_URL) {
      return new Response(textStream(chunkText(demoReply(messages)), demoDelayMs), { headers: { ...TEXT_HEADERS, "X-Chat-Mode": "demo" } });
    }

    let upstream;
    try {
      upstream = await fetchImpl(env.CHAT_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(env.CHAT_API_KEY ? { Authorization: `Bearer ${env.CHAT_API_KEY}` } : {}),
        },
        body: JSON.stringify(buildPayload(messages, { model: env.CHAT_MODEL, system: env.CHAT_SYSTEM_PROMPT })),
        signal: request.signal,
      });
    } catch {
      return Response.json({ error: "Couldn't reach the chat API." }, { status: 502 });
    }

    if (!upstream.ok) {
      const status = upstream.status;
      const hint = status === 401 || status === 403 ? " Check CHAT_API_KEY." : status === 404 ? " Check CHAT_API_URL and CHAT_MODEL." : status === 429 ? " The API is rate limiting requests; try again shortly." : "";
      return Response.json({ error: `The chat API answered with status ${status}.${hint}` }, { status: 502 });
    }

    const type = upstream.headers.get("content-type") ?? "";
    if (!type.includes("text/event-stream") || !upstream.body) {
      const json = await upstream.json().catch(() => null);
      const text = textFromJson(json);
      const note = text && json?.choices?.[0]?.finish_reason === "length" ? CUT_NOTE : "";
      return new Response(textStream([text ? text + note : "The API returned an empty reply."]), { headers: { ...TEXT_HEADERS, "X-Chat-Mode": "live" } });
    }

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const reader = upstream.body.getReader();
    const body = new ReadableStream({
      async pull(controller) {
        const parser = createSseParser((text) => controller.enqueue(encoder.encode(text)));
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            parser.feed(decoder.decode(value, { stream: true }));
            if (parser.done) break;
          }
          parser.feed("\n");
          // An error sent inside the stream would otherwise look like a finished reply.
          // Its details stay on the server, as they can name accounts or keys.
          if (parser.failed) controller.enqueue(encoder.encode("\n\n[The chat API stopped with an error, so this reply is incomplete.]"));
          else if (parser.cut) controller.enqueue(encoder.encode(CUT_NOTE));
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
      cancel() {
        reader.cancel().catch(() => {});
      },
    });
    return new Response(body, { headers: { ...TEXT_HEADERS, "X-Chat-Mode": "live" } });
  }

  return { GET, POST };
}
