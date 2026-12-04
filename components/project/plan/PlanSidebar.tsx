"use client";

/** Beside the project plan: days left, each epic's progress, and the keys. */
import { Key } from "@/components/plan/Composer";
import { ProgressBar } from "@/components/ui";
import { daysBetween, epicColour, MILESTONES, type EpicSummary } from "@/lib/projectPlan";

export function PlanSidebar({ epics, today, mod, onJump }: {
  epics: EpicSummary[];
  today: string;
  mod: string;
  onJump: (epicId: string) => void;
}) {
  return (
    <aside className="hidden xl:block">
      <div className="sticky top-20 space-y-4">
        <div className="card space-y-2.5 p-4">
          {MILESTONES.map((m) => (
            <div key={m.date} className="flex items-baseline justify-between gap-2">
              <span className="text-[12.5px] text-n-600">{m.label}</span>
              <span className="font-num text-[17px] font-semibold text-n-900">{Math.max(0, daysBetween(today, m.date))}<span className="ml-0.5 text-[11px] font-normal text-n-500">d</span></span>
            </div>
          ))}
        </div>

        <div className="card p-4">
          <p className="eyebrow mb-2.5">Epics</p>
          {epics.length === 0 && <p className="text-[12px] leading-[18px] text-n-500">Type <b className="font-semibold text-n-700">epic</b> and a name to make one, then <b className="font-num font-semibold text-n-700">#1</b> to put work in it.</p>}
          <div className="space-y-2.5">
            {epics.map((epic) => (
              <button key={epic.id} onClick={() => onJump(epic.id)} className="block w-full text-left text-[12px] text-n-700 hover:text-rust-700">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate font-medium"><span className="font-num">#{epic.number}</span> {epic.title}</span>
                  <span className="font-num shrink-0 text-n-500">{epic.done}/{epic.total}</span>
                </span>
                <ProgressBar value={epic.total ? (epic.done / epic.total) * 100 : 0} colour={epicColour(epic.number)} height={5} className="mt-1" />
                {epic.late > 0 && <span className="mt-0.5 block text-[11px] font-medium text-danger-ink">{epic.late} late</span>}
              </button>
            ))}
          </div>
        </div>

        <div className="card p-4 text-[12px] text-n-600">
          <p className="eyebrow mb-2.5">Keys</p>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5">
            <dt><Key>↑</Key> <Key>↓</Key></dt><dd>Move</dd>
            <dt><Key>←</Key> <Key>→</Key></dt><dd>Previous / next week</dd>
            <dt><Key>⇧←</Key> <Key>⇧→</Key></dt><dd>A day earlier / later</dd>
            <dt><Key>↵</Key></dt><dd>Add below</dd>
            <dt><Key>⇧↵</Key></dt><dd>Add above</dd>
            <dt><Key>E</Key></dt><dd>Edit</dd>
            <dt><Key>Space</Key></dt><dd>Tick off</dd>
            <dt><Key>⌫</Key></dt><dd>Remove</dd>
            <dt><Key>{mod}Z</Key></dt><dd>Undo</dd>
            <dt><Key>P</Key></dt><dd>Gantt</dd>
            <dt><Key>T</Key></dt><dd>Today</dd>
            <dt><Key>G</Key></dt><dd>Create tasks</dd>
          </dl>
          <p className="mt-3 border-t border-n-100 pt-2.5 text-[11.5px] leading-[17px] text-n-500">
            Type dates as <span className="font-num text-n-700">11/12 - 14/12</span>, or a length like <span className="font-num text-n-700">3d</span>. With neither, it follows the entry above.
          </p>
        </div>
      </div>
    </aside>
  );
}
