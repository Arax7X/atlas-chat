"use client";

import { useState } from "react";
import { parseBlocks } from "../lib/markdown.js";

function Inline({ tokens }) {
  return tokens.map((t, i) => {
    const inner = t.children ? <Inline tokens={t.children} /> : t.text;
    if (t.type === "code") return <code key={i}>{t.text}</code>;
    if (t.type === "bold") return <strong key={i}>{inner}</strong>;
    if (t.type === "italic") return <em key={i}>{inner}</em>;
    if (t.type === "link") return <a key={i} href={t.href} target="_blank" rel="noreferrer noopener">{inner}</a>;
    return <span key={i}>{t.text}</span>;
  });
}

function CodeBlock({ lang, text }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="code-block">
      <div className="code-head">
        <span>{lang || "code"}</span>
        <button type="button" onClick={copy}>{copied ? "Copied" : "Copy code"}</button>
      </div>
      <pre><code>{text}</code></pre>
    </div>
  );
}

function Blocks({ blocks }) {
  return blocks.map((b, i) => {
    if (b.type === "rule") return <hr key={i} />;
    if (b.type === "quote") return <blockquote key={i}><Blocks blocks={b.blocks} /></blockquote>;
    if (b.type === "code") return <CodeBlock key={i} lang={b.lang} text={b.text} />;
    if (b.type === "list") {
      const List = b.ordered ? "ol" : "ul";
      return <List key={i} start={b.start}>{b.items.map((item, j) => <li key={j}><Inline tokens={item} />{b.nested?.[j] && <Blocks blocks={b.nested[j]} />}</li>)}</List>;
    }
    if (b.type === "table") {
      const row = (Cell, cellsOfRow) => cellsOfRow.map((cell, j) => <Cell key={j} style={b.align[j] ? { textAlign: b.align[j] } : undefined}><Inline tokens={cell} /></Cell>);
      return (
        <div key={i} className="table-scroll">
          <table>
            <thead><tr>{row("th", b.header)}</tr></thead>
            <tbody>{b.rows.map((r, k) => <tr key={k}>{row("td", r)}</tr>)}</tbody>
          </table>
        </div>
      );
    }
    if (b.type === "heading") {
      // The page already uses h1, so reply headings start at h3.
      const Heading = `h${Math.min(b.level + 2, 6)}`;
      return <Heading key={i}><Inline tokens={b.inline} /></Heading>;
    }
    return <p key={i}><Inline tokens={b.inline} /></p>;
  });
}

export default function Markdown({ text }) {
  return <Blocks blocks={parseBlocks(text)} />;
}
