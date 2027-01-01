"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Markdown from "./Markdown.jsx";
import {
  addMessage,
  createConversation,
  fileName,
  groupByDay,
  loadConversations,
  removeConversation,
  searchConversations,
  saveConversations,
  setLastContent,
  STORAGE_KEY,
  toMarkdown,
  upsert,
} from "../lib/conversations.js";
import { MAX_CHARS } from "../lib/chat-request.js";

function CopyReply({ text }) {
  const [state, setState] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("Copied");
    } catch {
      setState("Couldn't copy");
    }
    setTimeout(() => setState(""), 1500);
  };
  return <button type="button" className="copy-reply" onClick={copy}>{state || "Copy reply"}</button>;
}

const browserStorage = () => (typeof window !== "undefined" ? window.localStorage : null);

export default function ChatApp({ storage = browserStorage(), fetchImpl = (...a) => fetch(...a), now = () => Date.now() }) {
  const [conversations, setConversations] = useState([]);
  const [current, setCurrent] = useState(() => createConversation(now()));
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState(null);
  const abortRef = useRef(null);
  const deleted = useRef(new Set());
  const endRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    setConversations(loadConversations(storage));
    fetchImpl("/api/chat")
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => setMode(info))
      .catch(() => setMode(null));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow a reply as it grows, but not once the reader has scrolled up.
  const follow = useRef(true);
  useEffect(() => {
    follow.current = true;
  }, [current.id]);
  useEffect(() => {
    if (follow.current) endRef.current?.scrollIntoView?.({ block: "end" });
  }, [current.messages]);
  const onScroll = ({ currentTarget: box }) => {
    follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  };

  // Another tab may have saved since this one loaded, so change what is stored now,
  // not this tab's copy. If saving has failed, this tab's copy is the newer one.
  const unsaved = useRef(false);
  const latest = (list) => (unsaved.current || !storage ? list : loadConversations(storage));
  const [notSaved, setNotSaved] = useState(false);
  const save = (list) => {
    unsaved.current = !saveConversations(storage, list);
    setNotSaved(unsaved.current);
  };

  const persist = (conversation) => {
    if (deleted.current.has(conversation.id)) return;
    setConversations((list) => {
      const next = upsert(latest(list), conversation);
      save(next);
      return next;
    });
  };

  // A reply still arriving is saved if the page is reloaded or closed.
  const arriving = useRef(null);
  useEffect(() => {
    const keep = () => {
      const chat = arriving.current;
      if (chat && !deleted.current.has(chat.id)) save(upsert(latest(shown.current.conversations), chat));
    };
    window.addEventListener("pagehide", keep);
    return () => window.removeEventListener("pagehide", keep);
  }, [storage]); // eslint-disable-line react-hooks/exhaustive-deps

  // Show what other tabs change.
  const shown = useRef({});
  shown.current = { conversations, current, streaming };
  useEffect(() => {
    const sync = (event) => {
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      const list = loadConversations(storage);
      const { conversations: before, current: open, streaming: busy } = shown.current;
      const ids = new Set(list.map((c) => c.id));
      // A chat deleted in another tab must not come back when its reply ends here.
      for (const c of before) if (!ids.has(c.id)) deleted.current.add(c.id);
      setConversations(list);
      const fresh = list.find((c) => c.id === open.id);
      if (fresh && !busy) setCurrent(fresh);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storage]);

  const groups = useMemo(() => groupByDay(searchConversations(conversations.filter((c) => c.messages.length), query), now()), [conversations, query]); // eslint-disable-line react-hooks/exhaustive-deps

  function startNew() {
    abortRef.current?.abort();
    setCurrent(createConversation(now()));
    setError("");
    setInput("");
    inputRef.current?.focus();
  }

  function open(id) {
    // Clicking the chat on screen must not stop its reply or bring back its older copy.
    if (id === current.id) return;
    const found = conversations.find((c) => c.id === id);
    if (!found) return;
    abortRef.current?.abort();
    setCurrent(found);
    setError("");
  }

  // The last deleted chat, kept until something else is done, in case it was a slip.
  const [undo, setUndo] = useState(null);
  const undoRef = useRef(null);
  useEffect(() => {
    if (undo) undoRef.current?.focus();
  }, [undo]);

  function remove(id) {
    const gone = current.id === id ? current : conversations.find((c) => c.id === id);
    // A reply still on its way will not be added once the chat is gone.
    if (gone) setUndo({ ...gone, messages: gone.messages.filter((m) => m.content) });
    deleted.current.add(id);
    if (current.id === id) abortRef.current?.abort();
    const next = removeConversation(latest(conversations), id);
    setConversations(next);
    save(next);
    if (current.id === id) setCurrent(createConversation(now()));
  }

  function restore() {
    deleted.current.delete(undo.id);
    const next = upsert(latest(conversations), undo);
    setConversations(next);
    save(next);
    if (current.messages.length === 0) setCurrent(undo);
    setUndo(null);
    // The Undo button is gone now, so the keyboard goes to the message box.
    inputRef.current?.focus();
  }

  function exportCurrent() {
    const url = URL.createObjectURL(new Blob([toMarkdown(current)], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName(current.title);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  async function send(text, base = current) {
    const content = text.trim();
    // The server would cut a longer message without a word, so do not send it.
    if (!content || content.length > MAX_CHARS || streaming) return;
    setError("");
    setInput("");
    follow.current = true;
    setUndo(null);
    // Writing in a chat that another tab deleted keeps it after all.
    deleted.current.delete(base.id);

    let conversation = addMessage(base, { role: "user", content }, now());
    const history = conversation.messages;
    // Saved now, so the question survives a reload while the answer is on its way.
    persist(conversation);
    conversation = addMessage(conversation, { role: "assistant", content: "" }, now());
    setCurrent(conversation);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let reply = "";
    try {
      const response = await fetchImpl("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `The server answered with status ${response.status}.`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        reply += decoder.decode(value, { stream: true });
        conversation = setLastContent(conversation, reply);
        arriving.current = conversation;
        setCurrent(conversation);
      }
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message || "Something went wrong.");
    } finally {
      if (!reply.trim()) {
        conversation = { ...conversation, messages: conversation.messages.slice(0, -1) };
        // The person may have moved to another chat while waiting.
        setCurrent((shown) => (shown.id === conversation.id ? conversation : shown));
      }
      arriving.current = null;
      persist(conversation);
      setStreaming(false);
      abortRef.current = null;
    }
  }

  function retry() {
    const lastUser = [...current.messages].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    const idx = current.messages.lastIndexOf(lastUser);
    send(lastUser.content, { ...current, messages: current.messages.slice(0, idx) });
  }

  const status = mode?.mode === "live" ? `Connected · ${mode.model}` : mode?.mode === "demo" ? "Demo mode" : "Checking…";
  const empty = current.messages.length === 0;
  const over = input.trim().length - MAX_CHARS;

  return (
    <main className="app">
      <aside>
        <div className="brand"><span aria-hidden="true">A</span><strong>Atlas Chat</strong></div>
        <button className="new-chat" onClick={startNew}>+ New conversation</button>
        <input className="history-search" type="search" aria-label="Search conversations" placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <nav className="history" aria-label="Conversations">
          {groups.length === 0 && <p className="history-empty">{query ? "Nothing matches." : "Your conversations will appear here."}</p>}
          {groups.map((g) => (
            <section key={g.label}>
              <p>{g.label}</p>
              {g.items.map((c) => (
                <div key={c.id} className={`history-item${c.id === current.id ? " history-active" : ""}`}>
                  <button className="history-open" onClick={() => open(c.id)} aria-current={c.id === current.id ? "true" : undefined}>{c.title}</button>
                  <button className="history-delete" aria-label={`Delete ${c.title}`} onClick={() => remove(c.id)}>×</button>
                </div>
              ))}
            </section>
          ))}
        </nav>
        {undo && (
          <div className="undo" role="status">
            <span>Deleted “{undo.title}”</span>
            <button type="button" ref={undoRef} onClick={restore}>Undo</button>
          </div>
        )}
        <div className="profile">
          <span className={`status-dot${mode?.mode === "live" ? "" : " idle"}`} />
          <div><strong>Atlas Assistant</strong><small data-testid="mode">{status}</small></div>
        </div>
      </aside>

      <section className="conversation">
        <header>
          <strong className="conversation-title">{current.title}</strong>
          <div className="header-actions">
            <button onClick={exportCurrent} disabled={empty}>Export</button>
          </div>
        </header>

        <div className="messages" role="log" aria-label="Messages" aria-live="polite" onScroll={onScroll}>
          {empty && (
            <div className="welcome">
              <h1>How can I help you today?</h1>
              <div className="suggestions">
                {["Explain how DNS works in simple terms", "Write a Python function that removes duplicates from a list", "Give me a checklist for a software release"].map((s) => (
                  <button key={s} onClick={() => send(s)}>{s}</button>
                ))}
              </div>
            </div>
          )}
          {current.messages.map((m, i) => (
            <article key={i} className={m.role}>
              <div className="message-avatar" aria-hidden="true">{m.role === "assistant" ? "A" : "You"}</div>
              <div className="bubble">
                {m.role === "assistant" ? (
                  m.content ? <Markdown text={m.content} /> : <span className="typing" aria-label="Assistant is typing"><i /><i /><i /></span>
                ) : (
                  <p className="plain">{m.content}</p>
                )}
                {/* A reply that is still arriving would be copied half. */}
                {m.role === "assistant" && m.content && !(streaming && i === current.messages.length - 1) && <CopyReply text={m.content} />}
              </div>
            </article>
          ))}
          {error && (
            <div className="error" role="alert">
              <span>{error}</span>
              <button onClick={retry}>Try again</button>
            </div>
          )}
          {notSaved && (
            <p className="not-saved" role="alert">
              Your browser would not save this, so recent changes will be lost on reload. Delete old conversations to free space, or export this one.
            </p>
          )}
          <div ref={endRef} />
        </div>

        {over > 0 && (
          <p className="too-long" role="alert">
            This message is {over.toLocaleString("en-US")} {over === 1 ? "character" : "characters"} over the limit of {MAX_CHARS.toLocaleString("en-US")}. Shorten it to send it.
          </p>
        )}
        <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
          <label htmlFor="message" className="sr-only">Message</label>
          <textarea
            id="message"
            ref={inputRef}
            value={input}
            rows={1}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Message Atlas…"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(input);
              }
            }}
          />
          {streaming ? (
            <button type="button" className="stop" aria-label="Stop generating" onClick={() => abortRef.current?.abort()}>■</button>
          ) : (
            <button type="submit" aria-label="Send message" disabled={!input.trim() || over > 0}>↑</button>
          )}
        </form>
      </section>
    </main>
  );
}
