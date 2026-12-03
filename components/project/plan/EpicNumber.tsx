import { cssColour } from "@/lib/palette";
import { epicColour } from "@/lib/projectPlan";

/** An epic's #n, in its colour. Hovering gives its name. */
export function EpicNumber({ epic }: { epic: { number: number; title: string } }) {
  return (
    <span
      title={epic.title}
      className="font-num shrink-0 rounded-full px-1.5 text-[11px] font-semibold leading-[18px] text-n-800"
      style={{ background: `color-mix(in oklab, ${cssColour(epicColour(epic.number))} 28%, var(--color-n-0))` }}
    >
      #{epic.number}
    </span>
  );
}
