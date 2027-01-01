# Atlas Chat

A clean chat interface for any OpenAI-compatible API: OpenAI, Groq, Together, OpenRouter, or a model running on your own machine with Ollama or LM Studio. Replies stream in as they're written, conversations are saved in your browser, and your API key stays on the server.

## Features

- **Streaming replies.** The answer appears as the model writes it, and a Stop button cancels it.
- **Saved conversations.** They're kept in your browser and grouped into Today, Yesterday and Earlier, and each can be reopened or deleted. A deleted one can be brought back with **Undo** until you send your next message.
- **Full context.** The whole conversation is sent, so follow-up questions work. Up to the last 30 messages are sent, starting with one of yours. A message you type can be up to 8,000 characters; earlier replies are sent back whole up to 64,000.
- **Safe formatting.** Each reply has a **Copy reply** button that copies it with its Markdown, code blocks have their own copy button, and bold, nested lists, tables, quotes, dividing lines and links (also plain web addresses) are supported. Replies are never inserted as HTML, and only `http` and `https` links are clickable.
- **Private API key.** The browser talks to `/api/chat` on your own server, which adds the key, so the key never reaches visitors.
- **Cut-off replies.** When a reply stops at the model's length limit, a note says so instead of letting it look finished.
- **Clear errors.** A wrong key, an unknown model or rate limiting each get a specific message and a **Try again** button.
- **Export.** Save any conversation as Markdown.
- **Demo mode.** With nothing configured it still works and explains how to connect a model.

## Connect a model

Copy `.env.example` to `.env.local` and fill it in:

```env
CHAT_API_URL=https://api.openai.com/v1/chat/completions
CHAT_API_KEY=sk-...
CHAT_MODEL=gpt-4o-mini
CHAT_SYSTEM_PROMPT=You are a concise, friendly assistant.
```

For a local model with [Ollama](https://ollama.com), no key is needed:

```env
CHAT_API_URL=http://localhost:11434/v1/chat/completions
CHAT_MODEL=llama3.2
```

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
npm test
npm run build && npm start
```

## How it's built

| File | What it does |
| --- | --- |
| `lib/handler.js` | The `/api/chat` route: checks input, calls the API, turns its stream into plain text |
| `lib/chat-request.js` | Message validation, request body and the streaming (SSE) parser |
| `lib/conversations.js` | Saving, loading, titles, grouping by day and Markdown export |
| `lib/markdown.js` | The small, safe Markdown parser used for replies |
| `components/ChatApp.jsx` | The interface |

The tests cover the route against a fake API (streaming, plain JSON, error codes, network failures), the parsers, storage that has been corrupted or is full, and the full interface: sending, streaming, stopping, retrying, reopening, deleting and exporting.

## License

MIT

## Search

The box above the conversation list searches titles and message text.
