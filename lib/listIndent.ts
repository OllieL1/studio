/**
 * Nesting under numbered items (#43).
 *
 * Markdown only counts a line as inside a list item once it's indented to the
 * item's text: two spaces under "- ", but three under "1. " and four under
 * "10. ". The editor's Tab indents by two, so a bullet tabbed under "1. one"
 * rendered as a separate list after it, not nested inside. Two fixes share
 * this module: notes are re-indented on the way to the renderer (so notes
 * already written come out right), and Tab under a numbered item indents to
 * its text (so new ones are saved as standard markdown).
 */

/** A list item: its leading space, its marker, and the gap after the marker. */
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)]|[a-z][.)])([ \t]+)/;
/** Numbered or lettered (#45): both nest the same way. */
const ordered = (marker: string) => !/^[-*+]$/.test(marker);
const FENCE = /^\s*(```|~~~)/;

const width = (lead: string) => lead.replace(/\t/g, "    ").length;

type Open = {
  /** The item's indent as written. */
  from: number;
  /** Its indent after re-indenting. */
  to: number;
  /** Where its text starts, after re-indenting: children go at least this far in. */
  content: number;
  ordered: boolean;
};

/**
 * Re-indent list lines so anything indented under a numbered item lands at
 * that item's text, and so nests inside it. Lines under bullets, and
 * everything outside lists, are left exactly as they are.
 */
export function nestUnderNumbers(md: string): string {
  if (!/^[ \t]*(?:\d{1,9}|[a-z])[.)][ \t]/m.test(md)) return md;
  const lines = md.split("\n");
  const open: Open[] = [];
  let fence = false;
  let fenceShift = 0;
  let changed = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lead = /^[ \t]*/.exec(line)![0];
    const indent = width(lead);
    // Shift a line by the same amount as the item it belongs to.
    const shift = (by: number) => {
      if (by <= 0) return;
      lines[i] = " ".repeat(indent + by) + line.slice(lead.length);
      changed = true;
    };

    // A fence's own lines move with its opening line; what's inside is never
    // read as list items.
    const isFence = FENCE.test(line);
    if (fence) {
      if (line.trim()) shift(fenceShift);
      if (isFence) fence = false;
      continue;
    }
    if (!line.trim()) continue;

    const item = isFence ? null : ITEM.exec(line);
    if (!item) {
      // Unindented text ends the list; indented text belongs to the item
      // above, and under a number has to reach its text too.
      let by = 0;
      if (indent === 0) open.length = 0;
      else {
        while (open.length && open[open.length - 1].from >= indent) open.pop();
        const top = open[open.length - 1];
        if (top) by = top.ordered ? Math.max(indent + top.to - top.from, top.content) - indent : top.to - top.from;
      }
      shift(by);
      if (isFence) {
        fence = true;
        fenceShift = by;
      }
      continue;
    }
    // Four spaces with no list open is a code block, not an item.
    if (!open.length && indent >= 4) continue;

    while (open.length && open[open.length - 1].from >= indent) open.pop();
    const parent = open[open.length - 1];
    let to = indent;
    if (parent) {
      to = indent + (parent.to - parent.from);
      if (parent.ordered) to = Math.max(to, parent.content);
    }
    shift(to - indent);
    const marker = item[2];
    open.push({
      from: indent,
      to,
      content: to + marker.length + Math.min(width(item[3]), 4),
      ordered: ordered(marker),
    });
  }
  return changed ? lines.join("\n") : md;
}

/**
 * How far Tab should push the line at `lineStart`: to the text of the
 * numbered item it's going under, or the usual two spaces.
 *
 * "Going under" is the nearest list item above that isn't already deeper than
 * this line - the one a two-space step would have nested it in.
 */
export function indentStep(text: string, lineStart: number): number {
  const line = text.slice(lineStart, text.indexOf("\n", lineStart) === -1 ? undefined : text.indexOf("\n", lineStart));
  const indent = width(/^[ \t]*/.exec(line)![0]);
  const above = text.slice(0, Math.max(0, lineStart - 1)).split("\n").reverse();
  for (const prev of above) {
    if (!prev.trim()) continue;
    const m = ITEM.exec(prev);
    if (!m) {
      if (width(/^[ \t]*/.exec(prev)![0]) === 0) break;
      continue;
    }
    const at = width(m[1]);
    if (at > indent) continue;
    if (!ordered(m[2])) break;
    const content = at + m[2].length + Math.min(width(m[3]), 4);
    return content > indent ? content - indent : 2;
  }
  return 2;
}

/**
 * How far Shift-Tab should pull the line at `lineStart` back: out to the
 * item it sits under, or the usual two spaces.
 */
export function outdentStep(text: string, lineStart: number): number {
  const line = text.slice(lineStart, text.indexOf("\n", lineStart) === -1 ? undefined : text.indexOf("\n", lineStart));
  const indent = width(/^[ \t]*/.exec(line)![0]);
  if (indent === 0) return 0;
  const above = text.slice(0, Math.max(0, lineStart - 1)).split("\n").reverse();
  for (const prev of above) {
    if (!prev.trim()) continue;
    const m = ITEM.exec(prev);
    if (!m) {
      if (width(/^[ \t]*/.exec(prev)![0]) === 0) break;
      continue;
    }
    const at = width(m[1]);
    if (at >= indent) continue;
    // Under a numbered item, step back out to its level in one go.
    if (ordered(m[2])) return indent - at;
    break;
  }
  return Math.min(2, indent);
}

/** "i", "ii", "iii", … - for bullets nested under a numbered item. */
export function roman(n: number): string {
  const parts: [number, string][] = [
    [1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"],
    [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"],
  ];
  let out = "";
  for (const [value, numeral] of parts) {
    while (n >= value) {
      out += numeral;
      n -= value;
    }
  }
  return out;
}
