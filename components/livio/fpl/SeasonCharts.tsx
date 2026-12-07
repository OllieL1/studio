"use client";

import { useRef, useState } from "react";
import { clsx } from "@/lib/clsx";
import { fmtRank } from "@/lib/livio/fpl";

export type PointsWeek = { gw: number; points: number; average: number | null; chip: string | null; hit: number };

const CHIP_SHORT: Record<string, string> = { wildcard: "WC", freehit: "FH", bboost: "BB", "3xc": "TC" };

/**
 * Points each gameweek against the average manager: your score as a bar, the
 * average as a tick across it - one scale, so one axis. Chip weeks are named
 * under their bar.
 */
export function PointsChart({ weeks, height = 170 }: { weeks: PointsWeek[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(10, ...weeks.map((w) => Math.max(w.points, w.average ?? 0))) * 1.08;
  const y = (v: number) => (v / max) * height;
  const step = max > 100 ? 50 : 25;
  const ticks = Array.from({ length: Math.floor(max / step) }, (_, i) => (i + 1) * step);
  const h = hover != null ? weeks[hover] : null;

  return (
    <div className="relative">
      <Legend items={[{ swatch: <span className="h-2.5 w-2.5 rounded-[2px] bg-rust-400" />, label: "Your points" }, { swatch: <span className="h-[2px] w-3 bg-n-700" />, label: "Average" }]} />
      <div className="relative mt-3" style={{ height }}>
        {ticks.map((t) => (
          <div key={t} className="absolute inset-x-0 border-t border-n-100" style={{ bottom: y(t) }}>
            <span className="font-num absolute -top-2 right-0 bg-n-0 pl-1 text-[10px] text-n-400">{t}</span>
          </div>
        ))}
        <div className="absolute inset-0 right-6 flex items-end gap-[2px]">
          {weeks.map((w, i) => (
            <button
              key={w.gw}
              type="button"
              className="relative h-full flex-1 outline-none"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              aria-label={`GW${w.gw}: ${w.points} points, average ${w.average ?? "-"}`}
            >
              <span
                className="absolute bottom-0 left-1/2 w-full max-w-[40px] -translate-x-1/2 rounded-t-[4px] transition-colors duration-[120ms]"
                style={{
                  height: Math.max(2, y(w.points)),
                  background: hover === i ? "var(--color-rust-600)" : w.average != null && w.points >= w.average ? "var(--color-rust-500)" : "var(--color-rust-300)",
                }}
              />
              {w.average != null && (
                <span
                  className="absolute left-1/2 h-[2px] w-[calc(100%+2px)] max-w-[46px] -translate-x-1/2 bg-n-700"
                  style={{ bottom: y(w.average) - 1, boxShadow: "0 0 0 1px var(--color-n-0)" }}
                />
              )}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-1.5 mr-6 flex gap-[2px]">
        {weeks.map((w, i) => (
          <span key={w.gw} className={clsx("flex-1 text-center font-num text-[10px] leading-3", hover === i ? "font-semibold text-n-700" : "text-n-400")}>
            {w.gw}
            {w.chip && <span className="block font-sans text-[9px] font-bold text-rust-600">{CHIP_SHORT[w.chip] ?? w.chip}</span>}
          </span>
        ))}
      </div>
      {h && (
        <Tooltip>
          <span className="font-semibold text-n-800">GW{h.gw}</span>
          <span className="font-num ml-2 text-n-700">{h.points} pts</span>
          {h.average != null && <span className="font-num ml-2 text-n-400">avg {h.average}</span>}
          {h.hit > 0 && <span className="font-num ml-2 text-danger-ink">−{h.hit} hit</span>}
          {h.chip && <span className="ml-2 text-rust-600">{CHIP_SHORT[h.chip] ?? h.chip}</span>}
        </Tooltip>
      )}
    </div>
  );
}

/**
 * Overall rank over the season. Lower is better, so the axis runs upside
 * down - climbing the table climbs the chart - and on a log scale, since
 * 2m → 1m is the same achievement as 200k → 100k.
 */
export function RankChart({ points, height = 170 }: { points: { gw: number; rank: number | null }[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const real = points.filter((p): p is { gw: number; rank: number } => p.rank != null && p.rank > 0);
  if (real.length < 2) {
    return <div className="flex items-center justify-center rounded-md border border-dashed border-n-200 text-[12.5px] text-n-400" style={{ height }}>Not enough weeks yet</div>;
  }

  const logs = real.map((p) => Math.log10(p.rank));
  const lo = Math.floor(Math.min(...logs) * 4) / 4;
  const hi = Math.ceil(Math.max(...logs) * 4) / 4;
  const W = 1000;
  const pad = 8;
  const x = (i: number) => (i / (points.length - 1)) * W;
  // Best rank (smallest log) at the top.
  const y = (rank: number) => pad + ((Math.log10(rank) - lo) / (hi - lo || 1)) * (height - pad * 2);
  const d = points
    .map((p, i) => (p.rank ? `${x(i).toFixed(1)} ${y(p.rank).toFixed(1)}` : null))
    .filter(Boolean)
    .map((s, i) => `${i === 0 ? "M" : "L"} ${s}`)
    .join(" ");
  // Gridlines at round ranks inside the range.
  const grid = [1e3, 2e3, 5e3, 1e4, 2e4, 5e4, 1e5, 2e5, 5e5, 1e6, 2e6, 5e6, 1e7].filter((r) => Math.log10(r) > lo && Math.log10(r) < hi);

  const onMove = (e: React.MouseEvent) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    setHover(Math.max(0, Math.min(points.length - 1, Math.round(((e.clientX - rect.left) / rect.width) * (points.length - 1)))));
  };
  const h = hover != null ? points[hover] : null;
  const best = real.reduce((a, b) => (b.rank < a.rank ? b : a));

  return (
    <div className="relative">
      <div className="relative pr-11">
      <div ref={ref} className="relative" style={{ height }} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        <svg width="100%" height={height} viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" role="img" aria-label="Overall rank by gameweek">
          {grid.map((r) => (
            <line key={r} x1={0} x2={W} y1={y(r)} y2={y(r)} stroke="var(--color-n-100)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          ))}
          <path d={d} fill="none" stroke="var(--color-rust-500)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {h?.rank && <line x1={x(hover!)} x2={x(hover!)} y1={0} y2={height} stroke="var(--color-n-300)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        </svg>
        {grid.map((r) => (
          <span key={r} className="font-num pointer-events-none absolute -right-11 -translate-y-1/2 pl-1.5 text-[10px] text-n-400" style={{ top: y(r) }}>
            {r >= 1e6 ? `${r / 1e6}m` : `${r / 1e3}k`}
          </span>
        ))}
        {points.map((p, i) =>
          p.rank ? (
            <span
              key={p.gw}
              aria-hidden
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{
                left: `${(x(i) / W) * 100}%`,
                top: y(p.rank),
                width: hover === i ? 10 : 8,
                height: hover === i ? 10 : 8,
                background: "var(--color-rust-500)",
                boxShadow: "0 0 0 2px var(--color-n-0)",
              }}
            />
          ) : null,
        )}
      </div>
      </div>
      <div className="mt-1.5 mr-11 flex items-center justify-between text-[10.5px] text-n-400">
        <span>GW{points[0].gw}</span>
        <span className="font-num">
          {h?.rank ? <span className="font-medium text-n-700">GW{h.gw} · {h.rank.toLocaleString("en-GB")}</span> : <>Best {fmtRank(best.rank)} in GW{best.gw}</>}
        </span>
        <span>GW{points[points.length - 1].gw}</span>
      </div>
    </div>
  );
}

function Legend({ items }: { items: { swatch: React.ReactNode; label: string }[] }) {
  return (
    <div className="flex items-center gap-4 text-[11.5px] text-n-500">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          {it.swatch}
          {it.label}
        </span>
      ))}
    </div>
  );
}

function Tooltip({ children }: { children: React.ReactNode }) {
  return (
    <div className="animate-fade-in pointer-events-none absolute -top-1 left-1/2 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md border border-n-200 bg-n-0 px-2.5 py-1.5 text-[11.5px] shadow-[var(--shadow-pop)]">
      {children}
    </div>
  );
}
