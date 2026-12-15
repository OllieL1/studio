/** The live editor's block model: splitting, joining, typing helpers, inserts. */
import assert from "node:assert/strict";
import {
  applyInsert, autoArrow, blockAt, blockStart, caretLine, classify, filterInserts, indentLines, INSERTS,
  joinBlocks, listContinuation, quoteContinuation, parseCallout, parseColumns, serializeCallout,
  serializeColumns, sourceOffset, splitBlocks,
} from "../lib/editor/blocks";
import { fitTextarea } from "../lib/editor/fitTextarea";
import { highlightMarkdown } from "../lib/editor/highlightMarkdown";
import { landingY } from "../lib/editor/keepInView";

const tests: [string, () => void][] = [];
const test = (n: string, f: () => void) => tests.push([n, f]);

const kinds = (md: string) => splitBlocks(md).map((b) => b.kind);

/**
 * Nothing a note holds may be lost by opening it. Splitting into blocks and
 * joining them back is the round trip every note makes on the way through the
 * editor, so it has to be lossless apart from trailing blank lines.
 */
test("a note survives the block round trip, mentions and all", () => {
  const bodies = [
    "- @u[https://example.com|Example] - a link\n\n@#[motive]",
    "# Heading\n\nText with @r[hu2021lora|LoRA] and @t[abc|A task].\n\n- one\n  - nested\n- two",
    "@#[tag]",
    "Para one.\n\n@n[xyz|Another note]\n\n> quote with @m[id|Meeting]\n\n| a | b |\n| --- | --- |\n| 1 | 2 |",
    "$$\nx^2\n$$\n\n@#[maths]",
  ];
  for (const body of bodies) {
    assert.equal(joinBlocks(splitBlocks(body)), body, `lost content in: ${JSON.stringify(body)}`);
  }
});

test("trailing blank lines are the only thing the round trip drops", () => {
  const body = "Text.\n\n@#[motive]";
  assert.equal(joinBlocks(splitBlocks(`${body}\n\n`)), body);
});

const texts = (md: string) => splitBlocks(md).map((b) => b.text);

test("splits paragraphs on blank lines", () => {
  assert.deepEqual(texts("one\n\ntwo"), ["one", "two"]);
  assert.deepEqual(kinds("one\n\ntwo"), ["paragraph", "paragraph"]);
});

test("a heading is its own block", () => {
  assert.deepEqual(texts("# Title\nbody text"), ["# Title", "body text"]);
  assert.deepEqual(kinds("# Title\nbody text"), ["heading", "paragraph"]);
});

test("a list stays one block, so it renders as one list", () => {
  const md = "- one\n- two\n  - nested\n- three";
  assert.equal(splitBlocks(md).length, 1);
  assert.equal(splitBlocks(md)[0].kind, "list");
});

test("fenced code keeps its blank lines and its fences", () => {
  const md = "before\n\n```py\nx = 1\n\ny = 2\n```\n\nafter";
  const b = splitBlocks(md);
  assert.deepEqual(b.map((x) => x.kind), ["paragraph", "code", "paragraph"]);
  assert.equal(b[1].text, "```py\nx = 1\n\ny = 2\n```");
});

test("an unclosed fence still ends the document cleanly", () => {
  const b = splitBlocks("```\nnever closed");
  assert.equal(b.length, 1);
  assert.equal(b[0].kind, "code");
});

test("a table is one block", () => {
  const md = "| a | b |\n| --- | --- |\n| 1 | 2 |";
  assert.equal(splitBlocks(md).length, 1);
  assert.equal(splitBlocks(md)[0].kind, "table");
});

test("quotes group, rules stand alone", () => {
  assert.deepEqual(kinds("> one\n> two\n\n---\n\nend"), ["quote", "rule", "paragraph"]);
});

test("a list directly after a paragraph is a separate block", () => {
  assert.deepEqual(kinds("intro text\n- one\n- two"), ["paragraph", "list"]);
});

test("round-trips ordinary notes unchanged", () => {
  const md = [
    "# Lecture 1", "", "Intro paragraph with **bold**.", "", "## Section", "",
    "- one", "- two", "", "```js", "const x = 1;", "```", "", "| a | b |", "| --- | --- |", "| 1 | 2 |",
    "", "> quoted", "", "---", "", "Closing line.",
  ].join("\n");
  assert.equal(joinBlocks(splitBlocks(md)), md);
});

