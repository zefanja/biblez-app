import { collectionProgress, completedDueDays, dayStart, progressHistory, type ProgressDay } from "@biblez/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useT, type T } from "../i18n";
import { useApp } from "../store";

const WEEKS = 53;

/** Reviews per day → colour level 1–4 (0 = no reviews). */
function level(reviews: number): number {
  if (reviews === 0) return 0;
  if (reviews < 10) return 1;
  if (reviews < 25) return 2;
  if (reviews < 50) return 3;
  return 4;
}

function duration(ms: number, t: T): string {
  const minutes = Math.round(ms / 60_000);
  const h = Math.floor(minutes / 60);
  return h > 0 ? t("hoursMinutes", { h, m: minutes % 60 }) : t("minutesOnly", { m: minutes });
}

type Cell = { day: ProgressDay | null; kind: "level" | "nothing" | "missed" | "outside" | "future"; level: number };

function cellOf(day: ProgressDay | undefined): Cell {
  if (!day) return { day: null, kind: "future", level: 0 };
  if (day.outside) return { day, kind: "outside", level: 0 };
  if (day.reviews > 0) return { day, kind: "level", level: level(day.reviews) };
  return { day, kind: day.due ? "missed" : "nothing", level: 0 };
}

export function Progress() {
  const t = useT();
  const { snapshot, settings, ui } = useApp();
  const locale = ui.lang === "de" ? "de-DE" : "en-US";
  const now = Date.now();

  // the heatmap starts on the Monday 52 weeks before this week's Monday
  const today = dayStart(now, settings.dayStartHour);
  const todayDate = new Date(today);
  const monday = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() - ((todayDate.getDay() + 6) % 7), settings.dayStartHour);
  const from = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (WEEKS - 1), settings.dayStartHour).getTime();

  // `now` is left out on purpose: the history only changes with the data
  const history = useMemo(() => progressHistory(snapshot, now, settings, from), [snapshot, settings, from]);
  const scroller = useRef<HTMLDivElement>(null);
  // the chart is drawn in real pixels of its box, so its text keeps its size on wide screens
  const chartBox = useRef<HTMLElement>(null);
  const [chartWidth, setChartWidth] = useState(320);
  useEffect(() => {
    const el = chartBox.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => entry && setChartWidth(Math.max(240, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [history.firstReviewAt]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth; // newest weeks first in view
  }, [history]);

  const dayFormat = (ts: number) => new Date(ts).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" });
  const monthName = (ts: number, style: "short" | "long" = "short") => new Date(ts).toLocaleDateString(locale, { month: style }).replace(".", "");

  if (history.firstReviewAt === null) {
    return (
      <>
        <h1 style={{ paddingTop: 16 }}>{t("progress")}</h1>
        <div className="card muted">{t("progressEmpty")}</div>
      </>
    );
  }

  // weeks as columns, Monday on top
  const byStart = new Map(history.days.map((d) => [d.start, d]));
  const weeks: { cells: Cell[]; month: string | null }[] = [];
  let lastMonth = -1;
  for (let w = 0; w < WEEKS; w++) {
    const cells: Cell[] = [];
    let firstOfWeek = 0;
    for (let d = 0; d < 7; d++) {
      const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (WEEKS - 1) + w * 7 + d, settings.dayStartHour).getTime();
      if (d === 0) firstOfWeek = start;
      cells.push(start > today ? { day: null, kind: "future", level: 0 } : cellOf(byStart.get(start)));
    }
    const m = new Date(firstOfWeek).getMonth();
    weeks.push({ cells, month: m !== lastMonth && w > 0 ? monthName(firstOfWeek) : null });
    lastMonth = m;
  }

  const cellTitle = (c: Cell): string | undefined => {
    if (!c.day || c.kind === "outside") return undefined;
    const date = dayFormat(c.day.start);
    if (c.kind === "nothing") return t("heatmapCellNothing", { date });
    if (c.kind === "missed") return t("heatmapCellMissed", { date });
    return t("heatmapCell", { date, n: c.day.reviews });
  };

  // numbers
  const safeNow = history.safeByMonth.at(-1)?.safe ?? 0;
  const safeMonthStart = history.safeByMonth.length > 1 ? history.safeByMonth.at(-2)!.safe : 0;
  const safeGain = safeNow - safeMonthStart;
  const dueDays = completedDueDays(history.days, 28);
  const knew = history.reviews ? Math.round((history.good / history.reviews) * 100) : 0;
  const collections = snapshot.collections
    .map((c) => {
      const p = collectionProgress(snapshot, c.id, now, settings);
      const value = p.verses.length ? p.verses.reduce((s, v) => s + v.progress, 0) / p.verses.length : 0;
      return { id: c.id, title: c.title, value };
    })
    .sort((a, b) => b.value - a.value);

  // chart: safe verses at the end of each month (last point: today)
  const points = history.safeByMonth.slice(-12);
  const W = chartWidth;
  const H = chartWidth > 480 ? 200 : 150;
  const top = 14;
  const bottom = H - 24;
  const left = 26;
  const right = W - 12;
  const max = Math.max(4, Math.ceil(Math.max(...points.map((p) => p.safe)) / 4) * 4); // halves stay whole numbers
  const x = (i: number) => (points.length === 1 ? (left + right) / 2 : left + 6 + (i * (right - left - 12)) / (points.length - 1));
  const y = (v: number) => bottom - (v / max) * (bottom - top);
  const labelEvery = Math.ceil(points.length / (W > 480 ? 12 : 6));
  // the number sits above the last point, or below it when the line comes down from above
  // or there is no room above it (the top of the chart)
  const fromAbove = (points.length > 1 && points.at(-2)!.safe > safeNow) || y(safeNow) - 8 < 14;

  return (
    <>
      <div className="stack" style={{ gap: 2, paddingTop: 16 }}>
        <span className="muted">{t("progressSince", { date: new Date(history.firstReviewAt).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }) })}</span>
        <h1>{t("progress")}</h1>
      </div>

      <div className="grid2 stats">
        <div className="card stack" style={{ gap: 2 }}>
          <span className="stat-value accent">{safeNow}</span>
          <span className="small" style={{ fontWeight: 600 }}>{t("safe")}</span>
          <span className="tiny muted">{safeGain > 0 ? t("statSafePlus", { n: safeGain, month: monthName(now, "long") }) : t("safeHint")}</span>
        </div>
        <div className="card stack" style={{ gap: 2 }}>
          <span className="stat-value">{dueDays.due ? t("statDueDaysValue", { n: dueDays.complete, m: dueDays.due }) : "–"}</span>
          <span className="small" style={{ fontWeight: 600 }}>{t("statDueDays")}</span>
          <span className="tiny muted">{t("statDueDaysHint")}</span>
        </div>
        <div className="card stack" style={{ gap: 2 }}>
          <span className="stat-value">{history.reviews.toLocaleString(locale)}</span>
          <span className="small" style={{ fontWeight: 600 }}>{t("statReviews")}</span>
          <span className="tiny muted">{t("statReviewsHint", { time: duration(history.durationMs, t) })}</span>
        </div>
        <div className="card stack" style={{ gap: 2 }}>
          <span className="stat-value">{knew} %</span>
          <span className="small" style={{ fontWeight: 600 }}>{t("statKnew")}</span>
          <span className="tiny muted">{t("statKnewHint")}</span>
        </div>
      </div>

      <section className="card stack" style={{ gap: 12 }} aria-labelledby="heatmap-title">
        <div className="stack" style={{ gap: 2 }}>
          <h2 id="heatmap-title">{t("heatmapTitle")}</h2>
          <span className="tiny muted">{t("heatmapHint")}</span>
        </div>
        <div className="heatmap-wrap">
          <div className="heatmap-days" aria-hidden="true">
            {[0, 2, 4, 6].map((d) => (
              <span key={d} style={{ gridRow: d + 2 }}>{new Date(2026, 10, 30 + d).toLocaleDateString(locale, { weekday: "short" }).replace(".", "")}</span>
            ))}
          </div>
          <div className="heatmap-scroll" ref={scroller}>
            <div className="heatmap" role="img" aria-label={t("heatmapLabel", { n: history.days.filter((d) => d.reviews > 0).length })}>
              {weeks.map((week, w) => (
                <div key={w} className="hm-week">
                  <span className="hm-month" aria-hidden="true">{week.month ?? ""}</span>
                  {week.cells.map((c, d) => (
                    <span key={d} className={`hm-cell ${c.kind}${c.kind === "level" ? ` l${c.level}` : ""}`} title={cellTitle(c)} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="hm-legend" aria-hidden="true">
          <span>{t("heatmapLess")}</span>
          <span className="hm-cell missed" />
          {[1, 2, 3, 4].map((l) => <span key={l} className={`hm-cell level l${l}`} />)}
          <span>{t("heatmapMore")}</span>
          <span className="hm-cell nothing" style={{ marginLeft: 12 }} />
          <span>{t("heatmapNothingDue")}</span>
        </div>
      </section>

      <div className="progress-bottom">
      <section className="card stack" style={{ gap: 6 }} aria-labelledby="safe-title" ref={chartBox}>
        <h2 id="safe-title">{t("safeChart")}</h2>
        <svg viewBox={`0 0 ${W} ${H}`} className="safe-chart" role="img"
          aria-label={points.map((p) => `${monthName(p.at, "long")}: ${p.safe}`).join(", ")}>
          {[0, max / 2, max].map((v) => (
            <g key={v}>
              <line x1={left} x2={right} y1={y(v)} y2={y(v)} className={v === 0 ? "axis" : "grid"} />
              <text x={left - 6} y={y(v) + 4} textAnchor="end">{v}</text>
            </g>
          ))}
          {points.length > 1 && <polyline points={points.map((p, i) => `${x(i)},${y(p.safe)}`).join(" ")} className="line" />}
          {points.map((p, i) =>
            i % labelEvery === (points.length - 1) % labelEvery ? (
              <text key={i} x={x(i)} y={H - 6} textAnchor="middle">{i === points.length - 1 ? t("today") : monthName(p.at)}</text>
            ) : null,
          )}
          <circle cx={x(points.length - 1)} cy={y(safeNow)} r={4.5} className="dot" />
          <text x={x(points.length - 1) - 8} y={y(safeNow) + (fromAbove ? 18 : -8)} textAnchor="end" className="value">{safeNow}</text>
        </svg>
      </section>

      <section className="card stack" style={{ gap: 12 }} aria-labelledby="coll-title">
        <h2 id="coll-title">{t("collectionsProgress")}</h2>
        {collections.map((c) => (
          <a key={c.id} href={`#/verse/${c.id}`} className="stack" style={{ gap: 4, textDecoration: "none", color: "inherit" }}>
            <span className="row between small">
              <b>{c.title}</b>
              <span className="muted">{Math.round(c.value * 100)} %</span>
            </span>
            <span className="progress" style={{ flex: "none" }}><div style={{ width: `${Math.round(c.value * 100)}%` }} /></span>
          </a>
        ))}
      </section>
      </div>
    </>
  );
}
