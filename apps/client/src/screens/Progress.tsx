import { buildQueue, collectionProgress, completedDueDays, dayStart, progressHistory, progressLevel, progressShare, SHORT_GROUP, type ProgressDay, type Settings, type Snapshot } from "@biblez/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useT } from "../i18n";
import { useApp } from "../store";
import { duration, Icon, level, LEVEL_COLOR, PROGRESS_LEVELS, ShareBar } from "../ui";

const LEVEL_LABEL = { safe: "levelSafeAll", almost: "levelAlmost", learning: "levelLearning", fresh: "levelFresh" } as const;

const WEEKS = 53;


type Cell = { day: ProgressDay | null; kind: "level" | "nothing" | "missed" | "outside" | "future"; level: number };

function cellOf(day: ProgressDay | undefined): Cell {
  if (!day) return { day: null, kind: "future", level: 0 };
  if (day.outside) return { day, kind: "outside", level: 0 };
  if (day.reviews > 0) return { day, kind: "level", level: level(day.reviews) };
  return { day, kind: day.due ? "missed" : "nothing", level: 0 };
}

type Week = { cells: Cell[]; month: string | null };

/** Collections in the summary before "show all". */
const COLLECTIONS_SHOWN = 6;

type Row = { id: string; href: string; title: string; value: number };

/**
 * Every collection's progress (0..1), and the rows of the list: short collections share one
 * row (as in the verse list); those still being learned come first, furthest first.
 */
function collectionValues(snapshot: Snapshot, settings: Settings, now: number, groupTitle: string): { values: number[]; rows: Row[] } {
  const queue = buildQueue(snapshot, now, settings);
  const all = snapshot.collections.map((c) => ({ c, value: progressShare(collectionProgress(snapshot, c.id, now, settings, queue)) }));
  const rows: Row[] = all.filter(({ c }) => c.group !== SHORT_GROUP).map(({ c, value }) => ({ id: c.id, href: `#/verse/${c.id}`, title: c.title, value }));
  const short = all.filter(({ c }) => c.group === SHORT_GROUP);
  if (short.length) rows.push({ id: SHORT_GROUP, href: "#/verses", title: `${groupTitle} (${short.length})`, value: short.reduce((sum, x) => sum + x.value, 0) / short.length });
  const done = (r: Row) => (progressLevel(r.value) === "safe" ? 1 : 0);
  return { values: all.map((x) => x.value), rows: rows.sort((a, b) => done(a) - done(b) || b.value - a.value) };
}

