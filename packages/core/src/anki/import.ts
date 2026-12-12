// Import of Bible Memorizer cards (Anki add-on) *with their learning history*
// from an Anki export (.apkg/.colpkg). Reads both package formats:
//   - collection.anki21b: current format, zstd-compressed SQLite, schema 18
//   - collection.anki21 / collection.anki2: "support older Anki versions", schema 11
//
// Mapping (product brief §6 / CLAUDE.md rules):
//   note → segment, keeping the Anki note id and GUID (a later export updates the same notes)
//   Card 1 / 2 / 4 → stage 1 / 2 / 3, keeping the Anki card ids; Card 3 (table) is dropped
//   revlog → reviews: again stays again, hard/good/easy become good; a reset ("forget")
//   discards the history before it. Card state is then derived by replay(), as everywhere.
//   Anki had all stages active at once; BibleZ keeps the highest stage already
//   studied active and lets the lower ones rest (one stage at a time).
//   FSRS: the personal parameters and desired retention of the deck preset the
//   cards were studied with are reported, so the app can schedule like Anki did.
//   Reference notes ("BibleZ Stelle", written by the BibleZ export) become the
//   reference card of the collection with the same title, keeping ids and history.
//
// Simple notes (front/back, e.g. "Basic" with the reference on one side and the
// verse on the other) are *converted* (product brief §4.7): the text is chunked
// like a new collection, so they follow the same scheme. They are not exported
// 1:1 again (the user agreed): BibleZ writes chunk notes and a reference note.
//   card "reference → text": its history goes to every chunk's stage-3 card
//     (stage 3 active, lower stages rest), so the verse keeps its schedule
//   card "text → reference": its history goes to the reference card

import { unzipSync } from "fflate";
import { decompress } from "fzstd";
import type { Database, SqlJsStatic } from "sql.js";
import { parseReference, isReference, type Reference } from "../bible/reference";
import { addReferenceCard, createCollection, referenceReady, type CreatedCollection } from "../engine";
import { parseVerses, type Verse } from "../text/parse";
import { nextAnkiId, uid } from "../ids";
import { normalizeFsrsParams } from "../scheduler/fsrs";
import { clampReciteLines, DEFAULT_RECITE_LINES, DEFAULT_SETTINGS, REFERENCE_STAGE, STAGES, type Card, type Collection, type Review, type Segment, type Settings, type Stage } from "../model";
import { REF_FIELD_NAMES } from "./notetype";

export interface AnkiImportOptions {
  now?: number;
  settings?: Settings;
  /** GUIDs already in BibleZ: those notes are skipped (re-import does not duplicate). */
  existingGuids?: Set<string>;
}

export interface AnkiImportReport {
  format: "anki21b" | "anki21" | "anki2";
  collections: { title: string; segments: number; reviews: number }[];
  segments: number;
  reviews: number;
  skippedDuplicates: number;
  /** Simple notes (reference on one side, verse on the other) converted into collections. */
  convertedNotes: number;
  /** Notes that are neither add-on notes nor simple verse notes. */
  ignoredNotes: number;
  /** Overview-table cards (Card 3) – BibleZ has no table. */
  ignoredTableCards: number;
  /** FSRS settings of the Anki preset the imported cards use; null = none with own parameters. */
  fsrs: AnkiFsrsPreset | null;
  /** The cards were scheduled with personal FSRS parameters that the file does not contain. */
  fsrsParamsMissing: boolean;
}

export interface AnkiFsrsPreset {
  preset: string;
  /** 21 FSRS-6 values (FSRS-4.5/5 parameters are converted). */
  params: number[];
  desiredRetention: number;
}

export interface AnkiImportResult {
  created: CreatedCollection[];
  reviews: Review[];
  report: AnkiImportReport;
}

export class AnkiImportError extends Error {
  constructor(public readonly code: "not_anki" | "no_bible_memorizer_notes" | "nothing_new") {
    super(code);
  }
}