test("empty input still gives one editable block", () => {
  const b = splitBlocks("");
  assert.equal(b.length, 1);
  assert.equal(b[0].text, "");
});

test("classify recognises each kind", () => {
  assert.equal(classify("## x"), "heading");
  assert.equal(classify("1. x"), "list");
  assert.equal(classify("* x"), "list");
  assert.equal(classify("> x"), "quote");
  assert.equal(classify("***"), "rule");
  assert.equal(classify("~~~"), "code");
  assert.equal(classify("plain"), "paragraph");
});

test("Enter continues a bullet list", () => {
  const text = "- one";
  const r = listContinuation(text, text.length);
  assert.deepEqual(r, { insert: "\n- " });
});

test("Enter increments a numbered list", () => {
  const text = "1. one\n2. two";
  const r = listContinuation(text, text.length);
  assert.deepEqual(r, { insert: "\n3. " });
});

// #45: lettered lists behave exactly like numbered ones.
test("Enter continues a lettered list with the next letter", () => {
  assert.deepEqual(listContinuation("a. one", 6), { insert: "\nb. " });
  assert.deepEqual(listContinuation("  h) eight", 10), { insert: "\n  i) " });
  assert.deepEqual(listContinuation("a. [x] done", 11), { insert: "\nb. [ ] " }, "a checkbox carries on unticked");
  assert.deepEqual(listContinuation("z. last", 7), { insert: "\nz. " }, "z doesn't run on to aa");
  assert.ok("exit" in (listContinuation("a. one\nb. ", 10) ?? {}), "an empty item leaves the list");
  assert.ok("outdent" in (listContinuation("1. one\n   a. ", 14) ?? {}), "a nested empty item steps out");
  assert.equal(classify("a. one\nb. two"), "list");
});

test("Tab under a lettered item nests to its text, like a number", () => {
  const r = indentLines("a. one\n- two", 7, 7);
  assert.equal(r.text, "a. one\n   - two");
  assert.equal(indentLines(r.text, 10, 10, true).text, "a. one\n- two", "Shift-Tab steps back out in one go");
});

test("the [ menu has an alphabetical list", () => {
  const item = filterInserts("alpha")[0];
  assert.equal(item.key, "letter");
  assert.equal(item.snippet, "a. |");
  assert.equal(filterInserts("letter")[0].key, "letter");
});

test("Enter on an empty item leaves the list", () => {
  const text = "- one\n- ";
  const r = listContinuation(text, text.length);
  assert.ok(r && "exit" in r);
  assert.equal((r as { text: string }).text, "- one\n");
});

test("Enter on an empty nested item steps back a level at a time, then leaves", () => {
  for (const item of ["- ", "2. ", "- [ ] "]) {
    let text = `- one\n    ${item}`;
    let caret = text.length;
    for (const indent of ["  ", ""]) {
      assert.deepEqual(listContinuation(text, caret), { outdent: true });
      const r = indentLines(text, caret, caret, true);
      assert.equal(r.text, `- one\n${indent}${item}`);
      assert.equal(r.start, r.text.length);
      [text, caret] = [r.text, r.start];
    }
    assert.deepEqual(listContinuation(text, caret), { exit: true, text: "- one\n" });
  }
});

test("Enter before an item's text adds an item rather than leaving the list", () => {
  assert.deepEqual(listContinuation("- one", 2), { insert: "\n- " });
  assert.deepEqual(listContinuation("- one\n  - two", 10), { insert: "\n  - " });
});

test("Enter continues a checklist as a checklist", () => {
  const text = "- [ ] one";
  assert.deepEqual(listContinuation(text, text.length), { insert: "\n- [ ] " });
});

test("Enter in a callout carries on inside it", () => {
  const title = "> [!note] Title with `code`";
  assert.deepEqual(quoteContinuation(title, title.length), { insert: "\n> " });
  const body = `${title}\n> some $x$`;
  assert.deepEqual(quoteContinuation(body, body.length), { insert: "\n> " });
});

test("Enter on an empty quote line leaves the callout", () => {
  const text = "> [!note] T\n> body\n> ";
  assert.deepEqual(quoteContinuation(text, text.length), { exit: true, text: "> [!note] T\n> body\n" });
  // The first line is never treated as empty-and-leaving.
  assert.deepEqual(quoteContinuation("> ", 2), { insert: "\n> " });
});

