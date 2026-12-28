// Conversation list: pure helpers plus localStorage persistence.

export const STORAGE_KEY = "atlas-chat:conversations";
export const DEFAULT_TITLE = "New conversation";
const MAX_TITLE = 48;
const MAX_CONVERSATIONS = 100;

export function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createConversation(now = Date.now(), id = newId()) {
  return { id, title: DEFAULT_TITLE, messages: [], createdAt: now, updatedAt: now };
}

export function titleFrom(text) {
  const line = String(text).split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  if (!line) return DEFAULT_TITLE;
  const chars = Array.from(line);
  return chars.length > MAX_TITLE ? `${chars.slice(0, MAX_TITLE - 1).join("").trimEnd()}…` : line;
}

export function addMessage(conversation, message, now = Date.now()) {
  const isFirstUser = message.role === "user" && !conversation.messages.some((m) => m.role === "user");
  return {
    ...conversation,
    title: isFirstUser && conversation.title === DEFAULT_TITLE ? titleFrom(message.content) : conversation.title,
    messages: [...conversation.messages, { role: message.role, content: message.content }],
    updatedAt: now,
  };
}

// Replaces the text of the last message (used while a reply streams in).
export function setLastContent(conversation, content) {
  const messages = conversation.messages.slice();
  messages[messages.length - 1] = { ...messages[messages.length - 1], content };
  return { ...conversation, messages };
}

export function upsert(list, conversation) {
  return sortByRecent([conversation, ...list.filter((c) => c.id !== conversation.id)]);
}

export function removeConversation(list, id) {
  return list.filter((c) => c.id !== id);
}

export function sortByRecent(list) {
  return list.slice().sort((a, b) => b.updatedAt - a.updatedAt);
}

export function groupByDay(list, now = Date.now()) {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const today = startOfToday.getTime();
  // A day is not always 24 hours long.
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const groups = [
    { label: "Today", items: [] },
    { label: "Yesterday", items: [] },
    { label: "Earlier", items: [] },
  ];
  for (const c of sortByRecent(list)) {
    if (c.updatedAt >= today) groups[0].items.push(c);
    else if (c.updatedAt >= yesterday.getTime()) groups[1].items.push(c);
    else groups[2].items.push(c);
  }
  return groups.filter((g) => g.items.length);
}

function isMessage(m) {
  return m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string";
}

export function loadConversations(storage) {
  try {
    const data = JSON.parse(storage?.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(data)) return [];
    return sortByRecent(
      data
        .filter((c) => c && typeof c.id === "string" && Array.isArray(c.messages))
        .map((c) => ({
          id: c.id,
          title: typeof c.title === "string" ? c.title : DEFAULT_TITLE,
          messages: c.messages.filter(isMessage),
          createdAt: Number(c.createdAt) || 0,
          updatedAt: Number(c.updatedAt) || 0,
        })),
    );
  } catch {
    return [];
  }
}

// Saves only conversations that have messages, newest first, capped in number.
export function saveConversations(storage, list) {
  try {
    const keep = sortByRecent(list).filter((c) => c.messages.length).slice(0, MAX_CONVERSATIONS);
    storage?.setItem(STORAGE_KEY, JSON.stringify(keep));
    return true;
  } catch {
    return false;
  }
}

// Conversations whose title or any message contains the text.
export function searchConversations(list, query) {
  const needle = query.trim().toLowerCase();
  if (!needle) return list;
  return list.filter((c) => [c.title, ...c.messages.map((m) => m.content)].some((t) => t.toLowerCase().includes(needle)));
}

// A download name that keeps letters from any alphabet.
export function fileName(title) {
  const slug = title.replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").toLowerCase();
  return `${slug || "conversation"}.md`;
}

export function toMarkdown(conversation) {
  const lines = [`# ${conversation.title}`, ""];
  for (const m of conversation.messages) {
    lines.push(`**${m.role === "user" ? "You" : "Assistant"}:**`, "", m.content, "");
  }
  return lines.join("\n");
}
