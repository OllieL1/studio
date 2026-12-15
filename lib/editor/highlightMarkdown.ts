/**
 * Purpose: split markdown source into coloured pieces, for the editor's
 * Markdown mode in high contrast (components/editor/MarkdownHighlight.tsx).
 *
 * Lossless: the pieces always join back to exactly the text given, because
 * they are drawn over the textarea it came from. It knows Studio's own syntax
 * (mentions, maths, columns), and that `$x_1$` and snake_case aren't italics.
 */

import { COLUMN_SPLIT, CONTAINER, FENCE, HEADING, RULE } from "./blocks";

export type SyntaxKind =
  | "heading" | "bold" | "italic" | "strike" | "code" | "maths"
  | "link" | "mention" | "callout" | "marker";

export type SyntaxPiece = { text: string; kind: SyntaxKind | null };

/** Code and maths come first, so nothing inside them is read as formatting. */
const INLINE = new RegExp(
  [
    /(?<code>`[^`\n]+`)/,
    /(?<maths>\$\$[^$\n]+\$\$|\$(?!\s)(?:\\\$|[^$\n])+?(?<!\s)\$(?!\d))/,
    /(?<mention>@[r#tnmiu]\[[^\]\n]+\])/,
    /(?<link>!?\[[^\]\n]*\]\([^)\n]*\)|https?:\/\/[^\s)]+)/,
    /(?<bold>\*\*(?=\S)[^\n]+?\*\*|(?<!\w)__(?=\S)[^\n]+?__(?!\w))/,
    /(?<strike>~~[^~\n]+~~)/,
    /(?<italic>\*(?![\s*])[^*\n]+\*|(?<!\w)_(?![\s_])[^_\n]+_(?!\w))/,
    /(?<pipe>\|)/,
  ].map((part) => part.source).join("|"),
  "g",
);

/** Quote arrows, then a callout's `[!note]`, then a bullet and its tick box. */
const LINE_PREFIX = /^(\s*(?:>\s?)*)(\[!\w+\])?(\s*(?:[-*+]|\d+[.)]|[a-z][.)])\s+(?:\[[ xX]\]\s)?)?/;

function inlinePieces(text: string, isTableRow: boolean): SyntaxPiece[] {
  const pieces: SyntaxPiece[] = [];
  let end = 0;
  for (const match of text.matchAll(INLINE)) {
    const name = Object.entries(match.groups ?? {}).find(([, value]) => value !== undefined)?.[0];
    if (name === "pipe" && !isTableRow) continue;
    pieces.push({ text: text.slice(end, match.index), kind: null });
    pieces.push({ text: match[0], kind: name === "pipe" ? "marker" : (name as SyntaxKind) });
    end = match.index + match[0].length;
  }
  pieces.push({ text: text.slice(end), kind: null });
  return pieces;
}

function linePieces(line: string): SyntaxPiece[] {
  if (HEADING.test(line)) return [{ text: line, kind: "heading" }];
  if (RULE.test(line) || CONTAINER.test(line) || line.trim() === COLUMN_SPLIT) return [{ text: line, kind: "marker" }];

  const [prefix = "", quote = "", callout = "", bullet = ""] = LINE_PREFIX.exec(line) ?? [];
  return [
    { text: quote, kind: "marker" },
    { text: callout, kind: "callout" },
    { text: bullet, kind: "marker" },
    ...inlinePieces(line.slice(prefix.length), line.trimStart().startsWith("|")),
  ];
}

export function highlightMarkdown(markdown: string): SyntaxPiece[] {
  const pieces: SyntaxPiece[] = [];
  /** What closes the code or maths block the current line is inside. */
  let closer: string | null = null;

  markdown.split("\n").forEach((line, index) => {
    if (index > 0) pieces.push({ text: "\n", kind: null });
    const trimmed = line.trim();

    if (closer) {
      pieces.push({ text: line, kind: closer === "$$" ? "maths" : "code" });
      if (closer === "$$" ? trimmed.endsWith("$$") : trimmed.startsWith(closer)) closer = null;
      return;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      closer = fence[1];
      pieces.push({ text: line, kind: "code" });
      return;
    }
    if (trimmed.startsWith("$$") && !trimmed.slice(2).includes("$$")) {
      closer = "$$";
      pieces.push({ text: line, kind: "maths" });
      return;
    }
    pieces.push(...linePieces(line));
  });

  return pieces.filter((piece) => piece.text !== "");
}
