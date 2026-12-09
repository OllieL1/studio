/** Markdown rendering, TOC extraction and sanitisation. */
import assert from "node:assert/strict";
import { renderMarkdown, extractToc, wordCount, slugify } from "../lib/markdown";
import { nestUnderNumbers, roman } from "../lib/listIndent";

const tests: [string, () => void][] = [];
const test = (n: string, f: () => void) => tests.push([n, f]);

test("headings get ids for anchor links", () => {
  const html = renderMarkdown("# Monads\n## The Laws");
  assert.ok(/id="monads"/.test(html));
  assert.ok(/id="the-laws"/.test(html));
});

test("fenced code is syntax highlighted", () => {
  const html = renderMarkdown("```haskell\nreturn :: a -> m a\n```");
  assert.ok(html.includes("hljs"), "highlight applied");
  assert.ok(html.includes("code-lang"), "language label rendered");
});

test("an unknown language still renders, unhighlighted", () => {
  const html = renderMarkdown("```notalanguage\nx = 1\n```");
  assert.ok(html.includes("code-block"));
  assert.ok(html.includes("x = 1"));
});

test("code is HTML-escaped, not executed", () => {
  const html = renderMarkdown("```\n<script>alert(1)</script>\n```");
  assert.ok(!html.includes("<script>"), "no live script tag");
  assert.ok(html.includes("&lt;script&gt;"), "escaped instead");
});

test("GFM tables and task lists render", () => {
  const html = renderMarkdown("| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n- [ ] todo");
  assert.ok(html.includes("<table"));
  assert.ok(html.includes('type="checkbox"'));
});

test("injected HTML is sanitised away", () => {
  const html = renderMarkdown('<img src=x onerror="alert(1)">\n\n<a href="javascript:alert(1)">x</a>');
  assert.ok(!html.includes("onerror"));
  assert.ok(!html.toLowerCase().includes("javascript:"));
});

test("a # inside a code fence is not a heading", () => {
  const toc = extractToc("# Real\n\n```bash\n# not a heading\n```\n\n## Also real");
  assert.deepEqual(toc.map((t) => t.text), ["Real", "Also real"]);
});

test("TOC respects the depth limit", () => {
  const toc = extractToc("# a\n## b\n### c\n#### d", 3);
  assert.deepEqual(toc.map((t) => t.depth), [1, 2, 3]);
});

test("duplicate heading text still yields usable slugs", () => {
  assert.equal(slugify("The Laws"), "the-laws");
  assert.equal(slugify("C++ & Rust!"), "c-rust");
  assert.equal(slugify("   "), "section", "never empty");
});

test("word count ignores code fences and markup", () => {
  const n = wordCount("# Title\n\nOne two three.\n\n```\nthis code is not prose at all\n```");
  assert.ok(n >= 4 && n <= 6, `expected ~4-6 words, got ${n}`);
});

test("empty markdown renders to nothing, not a crash", () => {
  assert.equal(renderMarkdown("").trim(), "");
  assert.deepEqual(extractToc(""), []);
  assert.equal(wordCount(""), 0);
});

test("a callout's title renders code and maths, like its body", () => {
  const html = renderMarkdown("> [!note] Uses `foo` and $a+b$\n> Body `bar`");
  assert.match(html, /md-callout-title">Uses <code>foo<\/code> and <span class="katex">/);
  assert.match(html, /Body <code>bar<\/code>/);
});

// #43: the editor indents by two, which is one short of nesting under "1. ".
test("a bullet two spaces under a numbered item nests inside it", () => {
  const html = renderMarkdown("1. one\n  - sub a\n  - sub b\n2. two");
  assert.match(html, /<ol>\s*<li>one<ul>\s*<li>sub a<\/li>\s*<li>sub b<\/li>\s*<\/ul>\s*<\/li>\s*<li>two<\/li>\s*<\/ol>/);
});

test("re-indenting only moves what sits under a number", () => {
  assert.equal(nestUnderNumbers("- a\n  - b"), "- a\n  - b", "bullets alone are untouched");
  assert.equal(nestUnderNumbers("1. a\n   - b"), "1. a\n   - b", "already standard");
  assert.equal(nestUnderNumbers("1. a\n  - b\n    - c"), "1. a\n   - b\n     - c", "deeper levels move with their parent");
  assert.equal(nestUnderNumbers("10. a\n  - b"), "10. a\n    - b");
  assert.equal(nestUnderNumbers("1. a\n  - b\n\nText\n  - c"), "1. a\n   - b\n\nText\n  - c", "a paragraph ends the list");
  assert.equal(nestUnderNumbers("1. a\n  ```\n  x\n  ```"), "1. a\n   ```\n   x\n   ```", "a fence moves as one");
});

test("roman numerals", () => {
  assert.deepEqual([1, 2, 3, 4, 9, 14, 40].map(roman), ["i", "ii", "iii", "iv", "ix", "xiv", "xl"]);
});

let passed = 0, failed = 0;
for (const [name, fn] of tests) {
  try { fn(); passed++; console.log(`  \x1b[32m✓\x1b[0m ${name}`); }
  catch (e) { failed++; console.log(`  \x1b[31m✗\x1b[0m ${name}\n    \x1b[31m${(e as Error).message}\x1b[0m`); }
}
console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);

// #45: a., b., c. are a numbered list drawn with letters.
test("lettered lists render as lettered ordered lists", () => {
  const html = renderMarkdown("a. one\nb. two");
  assert.match(html, /<ol class="md-alpha">\s*<li>one<\/li>\s*<li>two<\/li>/);
  assert.match(renderMarkdown("c. three\nd. four"), /<ol class="md-alpha" start="3">/, "starting at c counts from c");
  assert.match(renderMarkdown("Intro\na. first\nb. second"), /<p>Intro<\/p>\s*<ol class="md-alpha">/, "a. can start a list right after text");
  assert.doesNotMatch(renderMarkdown("Intro\nc. no\nd. list"), /<ol/, "other letters can't interrupt a paragraph");
  assert.doesNotMatch(renderMarkdown("I. Intro\nA. Smith"), /<ol/, "capitals stay text");
});

test("lettered lists nest like numbered ones", () => {
  assert.match(renderMarkdown("1. num\n   a. x\n   b. y\n2. two"), /<li>num<ol class="md-alpha">\s*<li>x<\/li>\s*<li>y<\/li>\s*<\/ol>\s*<\/li>\s*<li>two/);
  assert.match(renderMarkdown("a. one\n  - sub"), /<li>one<ul>\s*<li>sub<\/li>/, "a two-space bullet nests under a. (#43)");
  assert.match(renderMarkdown("a. one\n   a. inner\nb. two"), /<li>one<ol class="md-alpha">\s*<li>inner<\/li>\s*<\/ol>\s*<\/li>\s*<li>two/);
  assert.equal(nestUnderNumbers("a. x\n  - y"), "a. x\n   - y");
});
