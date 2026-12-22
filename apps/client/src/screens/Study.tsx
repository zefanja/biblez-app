import { buildQueue, cardFace, cardsOfSegment, fallbackCandidate, isReferenceCard, overview, similarTo, type Card, type CardStatus } from "@biblez/core";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { go } from "../App";
import { useT } from "../i18n";
import { remindersSupported, requestReminderPermission } from "../reminders";
import { actions, getState, useApp } from "../store";
import { Icon, StageDots, Toast, useToast } from "../ui";
import { chunkLabel } from "./Similar";

function nextCard(collectionId: string | undefined): { next: CardStatus | undefined; remaining: number; later: number; ids: Set<string> } {
  const { snapshot, settings } = getState();
  const q = buildQueue(snapshot, Date.now(), settings);
  const inCollection = (s: CardStatus) => {
    if (!collectionId) return true;
    const seg = snapshot.segments.find((x) => x.id === s.card.segmentId);
    return seg?.collectionId === collectionId;
  };
  const list = q.now.filter(inCollection);
  return { next: list[0], remaining: list.length, later: q.later.filter(inCollection).length, ids: new Set(list.map((s) => s.card.id)) };
}

export function Study({ collectionId }: { collectionId?: string }) {
  const t = useT();
  const app = useApp();
  const [current, setCurrent] = useState<Card | null>(() => nextCard(collectionId).next?.card ?? null);
  const [revealed, setRevealed] = useState(false);
  const [answered, setAnswered] = useState(0);
  const [remaining, setRemaining] = useState(() => nextCard(collectionId).remaining);
  const [later, setLater] = useState(0);
  const [fallback, setFallback] = useState<Card | null>(null);
  // answers of this session that can be taken back, newest last
  const [history, setHistory] = useState<{ reviewId: string; card: Card; before: Card[]; durationMs: number }[]>([]);
  const [toast, showToast, hideToast] = useToast();
  const shownAt = useRef(Date.now());
  const cardRef = useRef<HTMLElement>(null);
  const answerRef = useRef<HTMLDivElement>(null);

  const face = useMemo(() => (current ? cardFace(app.snapshot, current) : null), [current, app.snapshot]);

  // Like Anki: a new card shows its prompt (the end of the context), the
  // revealed card scrolls to the answer line. Only the card scrolls, not the buttons.
  useLayoutEffect(() => {
    const box = cardRef.current;
    if (!box) return;
    if (revealed && answerRef.current) box.scrollTo({ top: answerRef.current.offsetTop - 12, behavior: "smooth" });
    else if (!revealed) box.scrollTop = box.scrollHeight;
  }, [current, revealed]);

  const advance = useCallback(() => {
    const n = nextCard(collectionId);
    setCurrent(n.next?.card ?? null);
    setRemaining(n.remaining);
    setLater(n.later);
    setRevealed(false);
    shownAt.current = Date.now();
  }, [collectionId]);

  const saving = useRef(false);
  const rate = useCallback(
    async (rating: "again" | "good") => {
      if (!current || saving.current) return;
      saving.current = true;
      try {
        // card states before the answer, so an undo can restore unlock/retire
        const before = cardsOfSegment(getState().snapshot, current.segmentId).map((c) => ({ ...c }));
        const durationMs = Date.now() - shownAt.current;
        const result = await actions.review(current.id, rating, durationMs);
        setHistory((h) => [...h, { reviewId: result.review.id, card: current, before, durationMs }]);
        setAnswered((a) => a + 1);
        if (result.unlockedStage) showToast(t("unlocked", { n: result.unlockedStage }));
        setFallback(rating === "again" ? fallbackCandidate(getState().snapshot, current.id) : null);
        advance();
      } catch {
        showToast(t("saveFailed"));
      } finally {
        saving.current = false;
      }
    },
    [current, advance, showToast, t],
  );

  const undo = useCallback(async () => {
    const last = history[history.length - 1];
    if (!last || saving.current) return;
    saving.current = true;
    try {
      await actions.undoReview(last.reviewId, last.before);
      setHistory((h) => h.slice(0, -1));
      setAnswered((a) => Math.max(0, a - 1));
      setFallback(null);
      // the card comes back, revealed, to be rated again
      setCurrent(getState().snapshot.cards.find((c) => c.id === last.card.id) ?? last.card);
      const n = nextCard(collectionId);
      setRemaining(n.remaining + (n.ids.has(last.card.id) ? 0 : 1));
      setRevealed(true);
      shownAt.current = Date.now() - last.durationMs;
      showToast(t("undoDone"));
    } catch {
      showToast(t("saveFailed"));
    } finally {
      saving.current = false;
    }
  }, [history, collectionId, showToast, t]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void undo();
        return;
      }
      if (e.key === "Escape") {
        go("", true);
        return;
      }
      if (e.target instanceof HTMLElement && ["INPUT", "TEXTAREA", "BUTTON"].includes(e.target.tagName) && e.key !== "1" && e.key !== "2") return;
      if (!current) return;
      if (!revealed && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        setRevealed(true);
      } else if (revealed && e.key === "1") void rate("again");
      else if (revealed && (e.key === "2" || e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        void rate("good");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, revealed, rate, undo]);

  if (!current || !face) return <Done answered={answered} later={later} onUndo={history.length ? undo : undefined} toast={toast} hideToast={hideToast} />;

  const total = answered + remaining;
  const pct = total ? Math.round((answered / total) * 100) : 0;
  const isRef = isReferenceCard(face);
  const stageName = isRef ? t("referenceCard") : t(`stageName${face.stage}` as "stageName1");
  // down by the answer buttons, where the thumb is
  const fallbackTip = fallback && (
    <div className="tip" style={{ alignItems: "center" }}>
      <span style={{ flex: 1 }}>{t("fallbackOffer", { n: fallback.stage })}</span>
      <button className="btn soft" style={{ minHeight: 40 }} onClick={() => { void actions.reactivate(fallback); setFallback(null); }}>
        {t("fallbackAccept")}
      </button>
    </div>
  );

  return (
    <>
      <div className="row" style={{ gap: 12 }}>
        <button className="icon-btn" onClick={() => go("", true)} aria-label={t("close")} style={{ marginLeft: -10 }}>
          <Icon name="close" />
        </button>
        <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div style={{ width: `${pct}%` }} />
        </div>
        <span className="small muted" style={{ fontWeight: 600, minWidth: 40, textAlign: "right" }}>{answered + 1}/{total}</span>
        {history.length > 0 && (
          <button className="icon-btn" onClick={() => void undo()} aria-label={t("undo")} title={`${t("undo")} (Ctrl+Z)`} style={{ marginRight: -10 }}>
            <Icon name="undo" />
          </button>
        )}
      </div>

      <div className="row between">
        {/* on the reference card the reference is the answer: hidden until revealed */}
        <span style={{ fontWeight: 600 }}>{isRef ? t("referenceAsk") : face.reference}</span>
        <span className="row small muted" style={{ gap: 8 }}>
          {isRef ? stageName : <>{t("stage", { n: face.stage })} · {stageName}<StageDots stage={face.stage} /></>}
        </span>
      </div>

      <section className="study-card" aria-live="polite" ref={cardRef}>
        {face.context.length > 0 && (
          <span className="verse context">
            {face.context.map((text, i) => {
              const v = face.contextVerses[i];
              return (
                <Fragment key={i}>
                  {i > 0 && " "}
                  {v && <sup className={`verse-num${v.continued ? " continued" : ""}`}>{v.verse}</sup>}
                  {v?.continued && "… "}
                  {text}
                </Fragment>
              );
            })}
          </span>
        )}
        {face.prompt !== null ? (
          <span className="verse" style={{ letterSpacing: face.stage === 2 ? "1.5px" : undefined }}>{face.prompt}</span>
        ) : face.context.length ? (
          <span className="cue">{t("sayWhole")}</span>
        ) : (
          <span className="verse muted">{face.reference}</span>
        )}
        {revealed && (
          <>
            <div className="divider" ref={answerRef} />
            <span className="verse answer">
              {face.answerLines.map((line, i) => (
                <span key={i} className="answer-line">
                  {face.answerLabels[i] && <span className="answer-tag">{face.answerLabels[i]}</span>}
                  <span>{line}</span>
                </span>
              ))}
            </span>
          </>
        )}
        {revealed && !isRef && similarTo(app.snapshot, face.segment.id).map(({ pair, otherId }) => {
          const other = app.snapshot.segments.find((s) => s.id === otherId);
          return other ? (
            <div key={pair.id} className="tip">
              <Icon name="bulb" size={20} />
              <span>
                <b>{t("similarRecall", { ref: chunkLabel(app.snapshot, other) })}</b>
                {pair.note ? ` · ${pair.note}` : ""}
              </span>
            </div>
          ) : null;
        })}
      </section>

      {!revealed ? (
        <div className="stack study-actions">
          {fallbackTip}
          <span className="small muted center">{isRef ? t("referenceSay") : t("sayIt")}</span>
          <button className="btn primary lg" onClick={() => setRevealed(true)}>{t("reveal")}<span className="kbd" aria-hidden="true">{t("keySpace")}</span></button>
        </div>
      ) : (
        <div className="stack study-actions">
          {fallbackTip}
          <span className="small muted center">{t("knewIt")}</span>
          <div className="grid2">
            <button className="btn secondary lg" onClick={() => rate("again")}>{t("again")}<span className="kbd" aria-hidden="true">1</span></button>
            <button className="btn primary lg" onClick={() => rate("good")} autoFocus>{t("good")}<span className="kbd" aria-hidden="true">2</span></button>
          </div>
        </div>
      )}
      <Toast message={toast} onDone={hideToast} />
    </>
  );
}