test("Enter outside a list does nothing special", () => {
  assert.equal(listContinuation("plain text", 5), null);
});

test("caretLine locates the caret", () => {
  const text = "one\ntwo\nthree";
  assert.deepEqual(caretLine(text, 0), { line: 0, lines: 3, column: 0 });
  assert.deepEqual(caretLine(text, 5), { line: 1, lines: 3, column: 1 });
});

test("the insert menu filters by label and by keyword", () => {
  assert.equal(filterInserts("tab")[0].key, "table");
  assert.equal(filterInserts("todo")[0].key, "todo");
  assert.equal(filterInserts("")?.length, INSERTS.length);
  assert.deepEqual(filterInserts("zzzz"), []);
});

test("applying an insert replaces the trigger and places the caret", () => {
  // "text [tab" with the menu open from index 5.
  const r = applyInsert("text [tab", 5, 9, INSERTS.find((i) => i.key === "h1")!);
  assert.equal(r.text, "text # ");
  assert.equal(r.caret, 7);
});

test("the three heading levels skip a step each time", () => {
  const byKey = Object.fromEntries(INSERTS.map((i) => [i.key, i]));
  assert.equal(byKey.h1.snippet, "# |");
  assert.equal(byKey.h2.snippet, "### |");
  assert.equal(byKey.h3.snippet, "###### |");
  for (const k of ["h1", "h2", "h3"]) assert.equal(classify(byKey[k].snippet.replace("|", "x")), "heading");
});

test("headings are findable by level, and by name", () => {
  assert.equal(filterInserts("h1")[0].key, "h1");
  assert.equal(filterInserts("h3")[0].key, "h3");
  assert.equal(filterInserts("heading").map((i) => i.key).slice(0, 3).join(","), "h1,h2,h3");
});

test("columns answer to \"two\" and \"2 col\", spaced or not", () => {
  for (const q of ["two", "2col", "2 col", "two col", "2 columns", "two columns", "2 c"]) {
    assert.equal(filterInserts(q)[0]?.key, "columns", `"${q}" should offer two columns`);
  }
});

test("a bare digit offers the heading first, then columns for 2", () => {
  for (const q of ["1", "2", "3"]) {
    assert.equal(filterInserts(q)[0].key, { "1": "h1", "2": "h2", "3": "h3" }[q], q);
  }
  assert.equal(filterInserts("2")[1].key, "columns");
  assert.equal(filterInserts("h2")[0].key, "h2");
});

test("a multi-line insert puts the caret inside it", () => {
  const code = INSERTS.find((i) => i.key === "code")!;
  const r = applyInsert("[", 0, 1, code);
  assert.equal(r.text, "```\n\n```");
  assert.equal(r.caret, 4);
});

test("typing -> turns it into a real arrow", () => {
  const r = autoArrow("go to library->", 15, "paragraph");
  assert.equal(r?.text, "go to library→");
  assert.equal(r?.caret, 14);
});

test("-> is left alone mid-word or without a completed pair", () => {
  assert.equal(autoArrow("-", 1, "paragraph"), null);
  assert.equal(autoArrow("a-b", 2, "paragraph"), null);
});

test("-> inside a fenced code block is left as source", () => {
  assert.equal(autoArrow("f :: Int->Int", 9, "code"), null);
});

test("-> inside a maths block is left as source", () => {
  assert.equal(autoArrow("f: A->B", 5, "math"), null);
});

test("-> inside an inline code span is left alone, but prose around it isn't", () => {
  assert.equal(autoArrow("see `a->b`", 8, "paragraph"), null);
  assert.notEqual(autoArrow("a-> then `x->y` after", 3, "paragraph"), null);
});

test("-> inside a fence typed into a still-paragraph block is left alone", () => {
  // The block hasn't been re-classified yet, so `kind` says "paragraph".
  const open = "```ts\nconst f = (x) =>";
  assert.equal(autoArrow(open.replace("=>", "->"), open.length, "paragraph"), null);
  const closed = "```\nlet a = b->";
  assert.equal(autoArrow(closed + "\n```", closed.length, "paragraph"), null);
  assert.equal(autoArrow("```->", 5, "paragraph"), null, "the info string is code too");
});

