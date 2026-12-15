"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isModeToggle } from "@/lib/editor/shortcuts";
import { LiveEditor } from "./LiveEditor";
import { useKeepInView } from "./useKeepInView";
import { DownloadGroup, ModeToggle, SaveStatus, TOOL_GROUP, ToolIcon, ViewGroup } from "./EditorToolbar";
import { useHighContrast } from "./useHighContrast";
import { Attachments, useUploader, type AttachedFile } from "./Attachments";
import { LectureChecklist } from "../LectureChecklist";
import { NotebookLocation } from "../NotebookLocation";
import { clsx } from "@/lib/clsx";

/**
 * The lecture workspace: properties on top, the note below, time in a drawer.
 *
 * Minimal mode restyles the editor's own container instead of rendering the
 * editor somewhere else in the tree: React would remount it, and everything
 * typed since the page loaded would vanish from the screen.
 */
export function LectureWorkspace({
  taskId,
  title,
  meta,
  initial,
  initialHtml,
  items,
  notebook,
  notebookPages,
  files,
  time,
}: {
  taskId: string;
  title: string;
  /** Course, date - shown in the minimal-mode bar. */
  meta: string;
  initial: string;
  initialHtml: string[];
  items: { id: string; label: string; done: boolean; isRevision: boolean }[];
  notebook: string | null;
  notebookPages: string | null;
  files: AttachedFile[];
  /** Server-rendered time panel. */
  time: React.ReactNode;
}) {
  const [minimal, setMinimal] = useState(false);
  const [showTime, setShowTime] = useState(false);
  const [openProps, setOpenProps] = useState(false);
  // Live is the default and stays the default; raw markdown is the detour.
  const [raw, setRaw] = useState(false);
  const [saved, setSaved] = useState(true);
  /** The attached PDF shown beside the note, and how wide the note is. */
  const [slides, setSlides] = useState<string | null>(null);
  const [split, setSplit] = useState(52);
  const [barHovered, setBarHovered] = useState(false);
  const { isHighContrast, toggleHighContrast } = useHighContrast();
  const surface = useRef<HTMLDivElement>(null);

  // A PDF dropped anywhere on the note attaches as the slides: the whole card,
  // or the whole screen in focus mode. `depth` counts enter/leave pairs, since
  // moving over a child fires leave on the parent.
  const { upload, busy, error } = useUploader(taskId);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
  const dropProps = {
    onDragEnter: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current++;
      setDragging(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      const pdfs = Array.from(e.dataTransfer.files).filter(
        (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"),
      );
      void upload(pdfs);
    },
  };

  const done = items.filter((i) => i.done).length;

  // Switching layouts keeps the caret (or the block you were reading) where
  // it was on screen; the focus layer used to open scrolled to the top (#42).
  const noteRoot = useRef<HTMLDivElement>(null);
  const keepInView = useKeepInView(noteRoot);
  const minimalRef = useRef(minimal);
  minimalRef.current = minimal;
  const toggleMinimal = useCallback(() => {
    keepInView();
    setMinimal((m) => !m);
  }, [keepInView]);
  const leaveMinimal = useCallback(() => {
    if (!minimalRef.current) return;
    keepInView();
    setMinimal(false);
  }, [keepInView]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      // Caps Lock reports an upper-case key; shortcuts shouldn't care.
      if (mod && e.key === ".") {
        e.preventDefault();
        toggleMinimal();
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        setShowTime((s) => !s);
      }
      // ⌥M (or ⌘⇧M where the browser allows) - lib/editor/shortcuts.ts.
      if (isModeToggle(e)) {
        e.preventDefault();
        setRaw((r) => !r);
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "s" && files.length > 0) {
        e.preventDefault();
        setSlides((id) => (id ? null : files[0].id));
      }
      // Escape leaves minimal mode, but only when nothing else is open and the
      // caret isn't in a block (there, Escape exits the block first).
      if (e.key === "Escape" && document.activeElement?.tagName !== "TEXTAREA") {
        setShowTime(false);
        leaveMinimal();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleMinimal, leaveMinimal, files]);

  // The page behind shouldn't scroll while the full-screen layer is up.
  useEffect(() => {
    if (!minimal) return;
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prev;
    };
  }, [minimal]);

  const dragSplit = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const host = e.currentTarget.parentElement;
    if (!host) return;
    const move = (ev: PointerEvent) => {
      const { left, width } = host.getBoundingClientRect();
      setSplit(Math.min(75, Math.max(25, ((ev.clientX - left) / width) * 100)));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const editor = (
    <LiveEditor
      taskId={taskId}
      initial={initial}
      initialHtml={initialHtml}
      minimal={minimal}
      highContrast={isHighContrast}
      raw={raw}
      onRawChange={setRaw}
      onSavedChange={setSaved}
      placeholder="Start typing. Press [ for headings, lists, tables, equations and code."
    />
  );

  // The same toolbar as project and task notes (components/editor/EditorToolbar.tsx),
  // with the lecture's own pair - slides beside the note, time on it - as one more group.
  const toolbar = (
    <div className="flex items-center gap-1.5">
      <SaveStatus saved={saved} />
      <ModeToggle raw={raw} onChange={setRaw} />
      <div className={TOOL_GROUP} role="group" aria-label="Lecture">
        {files.length > 0 && (
          <ToolIcon
            on={!!slides}
            onClick={() => setSlides((id) => (id ? null : files[0].id))}
            label="Show the lecture PDF beside the note"
            title="Lecture PDF beside the note (⌘⇧S)"
          >
            {/* Two panes, split down the middle. */}
            <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden>
              <rect x="1.4" y="2.6" width="11.2" height="8.8" rx="1.4" stroke="currentColor" strokeWidth="1.3" />
              <path d="M7 2.6v8.8" stroke="currentColor" strokeWidth="1.3" />
            </svg>
          </ToolIcon>
        )}
        <ToolIcon onClick={() => setShowTime(true)} label="Time on this lecture" title="Time on this lecture (⌘⇧T)">
          {/* A clock reading ten past ten, so both hands are visible. */}
          <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden>
            <circle cx="7" cy="7" r="5.1" stroke="currentColor" strokeWidth="1.3" />
            <path d="M7 4.2V7l2.1 1.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </ToolIcon>
      </div>
      {slides && files.length > 1 && (
        <select
          value={slides}
          onChange={(e) => setSlides(e.target.value)}
          aria-label="Which PDF"
          className="h-8 max-w-[130px] rounded-md border border-n-200 bg-n-0 px-1.5 text-[11px] font-semibold text-n-600 outline-none"
        >
          {files.map((f) => (
            <option key={f.id} value={f.id}>{f.filename}</option>
          ))}
        </select>
      )}
      <ViewGroup focus={minimal} onFocus={toggleMinimal} highContrast={isHighContrast} onHighContrast={toggleHighContrast} />
      <DownloadGroup
        pdfHref={`/api/lectures/pdf?id=${taskId}&download=1`}
        mdHref={`/api/lectures/markdown?id=${taskId}`}
        saved={saved}
      />
    </div>
  );

  return (
    <>
      {/* ── Properties ───────────────────────────────────────────────────── */}
      {!minimal && (
        <div className="card overflow-hidden">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
            <button
              onClick={() => setOpenProps((o) => !o)}
              aria-expanded={openProps}
              className="flex items-center gap-2 text-[11.5px] font-semibold text-n-500 transition-colors duration-[120ms] hover:text-n-800"
            >
              <svg
                width="9" height="9" viewBox="0 0 10 10" fill="none" aria-hidden
                className={clsx("transition-transform duration-[180ms]", openProps && "rotate-90")}
              >
                <path d="M3.5 2 6.5 5l-3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Properties
            </button>

            <Chip label="Completion" value={`${done}/${items.length}`} tone={done === items.length && items.length > 0 ? "ok" : "plain"} />
            <Chip label="Handwritten" value={notebook ? `${notebook}${notebookPages ? ` pp. ${notebookPages}` : ""}` : "Not recorded"} tone={notebook ? "ok" : "plain"} />
            <Chip label="Slides" value={files.length === 0 ? "None" : `${files.length} PDF${files.length === 1 ? "" : "s"}`} tone={files.length ? "ok" : "plain"} />

            <div className="ml-auto">{toolbar}</div>
          </div>

          {openProps && (
            <div className="animate-fade-in grid gap-4 border-t border-n-100 px-3 py-3 sm:grid-cols-3">
              <Field label="Completion">
                <LectureChecklist items={items} />
              </Field>
              <Field label="Handwritten notes">
                <NotebookLocation taskId={taskId} notebook={notebook} pages={notebookPages} compact />
              </Field>
              <Field label="Lecture PDF">
                <Attachments taskId={taskId} files={files} />
              </Field>
            </div>
          )}
        </div>
      )}

      {/* ── The note ─────────────────────────────────────────────────────────
          One editor instance, moved between layouts by class rather than by
          branch: rendering it in two places would remount it and throw away
          everything typed since the page loaded. */}
      <div
        ref={noteRoot}
        {...dropProps}
        className={clsx(
          minimal
            // m-0: the parent's space-y margin would shrink a fixed layer (#37).
            ? "animate-fade-in fixed inset-0 z-[60] m-0 overflow-y-auto bg-n-0"
            : "card relative px-3 py-3 sm:px-5",
          isHighContrast && "editor-high-contrast",
        )}
      >
        {dragging && (
          // Fixed in focus mode (the container scrolls); filling the card otherwise.
          <div
            className={clsx(
              "pointer-events-none z-30 flex items-center justify-center border-2 border-dashed border-rust-300 bg-rust-50/85 text-[13px] font-semibold text-rust-700",
              minimal ? "fixed inset-0" : "absolute inset-0 rounded-[inherit]",
            )}
          >
            Drop the PDF to attach it as the slides
          </div>
        )}
        {(busy || error) && !dragging && (
          <div className="pointer-events-none fixed inset-x-0 top-3 z-[65] flex justify-center">
            <span
              className={clsx(
                "rounded-full border border-n-200 bg-n-0 px-3 py-1 text-[11.5px] font-medium shadow-sm",
                error ? "text-danger" : "text-n-600",
              )}
            >
              {error ?? "Uploading…"}
            </span>
          </div>
        )}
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
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold text-n-800">{title}</p>
              <p className="truncate text-[11px] text-n-400">{meta}</p>
            </div>
            <div className="ml-auto shrink-0">{toolbar}</div>
            </div>
          </div>
        )}
        {slides ? (
          <div className={clsx("flex items-stretch", minimal ? "h-[calc(100vh-46px)]" : "h-[78vh]")}>
            <div className="min-w-0 overflow-y-auto px-1" style={{ width: `${split}%` }}>
              <div className={clsx(minimal && "mx-auto w-full max-w-[760px] px-4 py-6")}>{editor}</div>
            </div>
            <div
              onPointerDown={dragSplit}
              role="separator"
              aria-orientation="vertical"
              className="w-1.5 shrink-0 cursor-col-resize bg-n-100 transition-colors duration-[120ms] hover:bg-rust-300"
            />
            <div className="min-w-0 flex-1 bg-n-50">
              {/* The browser's own PDF viewer: scrolling, zoom and search for free. */}
              <iframe
                key={slides}
                src={`/api/uploads/${slides}#view=FitH`}
                title="Lecture PDF"
                className="h-full w-full border-0"
              />
            </div>
          </div>
        ) : (
          <div ref={surface} className={clsx(minimal && "mx-auto w-full max-w-[760px] px-5 py-8")}>
            {editor}
          </div>
        )}
      </div>

      {/* ── Time drawer ──────────────────────────────────────────────────── */}
      {showTime && (
        <div className="fixed inset-0 z-[70] m-0" role="dialog" aria-modal="true" aria-label="Time on this lecture">
          <div className="animate-fade-in absolute inset-0 bg-[var(--scrim)] backdrop-blur-[1px]" onClick={() => setShowTime(false)} />
          <div className="animate-slide-in absolute inset-y-0 right-0 w-full max-w-[420px] overflow-y-auto border-l border-n-100 bg-n-25 p-4 shadow-[var(--shadow-pop)]">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-[18px] font-semibold text-n-900">Time on this lecture</h2>
              <button
                onClick={() => setShowTime(false)}
                aria-label="Close"
                className="rounded-md p-1.5 text-n-400 transition-colors duration-[120ms] hover:bg-n-100 hover:text-n-700"
              >
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
                  <path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                </svg>
              </button>
            </div>
            {time}
          </div>
        </div>
      )}
    </>
  );
}

function Chip({ label, value, tone }: { label: string; value: string; tone: "ok" | "plain" }) {
  return (
    <span className="flex items-baseline gap-1.5 text-[11.5px]">
      <span className="text-n-400">{label}</span>
      <span className={clsx("font-medium", tone === "ok" ? "text-n-700" : "text-n-500")}>{value}</span>
    </span>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-n-400">{label}</p>
      {children}
    </div>
  );
}