const REQUIRED_FIELDS = ["answer", "verse_number", "verse_part", "title"];
const ORD_TO_STAGE: Record<number, Stage> = { 0: 1, 1: 2, 3: 3 };
const TABLE_ORD = 2;

type Row = Record<string, unknown>;

function rows(db: Database, sql: string, params: (string | number)[] = []): Row[] {
  const res = db.exec(sql, params)[0];
  if (!res) return [];
  return res.values.map((v) => Object.fromEntries(res.columns.map((c, i) => [c, v[i]])));
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** Lines in a "front"/"back" field (separated by <br>); "[Beginning]" counts as none. */
export function fieldLines(html: string): number {
  return html.split(/<br\s*\/?>/i).map(cleanField).filter((l) => l && l !== "[Beginning]").length;
}

/**
 * The add-on's "Lines to recite" of a group of notes: the most lines any
 * "back" (and "front") field holds. null when the notes don't show it.
 */
export function detectReciteLines(fields: Record<string, string>[]): number | null {
  const most = Math.max(0, ...fields.map((f) => Math.max(fieldLines(f.back ?? ""), fieldLines(f.front ?? ""))));
  return most > 0 ? clampReciteLines(most) : null;
}

export function cleanField(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
      e[0] === "#" ? String.fromCodePoint(e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e.toLowerCase()] ?? m),
    )
    .replace(/\s+/g, " ")
    .trim();
}

/** Opens the collection inside the package, preferring the newest format. */
function openCollection(SQL: SqlJsStatic, bytes: Uint8Array): { db: Database; format: AnkiImportReport["format"] } {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new AnkiImportError("not_anki");
  }
  if (files["collection.anki21b"]) {
    let db = new SQL.Database(decompress(files["collection.anki21b"]));
    // Schema 18 declares Anki's own "unicase" collation, which sql.js does not know.
    // Drop it from this in-memory copy (reading does not depend on it) and reopen.
    db.exec("PRAGMA writable_schema=ON; UPDATE sqlite_master SET sql = replace(sql, 'COLLATE unicase', '') WHERE sql LIKE '%unicase%'; PRAGMA writable_schema=OFF;");
    db = new SQL.Database(db.export());
    db.exec("REINDEX");
    return { db, format: "anki21b" };
  }
  if (files["collection.anki21"]) return { db: new SQL.Database(files["collection.anki21"]), format: "anki21" };
  if (files["collection.anki2"]) return { db: new SQL.Database(files["collection.anki2"]), format: "anki2" };
  throw new AnkiImportError("not_anki");
}

