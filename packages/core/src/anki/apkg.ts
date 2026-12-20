// Anki export (legacy .apkg: collection.anki2, schema 11) including the full
// review history and the FSRS memory state of every card.
//
// Encoding verified against Anki 26.09 (see tools/anki_verify.py):
//   cards.data = {"s":stability,"d":difficulty,"dr":retention,"decay":…,"lrt":lastReviewSec}
//   review cards: due = day number relative to col.crt (importer re-bases it)
//   learning cards: due = epoch seconds, revlog.ivl = negative seconds
//   resting (retired) stages: queue = -1 (suspended)

import { zipSync, strToU8 } from "fflate";
import type { Database, SqlJsStatic } from "sql.js";
import { helpIsPending, indexedReviews, type Snapshot } from "../engine";
import { DEFAULT_SETTINGS, isReferenceCard, reciteLinesOf, type AnkiNotetypeLayout, type Card, type Collection, type Segment, type Settings } from "../model";
import { collectionText, reciteWindow, segmentsOf } from "../render";
import { dayStart, daysBetween } from "../scheduler/day";
import { fsrsDecay, replayScheduled, State, type ReplayStep } from "../scheduler/fsrs";
import { firstLetters, maskLastLetters } from "../text/words";
import { ordRoles } from "./import";
import { CARD_CSS, FIELD_NAMES, NOTETYPE_ID, NOTETYPE_NAME, notetypeJson, TEMPLATES, REF_FIELD_NAMES, REF_NOTETYPE_ID, refNotetypeJson, SORT_FIELD_INDEX, type FieldName, type RefFieldName } from "./notetype";
import { sha1Hex } from "./sha1";

export const ROOT_DECK_NAME = "BibleZ";
const ROOT_DECK_ID = 1731000000002;

export interface ExportOptions {
  /** Limit the export to these collections (default: all). */
  collectionIds?: string[];
  now?: number;
  settings?: Settings;
}

export interface ExportResult {
  bytes: Uint8Array;
  noteCount: number;
  cardCount: number;
  reviewCount: number;
}

// ------------------------------------------------------------------ fields

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The add-on puts the verse number in front of the first line of a verse. */
function answerLine(seg: Segment): string {
  return escapeHtml(seg.part === "a" ? `${seg.verseNumber} ${seg.text}` : seg.text);
}

export function noteFields(collection: Collection, segments: Segment[], index: number): Record<FieldName, string> {
  const seg = segments[index]!;
  // same lines as the app's cards (cardFace): context before, answer from here on
  const { before: prev, answer: next } = reciteWindow(segments, index, reciteLinesOf(collection));
  return {
    answer: answerLine(seg),
    verse_number: seg.verseNumber,
    verse_part: seg.part,
    table: "", // overview table is not offered (product decision), so Card 3 is never generated
    front: prev.length ? prev.map((s) => `${answerLine(s)}<br>`).join("") : "[Beginning]",
    back: next.map((s) => `${answerLine(s)}<br>`).join(""),
    first_letters: escapeHtml(firstLetters(seg.text)),
    last_letters: escapeHtml(maskLastLetters(seg.text)),
    title: escapeHtml(collection.title),
    id: `${collection.createdAt}-${String(index).padStart(4, "0")}`,
  };
}

/** Fields of a collection's reference note ("BibleZ Stelle"). */
export function refNoteFields(collection: Collection, segments: Segment[]): Record<RefFieldName, string> {
  return {
    text: escapeHtml(collectionText(collection, segments)),
    reference: escapeHtml(collection.title),
    title: escapeHtml(collection.title),
    id: `${collection.createdAt}-ref`,
  };
}

/** Anki ord of each stage: stage 1 → Card 1, stage 2 → Card 2, stage 3 → Card 4. */
const STAGE_ORD = { 1: 0, 2: 1, 3: 3 } as const;

// ------------------------------------------------------------------ schema

