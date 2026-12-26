// Reply used when no chat API is configured, so the interface can be tried right away.

export function demoReply(messages) {
  const last = messages[messages.length - 1]?.content.trim() ?? "";
  const turn = messages.filter((m) => m.role === "user").length;
  const quote = last.length > 120 ? `${last.slice(0, 117)}…` : last;
  return [
    `You said: **${quote}**`,
    "",
    `This is demo mode (message ${turn} in this conversation), so no model is answering yet. To connect one, set these on the server:`,
    "",
    "```bash",
    "CHAT_API_URL=https://api.openai.com/v1/chat/completions",
    "CHAT_API_KEY=sk-...",
    "CHAT_MODEL=gpt-4o-mini",
    "```",
    "",
    "Any OpenAI-compatible API works, including local servers such as Ollama or LM Studio. See the [README](https://github.com/Arax7X/atlas-chat#connect-a-model) for details.",
  ].join("\n");
}

export function chunkText(text, size = 24) {
  const parts = [];
  for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size));
  return parts;
}
