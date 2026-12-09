"use client";

import { useEffect, useState } from "react";
import { HIGH_CONTRAST_SHORTCUT, MODE_SHORTCUT } from "@/lib/editor/shortcuts";
import { clsx } from "@/lib/clsx";

/**
 * Purpose: the note editors' toolbar, in pieces - one set shared by lecture
 * notes and project/task notes, so the two can't drift apart.
 *
 * Controls come in bordered groups: how you edit (Live/Markdown), how you see
 * the note (focus, contrast), what you can take away (PDF, MD). Rust marks
 * only what's switched on; a choice of one (Live/Markdown) shows its pick as
 * a flat soft fill - no edge line, which made the tab look like it sat low.
 */

export const TOOL_GROUP = "flex h-8 shrink-0 items-center gap-0.5 rounded-md border border-n-200 bg-n-0 p-0.5";
// rounded-[7px]: the group's corners (rounded-md, 10px here) less its 1px border and
// 2px inset, so the inner curves run parallel to the outer ones.
const SEGMENT = "flex h-full items-center justify-center rounded-[7px] text-[11px] font-semibold transition-colors duration-[120ms]";
const IDLE = "text-n-500 hover:bg-n-50 hover:text-n-800";
const ON = "bg-rust-500 text-white";

/** An icon button inside a TOOL_GROUP; rust while `on`. */
export function ToolIcon({
  on = false,
  label,
  title,
  onClick,
  children,
}: {
  on?: boolean;
  label: string;
  title?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      aria-label={label}
      title={title ?? label}
      className={clsx(SEGMENT, "w-7", on ? ON : IDLE)}
    >
      {children}
    </button>
  );
}

export function SaveStatus({ saved }: { saved: boolean }) {
  return (
    <span className="flex items-center gap-1.5 text-[11px] text-n-400">
      <span aria-hidden className={clsx("h-1.5 w-1.5 rounded-full", saved ? "bg-ok" : "bg-warn")} />
      {saved ? "Saved" : "Saving…"}
    </span>
  );
}

export function ModeToggle({ raw, onChange }: { raw: boolean; onChange: (raw: boolean) => void }) {
  return (
    <div className={TOOL_GROUP} role="group" aria-label="Editing mode">
      {([["Live", false], ["Markdown", true]] as const).map(([label, mode]) => (
        <button
          key={label}
          type="button"
          onClick={() => onChange(mode)}
          aria-pressed={raw === mode}
          title={`${label} (${MODE_SHORTCUT})`}
          className={clsx(SEGMENT, "px-2", raw === mode ? "bg-n-100 text-n-900" : IDLE)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Focus mode and high contrast. */
export function ViewGroup({
  focus,
  onFocus,
  highContrast,
  onHighContrast,
}: {
  focus: boolean;
  onFocus: () => void;
  highContrast: boolean;
  onHighContrast: () => void;
}) {
  return (
    <div className={TOOL_GROUP} role="group" aria-label="View">
      <ToolIcon on={focus} onClick={onFocus} label={focus ? "Leave focus mode" : "Focus mode"} title={`${focus ? "Leave focus mode" : "Focus mode"} (⌘.)`}>
        {/* A lotus: three petals over a line of water. The same in focus
            mode - the rust fill says it's on. */}
        <svg width="15" height="15" viewBox="0 0 14 14" fill="none" aria-hidden>
          <path d="M7 1.8c1.9 1.8 1.9 5.6 0 8.2-1.9-2.6-1.9-6.4 0-8.2Z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
          <path d="M7 10c-2.8 0-5.1-1.9-5.6-4.8 2.5 0 4.6 1.7 5.6 4.8Zm0 0c2.8 0 5.1-1.9 5.6-4.8-2.5 0-4.6 1.7-5.6 4.8Z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
          <path d="M2.8 12.2h8.4" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
        </svg>
      </ToolIcon>
      <ToolIcon on={highContrast} onClick={onHighContrast} label="High contrast" title={`High contrast (${HIGH_CONTRAST_SHORTCUT})`}>
        {/* A circle, half filled. */}
        <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden>
          <circle cx="7" cy="7" r="5.1" stroke="currentColor" strokeWidth="1.3" />
          <path d="M7 1.9a5.1 5.1 0 0 1 0 10.2V1.9Z" fill="currentColor" />
        </svg>
      </ToolIcon>
    </div>
  );
}

/**
 * PDF and MD, both straight to a file. Clicked just after typing, a download
 * would beat the save to the server and miss the last words, so it waits for
 * the save to land.
 */
export function DownloadGroup({ pdfHref, mdHref, saved }: { pdfHref: string; mdHref: string; saved: boolean }) {
  const [waiting, setWaiting] = useState<string | null>(null);
  useEffect(() => {
    if (!waiting || !saved) return;
    setWaiting(null);
    window.location.assign(waiting);
  }, [waiting, saved]);
  const afterSave = (href: string) => (e: React.MouseEvent) => {
    if (saved) return;
    e.preventDefault();
    setWaiting(href);
  };

  return (
    <div className={TOOL_GROUP} role="group" aria-label="Download">
      <span className="flex w-6 justify-center text-n-400" title="Download">
        {/* An arrow into a tray. */}
        <svg width="12" height="12" viewBox="0 0 14 14" fill="none" aria-hidden>
          <path d="M7 1.8v7M4.2 6.2 7 9l2.8-2.8M2 10.2v2h10v-2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <a href={pdfHref} download onClick={afterSave(pdfHref)} title="Download as a PDF" className={clsx(SEGMENT, "px-2", IDLE)}>
        PDF
      </a>
      <a href={mdHref} download onClick={afterSave(mdHref)} title="Download as markdown" className={clsx(SEGMENT, "px-2", IDLE)}>
        MD
      </a>
    </div>
  );
}

export function DeleteButton({ label, onDelete }: { label: string; onDelete: () => void }) {
  return (
    <button
      type="button"
      onClick={onDelete}
      aria-label={label}
      title={label}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-transparent bg-danger-soft text-danger transition-colors duration-[120ms] hover:border-danger/40 hover:text-danger-ink"
    >
      {/* A bin: lid with a handle, and a tapered can with two ribs. */}
      <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden>
        <path d="M2 3.6h10M5.4 3.6V2.2h3.2v1.4M3.3 3.6l.6 8.2h6.2l.6-8.2M5.9 6v3.6M8.1 6v3.6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
