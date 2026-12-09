"use client";

import type { Route } from "next";
import { HIGH_CONTRAST_SHORTCUT, isModeToggle, MODE_SHORTCUT } from "@/lib/editor/shortcuts";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { deleteNote, readNoteBody, setNoteTags, updateNote } from "@/app/nexusActions";
import { LiveEditor } from "../editor/LiveEditor";
import { useHighContrast } from "../editor/useHighContrast";
import { TagPicker } from "./TagPicker";
import { useKeepInView } from "../editor/useKeepInView";
import { clsx } from "@/lib/clsx";

/**
 * One note - in Nexus or on a task: a title, its tags, and the same editor
 * the lectures use - so `[` inserts blocks and `@` mentions papers, tags,
 * tasks and meetings.
 *
 * It borrows the lectures' two shortcuts as well: ⌥M flips between Live and
 * Markdown, and ⌘. is focus mode - the note alone, full screen, with the
 * title and controls tucked into a strip that appears when the pointer
 * nears the top.
 */
export function NoteEditor({
  note,
  initialHtml,
  allTags,
  backHref = "/project?tab=nexus",
  showPin = true,
}: {
  note: { id: string; title: string; body: string; pinned: boolean; tags: string[] };
  initialHtml: string[];
  allTags: string[];
  /** Where deleting the note leaves you. */
  backHref?: string;
  /** Pinning orders the Nexus gallery; a task's notes have no use for it. */
  showPin?: boolean;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(note.title);
  const [editingTitle, setEditingTitle] = useState(false);
  const [pinned, setPinned] = useState(note.pinned);
  const titleBeforeEdit = useRef(note.title);
  const [raw, setRaw] = useState(false);
  const [saved, setSaved] = useState(true);
  const [minimal, setMinimal] = useState(false);
  const [barHovered, setBarHovered] = useState(false);
  const { isHighContrast, toggleHighContrast } = useHighContrast();
  const [, startTransition] = useTransition();

  // Switching layouts keeps the caret (or the block you were reading) where
  // it was on screen, as the lectures do (#42).
  const noteRoot = useRef<HTMLDivElement>(null);
  const keepInView = useKeepInView(noteRoot);
  const minimalRef = useRef(minimal);
  minimalRef.current = minimal;
  const toggleMinimal = useCallback(() => {
    keepInView();
    setMinimal((m) => !m);
  }, [keepInView]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === ".") {
        e.preventDefault();
        toggleMinimal();
      }
      // ⌥M (or ⌘⇧M where the browser allows) - lib/editor/shortcuts.ts.
      if (isModeToggle(e)) {
        e.preventDefault();
        setRaw((r) => !r);
      }
      // Escape leaves focus mode, but not from inside a block: there it
      // exits the block first. Listening in the capture phase matters - the
      // editor blurs the block on this same keypress, and by the time a
      // bubbling listener ran it would find nothing focused and leave too.
      if (e.key === "Escape" && document.activeElement?.tagName !== "TEXTAREA" && minimalRef.current) toggleMinimal();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [toggleMinimal]);

  // The title input goes with the header; an unmounted input never fires blur,
  // so commit what was typed rather than leaving it "editing" on the way back.
  useEffect(() => {
    if (minimal && editingTitle) commitTitle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minimal]);

  // The page behind shouldn't scroll while the full-screen layer is up.
  useEffect(() => {
    if (!minimal) return;
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prev;
    };
  }, [minimal]);

  // Clicked just after typing, a download would beat the save to the server
  // and miss the last words, so it waits for the save to land.
  const markdownHref = `/api/project/notes/markdown?id=${note.id}`;
  const pdfHref = `/api/project/notes/pdf?ids=${note.id}&download=1`;
  const [waitingDownload, setWaitingDownload] = useState<string | null>(null);
  useEffect(() => {
    if (!waitingDownload || !saved) return;
    setWaitingDownload(null);
    window.location.assign(waitingDownload);
  }, [waitingDownload, saved]);
  const afterSave = (href: string) => (e: React.MouseEvent) => {
    if (saved) return;
    e.preventDefault();
    setWaitingDownload(href);
  };

  const save = (patch: Parameters<typeof updateNote>[1]) =>
    startTransition(async () => {
      await updateNote(note.id, patch);
      router.refresh();
    });

  const startEditingTitle = () => {
    titleBeforeEdit.current = title;
    setEditingTitle(true);
  };

  /** Blur or Enter commits; Escape has already put the old title back. */
  const commitTitle = () => {
    setEditingTitle(false);
    // updateNote falls back to "Untitled" for an empty title, so show that too.
    const next = title.trim() || "Untitled";
    if (next !== title) setTitle(next);
    if (next !== titleBeforeEdit.current) save({ title: next });
  };

  const status = (
    <span className="flex items-center gap-1.5 text-[11px] text-n-400">
      <span aria-hidden className={clsx("h-1.5 w-1.5 rounded-full", saved ? "bg-ok" : "bg-warn")} />
      {saved ? "Saved" : "Saving…"}
    </span>
  );

  /* Controls come in bordered groups like the mode toggle: how you see the
     note (focus, contrast), what you can take away (PDF, MD), and delete on
     its own. */
  const group = "flex h-8 shrink-0 items-center gap-0.5 rounded-md border border-n-200 bg-n-0 p-0.5";
  const segment = "flex h-full items-center justify-center rounded-[5px] text-[11px] font-semibold transition-colors duration-[120ms]";
  const idle = "text-n-500 hover:bg-n-50 hover:text-n-800";
  const on = "bg-rust-500 text-white";

  /* Live/Markdown is a choice of one, not an on/off switch, so the chosen
     side is a quiet raised tab rather than the rust fill the toggles use -
     the header then has one strong colour, for what's switched on. */
  const modeToggle = (
    <div className={group} role="group" aria-label="Editing mode">
      {([["Live", false], ["Markdown", true]] as const).map(([label, mode]) => (
        <button
          key={label}
          type="button"
          onClick={() => setRaw(mode)}
          aria-pressed={raw === mode}
          title={`${label} (${MODE_SHORTCUT})`}
          className={clsx(
            segment,
            "px-2",
            raw === mode ? "bg-n-100 text-n-900 shadow-[0_1px_0_var(--color-n-200)]" : idle,
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );

  const viewGroup = (
    <div className={group} role="group" aria-label="View">
      <button
        type="button"
        onClick={toggleMinimal}
        aria-pressed={minimal}
        aria-label={minimal ? "Leave focus mode" : "Focus mode"}
        title={`${minimal ? "Leave focus mode" : "Focus mode"} (⌘.)`}
        className={clsx(segment, "w-7", minimal ? on : idle)}
      >
        {/* A lotus: three petals over a line of water. The same in focus
            mode - the rust fill says it's on. */}
        <svg width="15" height="15" viewBox="0 0 14 14" fill="none" aria-hidden>
          <path d="M7 1.8c1.9 1.8 1.9 5.6 0 8.2-1.9-2.6-1.9-6.4 0-8.2Z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
          <path d="M7 10c-2.8 0-5.1-1.9-5.6-4.8 2.5 0 4.6 1.7 5.6 4.8Zm0 0c2.8 0 5.1-1.9 5.6-4.8-2.5 0-4.6 1.7-5.6 4.8Z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
          <path d="M2.8 12.2h8.4" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
        </svg>
      </button>
      <button
        type="button"
        onClick={toggleHighContrast}
        aria-pressed={isHighContrast}
        aria-label="High contrast"
        title={`High contrast (${HIGH_CONTRAST_SHORTCUT})`}
        className={clsx(segment, "w-7", isHighContrast ? on : idle)}
      >
        {/* A circle, half filled - as in the lectures. */}
        <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden>
          <circle cx="7" cy="7" r="5.1" stroke="currentColor" strokeWidth="1.3" />
          <path d="M7 1.9a5.1 5.1 0 0 1 0 10.2V1.9Z" fill="currentColor" />
        </svg>
      </button>
    </div>
  );

  // Both download straight to a file - the PDF no longer opens in a tab.
  const downloadGroup = (
    <div className={group} role="group" aria-label="Download">
      <span className="flex w-6 justify-center text-n-400" title="Download">
        {/* An arrow into a tray. */}
        <svg width="12" height="12" viewBox="0 0 14 14" fill="none" aria-hidden>
          <path d="M7 1.8v7M4.2 6.2 7 9l2.8-2.8M2 10.2v2h10v-2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <a href={pdfHref} download onClick={afterSave(pdfHref)} title="Download this note as a PDF" className={clsx(segment, "px-2", idle)}>
        PDF
      </a>
      <a href={markdownHref} download onClick={afterSave(markdownHref)} title="Download this note as markdown" className={clsx(segment, "px-2", idle)}>
        MD
      </a>
    </div>
  );

  const deleteButton = (
    <button
      type="button"
      onClick={() => {
        if (!confirm(`Delete "${title}"?`)) return;
        startTransition(async () => {
          await deleteNote(note.id);
          router.push(backHref as Route);
        });
      }}
      aria-label="Delete this note"
      title="Delete this note"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-transparent bg-danger-soft text-danger transition-colors duration-[120ms] hover:border-danger/40 hover:text-danger-ink"
    >
      {/* A bin: lid with a handle, and a tapered can with two ribs. */}
      <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden>
        <path d="M2 3.6h10M5.4 3.6V2.2h3.2v1.4M3.3 3.6l.6 8.2h6.2l.6-8.2M5.9 6v3.6M8.1 6v3.6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );

  return (
    // One tree for both layouts - only classes change - so the editor is never
    // remounted (and what was typed since the page loaded never lost).
    // m-0: the parent's space-y margin would shrink a fixed layer (#37).
    <div ref={noteRoot} className={clsx(minimal ? "animate-fade-in fixed inset-0 z-[60] m-0 overflow-y-auto bg-n-0" : "space-y-4", minimal && isHighContrast && "editor-high-contrast")}>
      {minimal && (
        // Ultra-minimal: the bar is a 12px strip until the pointer nears it.
        <div
          onMouseEnter={() => setBarHovered(true)}
          onMouseLeave={() => setBarHovered(false)}
          className="sticky top-0 z-20 h-3"
        >
          <div
            className={clsx(
              "flex items-center gap-3 border-b border-n-100 bg-n-0/95 px-5 py-2.5 backdrop-blur transition-all duration-[180ms]",
              barHovered ? "pointer-events-auto opacity-100" : "pointer-events-none -translate-y-2 opacity-0",
            )}
          >
            <p className="min-w-0 flex-1 truncate text-[13px] font-semibold text-n-800">{title}</p>
            <div className="flex shrink-0 items-center gap-1.5">
              {status}
              {modeToggle}
              {viewGroup}
              {downloadGroup}
            </div>
          </div>
        </div>
      )}
      {!minimal && <div className="flex flex-wrap items-center gap-2">
        {editingTitle ? (
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                setTitle(titleBeforeEdit.current);
                setEditingTitle(false);
              }
            }}
            placeholder="Untitled"
            aria-label="Note title"
            className="font-display -ml-2 mr-2 h-9 min-w-0 flex-1 rounded-md border border-n-200 bg-n-0 px-[7px] text-[26px] font-semibold tracking-tight text-n-900 outline-none focus:border-rust-400"
          />
        ) : (
          // The title is its own edit button: click it (or Enter on it) and it
          // becomes the input, in the same place and size so nothing jumps.
          // Pulled left so the text lines up with the page; not right, so the
          // box stops short of the save status (#26).
          // No hover band: with the pointer still over a just-saved title it
          // read as a text box left open (#18). The box is the editing state
          // only; the text cursor says it's clickable.
          <h1
            tabIndex={0}
            onClick={startEditingTitle}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                startEditingTitle();
              }
            }}
            title="Click to rename"
            className="font-display -ml-2 mr-2 min-w-0 flex-1 cursor-text truncate rounded-md border border-transparent px-[7px] text-[26px] leading-[34px] font-semibold tracking-tight text-n-900 outline-none focus-visible:border-rust-400"
          >
            {title}
          </h1>
        )}
        {showPin && <button
          onClick={() => {
            setPinned((p) => !p);
            save({ pinned: !pinned });
          }}
          aria-pressed={pinned}
          title="Pin to the top of Nexus"
          className={clsx(
            "h-8 shrink-0 rounded-md border px-2.5 text-[11.5px] font-semibold transition-colors duration-[120ms]",
            pinned ? "border-transparent bg-rust-500 text-white" : "border-n-200 bg-n-0 text-n-600 hover:bg-n-50",
          )}
        >
          {pinned ? "Pinned" : "Pin"}
        </button>}
        {status}
        {modeToggle}
        {viewGroup}
        {downloadGroup}
        {deleteButton}
      </div>}

      {!minimal && (
        <TagPicker
          selected={note.tags}
          all={allTags}
          onChange={(tags) =>
            startTransition(async () => {
              await setNoteTags(note.id, tags);
              router.refresh();
            })
          }
        />
      )}

      <div className={clsx(minimal ? "mx-auto w-full max-w-[760px] px-5 py-8" : "card px-3 py-3 sm:px-5", isHighContrast && "editor-high-contrast")}>
        <LiveEditor
          initial={note.body}
          initialHtml={initialHtml}
          minimal={minimal}
          highContrast={isHighContrast}
          onSave={(body, expectedBody) => updateNote(note.id, { body, expectedBody })}
          latest={() => readNoteBody(note.id)}
          onSavedChange={setSaved}
          raw={raw}
          onRawChange={setRaw}
          placeholder="Write here. [ inserts blocks, @ mentions a paper, tag, task, note or meeting."
        />
      </div>
    </div>
  );
}