test("-> after a closed fence in the same block is prose again", () => {
  const text = "```\ncode\n```\nthen go->";
  assert.notEqual(autoArrow(text, text.length, "paragraph"), null);
});

test("-> inside a double-backtick span or after a closed span", () => {
  assert.equal(autoArrow("see ``a`b->c``", 12, "paragraph"), null);
  assert.equal(autoArrow("`x` and `y->", 12, "paragraph"), null, "unclosed span still counts");
  assert.notEqual(autoArrow("`x` and `y` then->", 18, "paragraph"), null);
  // Backticks on an earlier line don't leak into this one.
  assert.notEqual(autoArrow("a `b\nc->", 8, "paragraph"), null);
});

test("clicking in rendered text maps back into the markdown", () => {
  // "Hello world" rendered from "**Hello** world": clicking before "world"
  // (visible offset 6) should land after the bold markers.
  const md = "**Hello** world";
  assert.equal(md.slice(sourceOffset(md, 6)).startsWith("world"), true);
});

test("heading and list markers don't count as visible text", () => {
  // Visible text is "Title" and "item"; the markers are skipped.
  assert.ok("## Title".slice(sourceOffset("## Title", 1)).startsWith("itle"));
  assert.ok("- item".slice(sourceOffset("- item", 3)).startsWith("m"));
});

test("a link's url is skipped but its label is not", () => {
  // Visible text is "see the paper now" - 14 characters puts us at " now".
  const md = "see [the paper](https://example.com) now";
  assert.ok(md.slice(sourceOffset(md, 14)).trimStart().startsWith("now"));
  // And a click inside the label lands inside the label, not the url.
  assert.ok(md.slice(sourceOffset(md, 8)).startsWith("paper"));
});

test("display maths is its own block, kept whole", () => {
  const md = "Before\n\n$$\n\\int_0^1 x^2 dx\n$$\n\nAfter";
  const b = splitBlocks(md);
  assert.deepEqual(b.map((x) => x.kind), ["paragraph", "math", "paragraph"]);
  assert.equal(b[1].text, "$$\n\\int_0^1 x^2 dx\n$$");
  assert.equal(joinBlocks(b), md);
});

test("single-line maths closes itself", () => {
  const b = splitBlocks("$$x^2$$\n\nnext");
  assert.deepEqual(b.map((x) => x.kind), ["math", "paragraph"]);
});

test("inline maths stays inside its paragraph", () => {
  const b = splitBlocks("Cost is $O(n)$ per step.");
  assert.equal(b.length, 1);
  assert.equal(b[0].kind, "paragraph");
});

test("the menu offers equations", () => {
  assert.equal(filterInserts("equation")[0].key, "math");
  assert.equal(filterInserts("latex").length >= 2, true);
});

test("block-level inserts are flagged, inline ones are not", () => {
  const byKey = Object.fromEntries(INSERTS.map((i) => [i.key, i]));
  for (const k of ["table", "code", "math", "quote", "rule", "bullet", "h2"]) {
    assert.equal(byKey[k].block, true, `${k} should start its own block`);
  }
  for (const k of ["bold", "italic", "inline", "imath", "link"]) {
    assert.equal(byKey[k].block, undefined, `${k} should stay inline`);
  }
});

/* ── Tab indentation ── */

test("Tab indents the caret's line", () => {
  const r = indentLines("- one\n- two", 8, 8);
  assert.equal(r.text, "- one\n  - two");
  assert.equal(r.start, 10);
});

test("Shift-Tab takes an indent back off", () => {
  const r = indentLines("- one\n  - two", 10, 10, true);
  assert.equal(r.text, "- one\n- two");
});

test("Shift-Tab on an unindented line changes nothing", () => {
  const r = indentLines("- one", 2, 2, true);
  assert.equal(r.text, "- one");
});

test("Tab shifts every line of a selection", () => {
  const text = "- one\n- two\n- three";
  const r = indentLines(text, 0, text.length);
  assert.equal(r.text, "  - one\n  - two\n  - three");
});

/* ── Callouts ── */

test("a callout is its own block and round-trips", () => {
  const md = "before\n\n> [!note] Watch out\n> the pivot matters\n\nafter";
  const b = splitBlocks(md);
  assert.deepEqual(b.map((x) => x.kind), ["paragraph", "callout", "paragraph"]);
  assert.equal(joinBlocks(b), md);
});

