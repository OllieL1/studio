"use client";

/** Pieces the weekly schedule and the project plan share. */

/** "Removed Diff parser · Undo", floating above the timer bar. */
export function PlanUndoToast({ verb, label, mod, onUndo }: { verb: string; label: string; mod: string; onUndo: () => void }) {
  return (
    <div role="status" className="animate-fade-up fixed bottom-24 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-n-200 bg-n-900 py-1.5 pl-4 pr-1.5 text-[12.5px] text-n-0 shadow-[var(--shadow-modal)]">
      <span className="max-w-[260px] truncate">
        {verb} <span className="font-semibold">{label}</span>
      </span>
      <button onClick={onUndo} className="rounded-full bg-n-0/15 px-3 py-1 text-[12px] font-semibold hover:bg-n-0/25">
        Undo <span className="font-num opacity-60">{mod}Z</span>
      </button>
    </div>
  );
}

export function CrossIcon() {
  return <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;
}
