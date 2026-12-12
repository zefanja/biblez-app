import { cardStatus, chunksToMemorize, joinVerseWithPrevious, startVerseAt, verseStartNumber, COLLECTION_ORDERS, progressShare, SHORT_GROUP, sortCollections, type CollectionOrder, type CollectionProgress, MAX_RECITE_LINES, MIN_RECITE_LINES, reciteLinesOf, collectionProgress, nextDayStart, segmentsOf, weakTransitions } from "@biblez/core";
import { Fragment, useState } from "react";
import { go } from "../App";
import { useT, type Key } from "../i18n";
import { actions, useApp } from "../store";
import { Icon, StageDots, Stepper, Switch, Toast, useToast, VerseBars } from "../ui";

const DAY = 86_400_000;

const ORDER_LABEL: Record<CollectionOrder, Key> = { recent: "orderRecent", bible: "orderBible", alpha: "orderAlpha", progress: "orderProgress", due: "orderDue" };

function CollectionCard({ p, now }: { p: CollectionProgress; now: number }) {
  const t = useT();
  const safe = p.verses.every((v) => v.safe);
  const days = p.nextDue ? Math.max(1, Math.round((p.nextDue - now) / DAY)) : null;
  return (
    <div className="card stack" style={{ gap: 12 }}>
      <a href={`#/verse/${p.collection.id}`} className="row between" style={{ textDecoration: "none", color: "inherit", alignItems: "flex-start" }}>
        <div className="stack" style={{ gap: 2 }}>
          <span style={{ fontSize: "1.1rem", fontWeight: 700 }}>{p.collection.title}</span>
          <span className="small muted">
            {p.collection.kind === "verse" ? t("singleVerse") : t("verseCount", { n: p.verses.length })} · {p.collection.translation ?? t("customText")}
          </span>
        </div>
        <StatusBadge p={p} safe={safe} />
      </a>
      <VerseBars values={p.verses.map((v) => v.progress)} />
      {p.dueToday === 0 && days !== null && (
        <span className="small muted">{days === 1 ? t("nextReviewTomorrow") : t("nextReviewIn", { n: days })}</span>
      )}
      <div className="grid2">
        <button className="btn primary" style={{ minHeight: 44 }} onClick={() => go(`study/${p.collection.id}`)} disabled={p.dueToday === 0}>{t("learn")}</button>
        <button className="btn soft" style={{ minHeight: 44 }} onClick={() => go(`recite/${p.collection.id}`)}>{t("recite")}</button>
      </div>
    </div>
  );
}

function StatusBadge({ p, safe }: { p: { dueToday: number }; safe: boolean }) {
  const t = useT();
  if (p.dueToday > 0) return <span className="badge warn-b">{t("due", { n: p.dueToday })}</span>;
  if (safe) return <span className="badge ok row" style={{ gap: 4 }}><Icon name="check" size={14} />{t("isSafe")}</span>;
  return null;
}

/** One bar for many collections: the share of each progress level (same colors as VerseBars). */
function ShareBar({ values }: { values: number[] }) {
  const levels = [
    ["var(--accent)", (v: number) => v >= 0.99],
    ["var(--accent-mid)", (v: number) => v >= 0.66 && v < 0.99],
    ["var(--accent-faint)", (v: number) => v > 0.05 && v < 0.66],
  ] as const;
  return (
    <div className="share-bar" aria-hidden="true">
      {levels.map(([color, test]) => {
        const n = values.filter(test).length;
        return n ? <span key={color} style={{ background: color, flexGrow: n }} /> : null;
      })}
      <span style={{ flexGrow: values.filter((v) => v <= 0.05).length }} />
    </div>
  );
}

