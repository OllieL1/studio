"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { readTaskNotes, saveNotes } from "@/app/actions";
import {
  applyInsert, autoArrow, caretLine, filterInserts, joinBlocks, listContinuation, quoteContinuation,
  blockAt, blockStart, classify, indentLines, newId, retype, sourceOffset, splitBlocks, type Block, type Insert,
} from "@/lib/editor/blocks";
import { caretTop, offsetAtY, restoreAnchor } from "@/lib/editor/keepInView";
import { clsx } from "@/lib/clsx";
import { InsertMenu } from "./InsertMenu";
import { MentionMenu } from "./MentionMenu";
import { LinkPrompt } from "./LinkPrompt";
import { MENTION_KINDS, serializeMention, type MentionKind } from "@/lib/mentions";
import {
  compactMentions, deleteShorthandBefore, expandMentions, insertMentionShorthand, mentionIndexAt,
} from "@/lib/editor/mentionShorthand";
import type { MentionOption } from "@/app/api/mentions/route";
import { createSaver } from "@/lib/editor/saveGuard";
import { fitTextarea } from "@/lib/editor/fitTextarea";
import { TableEditor } from "./TableEditor";
import { ColumnsEditor } from "./ColumnsEditor";
import { MarkdownHighlight } from "./MarkdownHighlight";

/** Markdown mode's type and padding, shared with the coloured layer over it. */
const RAW_TEXT = "font-num p-1 text-[13px] leading-[22px] text-n-800";

/**
 * The writing surface: markdown that renders as you leave each block.
 *
 * The note is one markdown string, split into blocks. The block the caret is
 * in is a plain textarea showing raw markdown; every other block shows its
 * rendered HTML. Rendering happens on the server (/api/render) so the editor,
 * the exported PDF and the printed page can never drift apart - and because
 * only the block you just left is re-rendered, typing never waits on it.
 *
 * Saving is a debounce plus every blur, and a save is forced before the tab
 * can close. Losing notes is the worst thing this app could do.
 *
 * Each save also says what it expects to replace, so an editor holding an old
 * copy - a second tab, or a page Back restored as it was - can't overwrite
 * newer work: the save is refused, saving stops, and the editor says so
 * (lib/editor/saveGuard.ts).
 */

type Props = {
  /** Save to this task's notes. Omit it and `onSave` is used instead. */
  taskId?: string;
  /** Where the markdown goes when there's no task - a meeting, a paper.
   *  `expected` is what this editor believes is stored; return CONFLICT
   *  (lib/editor/saveGuard.ts) when it isn't, and nothing is overwritten. */
  onSave?: (markdown: string, expected: string) => unknown;
  /** What `onSave` writes to, as stored right now (null if it's gone). Read
   *  once on mount: Back can restore a page as it was when first opened, and
   *  then the editor swaps in the newer text. A task's notes need nothing. */
  latest?: () => Promise<string | null>;
  initial: string;
  /** Server-rendered HTML for the initial blocks, in order. */
  /** Server-rendered HTML for the initial blocks. Rendered here when absent. */
  initialHtml?: string[];
  minimal?: boolean;
  /** Raw markdown mode is owned by the workspace, which renders the control. */
  raw?: boolean;
  onRawChange?: (raw: boolean) => void;
  /** Inside another editor (a column): no trailing click-to-add space. */
  nested?: boolean;
  /** Rough height when empty, for a field rather than a page. */
  minRows?: number;
  /** Report every change immediately instead of on a debounce. A column pane
   *  does this so the block it lives in is never behind what's on screen. */
  eager?: boolean;
  /** Put the caret in straight away - a freshly opened column pane. */
  autoFocus?: boolean;
  onSavedChange?: (saved: boolean) => void;
  placeholder?: string;
  /** `@` opens the mention menu. Off where the markdown is read outside
   *  Studio (the Claude knowledge base), and a mention would mean nothing. */
  mentions?: boolean;
  /** Every change as it happens, unsaved - for something drawn live from
   *  the text (the knowledge base's diff). Saving still goes through onSave. */
  onChange?: (markdown: string) => void;
  /** Colour the syntax in Markdown mode. The colours themselves come from
   *  `.editor-high-contrast`, on whatever holds the editor. */
  highContrast?: boolean;
};

