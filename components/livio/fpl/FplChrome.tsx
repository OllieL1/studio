"use client";

import type { Route } from "next";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { refreshFpl, viewFplTeam, viewMyFplTeam } from "@/app/fplActions";
import { clsx } from "@/lib/clsx";

const TABS = [
  { href: "/livio/fpl", label: "Team" },
  { href: "/livio/fpl/season", label: "Season" },
  { href: "/livio/fpl/leagues", label: "Leagues" },
];

/** Team / Season / Leagues, and how fresh the numbers are. */
export function FplTabs({ updated, stale }: { updated: string; stale: boolean }) {
  const pathname = usePathname();
  const active = (href: string) => (href === "/livio/fpl" ? pathname === href : pathname.startsWith(href));
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-n-100">
      <nav className="-mb-px flex items-center gap-1">
        {TABS.map((t) => (
          <Link
            key={t.href}
            href={t.href as Route}
            className={clsx(
              "border-b-2 px-3 py-2 text-[13px] font-semibold transition-colors duration-[120ms]",
              active(t.href) ? "border-rust-500 text-n-900" : "border-transparent text-n-500 hover:text-n-800",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <div className="flex items-center gap-2 pb-1.5 text-[11.5px] text-n-400">
        {stale && (
          <span title="FPL didn't answer, so this is the last copy Livio saved" className="rounded-full bg-warn-soft px-2 py-0.5 font-semibold text-warn-ink">
            Offline copy
          </span>
        )}
        <span>Updated {updated}</span>
        <RefreshButton />
      </div>
    </div>
  );
}

export function RefreshButton({ label = "Refresh" }: { label?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          await refreshFpl();
          router.refresh();
        })
      }
      className="h-7 rounded-md border border-n-200 bg-n-0 px-2.5 text-[12px] font-semibold text-n-600 transition-colors duration-[120ms] hover:border-rust-200 hover:text-rust-700 disabled:opacity-50"
    >
      {pending ? "Refreshing…" : label}
    </button>
  );
}

/**
 * Look at another team by ID or points link. FPL has no search by name, so
 * the ID is the way in - or tap a team in a league table.
 */
export function TeamSearch() {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <form
      className="relative"
      onSubmit={(e) => {
        e.preventDefault();
        if (!value.trim()) return;
        setError(null);
        startTransition(async () => {
          const res = await viewFplTeam(value);
          if (!res.ok) return setError(res.error);
          setValue("");
          router.push("/livio/fpl" as Route);
          router.refresh();
        });
      }}
    >
      <div className="flex items-center gap-1.5">
        <input
          value={value}
          onChange={(e) => { setValue(e.target.value); setError(null); }}
          placeholder="Look up a team ID"
          aria-label="Look up another team by ID or points link"
          inputMode="numeric"
          className="h-8 w-[180px] rounded-md border border-n-200 bg-n-0 px-2.5 text-[12.5px] text-n-800 placeholder:text-n-400 focus:border-rust-300 focus:outline-none"
        />
        <button
          type="submit"
          disabled={pending || !value.trim()}
          className="h-8 rounded-md border border-n-200 bg-n-0 px-3 text-[12px] font-semibold text-n-600 transition-colors duration-[120ms] hover:border-rust-200 hover:text-rust-700 disabled:opacity-50"
        >
          {pending ? "Looking…" : "View"}
        </button>
      </div>
      {error && <p className="animate-fade-in absolute right-0 top-full mt-1 w-[260px] text-right text-[11.5px] font-medium text-danger">{error}</p>}
    </form>
  );
}

/** Shown while looking at someone else's team. */
export function ViewingBanner({ name, hasOwn }: { name: string; hasOwn: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <div className="animate-fade-in flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rust-200 bg-rust-50 px-4 py-2.5 text-[12.5px] text-rust-700">
      <span>
        Looking at <strong className="font-semibold">{name}</strong>. Your own team and plan are unchanged.
      </span>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            await viewMyFplTeam();
            router.refresh();
          })
        }
        className="font-semibold hover:underline disabled:opacity-50"
      >
        {pending ? "Going back…" : hasOwn ? "Back to my team" : "Stop viewing"}
      </button>
    </div>
  );
}

/** A team name in a league table that opens their team in the tab. */
export function ViewTeamLink({ entryId, children, className }: { entryId: number; children: React.ReactNode; className?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      title="View their team"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const res = await viewFplTeam(String(entryId));
          if (res.ok) {
            router.push("/livio/fpl" as Route);
            router.refresh();
          }
        })
      }
      className={clsx("max-w-full truncate text-left hover:underline disabled:opacity-50", className)}
    >
      {children}
    </button>
  );
}

/** Back to your own team, as a plain button (for the error state). */
export function ViewMyTeamButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => startTransition(async () => { await viewMyFplTeam(); router.refresh(); })}
      className="h-7 rounded-md border border-n-200 bg-n-0 px-2.5 text-[12px] font-semibold text-n-600 hover:border-rust-200 hover:text-rust-700 disabled:opacity-50"
    >
      Back to my team
    </button>
  );
}