function Done({ answered, later, onUndo, toast, hideToast }: { answered: number; later: number; onUndo?: () => void; toast: string | null; hideToast: () => void }) {
  const t = useT();
  const app = useApp();
  const ov = overview(app.snapshot, Date.now(), app.settings);
  const nextDay = ov.forecast.findIndex((n, i) => i > 0 && n > 0);
  const nextLabel = nextDay === 1 ? t("tomorrow") : nextDay > 1 ? `+${nextDay}` : "–";

  return (
    <>
      <div className="grow" style={{ maxHeight: 60 }} />
      <div style={{ width: 72, height: 72, borderRadius: 36, background: "var(--accent-soft)", color: "var(--accent)", display: "flex", alignItems: "center", justifyContent: "center", alignSelf: "center" }}>
        <Icon name="check" size={34} />
      </div>
      <div className="stack center" style={{ gap: 8 }}>
        <h2 className="display" style={{ fontSize: "1.9rem" }}>{t("doneTitle")}</h2>
        <p className="muted" style={{ margin: 0 }}>{t("doneText")}</p>
      </div>
      <div className="grid2">
        <div className="card stack" style={{ gap: 2 }}>
          <span style={{ fontSize: "1.6rem", fontWeight: 700 }}>{answered}</span>
          <span className="small muted">{t("doneReviews")}</span>
        </div>
        <div className="card stack" style={{ gap: 2 }}>
          <span style={{ fontSize: "1.6rem", fontWeight: 700 }}>{nextLabel}</span>
          <span className="small muted">{t("doneNext")}</span>
        </div>
      </div>
      {later > 0 && <div className="tip"><Icon name="info" size={20} /><span>{t("later", { n: later })} {t("waitOrLeave")}</span></div>}
      <ReminderSuggestion />
      <p className="muted center small" style={{ margin: 0, lineHeight: 1.55 }}>{t("doneExplain")}</p>
      <div className="grow" />
      {onUndo && (
        <button className="btn ghost" onClick={onUndo}>
          <Icon name="undo" size={18} />
          {t("undo")}
        </button>
      )}
      <button className="btn primary lg" onClick={() => go("", true)}>{t("toHome")}</button>
      <Toast message={toast} onDone={hideToast} />
    </>
  );
}

/** One-time offer on the "done" screen (native app only). */
function ReminderSuggestion() {
  const t = useT();
  const { ui } = useApp();
  const [denied, setDenied] = useState(false);
  if (!remindersSupported) return null;
  const time = `${String(ui.reminder.hour).padStart(2, "0")}:${String(ui.reminder.minute).padStart(2, "0")}`;
  if (ui.reminder.enabled) {
    return ui.reminder.suggested ? (
      <div className="tip" style={{ justifyContent: "center", fontWeight: 600 }}><Icon name="check" size={18} />{t("reminderSet", { time })}</div>
    ) : null;
  }
  if (ui.reminder.suggested) return null;
  const enable = async () => {
    if ((await requestReminderPermission()) !== "granted") {
      setDenied(true);
      return;
    }
    await actions.updateUi({ reminder: { ...ui.reminder, enabled: true, suggested: true } });
  };
  return denied ? (
    <div className="warn"><Icon name="info" size={18} /><span>{t("reminderDenied")}</span></div>
  ) : (
    <button className="btn secondary" onClick={enable}>{t("reminderSuggest")}</button>
  );
}