const SCHEMA_SQL = `
CREATE TABLE col (id integer PRIMARY KEY, crt integer NOT NULL, mod integer NOT NULL, scm integer NOT NULL, ver integer NOT NULL, dty integer NOT NULL, usn integer NOT NULL, ls integer NOT NULL, conf text NOT NULL, models text NOT NULL, decks text NOT NULL, dconf text NOT NULL, tags text NOT NULL);
CREATE TABLE notes (id integer PRIMARY KEY, guid text NOT NULL, mid integer NOT NULL, mod integer NOT NULL, usn integer NOT NULL, tags text NOT NULL, flds text NOT NULL, sfld integer NOT NULL, csum integer NOT NULL, flags integer NOT NULL, data text NOT NULL);
CREATE TABLE cards (id integer PRIMARY KEY, nid integer NOT NULL, did integer NOT NULL, ord integer NOT NULL, mod integer NOT NULL, usn integer NOT NULL, type integer NOT NULL, queue integer NOT NULL, due integer NOT NULL, ivl integer NOT NULL, factor integer NOT NULL, reps integer NOT NULL, lapses integer NOT NULL, left integer NOT NULL, odue integer NOT NULL, odid integer NOT NULL, flags integer NOT NULL, data text NOT NULL);
CREATE TABLE revlog (id integer PRIMARY KEY, cid integer NOT NULL, usn integer NOT NULL, ease integer NOT NULL, ivl integer NOT NULL, lastIvl integer NOT NULL, factor integer NOT NULL, time integer NOT NULL, type integer NOT NULL);
CREATE TABLE graves (usn integer NOT NULL, oid integer NOT NULL, type integer NOT NULL);
CREATE INDEX ix_notes_csum ON notes (csum);
CREATE INDEX ix_notes_usn ON notes (usn);
CREATE INDEX ix_cards_usn ON cards (usn);
CREATE INDEX ix_cards_nid ON cards (nid);
CREATE INDEX ix_cards_sched ON cards (did, queue, due);
CREATE INDEX ix_revlog_usn ON revlog (usn);
CREATE INDEX ix_revlog_cid ON revlog (cid);
`;

/** Preset carrying personal FSRS parameters (Anki keeps an existing "Default" preset on import). */
const FSRS_PRESET_ID = 1731000000003;

function deckJson(id: number, name: string, nowSec: number, conf = 1) {
  return {
    id, name, mod: nowSec, usn: -1, desc: "", dyn: 0, conf, collapsed: false, browserCollapsed: false,
    extendNew: 0, extendRev: 0, lrnToday: [0, 0], revToday: [0, 0], newToday: [0, 0], timeToday: [0, 0],
  };
}

const presetJson = (id: number, name: string, mod: number) => ({
  id, mod, name, usn: -1, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false,
  new: { bury: true, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: 20 },
  rev: { bury: true, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 },
  lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 },
});

function deckConfigs(settings: Settings, nowSec: number) {
  const configs: Record<number, unknown> = { 1: { ...presetJson(1, "Default", 0), usn: 0 } };
  if (settings.fsrsParams?.length) {
    configs[FSRS_PRESET_ID] = { ...presetJson(FSRS_PRESET_ID, ROOT_DECK_NAME, nowSec), fsrsParams6: settings.fsrsParams, desiredRetention: settings.desiredRetention };
  }
  return configs;
}

// ------------------------------------------------------------------ export

/** Imported collections keep the note type id of the user's Anki collection. */
const notetypeOf = (c: Collection) => c.ankiNotetypeId ?? NOTETYPE_ID;

/** BibleZ's own shape of the add-on note type. */
const OWN_LAYOUT: Omit<AnkiNotetypeLayout, "id"> = {
  name: NOTETYPE_NAME, fields: [...FIELD_NAMES], sortField: SORT_FIELD_INDEX, css: CARD_CSS,
  templates: TEMPLATES.map((t) => ({ name: t.name, qfmt: t.qfmt, afmt: t.afmt })),
};

