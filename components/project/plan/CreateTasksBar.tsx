"use client";

/** The foot of the project plan: how many entries are still drafts, and the button that makes them tasks. */
import { clsx } from "@/lib/clsx";

export function CreateTasksBar({ drafts, total, isCreating, message, onCreate }: {
  drafts: number;
  total: number;
  isCreating: boolean;
  message: string | null;
  onCreate: () => void;
}) {
  return (
    <div className="card flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5">
      <div className="min-w-0 flex-1 text-[13px] text-n-600">
        {drafts > 0 ? (
          <><b className="font-semibold text-n-800">{drafts} draft{drafts === 1 ? "" : "s"}</b> <span className="text-n-500">- not {drafts === 1 ? "a project task" : "project tasks"} yet</span></>
        ) : total > 0 ? (
          "Everything here is a project task. Changes save to both."
        ) : (
          "Plan some work above, then turn it into project tasks here."
        )}
        {message && <p className="mt-0.5 text-[12px] font-medium text-ok">{message}</p>}
      </div>
      <button
        onClick={onCreate}
        disabled={isCreating || drafts === 0}
        className={clsx(
          "h-9 shrink-0 rounded-[10px] px-4 text-[13px] font-semibold transition-colors duration-[120ms] disabled:cursor-default",
          drafts > 0 ? "bg-rust-500 text-white hover:bg-rust-600 disabled:opacity-60" : "border border-n-200 bg-n-0 text-n-500",
        )}
      >
        {isCreating ? "Creating…" : drafts > 0 ? `Create ${drafts} task${drafts === 1 ? "" : "s"}` : "Create tasks"}
      </button>
    </div>
  );
}