export function LiveEditor({
  taskId,
  onSave,
  latest,
  initial,
  initialHtml,
  minimal = false,
  raw = false,
  onRawChange,
  onSavedChange,
  placeholder,
  nested = false,
  minRows,
  eager = false,
  autoFocus = false,
  mentions = true,
  onChange,
  highContrast = false,
}: Props) {
  // One split, used for both: splitting twice would mint different ids and the
  // server-rendered HTML would key against blocks that no longer exist.
  const [start] = useState(() => {
    const bs = splitBlocks(initial);
    return { blocks: bs, html: Object.fromEntries(bs.map((b, i) => [b.id, initialHtml?.[i] ?? ""])) };
  });
  const [blocks, setBlocks] = useState<Block[]>(start.blocks);
  const [html, setHtml] = useState<Record<string, string>>(start.html);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [rawText, setRawText] = useState(initial);
  const rawTextRef = useRef(rawText);
  rawTextRef.current = rawText;
  /** Block indices, inclusive, when several blocks are selected at once. */
  const [selection, setSelection] = useState<{ from: number; to: number } | null>(null);
  const [menu, setMenu] = useState<{ blockId: string; start: number; query: string } | null>(null);
  /** The `@` menu: where it started, what's been typed, and any `@r`-style filter. */
  const [mention, setMention] = useState<{ blockId: string; start: number; query: string } | null>(null);
  /** Where a link chip will land once the address has been typed. */
  const [linkAt, setLinkAt] = useState<{ blockId: string; start: number; end: number } | null>(null);

  const areaRef = useRef<HTMLTextAreaElement>(null);
  const rawRef = useRef<HTMLTextAreaElement>(null);
  const caretTarget = useRef<number | null>(null);
  /** What each `@[Label]` in the active block's textarea currently stands
   *  for, in order - see lib/editor/mentionShorthand.ts. Refreshed from the
   *  block's real text on every render, and patched directly by the two
   *  places that add or remove a mention. */
  const mentionTokensRef = useRef<string[]>([]);
  /** Index of the block a selection extends from - the last one edited. */
  const anchorRef = useRef<number | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Where saves go - a ref, so the saver below always uses the latest props. */
  const sendRef = useRef<(text: string, expected: string) => Promise<unknown>>(null!);
  sendRef.current = async (text, expected) => (taskId ? saveNotes(taskId, text, expected) : onSave?.(text, expected));
  /** What's stored, as far as this editor knows, and whether a conflict stopped saving. */
  const [saver] = useState(() => createSaver(initial, (text, expected) => sendRef.current(text, expected)));
  const [conflict, setConflict] = useState(false);
  const rowHandlers = useRef<{ extend: (i: number) => void; enter: (id: string, caret: number) => void }>(null!);
  const extendRow = useCallback((i: number) => rowHandlers.current.extend(i), []);
  const enterRow = useCallback((id: string, caret: number) => rowHandlers.current.enter(id, caret), []);

  const markdown = useMemo(() => (raw ? rawText : joinBlocks(blocks)), [raw, rawText, blocks]);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => onChangeRef.current?.(markdown), [markdown]);

  /**
   * The blocks array lives in a ref as well as in state.
   *
   * Every edit path - typing, Enter, blur, the insert menu - can fire before
   * React has re-rendered, and reading `blocks` in those handlers would see
   * the previous value: that's how an emptied list item or a stale render
   * creeps back in. The ref is the source of truth; state exists to paint.
   */
  const blocksRef = useRef(blocks);
  const commit = useCallback((next: Block[]) => {
    blocksRef.current = next;
    setBlocks(next);
  }, []);

  /* ── Saving ───────────────────────────────────────────────────────────── */

  const persist = useCallback(
    async (text: string) => {
      const outcome = await saver.save(text);
      if (outcome === "saved") onSavedChange?.(true);
      if (outcome === "conflict") setConflict(true);
    },
    [saver, onSavedChange],
  );

  useEffect(() => {
    const dirty = markdown !== saver.stored;
    onSavedChange?.(!dirty);
    if (!dirty || conflict) return;
    if (eager) {
      void persist(markdown);
      return;
    }
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void persist(markdown), 900);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [markdown, persist, onSavedChange, eager, saver, conflict]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (markdown !== saver.stored) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [markdown, saver]);

  /* ── Rendering ────────────────────────────────────────────────────────── */

  const render = useCallback(async (targets: Block[]) => {
    const wanted = targets.filter((b) => b.text.trim());
    if (wanted.length === 0) {
      setHtml((h) => ({ ...h, ...Object.fromEntries(targets.map((b) => [b.id, ""])) }));
      return;
    }
    try {
      const res = await fetch("/api/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blocks: wanted.map((b) => b.text) }),
      });
      const data = await res.json();
      if (!Array.isArray(data.html)) return;
      setHtml((h) => ({ ...h, ...Object.fromEntries(wanted.map((b, i) => [b.id, data.html[i] ?? ""])) }));
    } catch {
      // Leaving the previous HTML up is better than blanking the note.
    }
  }, []);

  useEffect(() => {
    if (!autoFocus) return;
    const first = blocksRef.current[0];
    if (first) {
      caretTarget.current = -1;
      setActiveId(first.id);
    }
    // Mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A field that wasn't server-rendered needs its first pass here.
  useEffect(() => {
    if (initialHtml) return;
    void render(blocksRef.current.filter((b) => b.text.trim()));
    // Mount only: later renders happen as blocks are left.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Is this page a stale copy? Back restores a page as it was when it was
  // first opened, not as it was left. If what's stored has moved on and
  // nothing has been typed here yet, show what's stored instead. (If
  // something has, the save guard refuses it and the banner explains.)
  useEffect(() => {
    const read = taskId ? () => readTaskNotes(taskId) : latest;
    if (!read) return;
    let live = true;
    void read()
      .then((stored) => {
        if (!live || stored === null || stored === initial || saver.stored !== initial) return;
        // Untouched since mount? (Blocks don't round-trip to the exact
        // string, so compare like with like.)
        const untouched = wasRaw.current
          ? rawTextRef.current === initial
          : joinBlocks(blocksRef.current) === joinBlocks(start.blocks);
        if (!untouched) return;
        saver.rebase(stored);
        const next = splitBlocks(stored);
        commit(next);
        setRawText(stored);
        setActiveId(null);
        void render(next);
      })
      .catch(() => {
        // Offline or the like: the save guard still stands.
      });
    return () => {
      live = false;
    };
    // Mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── Moving between blocks ────────────────────────────────────────────── */

  /**
   * Leaving a block re-splits it. Typing a table under a bullet, or pasting
   * several paragraphs, turns one block into several - without this they'd
   * stay glued together and render as one malformed block.
   */
  const settle = useCallback(
    (id: string) => {
      const current = blocksRef.current.find((b) => b.id === id);
      if (!current) return;

      const parts = splitBlocks(current.text);
      if (parts.length <= 1) {
        void render([current]);
        return;
      }
      // Keep the first part's id so focus and scroll position survive.
      const replacement = parts.map((p, n) => (n === 0 ? { ...p, id } : p));
      commit(blocksRef.current.flatMap((b) => (b.id === id ? replacement : [b])));
      void render(replacement);
    },
    [render, commit],
  );

  const focusBlock = (id: string | null, caret?: number) => {
    if (activeId && activeId !== id) settle(activeId);
    anchorRef.current = id ? blocksRef.current.findIndex((b) => b.id === id) : null;
    caretTarget.current = caret ?? null;
    setActiveId(id);
    setMenu(null);
    setMention(null);
  };

  // Put the caret where the caller asked once the textarea exists.
  useEffect(() => {
    const el = areaRef.current;
    if (!el || activeId === null) return;
    el.focus({ preventScroll: true });
    const at = caretTarget.current ?? el.value.length;
    const pos = at < 0 ? el.value.length : Math.min(at, el.value.length);
    el.setSelectionRange(pos, pos);
    caretTarget.current = null;
    fitTextarea(el);
  }, [activeId]);

  const update = (id: string, text: string) =>
    commit(blocksRef.current.map((b) => (b.id === id ? retype({ ...b, text }) : b)));

  /**
   * Programmatic edits (list continuation, Tab, the insert menu) write to the
   * textarea itself and then sync state. Setting state first and moving the
   * caret afterwards loses characters: keystrokes that land in between get
   * re-ordered around the caret jump.
   */
  const write = (el: HTMLTextAreaElement, id: string, text: string, caret: number) => {
    el.value = text;
    el.setSelectionRange(caret, caret);
    fitTextarea(el);
    update(id, expandMentions(text, mentionTokensRef.current));
  };

  const insertAfter = (id: string, text = "") => {
    const fresh: Block = { id: newId(), text, kind: classify(text) };
    const bs = blocksRef.current;
    const i = bs.findIndex((b) => b.id === id);
    commit([...bs.slice(0, i + 1), fresh, ...bs.slice(i + 1)]);
    focusBlock(fresh.id, 0);
  };

  /**
   * Drop a block entirely - how a table or a column pair gets deleted, since
   * neither renders a textarea to backspace through.
   */
  const removeBlock = (id: string) => {
    const bs = blocksRef.current;
    const i = bs.findIndex((b) => b.id === id);
    if (i === -1) return;

    const rest = bs.filter((b) => b.id !== id);
    const next = rest.length > 0 ? rest : splitBlocks("");
    commit(next);
    setHtml((h) => {
      const { [id]: _gone, ...keep } = h;
      return keep;
    });

    // Land where the block was: the one before it, or the one that took its place.
    const landing = next[Math.max(0, i - 1)];
    if (landing) focusBlock(landing.id, -1);
    else setActiveId(null);
  };

  const mergeBack = (id: string) => {
    const bs = blocksRef.current;
    const i = bs.findIndex((b) => b.id === id);
    if (i <= 0) return;
    const prev = bs[i - 1];
    const caret = prev.text.length;
    commit([...bs.slice(0, i - 1), retype({ ...prev, text: prev.text + bs[i].text }), ...bs.slice(i + 1)]);
    focusBlock(prev.id, caret);
  };

  /* ── Selecting several blocks ─────────────────────────────────────────── */

  const selectedRange = useMemo(() => {
    if (!selection) return null;
    return { from: Math.min(selection.from, selection.to), to: Math.max(selection.from, selection.to) };
  }, [selection]);

  const selectedMarkdown = () => {
    if (!selectedRange) return "";
    return joinBlocks(blocksRef.current.slice(selectedRange.from, selectedRange.to + 1));
  };

  const selectBlocks = (from: number, to: number) => {
    anchorRef.current = from;
    setSelection({ from, to });
    setActiveId(null);
    setMenu(null);
    // A DOM selection would fight the block highlight.
    window.getSelection()?.removeAllRanges();
    (document.activeElement as HTMLElement | null)?.blur();
  };

  const deleteSelection = () => {
    if (!selectedRange) return;
    const bs = blocksRef.current;
    const rest = [...bs.slice(0, selectedRange.from), ...bs.slice(selectedRange.to + 1)];
    const next = rest.length > 0 ? rest : splitBlocks("");
    commit(next);
    setSelection(null);
    const landing = next[Math.max(0, selectedRange.from - 1)];
    if (landing) focusBlock(landing.id, -1);
  };

  // While blocks are selected the keyboard belongs to the selection.
  useEffect(() => {
    if (!selectedRange) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      // Caps Lock (and some automation) report "C" rather than "c".
      const key = e.key.toLowerCase();
      if (e.key === "Escape") {
        setSelection(null);
        return;
      }
      if (mod && key === "a") {
        e.preventDefault();
        setSelection({ from: 0, to: blocksRef.current.length - 1 });
        return;
      }
      if (mod && (key === "c" || key === "x")) {
        e.preventDefault();
        void navigator.clipboard?.writeText(selectedMarkdown());
        if (key === "x") deleteSelection();
        return;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        deleteSelection();
        return;
      }
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const last = blocksRef.current.length - 1;
        const head = e.key === "ArrowUp" ? Math.max(0, selection!.to - 1) : Math.min(last, selection!.to + 1);
        if (e.shiftKey) setSelection({ from: selection!.from, to: head });
        else {
          setSelection(null);
          focusBlock(blocksRef.current[head].id, 0);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRange, selection]);

  /* ── Keys inside a block ──────────────────────────────────────────────── */

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>, b: Block) => {
    const el = e.currentTarget;
    const caret = el.selectionStart;
    const mod = e.metaKey || e.ctrlKey;

    if (menu || mention) {
      // Whichever menu is open owns the arrow keys and Enter.
      if (["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) return;
    }

    // Backspace right after a mention takes the whole `@[Label]`, not one
    // character of it - a mention isn't edited in place, only replaced.
    if (e.key === "Backspace" && el.selectionStart === el.selectionEnd) {
      const del = deleteShorthandBefore(el.value, el.selectionStart, mentionTokensRef.current);
      if (del) {
        e.preventDefault();
        mentionTokensRef.current = del.tokens;
        write(el, b.id, del.text, del.caret);
        return;
      }
    }

    // Not ⌘⇧S: that's the slides.
    if (mod && !e.shiftKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void persist(markdown);
      return;
    }

    if (mod && e.key.toLowerCase() === "a") {
      // First press takes the block, a second takes the whole note - the same
      // escalation every editor uses.
      const whole = el.selectionStart === 0 && el.selectionEnd === el.value.length;
      if (whole || !el.value) {
        e.preventDefault();
        settle(b.id);
        selectBlocks(0, blocksRef.current.length - 1);
      }
      return;
    }

    if (e.key === "Tab") {
      e.preventDefault();
      // Shift whole lines: nested bullets are the reason Tab exists here.
      // Only leading whitespace moves, so the mentions on those lines and
      // their tokens are untouched - same set, same order.
      const shifted = indentLines(el.value, el.selectionStart, el.selectionEnd, e.shiftKey);
      el.value = shifted.text;
      el.setSelectionRange(shifted.start, shifted.end);
      fitTextarea(el);
      update(b.id, expandMentions(shifted.text, mentionTokensRef.current));
      return;
    }

    if (e.key === "Enter" && !e.shiftKey) {
      // Code and tables are multi-line by nature; ⌘Enter leaves them.
      if ((b.kind === "code" || b.kind === "table") && !mod) return;
      if (mod) {
        e.preventDefault();
        insertAfter(b.id);
        return;
      }

      const cont = b.kind === "quote" || b.kind === "callout"
        ? quoteContinuation(el.value, caret)
        : listContinuation(el.value, caret);
      if (cont && "insert" in cont) {
        e.preventDefault();
        write(el, b.id, el.value.slice(0, caret) + cont.insert + el.value.slice(caret), caret + cont.insert.length);
        return;
      }
      if (cont && "outdent" in cont) {
        e.preventDefault();
        const shifted = indentLines(el.value, caret, caret, true);
        write(el, b.id, shifted.text, shifted.start);
        return;
      }
      if (cont && "exit" in cont) {
        e.preventDefault();
        // Only the trailing empty item goes, which never held a mention of
        // its own - every token stays with what's left.
        update(b.id, expandMentions(cont.text.replace(/\n$/, ""), mentionTokensRef.current));
        insertAfter(b.id);
        return;
      }

      e.preventDefault();
      // Split at the caret: the tail becomes the next block. Its share of
      // the tokens has to go with it - whichever mentions the caret has
      // already passed stay here, the rest move across.
      const head = el.value.slice(0, caret);
      const tail = el.value.slice(caret);
      const splitAt = mentionIndexAt(el.value, caret);
      update(b.id, expandMentions(head, mentionTokensRef.current.slice(0, splitAt)));
      insertAfter(b.id, expandMentions(tail, mentionTokensRef.current.slice(splitAt)));
      return;
    }

    if (e.key === "Backspace" && caret === 0 && el.selectionEnd === 0) {
      const i = blocksRef.current.findIndex((x) => x.id === b.id);
      if (i > 0) {
        e.preventDefault();
        mergeBack(b.id);
      }
      return;
    }

    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const { line, lines } = caretLine(el.value, caret);
      const bs = blocksRef.current;
      const i = bs.findIndex((x) => x.id === b.id);

      if (e.shiftKey && ((e.key === "ArrowUp" && line === 0) || (e.key === "ArrowDown" && line === lines - 1))) {
        e.preventDefault();
        settle(b.id);
        const to = e.key === "ArrowUp" ? Math.max(0, i - 1) : Math.min(bs.length - 1, i + 1);
        selectBlocks(i, to);
        return;
      }

      if (e.key === "ArrowUp" && line === 0 && i > 0) {
        e.preventDefault();
        focusBlock(bs[i - 1].id, -1);
      }
      if (e.key === "ArrowDown" && line === lines - 1 && i < bs.length - 1) {
        e.preventDefault();
        focusBlock(bs[i + 1].id, 0);
      }
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      focusBlock(null);
      el.blur();
    }
  };

  /** `[` opens the insert menu, when it starts a word rather than a link. */
  const onInput = (e: React.FormEvent<HTMLTextAreaElement>, b: Block) => {
    const el = e.currentTarget;
    // A collapsed caret right after "->" becomes "→" - see autoArrow's own
    // comment for why. `setRangeText` rather than reassigning `el.value`
    // keeps the browser's native undo working through the substitution.
    if (el.selectionStart != null && el.selectionStart === el.selectionEnd) {
      const arrowed = autoArrow(el.value, el.selectionStart, b.kind);
      if (arrowed) {
        el.setRangeText("→", el.selectionStart - 2, el.selectionStart, "end");
      }
    }
    const caret = el.selectionStart;
    const text = el.value;
    update(b.id, expandMentions(text, mentionTokensRef.current));
    fitTextarea(el);

    if (menu) {
      if (caret < menu.start + 1) {
        setMenu(null);
        return;
      }
      setMenu({ ...menu, query: text.slice(menu.start + 1, caret) });
      return;
    }

    if (mention) {
      const typedSoFar = text.slice(mention.start + 1, caret);
      // A space with nothing chosen means it was just an @ in a sentence.
      if (caret < mention.start + 1 || /\s$/.test(typedSoFar)) {
        setMention(null);
        return;
      }
      setMention({ ...mention, query: typedSoFar });
      return;
    }

    const typed = text[caret - 1];
    const before = text[caret - 2];
    const atWordStart = before === undefined || /[\s(]/.test(before);

    if (typed === "[" && atWordStart) {
      setMenu({ blockId: b.id, start: caret - 1, query: "" });
    }
    if (typed === "@" && atWordStart && mentions) {
      setMention({ blockId: b.id, start: caret - 1, query: "" });
    }
  };

  /** `@r…` narrows to research, `@#…` to tags, and so on. */
  const mentionFilter = (query: string): { kind: MentionKind | null; search: string } => {
    const prefix = MENTION_KINDS.find((k) => query.startsWith(k.prefix.slice(1)));
    if (!prefix) return { kind: null, search: query };
    return { kind: prefix.kind, search: query.slice(prefix.prefix.length - 1) };
  };

  const chooseMention = (option: MentionOption) => {
    const el = areaRef.current;
    if (!el || !mention) return;
    const full = serializeMention(option.kind, option.id, option.label);
    const result = insertMentionShorthand(
      el.value, mention.start, el.selectionStart, mentionTokensRef.current, full, option.label,
    );
    mentionTokensRef.current = result.tokens;
    const id = mention.blockId;
    setMention(null);
    write(el, id, result.text, result.caret);
    el.focus();
  };

  const chooseInsert = (insert: Insert) => {
    const el = areaRef.current;
    if (!el || !menu) return;
    const id = menu.blockId;
    const before = el.value.slice(0, menu.start);
    const lineSoFar = before.slice(before.lastIndexOf("\n") + 1);

    setMenu(null);

    // The link entry asks for an address first.
    if (insert.prompt) {
      setLinkAt({ blockId: id, start: menu.start, end: el.selectionStart });
      return;
    }

    // A table, quote or heading can't share a line with what's already there,
    // so when the line isn't empty the insert starts a block of its own.
    if (insert.block && lineSoFar.trim()) {
      const body = insert.snippet.replace("|", "");
      const offset = insert.snippet.indexOf("|");
      write(el, id, (before + el.value.slice(el.selectionStart)).replace(/[ \t]+$/, ""), before.length);
      settle(id);
      insertAfter(id, body);
      const fresh = blocksRef.current[blocksRef.current.findIndex((b) => b.id === id) + 1];
      if (fresh) caretTarget.current = offset === -1 ? body.length : offset;
      return;
    }

    const { text, caret } = applyInsert(el.value, menu.start, el.selectionStart, insert);
    write(el, id, text, caret);
    if (insert.key === "table") {
      // Re-enter the block so it opens as a grid rather than as pipes.
      setActiveId(null);
      requestAnimationFrame(() => focusBlock(id, 0));
      return;
    }
    el.focus();
  };

  /* ── Raw mode ─────────────────────────────────────────────────────────── */

  // ⌥M keeps your place (#44). Switching used to drop the caret and leave
  // the page wherever the new layout put it - usually the top. Where you were
  // is noted as an offset into the note's markdown (the one thing both modes
  // share), plus where on screen it was: the caret if you were typing, else
  // the start of the block across the middle of the screen.
  const liveRoot = useRef<HTMLDivElement>(null);
  const modeSwitch = useRef<{ offset: number; caret: boolean; screenY: number } | null>(null);
  const seenRaw = useRef(raw);
  if (seenRaw.current !== raw) {
    // Read during render on purpose: it's the last moment the old mode's DOM
    // is still on screen. Idempotent, so a second render doesn't redo it.
    seenRaw.current = raw;
    modeSwitch.current = raw ? placeInLive() : placeInRaw();
  }

  function placeInLive() {
    const list = blocksRef.current;
    const el = areaRef.current;
    if (el && document.activeElement === el && activeId) {
      const i = list.findIndex((b) => b.id === activeId);
      if (i >= 0) {
        // The textarea shows @mentions short; the markdown has them in full.
        const into = expandMentions(el.value.slice(0, el.selectionStart), compactMentions(list[i].text).tokens).length;
        return { offset: blockStart(list, i) + into, caret: true, screenY: el.getBoundingClientRect().top + caretTop(el) };
      }
    }
    const rows = Array.from(liveRoot.current?.querySelectorAll<HTMLElement>(":scope > [data-block]") ?? []);
    const middle = window.innerHeight / 2;
    let best = -1;
    let distance = Infinity;
    rows.forEach((row, i) => {
      const r = row.getBoundingClientRect();
      if (!r.height) return;
      const d = r.top <= middle && r.bottom >= middle ? 0 : Math.min(Math.abs(r.top - middle), Math.abs(r.bottom - middle));
      if (d < distance) [best, distance] = [i, d];
    });
    if (best < 0) return null;
    return { offset: blockStart(list, best), caret: false, screenY: rows[best].getBoundingClientRect().top };
  }

  function placeInRaw() {
    const el = rawRef.current;
    if (!el) return null;
    const top = el.getBoundingClientRect().top;
    if (document.activeElement === el) {
      return { offset: el.selectionStart, caret: true, screenY: top + caretTop(el, el.selectionStart) };
    }
    // Not typing: the block holding the line across the middle, by its start.
    const blocks = splitBlocks(el.value);
    const start = blockStart(blocks, blockAt(blocks, offsetAtY(el, window.innerHeight / 2)).index);
    return { offset: start, caret: false, screenY: top + caretTop(el, start) };
  }

  /** After the new mode has laid out (two frames: React's commit, then the textarea's fit). */
  const afterLayout = (f: () => void) => requestAnimationFrame(() => requestAnimationFrame(f));

  // Switching modes converts in whichever direction is needed; the markdown
  // is the only thing that crosses between them.
  const wasRaw = useRef(raw);
  useEffect(() => {
    if (wasRaw.current === raw) return;
    wasRaw.current = raw;
    const place = modeSwitch.current;
    modeSwitch.current = null;
    if (raw) {
      setRawText(joinBlocks(blocksRef.current));
      if (place) {
        afterLayout(() => {
          const el = rawRef.current;
          if (!el) return;
          if (place.caret) {
            el.focus({ preventScroll: true });
            el.setSelectionRange(place.offset, place.offset);
          }
          restoreAnchor({ el, caret: place.caret, at: place.offset, screenY: place.screenY });
        });
      }
    } else {
      const before = blocksRef.current;
      const next = splitBlocks(rawText);
      commit(next);
      // Blocks come back with new ids; any whose text is unchanged keeps its
      // HTML now, so the note isn't drawn empty (and short) while the rest render.
      setHtml((h) => {
        const byText = new Map(before.map((b) => [b.text, h[b.id]]));
        return { ...h, ...Object.fromEntries(next.flatMap((b) => (byText.get(b.text) !== undefined ? [[b.id, byText.get(b.text)!]] : []))) };
      });
      const at = place ? blockAt(next, place.offset) : null;
      if (place?.caret && at) {
        // Reopen the block the caret was in, at the same spot (in the
        // textarea's short-mention terms) - the activeId effect puts it there.
        const b = next[at.index];
        anchorRef.current = at.index;
        caretTarget.current = compactMentions(b.text.slice(0, at.offset)).text.length;
        setActiveId(b.id);
      } else {
        setActiveId(null);
      }
      const land = () => {
        if (!place || !at) return;
        const el = place.caret
          ? areaRef.current
          : liveRoot.current?.querySelectorAll<HTMLElement>(":scope > [data-block]")[at.index];
        if (el) restoreAnchor({ el, caret: place.caret, screenY: place.screenY });
      };
      afterLayout(land);
      // Edited blocks render on the server; land again once they're in, in
      // case they changed height. Already in place, this moves nothing.
      void render(next).then(() => afterLayout(land));
    }
  }, [raw, rawText, render, commit]);

  // The markdown textarea grows with what's in it - the page scrolls, never
  // the box, so nothing is hidden below a fold inside it. A full editor also
  // reaches at least to the bottom of the screen; a small field (minRows)
  // starts at its own size.
  useLayoutEffect(() => {
    const el = rawRef.current;
    if (!raw || !el) return;
    const fit = () => {
      // Measured from the top of the page, so scrolling doesn't change it.
      const top = el.getBoundingClientRect().top + window.scrollY;
      const floor = minRows || nested ? 0 : Math.max(240, window.innerHeight - top - 32);
      fitTextarea(el, floor);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [raw, rawText, minRows, nested]);

  /* ── Render ───────────────────────────────────────────────────────────── */

  const conflictBanner = conflict && (
    <div role="alert" className="animate-fade-in mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md bg-warn-soft px-3.5 py-2.5 text-[12.5px] text-warn-ink">
      <p className="min-w-0 flex-1">
        <span className="font-semibold">Not saved.</span> This was changed somewhere else after this page
        loaded - another tab, or an older copy of the page brought back by Back - so saving stopped here
        rather than overwrite it. Copy anything you want to keep, then reload.
      </p>
      <span className="flex shrink-0 gap-1.5">
        <button
          onClick={() => void navigator.clipboard?.writeText(markdown)}
          className="h-7 rounded-md border border-n-200 bg-n-0 px-2.5 text-[11.5px] font-semibold text-n-700 hover:bg-n-50"
        >
          Copy this version
        </button>
        <button
          onClick={() => window.location.reload()}
          className="h-7 rounded-md bg-rust-500 px-2.5 text-[11.5px] font-semibold text-white hover:opacity-90"
        >
          Reload
        </button>
      </span>
    </div>
  );

  if (raw) {
    return (
      <div className="relative">
        {conflictBanner}
        <div className="relative">
          <textarea
            ref={rawRef}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            onBlur={() => void persist(rawText)}
            spellCheck
            className={clsx(
              "block w-full resize-none overflow-hidden bg-transparent outline-none",
              RAW_TEXT,
              highContrast && "editor-raw-ghost",
              minRows || nested ? "min-h-[66px]" : "min-h-[240px]",
            )}
          />
          {highContrast && <MarkdownHighlight text={rawText} className={RAW_TEXT} />}
        </div>
      </div>
    );
  }

  // Rendered blocks get these two through a ref: stable functions, so their
  // memo holds and typing in one block doesn't re-render the other ninety.
  rowHandlers.current = {
    extend: (i: number) => {
      if (activeId) settle(activeId);
      const anchor = selection?.from ?? anchorRef.current ?? i;
      setSelection({ from: anchor, to: i });
      setActiveId(null);
      setMenu(null);
      window.getSelection()?.removeAllRanges();
      (document.activeElement as HTMLElement | null)?.blur();
    },
    enter: (id: string, caret: number) => {
      setSelection(null);
      focusBlock(id, caret);
    },
  };

  return (
    <div ref={liveRoot} className={clsx("relative", nested ? "pb-0" : minimal ? "pb-24" : "pb-10")}>
      {conflictBanner}
      {blocks.map((b, i) => {
        // The textarea shows and types against this shorthand, never the
        // real markdown - recomputed from the block's actual (always-full)
        // text on every render, so it can never drift from what's real.
        if (b.id === activeId) mentionTokensRef.current = compactMentions(b.text).tokens;

        return (
        <div
          key={b.id}
          data-block={b.kind}
          data-selected={selectedRange ? i >= selectedRange.from && i <= selectedRange.to : undefined}
          className={clsx(
            "rounded-sm",
            selectedRange && i >= selectedRange.from && i <= selectedRange.to && "bg-rust-100/70",
          )}
        >
          {b.id === activeId && b.kind === "columns" ? (
            <ColumnsEditor
              markdown={b.text}
              onChange={(md) => update(b.id, md)}
              onExit={(where) => {
                settle(b.id);
                if (where === "after") insertAfter(b.id);
                else setActiveId((id) => (id === b.id ? null : id));
              }}
              onDelete={() => removeBlock(b.id)}
            />
          ) : b.id === activeId && b.kind === "table" ? (
            // Tables edit as a grid: pipes are the worst thing about markdown.
            <TableEditor
              markdown={b.text}
              autoFocus
              onChange={(md) => update(b.id, md)}
              onExit={(where) => {
                settle(b.id);
                if (where === "after") insertAfter(b.id);
                else setActiveId(null);
              }}
              onDelete={() => removeBlock(b.id)}
            />
          ) : b.id === activeId ? (
            <div className="relative">
              <textarea
                ref={areaRef}
                // Uncontrolled while it has focus: a controlled value fights
                // fast typing. `key` remounts it when a different block opens.
                key={b.id}
                defaultValue={compactMentions(b.text).text}
                onInput={(e) => onInput(e, b)}
                onKeyDown={(e) => onKeyDown(e, b)}
                onBlur={() => {
                  if (menu || mention || linkAt) return;
                  settle(b.id);
                  setActiveId((id) => (id === b.id ? null : id));
                  void persist(joinBlocks(blocksRef.current));
                }}
                rows={1}
                spellCheck
                placeholder={blocks.length === 1 ? placeholder : undefined}
                className="editor-raw w-full resize-none bg-rust-50/40 px-2 py-1 text-[14.5px] leading-[25px] text-n-800 outline-none placeholder:text-n-400"
              />
              {linkAt && linkAt.blockId === b.id && (
                <LinkPrompt
                  anchor={areaRef.current}
                  onInsert={(token) => {
                    const el = areaRef.current;
                    setLinkAt(null);
                    if (!el) return;
                    const next = el.value.slice(0, linkAt.start) + token + " " + el.value.slice(linkAt.end);
                    write(el, b.id, next, linkAt.start + token.length + 1);
                    el.focus();
                  }}
                  onClose={() => {
                    setLinkAt(null);
                    areaRef.current?.focus();
                  }}
                />
              )}
              {mention && mention.blockId === b.id && (
                <MentionMenu
                  anchor={areaRef.current}
                  query={mentionFilter(mention.query).search}
                  kind={mentionFilter(mention.query).kind}
                  onChoose={chooseMention}
                  onClose={() => {
                    setMention(null);
                    areaRef.current?.focus();
                  }}
                />
              )}
              {menu && menu.blockId === b.id && (
                <InsertMenu
                  anchor={areaRef.current}
                  items={filterInserts(menu.query)}
                  onChoose={chooseInsert}
                  onClose={() => {
                    setMenu(null);
                    areaRef.current?.focus();
                  }}
                />
              )}
            </div>
          ) : (
            <Rendered block={b} index={i} html={html[b.id] ?? ""} onEnter={enterRow} onExtend={extendRow} />
          )}
        </div>
        );
      })}

      {/* Clicking the space under the note starts a new block, like a page. */}
      <div
        className={clsx("cursor-text", nested ? "min-h-[16px]" : minRows ? "min-h-[40px]" : "min-h-[30vh]")}
        onMouseDown={(e) => {
          e.preventDefault();
          setSelection(null);
          const last = blocksRef.current[blocksRef.current.length - 1];
          if (last && !last.text.trim()) focusBlock(last.id, 0);
          else if (last) insertAfter(last.id);
        }}
      />
    </div>
  );
}

/* ── Pieces ──────────────────────────────────────────────────────────────── */

/** A rendered block. Memoised: typing in one block never re-renders the rest. */
const Rendered = memo(function Rendered({
  block,
  index,
  html,
  onEnter,
  onExtend,
}: {
  block: Block;
  index: number;
  html: string;
  onEnter: (id: string, caret: number) => void;
  /** Shift-click: extend a multi-block selection to here. */
  onExtend: (index: number) => void;
}) {
  const empty = !block.text.trim();
  const router = useRouter();
  /** Set when mousedown followed a link, and consumed by that gesture's click. */
  const followed = useRef(false);

  const click = (e: React.MouseEvent<HTMLDivElement>) => {
    if (followed.current) {
      // We already navigated on mousedown. Letting the anchor navigate a
      // second time abandons the render the first one started, which the
      // server reports as "The destination stream closed early".
      followed.current = false;
      e.preventDefault();
      return;
    }
    if ((e.target as HTMLElement).closest("a")) return;
    if (e.shiftKey) return; // handled on mousedown, before the blur
    onEnter(block.id, caretFromPoint(e, block.text));
  };

  // Both cases have to be caught on mousedown. Leaving the block that was
  // being edited swaps its textarea for rendered markdown, which changes the
  // page height - a heading moves everything below it by ~50px - so by the
  // time the click fires the link has slid out from under the cursor and the
  // editor opens instead. Shift-click has the same problem: the anchor block
  // has already blurred.
  const mouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    followed.current = false; // a gesture that never reached its click
    const link = (e.target as HTMLElement).closest("a");
    if (link) {
      // Let the browser handle a middle- or modified click: that's "open in a
      // new tab", and it works off the native click.
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const href = link.getAttribute("href");
      if (!href) return;
      e.preventDefault();
      followed.current = true;
      if (link.getAttribute("target") === "_blank" || /^[a-z]+:/i.test(href)) {
        window.open(href, "_blank", "noreferrer");
      } else {
        router.push(href as Route);
      }
      return;
    }
    if (!e.shiftKey) return;
    e.preventDefault();
    onExtend(index);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={click}
      onMouseDown={mouseDown}
      onFocus={(e) => {
        // Reached by keyboard: enter at the start.
        if (e.target === e.currentTarget) onEnter(block.id, 0);
      }}
      className={clsx(
        "prose-notes cursor-text rounded-sm px-2 py-1 transition-colors duration-[120ms] hover:bg-n-25",
        empty && "min-h-[28px]",
      )}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

/* ── Helpers ─────────────────────────────────────────────────────────────── */

/** Map a click in rendered HTML back to an offset in the block's markdown. */
function caretFromPoint(e: React.MouseEvent<HTMLDivElement>, source: string): number {
  const sel = document.caretPositionFromPoint?.(e.clientX, e.clientY);
  if (!sel) return -1; // -1 means "end of block"
  const container = e.currentTarget;
  let visible = 0;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node === sel.offsetNode) {
      visible += sel.offset;
      return sourceOffset(source, visible);
    }
    visible += node.textContent?.length ?? 0;
  }
  return -1;
}
