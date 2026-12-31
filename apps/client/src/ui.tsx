import { useCallback, useEffect, useState, type ReactNode } from "react";
import { progressLevel, type ProgressLevel } from "@biblez/core";
import type { T } from "./i18n";

type IconName = "back" | "close" | "undo" | "plus" | "check" | "sun" | "book" | "chart" | "sliders" | "bulb" | "download" | "info" | "about" | "lock" | "chevron" | "arrowUp";

const PATHS: Record<IconName, ReactNode> = {
  back: <path d="M15 18l-6-6 6-6" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  undo: (<><path d="M9 14L4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></>),
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  sun: (<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>),
  book: (<><path d="M4 5.5c2.7-1.2 5.3-1.2 8 1 2.7-2.2 5.3-2.2 8-1v13c-2.7-1.2-5.3-1.2-8 1-2.7-2.2-5.3-2.2-8-1z" /><path d="M12 6.5v13" /></>),
  chart: <path d="M4 20V11M10 20V4M16 20v-7M21 20H3" />,
  sliders: (<><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></>),
  bulb: (<><path d="M9 18h6M10 22h4" /><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z" /></>),
  download: (<><path d="M12 3v12" /><path d="M7 10l5 5 5-5" /><path d="M5 21h14" /></>),
  info: (<><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16.5v.5" /></>),
  about: (<><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.5v.5" /></>),
  lock: (<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>),
  chevron: <path d="M9 6l6 6-6 6" />,
  arrowUp: <path d="M12 19V5M6 11l6-6 6 6" />,
};

export function Icon({ name, size = 22, label }: { name: IconName; size?: number; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} style={{ flexShrink: 0 }}>
      {PATHS[name]}
    </svg>
  );
}

export function Logo() {
  return (
    <div className="row logo" style={{ gap: 10 }}>
      <svg width="32" height="32" viewBox="0 0 100 100" aria-hidden="true">
        <rect width="100" height="100" rx="22" fill="var(--accent)" />
        <g transform="translate(50 51) scale(1.5) translate(-50 -53.81)">
          <path d="M50 36 C44 27 24 26 22 43 C21 57 36 67 50 78 C64 67 79 57 78 43 C76 26 56 27 50 36 Z" fill="var(--on-accent)" />
          <path d="M50 68 V47" stroke="var(--accent)" strokeWidth="4" strokeLinecap="round" />
          <path d="M50 59 C43 59.5 37 55 36 47 C44 47 49.5 51 50 59 Z" fill="var(--accent)" />
          <path d="M50 53 C50.5 44.5 56.5 39 65 38 C65 46.5 58.5 52 50 53 Z" fill="var(--accent)" />
          <path d="M36 68 Q43 64.5 50 68 Q57 64.5 64 68 L64 71.5 Q57 68 50 71.5 Q43 68 36 71.5 Z" fill="var(--accent)" />
        </g>
      </svg>
      <span className="logo-text" style={{ fontSize: 20, fontWeight: 700 }}>BibleZ</span>
    </div>
  );
}

export function StageDots({ stage }: { stage: number }) {
  return (
    <span className="dots" aria-hidden="true">
      {[1, 2, 3].map((n) => (
        <span key={n} className={n <= stage ? "on" : ""} />
      ))}
    </span>
  );
}

/** One bar per verse, coloured by progress (0..1). */
export function VerseBars({ values }: { values: number[] }) {
  const color = (v: number) => (v >= 0.99 ? "var(--accent)" : v >= 0.66 ? "var(--accent-mid)" : v > 0.05 ? "var(--accent-faint)" : "var(--line)");
  return (
    <div className="bars" style={{ gridTemplateColumns: `repeat(${Math.max(1, values.length)}, minmax(0, 1fr))` }} aria-hidden="true">
      {values.map((v, i) => (
        <span key={i} style={{ background: color(v) }} />
      ))}
    </div>
  );
}

/** − n + control (44px touch targets via .stepper). */
export function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button aria-label="−" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min}>−</button>
      <span aria-live="polite">{value}</span>
      <button aria-label="+" onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max}>+</button>
    </span>
  );
}

export function Switch({ on }: { on: boolean }) {
  return <span className={`switch${on ? " on" : ""}`} aria-hidden="true" />;
}

export function Toast({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onDone, 3500);
    return () => clearTimeout(t);
  }, [message, onDone]);
  if (!message) return null;
  return (
    <div className="toast" role="status">
      {message}
    </div>
  );
}

export function useToast(): [string | null, (m: string) => void, () => void] {
  const [msg, setMsg] = useState<string | null>(null);
  // stable, or every re-render would restart the toast's timer and keep it on screen
  const hide = useCallback(() => setMsg(null), []);
  return [msg, setMsg, hide];
}

/** Reviews per day → colour level 1–4 (0 = no reviews). */
export function level(reviews: number): number {
  if (reviews === 0) return 0;
  if (reviews < 10) return 1;
  if (reviews < 25) return 2;
  if (reviews < 50) return 3;
  return 4;
}

export function duration(ms: number, t: T): string {
  const minutes = Math.round(ms / 60_000);
  const h = Math.floor(minutes / 60);
  return h > 0 ? t("hoursMinutes", { h, m: minutes % 60 }) : t("minutesOnly", { m: minutes });
}

export const LEVEL_COLOR: Record<ProgressLevel, string> = { safe: "var(--accent)", almost: "var(--accent-mid)", learning: "var(--accent-faint)", fresh: "var(--line)" };
export const PROGRESS_LEVELS: ProgressLevel[] = ["safe", "almost", "learning", "fresh"];

/** One bar for many collections: the share of each progress level (same colors as VerseBars). */
export function ShareBar({ values }: { values: number[] }) {
  const levels = values.map(progressLevel);
  return (
    <div className="share-bar" aria-hidden="true">
      {PROGRESS_LEVELS.map((l) => {
        const n = levels.filter((x) => x === l).length;
        return n ? <span key={l} style={{ background: LEVEL_COLOR[l], flexGrow: n }} /> : null;
      })}
    </div>
  );
}