function heatmapWeeks(history: { days: ProgressDay[] }, today: number, dayStartHour: number, locale: string): Week[] {
  const todayDate = new Date(today);
  const monday = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() - ((todayDate.getDay() + 6) % 7), dayStartHour);
  const byStart = new Map(history.days.map((d) => [d.start, d]));
  const weeks: Week[] = [];
  let lastMonth = -1;
  for (let w = 0; w < WEEKS; w++) {
    const cells: Cell[] = [];
    let firstOfWeek = 0;
    for (let d = 0; d < 7; d++) {
      const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (WEEKS - 1) + w * 7 + d, dayStartHour).getTime();
      if (d === 0) firstOfWeek = start;
      cells.push(start > today ? { day: null, kind: "future", level: 0 } : cellOf(byStart.get(start)));
    }
    const m = new Date(firstOfWeek).getMonth();
    weeks.push({ cells, month: m !== lastMonth && w > 0 ? new Date(firstOfWeek).toLocaleDateString(locale, { month: "short" }).replace(".", "") : null });
    lastMonth = m;
  }
  return weeks;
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
  // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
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
  const chartScroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ years: "", back: false, forward: false });
  const viewUpdate = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    for (const el of [scroller.current, chartScroller.current]) if (el) el.scrollLeft = el.scrollWidth; // newest first in view
    viewUpdate.current();
  }, [history, chartWidth]);

  const dayFormat = (ts: number) => new Date(ts).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" });
  const monthName = (ts: number, style: "short" | "long" = "short") => new Date(ts).toLocaleDateString(locale, { month: style }).replace(".", "");

  // computed only when the data (or the day) changes, not on every render (e.g. sync status)
  const weeks = useMemo(() => heatmapWeeks(history, today, settings.dayStartHour, locale), [history, today, settings.dayStartHour, locale]);
  // `now` is left out like above; `today` renews the values once a day
  // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  const collections = useMemo(() => collectionValues(snapshot, settings, now, t("groupShort")), [snapshot, settings, today, t]);
  const [allCollections, setAllCollections] = useState(false);

  if (history.firstReviewAt === null) {
    return (
      <>
        <h1 style={{ paddingTop: 16 }}>{t("progress")}</h1>
        <div className="card muted">{t("progressEmpty")}</div>
      </>
    );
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

  // chart: safe verses at the end of each month since the first review (last point: today),
  // scrolled sideways through the years; the newest months are in view first
  const points = history.safeByMonth;
  const H = chartWidth > 480 ? 200 : 150;
  const top = 18;
  const bottom = H - 34;
  const axisW = 30;
  const step = chartWidth > 480 ? 52 : 40;
  const pad = 14;
  const plotW = Math.max(chartWidth - axisW, pad * 2 + (points.length - 1) * step);
  const max = Math.max(4, Math.ceil(Math.max(...points.map((p) => p.safe)) / 4) * 4); // halves stay whole numbers
  const x = (i: number) => (points.length === 1 ? plotW / 2 : pad + (i * (plotW - pad * 2)) / (points.length - 1));
  const y = (v: number) => bottom - (v / max) * (bottom - top);
  // the number sits above the last point, or below it when the line comes down from above
  // or there is no room above it (the top of the chart)
  const fromAbove = (points.length > 1 && points.at(-2)!.safe > safeNow) || y(safeNow) - 8 < 14;
  const yearOf = (ts: number) => new Date(ts).getFullYear();
  // years in view, and the arrows (one year per click)
  function updateView() {
    const el = chartScroller.current;
    if (!el || !points.length) return;
    const index = (px: number) => Math.min(points.length - 1, Math.max(0, Math.round(((px - pad) / Math.max(1, plotW - pad * 2)) * (points.length - 1))));
    const a = yearOf(points[index(el.scrollLeft)]!.at);
    const b = yearOf(points[index(el.scrollLeft + el.clientWidth)]!.at);
    const next = { years: a === b ? String(a) : `${a} – ${b}`, back: el.scrollLeft > 2, forward: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 };
    setView((v) => (v.years === next.years && v.back === next.back && v.forward === next.forward ? v : next));
  }
  viewUpdate.current = updateView;
  const scrollChart = (dir: number) => {
    const el = chartScroller.current;
    el?.scrollBy({ left: dir * Math.max(step, el.clientWidth - step), behavior: "smooth" });
  };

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

      <section className="card stack" style={{ gap: 6 }} aria-labelledby="safe-title" ref={chartBox}>
        <h2 id="safe-title">{t("safeChart")}</h2>
        {plotW > chartWidth - axisW && (
            <div className="row chart-years">
              <button className="icon-btn small" onClick={() => scrollChart(-1)} disabled={!view.back} aria-label={t("chartEarlier")}><Icon name="back" size={18} /></button>
              <span className="small" aria-live="polite">{view.years}</span>
              <button className="icon-btn small" onClick={() => scrollChart(1)} disabled={!view.forward} aria-label={t("chartLater")}><Icon name="chevron" size={18} /></button>
            </div>
        )}
        <div className="safe-chart-wrap" role="img" aria-label={points.map((p) => `${monthName(p.at, "long")} ${yearOf(p.at)}: ${p.safe}`).join(", ")}>
          <svg width={axisW} height={H} className="safe-chart axis-only" aria-hidden="true">
            {[0, max / 2, max].map((v) => <text key={v} x={axisW - 6} y={y(v) + 4} textAnchor="end">{v}</text>)}
          </svg>
          <div className="safe-chart-scroll" ref={chartScroller} onScroll={updateView}>
            <svg width={plotW} height={H} className="safe-chart" aria-hidden="true">
              {[0, max / 2, max].map((v) => <line key={v} x1={0} x2={plotW} y1={y(v)} y2={y(v)} className={v === 0 ? "axis" : "grid"} />)}
              {points.map((p, i) => {
                const newYear = i === 0 || yearOf(p.at) !== yearOf(points[i - 1]!.at);
                return (
                  <g key={p.at}>
                    {newYear && i > 0 && <line x1={x(i) - step / 2} x2={x(i) - step / 2} y1={top - 6} y2={bottom} className="year" />}
                    <text x={x(i)} y={H - 20} textAnchor="middle">{i === points.length - 1 ? t("today") : monthName(p.at)}</text>
                    {newYear && <text x={x(i)} y={H - 5} textAnchor="middle" className="year">{yearOf(p.at)}</text>}
                  </g>
                );
              })}
              {points.length > 1 && <polyline points={points.map((p, i) => `${x(i)},${y(p.safe)}`).join(" ")} className="line" />}
              <circle cx={x(points.length - 1)} cy={y(safeNow)} r={4.5} className="dot" />
              <text x={x(points.length - 1) - 8} y={y(safeNow) + (fromAbove ? 18 : -8)} textAnchor="end" className="value">{safeNow}</text>
            </svg>
          </div>
        </div>
      </section>

      <section className="card stack" style={{ gap: 12 }} aria-labelledby="coll-title">
        <div className="row between">
          <h2 id="coll-title">{t("collectionsProgress")}</h2>
          <span className="small muted">{collections.values.length}</span>
        </div>
        <ShareBar values={collections.values} />
        <ul className="level-legend">
          {PROGRESS_LEVELS.map((l) => {
            const n = collections.values.filter((v) => progressLevel(v) === l).length;
            return n > 0 && <li key={l}><span style={{ background: LEVEL_COLOR[l] }} aria-hidden="true" />{t(LEVEL_LABEL[l])} <b>{n}</b></li>;
          })}
        </ul>
        <div className="collection-rows">
          {(allCollections ? collections.rows : collections.rows.slice(0, COLLECTIONS_SHOWN)).map((c) => (
            <a key={c.id} href={c.href} className="stack">
              <span className="row between small">
                <b>{c.title}</b>
                <span className="muted">{Math.round(c.value * 100)} %</span>
              </span>
              <span className="progress"><div style={{ width: `${Math.round(c.value * 100)}%` }} /></span>
            </a>
          ))}
        </div>
        {collections.rows.length > COLLECTIONS_SHOWN && (
          <button className="btn soft small-btn" style={{ alignSelf: "center" }} onClick={() => setAllCollections(!allCollections)} aria-expanded={allCollections}>
            {allCollections ? t("readShowLess") : t("showAll")}
          </button>
        )}
      </section>
    </>
  );
}
