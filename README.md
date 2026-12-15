# Atlas Chat

![Web CI](https://github.com/Arax7X/atlas-chat/actions/workflows/node.yml/badge.svg)

Atlas Chat is an original Next.js conversation interface that can connect to a configurable HTTP chat endpoint.

## Features

- Conversation-style interface
- User and assistant message rendering
- Loading and error states
- Keyboard submit with Shift+Enter for new lines
- API endpoint configuration through an environment variable

## Development

```bash
npm install
npm run dev
```

Without a configured endpoint, the demo remains functional and explains how to connect an API.

Set an endpoint by copying `.env.example` to `.env.local`:

```env
NEXT_PUBLIC_CHAT_ENDPOINT=https://your-api.example.com/chat
```

The client sends JSON containing `{ "message": "..." }` and accepts `message`, `response`, or a generic no-response fallback.