/** Short collections shown together ("Single verses"), opened in place. */
function GroupCard({ members }: { members: CollectionProgress[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const due = members.reduce((sum, p) => sum + p.dueToday, 0);
  const verses = members.reduce((sum, p) => sum + p.verses.length, 0);
  const safe = members.every((p) => p.verses.every((v) => v.safe));
  return (
    <div className="card stack group-card" style={{ gap: 12 }}>
      <button className="row between group-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <div className="stack" style={{ gap: 2, textAlign: "left" }}>
          <span style={{ fontSize: "1.1rem", fontWeight: 700 }}>{t("groupShort")}</span>
          <span className="small muted">{t("groupShortCount", { n: members.length, v: verses })}</span>
        </div>
        <span className="row" style={{ gap: 8 }}>
          <StatusBadge p={{ dueToday: due }} safe={safe} />
          <span className={`group-chevron${open ? " open" : ""}`}><Icon name="chevron" size={18} /></span>
        </span>
      </button>
      <ShareBar values={members.map(progressShare)} />
      {open && (
        <div className="list group-list">
          {members.map((p) => (
            <a key={p.collection.id} className="list-row" href={`#/verse/${p.collection.id}`}>
              <span className="import-title">{p.collection.title}</span>
              <span className="row" style={{ gap: 6 }}>
                <StatusBadge p={p} safe={p.verses.every((v) => v.safe)} />
                <Icon name="chevron" size={16} />
              </span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export function Verses() {
  const t = useT();
  const { snapshot, settings, ui } = useApp();
  const now = Date.now();
  const order = ui.verseOrder ?? "recent";
  const sorted = sortCollections(snapshot.collections.map((c) => collectionProgress(snapshot, c.id, now, settings)), order, ui.lang);
  const grouped = sorted.filter((p) => p.collection.group === SHORT_GROUP);
  const single = sorted.filter((p) => p.collection.group !== SHORT_GROUP);

  return (
    <>
      <div className="row between" style={{ paddingTop: 16 }}>
        <h1>{t("myVerses")}</h1>
        <a className="icon-btn filled" href="#/add" aria-label={t("addVerse")}>
          <Icon name="plus" size={20} />
        </a>
      </div>
      {sorted.length === 0 && <p className="muted">{t("emptyVerses")}</p>}
      {sorted.length > 1 && (
        <div className="order-chips" role="group" aria-label={t("orderLabel")}>
          {COLLECTION_ORDERS.map((o) => (
            <button key={o} className="chip" aria-pressed={order === o} onClick={() => void actions.updateUi({ verseOrder: o })}>{t(ORDER_LABEL[o])}</button>
          ))}
        </div>
      )}
      <div className="cards-grid three">
        {grouped.length > 0 && <GroupCard members={grouped} />}
        {single.map((p) => <CollectionCard key={p.collection.id} p={p} now={now} />)}
      </div>
    </>
  );
}

export function CollectionDetail({ collectionId }: { collectionId: string }) {
  const t = useT();
  const { snapshot, settings } = useApp();
  const [toast, showToast, hideToast] = useToast();
  const [helped, setHelped] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState(false);
  const collection = snapshot.collections.find((c) => c.id === collectionId);
  if (!collection) {
    go("verses", true);
    return null;
  }
  const now = Date.now();
  const progress = collectionProgress(snapshot, collectionId, now, settings);
  const segments = segmentsOf(snapshot, collectionId);
  const toMemorize = chunksToMemorize(snapshot, collectionId, now, settings).length;
  const own = new Set(segments.map((s) => s.id));
  const pairCount = snapshot.similarPairs.filter((p) => own.has(p.segmentAId) || own.has(p.segmentBId)).length;
  const tomorrow = nextDayStart(now, settings.dayStartHour);
  const transitions = new Map(weakTransitions(snapshot, collectionId, now).map((w) => [w.toVerse, w]));
  // help: bring the verse start into the next session (like reactivate), if it is not due anyway
  const canHelp = (cardId: string) => {
    const card = snapshot.cards.find((c) => c.id === cardId);
    if (!card || helped.has(cardId)) return null;
    const st = cardStatus(snapshot, card, now, settings);
    return st.active && st.due >= tomorrow ? card : null;
  };

  const remove = async () => {
    if (window.confirm(t("deleteConfirm", { title: collection.title }))) {
      await actions.deleteCollection(collectionId);
      go("verses", true);
    }
  };

  return (
    <>
      <div className="row between">
        <button className="icon-btn" onClick={() => history.back()} aria-label={t("back")} style={{ marginLeft: -10 }}>
          <Icon name="back" />
        </button>
        <button className="btn danger" onClick={remove}>{t("delete")}</button>
      </div>
      <div className="stack" style={{ gap: 2 }}>
        <h1 style={{ fontSize: "1.7rem" }}>{collection.title}</h1>
        <span className="small muted">{collection.translation ?? t("customText")}</span>
      </div>
      <div className="grid2">
        <button className="btn primary" onClick={() => go(`study/${collectionId}`)} disabled={progress.dueToday === 0}>{t("learn")}</button>
        <button className="btn soft" onClick={() => go(`recite/${collectionId}`)}>{t("recite")}</button>
      </div>
      <div className="list">
        <a className="list-row" href={`#/partner/${collectionId}`}>
          {t("partnerButton")}
          <Icon name="chevron" size={18} />
        </a>
        {toMemorize > 1 && (
          <a className="list-row" href={`#/memorize/${collectionId}`}>
            {t("memorizeButton")}
            <Icon name="chevron" size={18} />
          </a>
        )}
        <a className="list-row" href={`#/similar/${collectionId}`}>
          {t("similarTitle")}
          <span className="row" style={{ gap: 6 }}>
            {pairCount > 0 && <span className="value small">{pairCount}</span>}
            <Icon name="chevron" size={18} />
          </span>
        </a>
        <button className="list-row" onClick={() => void actions.setCollectionGroup(collectionId, collection.group === SHORT_GROUP ? null : SHORT_GROUP)} aria-pressed={collection.group === SHORT_GROUP}>
          {t("groupShortMember")}
          <Switch on={collection.group === SHORT_GROUP} />
        </button>
        {segments.length > 1 && (
          <div className="list-row">
            <span>{t("reciteLines")}</span>
            <Stepper label={t("reciteLines")} value={reciteLinesOf(collection)} min={MIN_RECITE_LINES} max={MAX_RECITE_LINES} onChange={(n) => void actions.setReciteLines(collectionId, n)} />
          </div>
        )}
      </div>
      {segments.length > 1 && <span className="tiny muted" style={{ marginTop: -8, lineHeight: 1.5 }}>{t("reciteLinesCollectionHint")}</span>}
      <div className="row between" style={{ marginBottom: -8 }}>
        <span className="label">{editing ? t("verseEditTitle") : t("versesLabel")}</span>
        {segments.length > 1 && /^\d+$/.test(segments[0]!.verseNumber) && (
          <button className="btn ghost" style={{ minHeight: 36, padding: "0 4px" }} onClick={() => setEditing(!editing)} aria-pressed={editing}>
            {editing ? t("done") : t("verseEdit")}
          </button>
        )}
      </div>
      {editing ? (
        <>
          <span className="tiny muted" style={{ marginTop: -8, lineHeight: 1.5 }}>{t("verseEditHint")}</span>
          <div className="list verse-edit">
            {segments.map((seg, i) => {
              const next = verseStartNumber(snapshot, seg.id);
              const prev = segments[i - 1];
              const starts = !!prev && prev.verseNumber !== seg.verseNumber;
              return (
                <Fragment key={seg.id}>
                  {next && (
                    <button className="merge-btn verse-split" onClick={() => void actions.applyVerseEdit(collectionId, startVerseAt(snapshot, seg.id)!)}>
                      <Icon name="plus" size={14} />{t("verseStartsHere", { n: next })}
                    </button>
                  )}
                  {starts && (
                    <button className="merge-btn verse-join" onClick={() => void actions.applyVerseEdit(collectionId, joinVerseWithPrevious(snapshot, seg.id)!)}>
                      <Icon name="undo" size={14} />{t("verseJoin", { a: seg.verseNumber, b: prev.verseNumber })}
                    </button>
                  )}
                  <div className={`list-row verse-edit-row${starts || i === 0 ? " starts" : ""}`}>
                    <span className="answer-tag">{seg.verseNumber}{seg.part}</span>
                    <span className="verse small" style={{ flex: 1, fontWeight: 400 }}>{seg.text}</span>
                  </div>
                </Fragment>
              );
            })}
          </div>
        </>
      ) : (
      <div className="list">
        {progress.verses.map((v) => {
          const weak = transitions.get(v.verseNumber);
          const help = weak ? canHelp(weak.cardId) : null;
          return (
          <Fragment key={v.verseNumber}>
          {weak && (
            <div className="transition" style={{ marginTop: 8, marginBottom: 8 }}>
              <Icon name="info" size={16} />
              <span style={{ flex: 1 }}>{t("transitionWeak", { a: weak.fromVerse, b: weak.toVerse, n: weak.againCount })}</span>
              {help && (
                <button className="btn" onClick={async () => {
                  await actions.reactivate(help);
                  setHelped((h) => new Set(h).add(help.id));
                  showToast(t("transitionHelpDone", { b: weak.toVerse }));
                }}>{t("transitionHelp")}</button>
              )}
            </div>
          )}
          <div className="list-row" style={{ alignItems: "flex-start", padding: "12px 16px" }}>
            <span className="tiny" style={{ color: "var(--accent)", fontWeight: 700, minWidth: 22, paddingTop: 4 }}>{v.verseNumber}</span>
            <span className="verse small" style={{ flex: 1, fontWeight: 400 }}>
              {segments.filter((s) => s.verseNumber === v.verseNumber).map((s) => s.text).join(" ")}
            </span>
            <span className="stack" style={{ alignItems: "flex-end", gap: 4 }}>
              {v.safe ? <span className="badge ok">{t("isSafe")}</span> : <StageDots stage={v.stage} />}
            </span>
          </div>
          </Fragment>
          );
        })}
        {progress.reference && (
          <div className="list-row" style={{ padding: "12px 16px" }}>
            <span className="small" style={{ flex: 1 }}>{t("referenceRow")}</span>
            {progress.reference.safe ? <span className="badge ok">{t("isSafe")}</span>
              : <span className="tiny muted">{progress.reference.active ? t("referenceActive") : t("referenceWaiting")}</span>}
          </div>
        )}
      </div>
      )}
      <Toast message={toast} onDone={hideToast} />
    </>
  );
}