/**
 * The note type as the user's Anki has it (fields, templates, styling), so
 * Anki recognises it and updates the notes; BibleZ's own shape otherwise.
 */
function layoutJson(layout: AnkiNotetypeLayout, deckId: number, nowSec: number): Record<string, unknown> {
  const base = notetypeJson(deckId, nowSec, layout.id);
  const roles = ordRoles(layout);
  const need: Record<string, [string, string[]]> = {
    1: ["all", ["last_letters"]], 2: ["any", ["front", "first_letters"]], table: ["all", ["table"]], 3: ["any", ["front", "back", "answer"]],
  };
  return {
    ...base,
    name: layout.name,
    sortf: layout.sortField,
    css: layout.css,
    flds: layout.fields.map((name, ord) => ({ name, ord, sticky: false, rtl: false, font: "Arial", size: 20, description: "", plainText: false, collapsed: false, excludeFromSearch: false })),
    tmpls: layout.templates.map((t, ord) => ({ name: t.name, ord, qfmt: t.qfmt, afmt: t.afmt, bqfmt: "", bafmt: "", did: null, bfont: "", bsize: 0 })),
    req: layout.templates.map((_, ord) => {
      const [kind, fields] = need[String(roles.get(ord))] ?? ["any", ["answer"]];
      return [ord, kind, fields.map((f) => layout.fields.indexOf(f)).filter((i) => i >= 0)];
    }),
  };
}

const revlogType = (s: State) => (s === State.Review ? 1 : s === State.Relearning ? 2 : 0);
const revlogIvl = (step: ReplayStep) =>
  step.after.state === State.Review
    ? Math.max(1, step.after.scheduled_days)
    : -Math.max(1, Math.round((step.after.due.getTime() - step.review.reviewedAt) / 1000));