/** Field names (in order) of every note type: id → names. */
function notetypeFields(db: Database): Map<number, string[]> {
  const found = new Map<number, string[]>();
  const tables = new Set(rows(db, "SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => String(r.name)));
  if (tables.has("notetypes")) {
    const fields = new Map<number, string[]>();
    for (const r of rows(db, "SELECT ntid, ord, name FROM fields ORDER BY ntid, ord")) {
      const id = Number(r.ntid);
      fields.set(id, [...(fields.get(id) ?? []), String(r.name)]);
    }
    for (const [id, names] of fields) found.set(id, names);
  } else {
    const col = rows(db, "SELECT models FROM col")[0];
    const models = JSON.parse(String(col?.models ?? "{}")) as Record<string, { id: number; flds: { name: string; ord: number }[] }>;
    for (const m of Object.values(models)) {
      found.set(Number(m.id), [...m.flds].sort((a, b) => a.ord - b.ord).map((f) => f.name));
    }
  }
  return found;
}

const isBibleMemorizer = (names: string[]) => REQUIRED_FIELDS.every((f) => names.includes(f));
const isReferenceNotetype = (names: string[]) => REF_FIELD_NAMES.every((f) => names.includes(f)) && !isBibleMemorizer(names);

/** Front templates of every note type: id → ord → qfmt. */
function frontTemplates(db: Database, tables: Set<string>): Map<number, Map<number, string>> {
  const out = new Map<number, Map<number, string>>();
  const put = (id: number, ord: number, qfmt: string) => {
    if (!out.has(id)) out.set(id, new Map());
    out.get(id)!.set(ord, qfmt);
  };
  if (tables.has("templates")) {
    for (const r of rows(db, "SELECT ntid, ord, config FROM templates")) {
      try {
        const q = protoFields(r.config as Uint8Array).get(1)?.[0];
        if (q instanceof Uint8Array) put(Number(r.ntid), Number(r.ord), new TextDecoder().decode(q));
      } catch { /* unreadable template: direction unknown */ }
    }
  } else {
    const col = rows(db, "SELECT models FROM col")[0];
    const models = JSON.parse(String(col?.models ?? "{}")) as Record<string, { id: number; tmpls?: { ord: number; qfmt: string }[] }>;
    for (const m of Object.values(models)) for (const t of m.tmpls ?? []) put(Number(m.id), Number(t.ord), String(t.qfmt));
  }
  return out;
}

/** True when a card template shows the field (not only tests for it with {{#…}}). */
function showsField(qfmt: string, field: string): boolean {
  const esc = field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\{\\{(?:[^#/^}]*:)?\\s*${esc}\\s*\\}\\}`).test(qfmt);
}

/** Field HTML as plain text that keeps line breaks (for verse numbers on new lines). */
function fieldText(html: string): string {
  return html
    .replace(/<br\s*\/?>|<\/(?:div|p|li)>/gi, "\n")
    .split("\n")
    .map(cleanField)
    .filter(Boolean)
    .join("\n");
}

const REFERENCE_MAX_LENGTH = 40;

/** "Joh 3,16" or "Joh 3,16 (Luther)": the reference in a field, without notes in brackets. */
function referenceIn(field: string): { title: string; ref: Reference } | null {
  const text = cleanField(field);
  if (!text || text.length > REFERENCE_MAX_LENGTH) return null;
  for (const candidate of [text, text.replace(/\s*[([].*?[)\]]\s*/g, " ").trim()]) {
    const ref = parseReference(candidate);
    if (isReference(ref)) return { title: candidate, ref };
  }
  return null;
}

export interface SimpleVerseNote {
  title: string;
  reference: Reference;
  verses: Verse[];
  referenceField: string;
  textField: string;
}

/**
 * A simple note is a verse card when exactly one field holds a reference and
 * another one at least three words of text (cloze notes are left out).
 */
export function simpleVerseNote(fields: Record<string, string>): SimpleVerseNote | null {
  const refs = Object.entries(fields).flatMap(([name, value]) => {
    const r = referenceIn(value);
    return r ? [{ name, ...r }] : [];
  });
  if (refs.length !== 1) return null;
  const { name: referenceField, title, ref } = refs[0]!;
  const texts = Object.entries(fields)
    .filter(([name, value]) => name !== referenceField && cleanField(value).split(" ").length >= 3 && !/\{\{c\d+::/.test(value))
    .sort((a, b) => cleanField(b[1]).length - cleanField(a[1]).length);
  const text = texts[0];
  if (!text) return null;
  const verses = simpleVerses(fieldText(text[1]), ref);
  if (!verses.length) return null;
  return { title, reference: ref, verses, referenceField, textField: text[0] };
}

/** "… haben. (Joh 3,16)" → "… haben." (line breaks are kept) */
function stripTrailingReference(text: string): string {
  const trailing = text.trim().match(/^([\s\S]*\S)\s*[([]([^()[\]]+)[)\]]$/);
  return trailing && isReference(parseReference(trailing[2]!)) ? trailing[1]! : text.trim();
}

/** "16 Also hat Gott …" → "Also hat Gott …", on one line, without a trailing reference. */
function stripMarks(text: string, verseNumber: string | null): string {
  let t = stripTrailingReference(text).replace(/\s+/g, " ").trim();
  if (verseNumber && t.startsWith(`${verseNumber} `)) t = t.slice(verseNumber.length + 1).trim();
  return t;
}

/** The verses of a simple note: one for a single verse, split by verse numbers for a range. */
function simpleVerses(text: string, ref: Reference): Verse[] {
  const start = ref.startVerse === null ? null : String(ref.startVerse);
  const single = start !== null && ref.endChapter === ref.startChapter && (ref.endVerse ?? ref.startVerse) === ref.startVerse;
  if (!single) {
    const parsed = parseVerses(stripTrailingReference(text));
    if (parsed.length >= 2 && (start === null || parsed[0]!.number === start)) {
      return parsed.map((v) => ({ number: v.number, text: v.text })).filter((v) => v.text);
    }
  }
  const flat = stripMarks(text, start);
  return flat ? [{ number: start ?? "1", text: flat }] : [];
}

/** The add-on's sort field "id" is "<creation ms>-<index>". */
function sortKey(idField: string, noteId: number): [number, number] {
  const m = idField.match(/^(\d+)-(\d+)$/);
  return m ? [Number(m[1]), Number(m[2])] : [noteId, 0];
}

interface RevlogRow {
  id: number;
  cid: number;
  ease: number;
  ivl: number;
  type: number;
  time: number;
}

/** Anki revlog → BibleZ reviews for one card. */
function convertRevlog(entries: RevlogRow[], cardId: string, usedIds: Set<string>): Review[] {
  let reviews: Review[] = [];
  for (const e of entries.sort((a, b) => a.id - b.id)) {
    if (e.ease === 0) {
      // manual entry: a reset ("forget", ivl 0) starts the card from scratch;
      // other manual changes (set due date, reschedule) leave the history as it is
      if (e.type === 4 && e.ivl === 0) reviews = [];
      continue;
    }
    let id = uid(e.id);
    while (usedIds.has(id)) id = uid(e.id);
    usedIds.add(id);
    reviews.push({ id, cardId, reviewedAt: e.id, rating: e.ease === 1 ? "again" : "good", durationMs: Math.max(0, Math.min(e.time, 600_000)), answerMode: "anki" });
  }
  return reviews;
}

// ------------------------------------------------------------ FSRS preset

/** Minimal protobuf reader for the deck/preset blobs of schema 18. */
function protoFields(bytes: Uint8Array): Map<number, (number | Uint8Array)[]> {
  const out = new Map<number, (number | Uint8Array)[]>();
  let i = 0;
  const varint = () => {
    let value = 0;
    let factor = 1;
    for (;;) {
      const b = bytes[i++];
      if (b === undefined) throw new Error("truncated");
      value += (b & 0x7f) * factor;
      if (b < 0x80) return value;
      factor *= 128;
    }
  };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (i < bytes.length) {
    const key = varint();
    const field = Math.floor(key / 8);
    let value: number | Uint8Array;
    switch (key & 7) {
      case 0: value = varint(); break;
      case 1: value = view.getFloat64(i, true); i += 8; break;
      case 2: { const n = varint(); value = bytes.subarray(i, i + n); i += n; break; }
      case 5: value = view.getFloat32(i, true); i += 4; break;
      default: throw new Error("unsupported wire type");
    }
    out.set(field, [...(out.get(field) ?? []), value]);
  }
  return out;
}

function packedFloats(v: number | Uint8Array | undefined): number[] {
  if (!(v instanceof Uint8Array) || v.length % 4) return [];
  const view = new DataView(v.buffer, v.byteOffset, v.byteLength);
  return Array.from({ length: v.length / 4 }, (_, k) => Math.round(view.getFloat32(k * 4, true) * 1e4) / 1e4);
}

interface RawPreset { name: string; params: number[]; desiredRetention: number }

/** Deck id → preset id, and preset id → its FSRS settings (newest parameter version first). */
function readPresets(db: Database, tables: Set<string>): { deckPreset: Map<number, number>; presets: Map<number, RawPreset> } {
  const deckPreset = new Map<number, number>();
  const presets = new Map<number, RawPreset>();
  const pick = (...candidates: (number[] | undefined)[]): number[] => candidates.find((c) => c && c.length > 0) ?? [];
  if (tables.has("deck_config")) {
    for (const r of rows(db, "SELECT id, kind FROM decks")) {
      try {
        const normal = protoFields(r.kind as Uint8Array).get(1)?.[0];
        if (normal instanceof Uint8Array) deckPreset.set(Number(r.id), Number(protoFields(normal).get(1)?.[0] ?? 1));
      } catch { /* unreadable deck: default preset */ }
    }
    for (const r of rows(db, "SELECT id, name, config FROM deck_config")) {
      try {
        const f = protoFields(r.config as Uint8Array);
        const dr = f.get(37)?.[0];
        presets.set(Number(r.id), {
          name: String(r.name),
          params: pick(packedFloats(f.get(6)?.[0]), packedFloats(f.get(5)?.[0]), packedFloats(f.get(3)?.[0])),
          desiredRetention: typeof dr === "number" && dr > 0 ? Math.round(dr * 1000) / 1000 : 0.9,
        });
      } catch { /* unreadable preset: ignored */ }
    }
  } else {
    const col = rows(db, "SELECT decks, dconf FROM col")[0];
    const decks = JSON.parse(String(col?.decks ?? "{}")) as Record<string, { id: number; conf?: number; dyn?: number }>;
    for (const d of Object.values(decks)) if (!d.dyn) deckPreset.set(Number(d.id), Number(d.conf ?? 1));
    type Dconf = { id: number; name: string; fsrsParams6?: number[]; fsrsParams5?: number[]; fsrsWeights?: number[]; desiredRetention?: number };
    for (const c of Object.values(JSON.parse(String(col?.dconf ?? "{}")) as Record<string, Dconf>)) {
      presets.set(Number(c.id), { name: String(c.name), params: pick(c.fsrsParams6, c.fsrsParams5, c.fsrsWeights), desiredRetention: c.desiredRetention ?? 0.9 });
    }
  }
  return { deckPreset, presets };
}

/** The preset with own FSRS parameters that most of the imported cards belong to. */
function fsrsPresetOf(db: Database, tables: Set<string>, cards: Row[]): AnkiFsrsPreset | null {
  const { deckPreset, presets } = readPresets(db, tables);
  const votes = new Map<number, number>();
  for (const c of cards) {
    const deck = Number(c.odid) || Number(c.did);
    const preset = deckPreset.get(deck) ?? 1;
    votes.set(preset, (votes.get(preset) ?? 0) + 1);
  }
  for (const [id] of [...votes].sort((a, b) => b[1] - a[1])) {
    const p = presets.get(id);
    if (!p?.params.length) continue;
    try {
      return { preset: p.name, params: normalizeFsrsParams(p.params), desiredRetention: p.desiredRetention };
    } catch { /* invalid parameters: try the next preset */ }
  }
  return null;
}

/** Card memory states written with a non-default decay mean personal parameters were in use. */
function usedPersonalParams(cards: Row[]): boolean {
  return cards.some((c) => {
    try {
      const decay = (JSON.parse(String(c.data || "{}")) as { decay?: number }).decay;
      return typeof decay === "number" && Math.abs(decay - 0.1542) > 0.001 && Math.abs(decay - 0.5) > 0.001;
    } catch {
      return false;
    }
  });
}

export function importAnkiPackage(SQL: SqlJsStatic, bytes: Uint8Array, options: AnkiImportOptions = {}): AnkiImportResult {
  const now = options.now ?? Date.now();
  const settings = options.settings ?? DEFAULT_SETTINGS;
  const existing = options.existingGuids ?? new Set<string>();
  const { db, format } = openCollection(SQL, bytes);
  try {
    const allFields = notetypeFields(db);
    const tables = new Set(rows(db, "SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => String(r.name)));
    const notetypes = new Map([...allFields].filter(([, names]) => isBibleMemorizer(names)));
    const refNotetypes = new Map([...allFields].filter(([, names]) => isReferenceNotetype(names)));
    const allNotes = rows(db, "SELECT id, mid, guid, flds FROM notes ORDER BY id");
    const fieldsOf = (n: Row): Record<string, string> => {
      const names = allFields.get(Number(n.mid)) ?? [];
      const values = String(n.flds).split("\x1f");
      return Object.fromEntries(names.map((name, i) => [name, values[i] ?? ""]));
    };
    const notes = allNotes.filter((n) => notetypes.has(Number(n.mid)));
    const refNotes = allNotes.filter((n) => refNotetypes.has(Number(n.mid)));
    const simpleNotes = allNotes
      .filter((n) => !notetypes.has(Number(n.mid)) && !refNotetypes.has(Number(n.mid)))
      .flatMap((n) => {
        const verse = simpleVerseNote(fieldsOf(n));
        return verse ? [{ id: Number(n.id), mid: Number(n.mid), guid: String(n.guid), verse }] : [];
      });
    if (!notes.length && !simpleNotes.length) throw new AnkiImportError("no_bible_memorizer_notes");

    const report: AnkiImportReport = {
      format, collections: [], segments: 0, reviews: 0, skippedDuplicates: 0, convertedNotes: 0,
      ignoredNotes: allNotes.length - notes.length - refNotes.length - simpleNotes.length, ignoredTableCards: 0, fsrs: null, fsrsParamsMissing: false,
    };

    // cards and revlog of the relevant notes
    const noteIds = new Set([...notes, ...refNotes, ...simpleNotes].map((n) => Number(n.id)));
    const cardsByNote = new Map<number, Row[]>();
    const relevantCards: Row[] = [];
    for (const c of rows(db, "SELECT id, nid, ord, did, odid, data FROM cards")) {
      const nid = Number(c.nid);
      if (!noteIds.has(nid)) continue;
      cardsByNote.set(nid, [...(cardsByNote.get(nid) ?? []), c]);
      relevantCards.push(c);
    }
    report.fsrs = fsrsPresetOf(db, tables, relevantCards);
    report.fsrsParamsMissing = !report.fsrs && usedPersonalParams(relevantCards);
    const revlogByCard = new Map<number, RevlogRow[]>();
    for (const r of rows(db, "SELECT id, cid, ease, ivl, type, time FROM revlog")) {
      const e = { id: Number(r.id), cid: Number(r.cid), ease: Number(r.ease), ivl: Number(r.ivl), type: Number(r.type), time: Number(r.time) };
      revlogByCard.set(e.cid, [...(revlogByCard.get(e.cid) ?? []), e]);
    }

    // group notes by title, in the add-on's order
    type Parsed = { id: number; mid: number; guid: string; f: Record<string, string>; key: [number, number] };
    const groups = new Map<string, Parsed[]>();
    for (const n of notes) {
      const f = fieldsOf(n);
      const title = cleanField(f.title ?? "") || "Anki";
      const parsed = { id: Number(n.id), mid: Number(n.mid), guid: String(n.guid), f, key: sortKey(cleanField(f.id ?? ""), Number(n.id)) };
      groups.set(title, [...(groups.get(title) ?? []), parsed]);
    }

    const created: CreatedCollection[] = [];
    const allReviews: Review[] = [];
    const usedReviewIds = new Set<string>();
    const reviewsOfAnkiCard = (ankiCardId: number, cardId: string) => convertRevlog([...(revlogByCard.get(ankiCardId) ?? [])], cardId, usedReviewIds);
    const firstAt = (reviews: Review[]) => reviews.reduce<number | null>((m, r) => (m === null || r.reviewedAt < m ? r.reviewedAt : m), null);

    // reference notes written by the BibleZ export, by title
    const refByTitle = new Map<string, Row>();
    for (const n of refNotes) {
      const title = cleanField(fieldsOf(n).title ?? "");
      if (title && !existing.has(String(n.guid)) && !refByTitle.has(title)) refByTitle.set(title, n);
    }

    for (const [title, group] of groups) {
      group.sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.id - b.id);
      const fresh = group.filter((n) => !existing.has(n.guid));
      report.skippedDuplicates += group.length - fresh.length;
      if (!fresh.length) continue;

      const createdAt = Math.min(...fresh.map((n) => n.key[0]));
      const verseNumbers = fresh.map((n) => cleanField(n.f.verse_number ?? "") || "1");
      const allZero = verseNumbers.every((v) => v === "0");
      const collection: Collection = {
        id: uid(createdAt),
        title,
        kind: new Set(verseNumbers).size === 1 ? "verse" : "passage",
        translation: null,
        source: "custom",
        learnReference: true,
        createdAt,
        ankiDeckId: nextAnkiId(now),
        ankiNotetypeId: fresh[0]!.mid,
        // the whole group (not only new notes) shows how many lines were used
        reciteLines: detectReciteLines(group.map((n) => n.f)) ?? settings.reciteLines ?? DEFAULT_RECITE_LINES,
      };
      const segments: Segment[] = [];
      const cards: Card[] = [];
      let collectionReviews = 0;

      fresh.forEach((n, position) => {
        const verseNumber = allZero ? "1" : verseNumbers[position]!;
        let text = cleanField(n.f.answer ?? "");
        const prefix = new RegExp(`^${verseNumber.replace(/[^\w]/g, "\\$&")}\\s+`);
        if (prefix.test(text)) text = text.replace(prefix, "");
        const segment: Segment = {
          id: uid(createdAt), collectionId: collection.id, position, verseNumber,
          part: cleanField(n.f.verse_part ?? "") || "a", text, ankiNoteId: n.id, ankiGuid: n.guid,
        };
        segments.push(segment);

        // one card per stage, with the Anki card id where Anki had generated it
        const ankiCards = cardsByNote.get(n.id) ?? [];
        report.ignoredTableCards += ankiCards.filter((c) => Number(c.ord) === TABLE_ORD).length;
        const perStage = new Map<Stage, { card: Card; reviews: Review[] }>();
        for (const stage of STAGES) {
          const anki = ankiCards.find((c) => ORD_TO_STAGE[Number(c.ord)] === stage);
          const card: Card = { id: uid(createdAt), segmentId: segment.id, stage, ankiCardId: anki ? Number(anki.id) : nextAnkiId(now), unlockedAt: null, retiredAt: null };
          const reviews = anki ? convertRevlog(revlogByCard.get(Number(anki.id)) ?? [], card.id, usedReviewIds) : [];
          perStage.set(stage, { card, reviews });
        }

        // one stage at a time: the highest stage already studied stays active
        const studied = STAGES.filter((s) => perStage.get(s)!.reviews.length > 0);
        const active: Stage = studied.length ? studied[studied.length - 1]! : 1;
        for (const stage of STAGES) {
          const { card, reviews } = perStage.get(stage)!;
          const firstReview = reviews[0]?.reviewedAt ?? null;
          if (settings.allStagesAtOnce) {
            card.unlockedAt = firstReview ?? now;
          } else if (stage < active) {
            card.unlockedAt = firstReview ?? createdAt;
            card.retiredAt = now;
          } else if (stage === active) {
            card.unlockedAt = firstReview ?? now;
          }
          cards.push(card);
          allReviews.push(...reviews);
          collectionReviews += reviews.length;
        }
      });

      // the collection's reference card, as exported by BibleZ
      const refNote = refByTitle.get(title);
      if (refNote) {
        const anki = (cardsByNote.get(Number(refNote.id)) ?? [])[0];
        const card: Card = {
          id: uid(createdAt), segmentId: segments[0]!.id, stage: REFERENCE_STAGE,
          ankiCardId: anki ? Number(anki.id) : nextAnkiId(now), unlockedAt: null, retiredAt: null,
        };
        const reviews = anki ? reviewsOfAnkiCard(Number(anki.id), card.id) : [];
        card.unlockedAt = settings.allStagesAtOnce ? (firstAt(reviews) ?? now) : (firstAt(reviews) ?? (referenceReady(cards) ? now : null));
        collection.ankiRefNoteId = Number(refNote.id);
        collection.ankiRefGuid = String(refNote.guid);
        cards.push(card);
        allReviews.push(...reviews);
        collectionReviews += reviews.length;
      }

      created.push({ collection, segments, cards });
      report.collections.push({ title, segments: segments.length, reviews: collectionReviews });
      report.segments += segments.length;
      report.reviews += collectionReviews;
    }

    // simple notes: converted into the same scheme as a new collection
    const templates = frontTemplates(db, tables);
    for (const n of simpleNotes) {
      if (existing.has(n.guid)) {
        report.skippedDuplicates++;
        continue;
      }
      const { verse } = n;
      const made = createCollection(
        { title: verse.title, verses: verse.verses, source: "custom", reciteLines: settings.reciteLines },
        now,
        settings,
      );
      const { collection, segments, cards } = made;
      collection.createdAt = n.id; // Anki note id = creation time: keeps the user's order
      collection.ankiSourceGuid = n.guid;
      if (!cards.some((c) => c.stage === REFERENCE_STAGE)) cards.push(addReferenceCard(collection, segments, now, settings));

      // direction of each Anki card: which field its front shows
      const fronts = templates.get(n.mid);
      const direction = (ord: number): "toText" | "toReference" | null => {
        const q = fronts?.get(ord);
        if (q === undefined) return ord === 0 ? "toText" : null;
        const ref = showsField(q, verse.referenceField);
        const text = showsField(q, verse.textField);
        return ref && !text ? "toText" : text && !ref ? "toReference" : null;
      };
      const ankiCards = cardsByNote.get(n.id) ?? [];
      const most = (dir: "toText" | "toReference") =>
        ankiCards.filter((c) => direction(Number(c.ord)) === dir)
          .sort((a, b) => (revlogByCard.get(Number(b.id))?.length ?? 0) - (revlogByCard.get(Number(a.id))?.length ?? 0))[0];
      let collectionReviews = 0;

      // reference → text: the verse keeps its schedule on stage 3 of every chunk
      const toText = most("toText");
      if (toText) {
        const stage3 = cards.filter((c) => c.stage === 3);
        const copies = stage3.map((c) => reviewsOfAnkiCard(Number(toText.id), c.id));
        const first = firstAt(copies.flat());
        if (first !== null) {
          for (const c of cards) {
            if (c.stage === 1 || c.stage === 2) {
              c.unlockedAt = Math.min(c.unlockedAt ?? first, first);
              c.retiredAt = settings.allStagesAtOnce ? null : now;
            } else if (c.stage === 3) {
              c.unlockedAt = first;
            }
          }
          for (const r of copies) {
            allReviews.push(...r);
            collectionReviews += r.length;
          }
        }
      }

      // text → reference: the reference card keeps the history (and ids are new: no 1:1 export)
      const ref = cards.find((c) => c.stage === REFERENCE_STAGE)!;
      const toReference = most("toReference");
      const refReviews = toReference ? reviewsOfAnkiCard(Number(toReference.id), ref.id) : [];
      allReviews.push(...refReviews);
      collectionReviews += refReviews.length;
      ref.unlockedAt = firstAt(refReviews) ?? (settings.allStagesAtOnce || referenceReady(cards) ? now : null);

      created.push(made);
      report.convertedNotes++;
      report.collections.push({ title: collection.title, segments: segments.length, reviews: collectionReviews });
      report.segments += segments.length;
      report.reviews += collectionReviews;
    }

    if (!created.length) throw new AnkiImportError("nothing_new");
    return { created, reviews: allReviews, report };
  } finally {
    db.close();
  }
}
