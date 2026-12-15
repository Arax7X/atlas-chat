"use client";

import { useState } from "react";

export default function Page() {
  const [messages, setMessages] = useState([
    { role: "assistant", content: "How can I help you today?" },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const endpointConfigured = Boolean(process.env.NEXT_PUBLIC_CHAT_ENDPOINT);

  function startConversation(message) {
    setLoading(false);
    setInput("");
    setMessages([{ role: "assistant", content: message }]);
  }

  async function submit(event) {
    event.preventDefault();
    const content = input.trim();
    if (!content || loading) return;

    setMessages((current) => [...current, { role: "user", content }]);
    setInput("");
    setLoading(true);

    try {
      const endpoint = process.env.NEXT_PUBLIC_CHAT_ENDPOINT;
      if (!endpoint) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        setMessages((current) => [
          ...current,
          { role: "assistant", content: "Configure NEXT_PUBLIC_CHAT_ENDPOINT to connect this interface to your API." },
        ]);
        return;
      }

      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: content }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      setMessages((current) => [
        ...current,
        { role: "assistant", content: data.message || data.response || "No response returned." },
      ]);
    } catch (error) {
      setMessages((current) => [
        ...current,
        { role: "assistant", content: `Unable to reach the chat endpoint: ${error.message}` },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="app">
      <aside>
        <div className="brand"><span>A</span><strong>Atlas Chat</strong></div>
        <button className="new-chat" onClick={() => startConversation("How can I help you today?")}>+ New conversation</button>
        <div className="history">
          <p>Today</p>
          <button className="history-active" onClick={() => startConversation("Let’s review the architecture.")}>Architecture discussion</button>
          <button onClick={() => startConversation("What should be included in the release checklist?")}>Release checklist</button>
        </div>
        <div className="profile">
          <span className="avatar">A</span>
          <div><strong>Local workspace</strong><small>{endpointConfigured ? "API connected" : "Demo mode"}</small></div>
        </div>
      </aside>

      <section className="conversation">
        <header>
          <div><span className={endpointConfigured ? "status-dot" : "status-dot idle"} /> <strong>Atlas Assistant</strong></div>
          <button aria-label="Clear conversation" onClick={() => startConversation("How can I help you today?")}>Clear</button>
        </header>

        <div className="messages">
          {messages.map((message, index) => (
            <article key={index} className={message.role}>
              <div className="message-avatar">{message.role === "assistant" ? "A" : "Y"}</div>
              <div className="bubble">{message.content}</div>
            </article>
          ))}
          {loading && (
            <article className="assistant">
              <div className="message-avatar">A</div>
              <div className="bubble typing"><i /><i /><i /></div>
            </article>
          )}
        </div>

        <form className="composer" onSubmit={submit}>
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="Message Atlas..."
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                event.currentTarget.form.requestSubmit();
              }
            }}
          />
          <button type="submit" aria-label="Send message" disabled={loading}>↑</button>
        </form>
      </section>
    </main>
  );
}