test("a callout's title and body come apart and back together", () => {
  const md = "> [!note] Watch out\n> the pivot matters\n> in the worst case";
  const { title, body } = parseCallout(md);
  assert.equal(title, "Watch out");
  assert.equal(body, "the pivot matters\nin the worst case");
  assert.equal(serializeCallout(title, body), md);
});

test("a callout with no title still works", () => {
  assert.equal(parseCallout("> [!note]\n> just this").title, "");
  assert.equal(serializeCallout("", "just this"), "> [!note]\n> just this");
});

test("a plain quote is still a quote", () => {
  assert.equal(classify("> quoted"), "quote");
  assert.equal(classify("> [!note] hi"), "callout");
});

/* ── Columns ── */

test("a columns block is kept whole", () => {
  const md = "::: columns\nleft side\n|||\nright side\n:::";
  const b = splitBlocks(`intro\n\n${md}\n\nafter`);
  assert.deepEqual(b.map((x) => x.kind), ["paragraph", "columns", "paragraph"]);
  assert.equal(b[1].text, md);
});

test("columns come apart into two sides and back", () => {
  const md = serializeColumns("## Proof\n- base case", "## Intuition\nhalving twice");
  const [left, right] = parseColumns(md);
  assert.equal(left, "## Proof\n- base case");
  assert.equal(right, "## Intuition\nhalving twice");
  assert.equal(serializeColumns(left, right), md);
});

test("a half-typed columns block doesn't lose what's there", () => {
  const [left, right] = parseColumns("::: columns\nonly this");
  assert.equal(left, "only this");
  assert.equal(right, "");
});

test("blank lines inside a column stay inside it", () => {
  const md = serializeColumns("one\n\ntwo", "three");
  assert.equal(splitBlocks(md).length, 1);
  assert.deepEqual(parseColumns(md), ["one\n\ntwo", "three"]);
});

test("a word in the label beats a keyword in another entry", () => {
  // "Table" lists "columns" as a keyword; typing "column" must still offer
  // Two columns first.
  assert.equal(filterInserts("column")[0].key, "columns");
  assert.equal(filterInserts("columns")[0].key, "columns");
  assert.equal(filterInserts("table")[0].key, "table");
  assert.equal(filterInserts("grid")[0].key, "table");
  assert.equal(filterInserts("callout")[0].key, "callout");
});

test("the menu offers callouts and columns as block inserts", () => {
  const byKey = Object.fromEntries(INSERTS.map((i) => [i.key, i]));
  assert.equal(byKey.callout.block, true);
  assert.equal(byKey.columns.block, true);
  assert.match(byKey.callout.snippet, /\[!note\]/);
  assert.match(byKey.columns.snippet, /::: columns/);
});

/**
 * #25: growing a box must never let the page shrink under it, or the browser
 * clamps the scroll and the box jumps. The parent is held at its height while
 * the textarea is at `auto`, then given back exactly the style it had.
 */
test("fitting a textarea holds its parent's height while it measures", () => {
  const seen: string[] = [];
  const holder = { style: { minHeight: "40px" }, offsetHeight: 600 };
  const el = {
    style: {
      get height() { return this._h; },
      set height(v: string) { seen.push(`${v} with parent at ${holder.style.minHeight}`); this._h = v; },
      _h: "600px",
    },
    scrollHeight: 620,
    parentElement: holder,
  };
  fitTextarea(el);
  assert.deepEqual(seen, ["auto with parent at 600px", "620px with parent at 600px"]);
  assert.equal(el.style.height, "620px");
  assert.equal(holder.style.minHeight, "40px");
});

test("fitting a textarea honours a floor, and copes without a parent", () => {
  const el = { style: { height: "" }, scrollHeight: 100, parentElement: null };
  fitTextarea(el, 240);
  assert.equal(el.style.height, "240px");
  fitTextarea(el);
  assert.equal(el.style.height, "100px");
});

/* ── Markdown highlighting ─────────────────────────────────────────────── */

const kindOf = (md: string, text: string) => highlightMarkdown(md).find((p) => p.text === text)?.kind;