export function buildAnkiCollection(SQL: SqlJsStatic, snapshot: Snapshot, options: ExportOptions = {}): { db: Database; noteCount: number; cardCount: number; reviewCount: number } {
  const now = options.now ?? Date.now();
  const settings = options.settings ?? DEFAULT_SETTINGS;
  const nowSec = Math.floor(now / 1000);
  // crt = start of today, so "today" in the exported collection is day 0.
  const crtMs = dayStart(now, settings.dayStartHour);
  const collections = snapshot.collections.filter((c) => !options.collectionIds || options.collectionIds.includes(c.id));

  const db = new SQL.Database();
  db.exec(SCHEMA_SQL);

  const preset = settings.fsrsParams?.length ? FSRS_PRESET_ID : 1;
  const decks: Record<string, unknown> = { 1: deckJson(1, "Default", 0), [ROOT_DECK_ID]: deckJson(ROOT_DECK_ID, ROOT_DECK_NAME, nowSec, preset) };
  for (const c of collections) decks[c.ankiDeckId] = deckJson(c.ankiDeckId, `${ROOT_DECK_NAME}::${c.title}`, nowSec, preset);
  const firstDeck = collections[0]?.ankiDeckId ?? ROOT_DECK_ID;
  const cardsBySegment = new Map<string, Card[]>();
  for (const card of snapshot.cards) cardsBySegment.set(card.segmentId, [...(cardsBySegment.get(card.segmentId) ?? []), card]);
  const refCardOf = (c: Collection): Card | undefined => {
    const first = segmentsOf(snapshot, c.id)[0];
    return first && c.ankiRefNoteId != null && c.ankiRefGuid ? cardsBySegment.get(first.id)?.find(isReferenceCard) : undefined;
  };
  const withReference = collections.some((c) => refCardOf(c));
  const known = new Map((snapshot.ankiNotetypes ?? []).map((l) => [l.id, l]));
  const layoutOf = (c: Collection): AnkiNotetypeLayout => known.get(notetypeOf(c)) ?? { ...OWN_LAYOUT, id: notetypeOf(c) };
  const stageOrds = new Map<number, Map<number, number>>();
  const stageOrd = (c: Collection, stage: number): number => {
    const layout = layoutOf(c);
    if (!stageOrds.has(layout.id)) stageOrds.set(layout.id, new Map([...ordRoles(layout)].flatMap(([ord, role]) => (typeof role === "number" ? [[role, ord]] : []))));
    return stageOrds.get(layout.id)!.get(stage) ?? STAGE_ORD[stage as 1 | 2 | 3];
  };
  const notetypes = Object.fromEntries([...new Set(collections.map(notetypeOf))].map((id) => {
    const layout = known.get(id);
    return [id, layout ? layoutJson(layout, firstDeck, nowSec) : notetypeJson(firstDeck, nowSec, id)];
  }));
  if (withReference) notetypes[REF_NOTETYPE_ID] = refNotetypeJson(firstDeck, nowSec);
  const conf = { activeDecks: [firstDeck], curDeck: firstDeck, curModel: collections[0] ? notetypeOf(collections[0]) : NOTETYPE_ID, nextPos: 1, sortType: "noteFld", sortBackwards: false, addToCur: true, dayLearnFirst: false, schedVer: 2, rollover: settings.dayStartHour, collapseTime: 1200, estTimes: true, dueCounts: true, newSpread: 0, timeLim: 0 };
  db.run("INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')", [
    Math.floor(crtMs / 1000), now, now, JSON.stringify(conf),
    JSON.stringify(notetypes),
    JSON.stringify(decks), JSON.stringify(deckConfigs(settings, nowSec)),
  ]);

  const insNote = db.prepare("INSERT INTO notes VALUES (?, ?, ?, ?, -1, ' BibleZ ', ?, ?, ?, 0, '')");
  const insCard = db.prepare("INSERT INTO cards VALUES (?, ?, ?, ?, ?, -1, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?)");
  const insRev = db.prepare("INSERT INTO revlog VALUES (?, ?, -1, ?, ?, ?, ?, ?, ?)");

  let noteCount = 0;
  let cardCount = 0;
  let reviewCount = 0;
  let newPosition = 0;
  type RevlogRow = [id: number, cid: number, ease: number, ivl: number, lastIvl: number, factor: number, time: number, type: number];
  const revlogRows: RevlogRow[] = [];
  // Forget entries of one reset share its time; each card gets its own revlog id that
  // depends only on the cards reset together (by their fixed Anki card ids), so every
  // export writes the same ids and Anki, which merges revlog by id, adds no duplicates.
  const forgetId = new Map<string, number>();
  const resetTogether = new Map<number, Card[]>();
  for (const card of snapshot.cards) if (card.resetAt != null) resetTogether.set(card.resetAt, [...(resetTogether.get(card.resetAt) ?? []), card]);
  for (const [at, cards] of resetTogether) cards.sort((a, b) => a.ankiCardId - b.ankiCardId).forEach((card, i) => forgetId.set(card.id, at + i));

  const writeCard = (card: Card, noteId: number, collection: Collection, ord: number) => {
    // after a reset only the reviews since then schedule the card; the reset itself
    // becomes Anki's "Forget" entry (manual, ease 0, ivl 0), which the import also reads
    const reviews = indexedReviews(snapshot, card.id);
    if (card.resetAt != null) revlogRows.push([forgetId.get(card.id) ?? card.resetAt, card.ankiCardId, 0, 0, 0, 0, 0, 4]);
    const { card: st, steps } = replayScheduled(reviews, card.unlockedAt ?? collection.createdAt, settings);
    const suspended = card.retiredAt !== null;
    let type = 0, queue = 0, due = 0, ivl = 0, factor = 0, left = 0, data = "";
    if (steps.length === 0) {
      due = ++newPosition;
    } else {
      data = JSON.stringify({
        s: Math.round(st.stability * 10000) / 10000,
        d: Math.round(st.difficulty * 1000) / 1000,
        dr: settings.desiredRetention,
        decay: fsrsDecay(settings.fsrsParams),
        lrt: Math.floor((st.last_review?.getTime() ?? now) / 1000),
      });
      if (st.state === State.Review) {
        type = 2; queue = 2; ivl = Math.max(1, st.scheduled_days); factor = 2500;
        due = daysBetween(crtMs, st.due.getTime(), settings.dayStartHour);
        if (card.retiredAt === null && helpIsPending(card, reviews)) due = Math.min(due, 0); // help: due today
      } else {
        type = st.state === State.Relearning ? 3 : 1; queue = 1;
        due = Math.floor(st.due.getTime() / 1000);
        left = st.state === State.Relearning ? 1 : Math.max(1, 2 - st.learning_steps);
        factor = st.state === State.Relearning ? 2500 : 0;
      }
      let lastIvl = 0;
      for (const step of steps) {
        const thisIvl = revlogIvl(step);
        revlogRows.push([step.review.reviewedAt, card.ankiCardId, step.review.rating === "again" ? 1 : 3, thisIvl, lastIvl,
          Math.round(step.after.difficulty * 100), Math.min(60_000, step.review.durationMs), revlogType(step.before.state)]);
        lastIvl = thisIvl;
      }
    }
    if (suspended) queue = -1;
    insCard.run([card.ankiCardId, noteId, collection.ankiDeckId, ord, nowSec,
      type, queue, due, ivl, factor, st.reps, st.lapses, left, data]);
    cardCount++;
  };

  for (const collection of collections) {
    const segments = segmentsOf(snapshot, collection.id);
    segments.forEach((seg, index) => {
      const fields = noteFields(collection, segments, index);
      const layout = layoutOf(collection);
      const flds = layout.fields.map((f) => fields[f as FieldName] ?? "").join("\x1f");
      const csum = parseInt(sha1Hex(fields.answer.replace(/<[^>]*>/g, "")).slice(0, 8), 16);
      insNote.run([seg.ankiNoteId, seg.ankiGuid, notetypeOf(collection), nowSec, flds, fields[layout.fields[layout.sortField] as FieldName] ?? "", csum]);
      noteCount++;

      for (const card of (cardsBySegment.get(seg.id) ?? []).filter((c) => !isReferenceCard(c)).sort((a, b) => a.stage - b.stage)) {
        writeCard(card, seg.ankiNoteId, collection, stageOrd(collection, card.stage));
      }
    });

    // the reference card ("Text → Stelle") as a note of its own note type
    const ref = refCardOf(collection);
    if (ref && segments.length) {
      const fields = refNoteFields(collection, segments);
      const flds = REF_FIELD_NAMES.map((f) => fields[f]).join("\x1f");
      const csum = parseInt(sha1Hex(fields.text.replace(/<[^>]*>/g, "")).slice(0, 8), 16);
      insNote.run([collection.ankiRefNoteId!, collection.ankiRefGuid!, REF_NOTETYPE_ID, nowSec, flds, fields.reference, csum]);
      noteCount++;
      writeCard(ref, collection.ankiRefNoteId!, collection, 0);
    }
  }
  // revlog ids are review timestamps (ms) and must be unique: assign them in chronological order.
  revlogRows.sort((a, b) => a[0] - b[0]);
  let lastRevlogId = 0;
  for (const row of revlogRows) {
    row[0] = Math.max(row[0], lastRevlogId + 1);
    lastRevlogId = row[0];
    insRev.run(row);
    reviewCount++;
  }
  insNote.free(); insCard.free(); insRev.free();
  return { db, noteCount, cardCount, reviewCount };
}

/** Builds a complete .apkg file in memory. */
export function exportApkg(SQL: SqlJsStatic, snapshot: Snapshot, options: ExportOptions = {}): ExportResult {
  const { db, noteCount, cardCount, reviewCount } = buildAnkiCollection(SQL, snapshot, options);
  const bytes = db.export();
  db.close();
  const zipped = zipSync({ "collection.anki2": bytes, media: strToU8("{}") }, { level: 6 });
  return { bytes: zipped, noteCount, cardCount, reviewCount };
}
