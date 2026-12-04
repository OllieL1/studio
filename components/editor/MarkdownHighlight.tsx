import { useMemo } from "react";
import { highlightMarkdown } from "@/lib/editor/highlightMarkdown";
import { clsx } from "@/lib/clsx";

/**
 * Purpose: the coloured copy of the text drawn over the Markdown mode
 * textarea, which can only show one colour itself.
 *
 * `className` is the textarea's own type and padding, so both wrap alike.
 * Colours only (globals.css): bold or italic could change a character's width.
 */
export function MarkdownHighlight({ text, className }: { text: string; className: string }) {
  const pieces = useMemo(() => highlightMarkdown(text), [text]);
  return (
    <div aria-hidden className={clsx("pointer-events-none absolute inset-0 break-words whitespace-pre-wrap", className)}>
      {pieces.map((piece, i) => (piece.kind ? <span key={i} data-syntax={piece.kind}>{piece.text}</span> : piece.text))}
    </div>
  );
}
