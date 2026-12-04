import { HIGH_CONTRAST_SHORTCUT } from "@/lib/editor/shortcuts";
import { clsx } from "@/lib/clsx";

/** Purpose: the editors' high contrast switch, beside their PDF export. */
export function HighContrastButton({ isOn, onToggle }: { isOn: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={isOn}
      aria-label="High contrast"
      title={`High contrast (${HIGH_CONTRAST_SHORTCUT})`}
      className={clsx(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors duration-[120ms]",
        isOn ? "border-transparent bg-rust-500 text-white" : "border-n-200 bg-n-0 text-n-600 hover:bg-n-50 hover:text-n-800",
      )}
    >
      {/* A circle, half filled. */}
      <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden>
        <circle cx="7" cy="7" r="5.1" stroke="currentColor" strokeWidth="1.3" />
        <path d="M7 1.9a5.1 5.1 0 0 1 0 10.2V1.9Z" fill="currentColor" />
      </svg>
    </button>
  );
}
