import { Marked, type Token } from "marked";
import hljs from "highlight.js";
import DOMPurify from "isomorphic-dompurify";
import katex from "katex";
import { nestUnderNumbers } from "./listIndent";
import { mentionHref, linkDomain, parseIssueRef, type MentionKind } from "./mentions";

/**
 * Markdown → HTML for lecture notes.
 *
 * Notes are written in the app (or pasted from Obsidian/Notion), so the
 * dialect targets what those produce: GFM tables, task lists, fenced code with
 * syntax highlighting, and footnote-free plain markdown.
 *
 * Output is sanitised even though the only author is you — paste from a web
 * page and you're pasting someone else's HTML.
 *
 * Maths is LaTeX between dollars, rendered by KaTeX to MathML. MathML alone
 * (rather than KaTeX's HTML) means no stylesheet and no web fonts to ship,
 * which matters for an app that runs offline from a USB stick; browsers draw
 * it natively.
 */

const marked = new Marked({
  gfm: true,
  breaks: false,
});

/** `$$…$$` on its own lines, and `$…$` inline. */
const mathBlock = {
  name: "mathBlock",
  level: "block" as const,
  start(src: string) {
    return src.indexOf("$$");
  },
  tokenizer(src: string) {
    const m = /^\$\$\n?([\s\S]+?)\n?\$\$(?:\n|$)/.exec(src);
    if (!m) return undefined;
    return { type: "mathBlock", raw: m[0], text: m[1].trim() };
  },
  renderer(token: { text: string }) {
    return `<div class="md-math">${renderMath(token.text, true)}</div>`;
  },
};

const mathInline = {
  name: "mathInline",
  level: "inline" as const,
  start(src: string) {
    return src.indexOf("$");
  },
  tokenizer(src: string) {
    // A single dollar either side, with no space just inside, so "$5 and $6"
    // isn't mistaken for maths.
    const m = /^\$(?!\s)((?:[^$\n]|\\\$)+?)(?<!\s)\$(?!\d)/.exec(src);
    if (!m) return undefined;
    return { type: "mathInline", raw: m[0], text: m[1] };
  },
  renderer(token: { text: string }) {
    return renderMath(token.text, false);
  },
};

/** Bad LaTeX shows as its source rather than breaking the note. */
function renderMath(tex: string, display: boolean): string {
  try {
    return katex.renderToString(tex, { output: "mathml", displayMode: display, throwOnError: true });
  } catch {
    return `<code class="md-math-error" title="That LaTeX didn't parse">${escapeHtml(display ? `$$${tex}$$` : `$${tex}$`)}</code>`;
  }
}

/** `::: columns` … `|||` … `:::` - two markdown columns, side by side. */
const columns = {
  name: "columns",
  level: "block" as const,
  start(src: string) {
    return src.indexOf(":::");
  },
  tokenizer(src: string) {
    const m = /^:::\s*columns\s*\n([\s\S]*?)(?:\n:::|$)(?:\n|$)/.exec(src);
    if (!m) return undefined;
    const at = m[1].split("\n").findIndex((l) => l.trim() === "|||");
    const lines = m[1].split("\n");
    const left = (at === -1 ? lines : lines.slice(0, at)).join("\n").trim();
    const right = at === -1 ? "" : lines.slice(at + 1).join("\n").trim();
    return { type: "columns", raw: m[0], left, right };
  },
  renderer(token: { left: string; right: string }) {
    const cell = (md: string) => marked.parse(nestUnderNumbers(md), { async: false }) as string;
    return `<div class="md-columns"><div>${cell(token.left)}</div><div>${cell(token.right)}</div></div>`;
  },
};

/**
 * `> [!note] Title` - a highlighted box rather than a quote. The syntax is
 * Obsidian's, so a note pasted into Obsidian still reads as a callout there.
 */