test("highlighted pieces join back to exactly the source", () => {
  for (const md of [
    "", "\n\n", "# Title\n\ntext  \n", "```js\nnever closed\n\n# x", "**never closed", "a * b _ c $ d",
    "> [!note] Hi\n> - [ ] task\n\n| a | @r[x|y] |\n|---|---|", "$$\nx\n$$ \n::: columns\na\n|||\nb\n:::", "  1. *one*\n\t- __two__",
  ]) assert.equal(highlightMarkdown(md).map((p) => p.text).join(""), md);
});

test("maths and snake_case aren't italics", () => {
  const md = "The value $x_1$ is small.\n\nThen $y_2$ and snake_case_name.";
  assert.equal(kindOf(md, "$x_1$"), "maths");
  assert.equal(kindOf(md, "$y_2$"), "maths");
  assert.ok(highlightMarkdown(md).every((p) => p.kind !== "italic"));
});

test("a # inside a code fence is code, and the fence ends where it closes", () => {
  const md = "```sh\n# comment\n```\n# Heading";
  assert.equal(kindOf(md, "# comment"), "code");
  assert.equal(kindOf(md, "# Heading"), "heading");
});

test("inline syntax, mentions in tables, callouts and tasks are told apart", () => {
  assert.equal(kindOf("a **b** c", "**b**"), "bold");
  assert.equal(kindOf("a *b* c", "*b*"), "italic");
  assert.equal(kindOf("see [x](http://y.z)", "[x](http://y.z)"), "link");
  assert.equal(kindOf("| @r[a|b] |", "@r[a|b]"), "mention");
  assert.equal(kindOf("> [!note] Hi", "[!note]"), "callout");
  assert.equal(kindOf("- [ ] do it", "- [ ] "), "marker");
});

// #42: ⌘. keeps the caret where it was on screen, within reason.
test("focus mode lands the caret where it was, nudged off the edges", () => {
  assert.equal(landingY(400, 1000), 400, "a comfortable spot is kept");
  assert.equal(landingY(20, 1000), 150, "too near the top comes down");
  assert.equal(landingY(960, 1000), 700, "too near the bottom comes up");
  assert.equal(Math.round(landingY(-300, 900)), 300, "off screen above: a third down");
  assert.equal(Math.round(landingY(2400, 900)), 300, "off screen below: a third down");
});

// #43: a bullet tabbed under "1. " has to reach the item's text to nest in it.
test("Tab under a numbered item indents to its text", () => {
  assert.equal(indentLines("1. one\n- sub", 8, 8).text, "1. one\n   - sub");
  assert.equal(indentLines("10. ten\n- sub", 9, 9).text, "10. ten\n    - sub");
  assert.equal(indentLines("1. one\n2. two", 8, 8).text, "1. one\n   2. two", "a number under a number too");
  assert.equal(indentLines("1. one\n   - a\n   - b", 18, 18).text, "1. one\n   - a\n     - b", "under a bullet it's two again");
  assert.equal(indentLines("- one\n- two", 8, 8).text, "- one\n  - two", "bullets are unchanged");
});

test("Shift-Tab under a numbered item comes back out in one step", () => {
  assert.equal(indentLines("1. one\n   - sub", 12, 12, true).text, "1. one\n- sub");
  assert.equal(indentLines("1. one\n   - a\n     - b", 22, 22, true).text, "1. one\n   - a\n   - b");
});

// #44: ⌥M carries the caret between a block and the whole note's markdown.
test("a caret in a block maps to the joined note and back", () => {
  const md = "# Title\n\nPara one.\n\n- a\n- b\n\nLast";
  const blocks = splitBlocks(md);
  for (let i = 0; i < blocks.length; i++) {
    const start = blockStart(blocks, i);
    assert.equal(md.slice(start, start + blocks[i].text.trimEnd().length), blocks[i].text.trimEnd(), `block ${i} starts where it is`);
    assert.deepEqual(blockAt(blocks, start + 2), { index: i, offset: Math.min(2, blocks[i].text.length) });
  }
  assert.equal(blockAt(blocks, md.length).index, blocks.length - 1, "the very end is the last block");
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log(`  \x1b[32m✓\x1b[0m ${name}`); }
  catch (e) { failed++; console.log(`  \x1b[31m✗\x1b[0m ${name}\n    ${(e as Error).message}`); }
}
console.log(`\n  ${tests.length - failed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
