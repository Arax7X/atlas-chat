// A small, safe Markdown subset for chat replies: fenced code, inline code,
// headings, bold, italic, links (http/https only), bullet and numbered lists,
// tables, quotes, dividing lines, paragraphs.
// It returns tokens; the React component turns them into elements, so no HTML
// string is ever injected.

export function parseInline(text) {
  // Italic needs text right inside both asterisks, so "2 * 3 * 4" and "*.js" stay as typed.
  const tokens = [];
  const re = /(\\[*_#`~])|(`[^`\n]+`)|(\*\*(?=\S)(?:`[^`\n]*`|(?!\*\*(?!\*))[^`\n])+?(?<=\S)\*\*(?!\*))|(\[[^\]\n]+\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?\))|((?<![\w*])\*(?![\s*])[^*\n]*(?<!\s)\*(?![\w*]))|(?<![\w/=])(https?:\/\/(?:[^\s<>()`*、。〈-】！（），：；？]|\([^\s<>()`*]*\))*(?:[^\s<>()`*.,;:!?\x27"\]、。〈-】！（），：；？‘’“”…]|\([^\s<>()`*]*\)))/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) tokens.push({ type: "text", text: text.slice(last, m.index) });
    // "\*" asks for the mark itself, not for formatting.
    if (m[1]) tokens.push({ type: "text", text: m[1].slice(1) });
    else if (m[2]) tokens.push({ type: "code", text: m[2].slice(1, -1) });
    else if (m[3]) tokens.push(styled("bold", m[3].slice(2, -2)));
    else if (m[4]) {
      const label = m[4].slice(1, m[4].indexOf("]("));
      // An address used as the label stays plain text, as a link cannot hold a link.
      const link = /https?:\/\//.test(label) ? { type: "link", text: label } : styled("link", label);
      tokens.push({ ...link, href: m[5] });
    }
    else if (m[6]) tokens.push(styled("italic", m[6].slice(1, -1)));
    else if (m[7]) tokens.push({ type: "link", text: m[7], href: m[7] });
    last = re.lastIndex;
  }
  if (last < text.length) tokens.push({ type: "text", text: text.slice(last) });
  return tokens.reduce((joined, token) => {
    const before = joined[joined.length - 1];
    if (token.type === "text" && before?.type === "text") before.text += token.text;
    else joined.push(token);
    return joined;
  }, []);
}

// Bold, italic and link text can hold formatting of its own, such as **run `npm test`**.
function styled(type, text) {
  const children = parseInline(text);
  const plain = children.every((t) => t.type === "text") && children.map((t) => t.text).join("") === text;
  return plain ? { type, text } : { type, text, children };
}

// The cells of a table row. A pipe written as \| is part of the text.
function cells(line) {
  return line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

// The |---|:--:| line under a table's header: one alignment per column.
function alignments(line) {
  if (!line?.includes("|")) return null;
  const parts = cells(line);
  if (!parts.every((c) => /^:?-+:?$/.test(c))) return null;
  return parts.map((c) => (c.endsWith(":") ? (c.startsWith(":") ? "center" : "right") : null));
}

// Quotes inside quotes are followed this far; deeper marks stay as text.
const MAX_QUOTE_DEPTH = 20;

export function parseBlocks(source, depth = 0) {
  const lines = String(source).replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let para = [];
  const flush = () => {
    if (para.length) blocks.push({ type: "paragraph", inline: parseInline(para.join(" ")) });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // A fence of four backticks or of tildes can hold ``` blocks of its own.
    const fence = line.match(/^(\s*)(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/);
    if (fence) {
      flush();
      const code = [];
      i++;
      // It ends at a fence of the same mark that is at least as long.
      const close = new RegExp(`^\\s*${fence[2][0]}{${fence[2].length},}\\s*$`);
      while (i < lines.length && !close.test(lines[i])) code.push(lines[i++]);
      // A block inside a list is indented as a whole; that indent is not part of the code.
      const indent = new RegExp(`^[ \\t]{0,${fence[1].length}}`);
      blocks.push({ type: "code", lang: fence[3] || "", text: code.map((l) => l.replace(indent, "")).join("\n") });
      continue;
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/);
    if (heading && heading[2]) {
      flush();
      blocks.push({ type: "heading", level: heading[1].length, inline: parseInline(heading[2]) });
      continue;
    }
    // Checked before lists, as "* * *" would otherwise be a bullet. Dashes right
    // under a line of text mark a heading in Markdown, so those are left alone.
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line) && !(para.length && line.trim().startsWith("-"))) {
      flush();
      blocks.push({ type: "rule" });
      continue;
    }
    const quoted = /^\s{0,3}> ?/;
    if (depth < MAX_QUOTE_DEPTH && quoted.test(line)) {
      flush();
      const inner = [];
      while (i < lines.length && quoted.test(lines[i])) inner.push(lines[i++].replace(quoted, ""));
      i--;
      blocks.push({ type: "quote", blocks: parseBlocks(inner.join("\n"), depth + 1) });
      continue;
    }
    const align = line.includes("|") ? alignments(lines[i + 1]) : null;
    if (align && cells(line).length === align.length) {
      flush();
      const row = (text) => {
        const found = cells(text);
        return align.map((_, column) => parseInline(found[column] ?? ""));
      };
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes("|"); i++) rows.push(row(lines[i]));
      i--;
      blocks.push({ type: "table", align, header: row(line), rows });
      continue;
    }
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    // Text wrapped so that a line opens with a year, "1984. It was", is not a list:
    // only a list that starts at 1 may interrupt a paragraph.
    const wrapped = numbered && para.length && parseInt(line, 10) !== 1 && !para[para.length - 1].endsWith(":");
    if (bullet || (numbered && !wrapped)) {
      flush();
      const ordered = Boolean(numbered);
      const items = [];
      const nested = [];
      while (i < lines.length) {
        const b = lines[i].match(ordered ? /^\s*\d+[.)]\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/);
        if (!b) break;
        let item = b[1];
        const depth = lines[i].search(/\S/);
        // An indented line that starts nothing of its own carries on the item.
        for (i++; i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]\s|\d+[.)]\s|```|~~~|#{1,6}\s|\|)/.test(lines[i]); i++) item += ` ${lines[i].trim()}`;
        // A list indented further than its item belongs inside that item.
        const inner = [];
        const deeper = (text) => text !== undefined && text.search(/\S/) >= depth + 2;
        while (deeper(lines[i]) && (inner.length || /^\s*([-*+]|\d+[.)])\s/.test(lines[i]))) inner.push(lines[i++].slice(depth + 2));
        if (inner.length) nested[items.length] = parseBlocks(inner.join("\n"));
        items.push(parseInline(item));
      }
      i--;
      const start = ordered ? parseInt(line, 10) : 1;
      blocks.push({ type: "list", ordered, items, ...(start !== 1 && { start }), ...(nested.length && { nested }) });
      continue;
    }
    if (!line.trim()) flush();
    else para.push(line.trim());
  }
  flush();
  return blocks;
}