const callout = {
  name: "callout",
  level: "block" as const,
  start(src: string) {
    return src.indexOf("> [!");
  },
  tokenizer(src: string) {
    const m = /^>\s*\[!(\w+)\][ \t]*(.*)(?:\n((?:>.*(?:\n|$))*))?/.exec(src);
    if (!m) return undefined;
    const body = (m[3] ?? "")
      .split("\n")
      .map((l) => l.replace(/^>\s?/, ""))
      .join("\n")
      .trim();
    return { type: "callout", raw: m[0], title: m[2].trim(), body };
  },
  renderer(token: { title: string; body: string }) {
    // The title is markdown too: `code`, $maths$ and links render in it.
    const title = token.title
      ? `<p class="md-callout-title">${marked.parseInline(token.title, { async: false }) as string}</p>`
      : "";
    const body = token.body ? (marked.parse(nestUnderNumbers(token.body), { async: false }) as string) : "";
    return `<div class="md-callout">${title}${body}</div>`;
  },
};

/**
 * `a.` / `b.` lists (#45). Markdown only numbers lists, so a lettered one is
 * read as the numbered list it would be with 1, 2, 3 in place of a, b, c and
 * drawn with letters. Being a real list, it nests like a numbered one: bullets
 * under it count i, ii, iii, and Tab steps to its text (lib/listIndent.ts).
 *
 * Lowercase only, so "I. Introduction" and "A. Smith said" stay as text. Like
 * "1.", only "a." can start a list straight after a line of text; "c." has to
 * follow a blank line (or be nested in a list), so prose that happens to wrap
 * onto "e. coli" isn't turned into a list.
 */
const LETTERED = /^( {0,3})([a-z])([.)])([ \t]+|$)/;

const letteredList = {
  name: "letteredList",
  level: "block" as const,
  start(src: string) {
    return /(?:^|\n) {0,3}a[.)](?:[ \t]|$)/m.exec(src)?.index ?? -1;
  },
  tokenizer(this: { lexer: { blockTokens: (src: string, tokens: unknown[]) => Token[]; state: { top: boolean } } }, src: string) {
    const first = LETTERED.exec(src);
    if (!first) return undefined;
    const indent = first[1].length;
    const lines = src.split("\n");
    const converted: string[] = [];
    let end = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const item = LETTERED.exec(line);
      const lead = /^[ \t]*/.exec(line)![0].replace(/\t/g, "    ").length;
      if (item && item[1].length === indent && item[3] === first[3]) {
        converted.push(`${item[1]}${item[2].charCodeAt(0) - 96}${item[3]}${line.slice(item[0].length - item[4].length)}`);
      } else if (i > 0 && (!line.trim() || lead > indent)) {
        converted.push(line);
      } else break;
      if (line.trim()) end = i + 1;
    }
    const raw = lines.slice(0, end).join("\n") + (end < lines.length ? "\n" : "");
    const top = this.lexer.state.top;
    const tokens = this.lexer.blockTokens(converted.slice(0, end).join("\n"), []);
    this.lexer.state.top = top;
    if (tokens.length !== 1 || tokens[0].type !== "list") return undefined;
    return { type: "letteredList", raw, tokens };
  },
  renderer(this: { parser: { parse: (tokens: Token[]) => string } }, token: { tokens?: Token[] }) {
    return this.parser.parse(token.tokens ?? []).replace(/^<ol/, '<ol class="md-alpha"');
  },
};

/**
 * `@r[key|Label]` and friends - a chip that links to the thing it names.
 * The label travels inside the token, so this stays a pure render.
 */
const KIND_OF: Record<string, MentionKind> = {
  r: "paper", "#": "tag", t: "task", n: "note", m: "meeting", i: "issue", u: "link",
};

const mention = {
  name: "mention",
  level: "inline" as const,
  start(src: string) {
    return src.indexOf("@");
  },
  tokenizer(src: string) {
    const m = /^@([r#tnmiu])\[([^\]|]+)(?:\|([^\]]*))?\]/.exec(src);
    if (!m) return undefined;
    return { type: "mention", raw: m[0], sigil: m[1], id: m[2].trim(), label: (m[3] ?? m[2]).trim() };
  },
  renderer(token: { sigil: string; id: string; label: string }) {
    const kind = KIND_OF[token.sigil];
    const href = mentionHref(kind, token.id);
    const external = kind === "link" || kind === "issue";
    const prefix =
      kind === "tag" ? "#"
      : kind === "link" ? `${escapeHtml(linkDomain(token.id))} · `
      : kind === "issue" ? `#${parseIssueRef(token.id)?.number ?? "?"} `
      : "";
    const text = kind === "tag" ? escapeHtml(token.id) : escapeHtml(token.label);
    return (
      `<a class="md-chip md-chip-${kind}" href="${escapeHtml(href)}"` +
      (external ? ' target="_blank" rel="noreferrer"' : "") +
      `>${prefix ? `<span class="md-chip-prefix">${prefix}</span>` : ""}${text}</a>`
    );
  },
};

marked.use({ extensions: [mathBlock, mathInline, columns, callout, letteredList, mention] });

// Syntax highlighting + heading ids/anchors for the table of contents.
marked.use({
  renderer: {
    code({ text, lang }) {
      const language = lang && hljs.getLanguage(lang) ? lang : null;
      const highlighted = language
        ? hljs.highlight(text, { language }).value
        : escapeHtml(text);
      const label = language ? `<span class="code-lang">${language}</span>` : "";
      return `<pre class="code-block">${label}<code class="hljs">${highlighted}</code></pre>`;
    },
    heading({ tokens, depth }) {
      const text = this.parser.parseInline(tokens);
      const id = slugify(stripTags(text));
      return `<h${depth} id="${id}" class="md-h md-h${depth}">${text}</h${depth}>`;
    },
    // An ordinary link to the web opens in a new tab, like a link chip does -
    // clicking one shouldn't lose the note you were writing.
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const attrs = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noreferrer"' : "";
      const label = title ? ` title="${escapeHtml(title)}"` : "";
      return `<a href="${escapeHtml(href)}"${label}${attrs}>${text}</a>`;
    },
  },
});

/**
 * Rendered HTML by source, most recently used last.
 *
 * Every autosave re-renders the lecture page, which renders every block of the
 * note again - ninety-odd blocks of KaTeX, highlight.js and sanitising, when
 * only the one being typed in has changed. The output depends on nothing but
 * the source, so remembering it costs nothing in correctness.
 */
const rendered = new Map<string, string>();
const RENDER_CACHE_SIZE = 2000;

export function renderMarkdown(md: string): string {
  const hit = rendered.get(md);
  if (hit !== undefined) {
    rendered.delete(md);
    rendered.set(md, hit);
    return hit;
  }
  // A bullet tabbed under "1. " is two spaces in, one short of nesting (#43).
  const raw = marked.parse(nestUnderNumbers(md), { async: false }) as string;
  const html = DOMPurify.sanitize(raw, {
    ADD_ATTR: ["id", "class", "target", "rel"],
  });
  rendered.set(md, html);
  if (rendered.size > RENDER_CACHE_SIZE) rendered.delete(rendered.keys().next().value!);
  return html;
}

export type TocEntry = { id: string; text: string; depth: number };

/** Headings, for the in-page outline and the printed table of contents. */
export function extractToc(md: string, maxDepth = 3): TocEntry[] {
  const out: TocEntry[] = [];
  let inFence = false;

  for (const line of md.split("\n")) {
    // Don't mistake a `# comment` inside a code fence for a heading.
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!m) continue;
    const depth = m[1].length;
    if (depth > maxDepth) continue;
    const text = stripTags(m[2]).trim();
    if (text) out.push({ id: slugify(text), text, depth });
  }
  return out;
}

/** A rough word count, for "≈ 8 min read" style hints. */
export function wordCount(md: string): number {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#*_>`~\-|]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 80) || "section";
}

function stripTags(s: string): string {
  return s.replace(/<[^>]*>/g, "");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
