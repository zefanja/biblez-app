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
import { splitWords } from "../text/words";
import { nextAnkiId, uid } from "../ids";
import { normalizeFsrsParams } from "../scheduler/fsrs";
import { clampReciteLines, DEFAULT_RECITE_LINES, DEFAULT_SETTINGS, REFERENCE_STAGE, SHORT_COLLECTION_SEGMENTS, SHORT_GROUP, STAGES, type Card, type Collection, type Review, type Segment, type Settings, type Stage } from "../model";
import { REF_FIELD_NAMES } from "./notetype";
import type { AnkiNotetypeLayout } from "../model";

export interface AnkiImportOptions {
  now?: number;
  settings?: Settings;
  /** GUIDs already in BibleZ: those notes are skipped (re-import does not duplicate). */
  existingGuids?: Set<string>;
}

export interface AnkiImportReport {
  format: "anki21b" | "anki21" | "anki2";
  collections: { title: string; segments: number; reviews: number; group: string | null }[];
  /** Collections with fewer than SHORT_COLLECTION_SEGMENTS chunks, shown together in SHORT_GROUP. */
  shortCollections: number;
  segments: number;
  reviews: number;
  skippedDuplicates: number;
  /** Simple notes (reference on one side, verse on the other) converted into collections. */
  convertedNotes: number;
  /**
   * Simple notes of a verse that the file also has as add-on notes: not converted
   * a second time, their "text → reference" history goes to that collection's reference card.
   */
  mergedNotes: number;
  /** Lines of the LPCG add-on ("Lyrics/Poetry Cloze Generator"), taken over as chunks. */
  lpcgLines: number;
  /**
   * LPCG poems whose lines are not all in the file (Sequence not 1…n): not imported,
   * the chunks would not fit together.
   */
  lpcgIncomplete: { title: string; lines: number[] }[];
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
  /** Shape of the file's add-on note types: store them so exports match (saveImport). */
  notetypes: AnkiNotetypeLayout[];
}

export class AnkiImportError extends Error {
  constructor(public readonly code: "not_anki" | "no_bible_memorizer_notes" | "nothing_new") {
    super(code);
  }
}

const REQUIRED_FIELDS = ["answer", "verse_number", "verse_part", "title"];
/** The add-on's usual order; a note type is checked by template content (templateRole) first. */
const ORD_TO_STAGE: Record<number, Stage | "table"> = { 0: 1, 1: 2, 2: "table", 3: 3 };

/**
 * What an add-on template asks, from its front: Card 1 masks word endings,
 * Card 2 shows first letters, Card 3 the table, Card 4 only the context.
 * Older add-on versions name the templates differently, so names don't count.
 */
export function templateRole(qfmt: string): Stage | "table" | null {
  if (/\{\{[#^]?\s*last_letters\s*\}\}/.test(qfmt)) return 1;
  if (/\{\{\s*first_letters\s*\}\}/.test(qfmt)) return 2;
  if (/\{\{[#^]?\s*table\s*\}\}/.test(qfmt)) return "table";
  if (/\{\{\s*front\s*\}\}/.test(qfmt)) return 3;
  return null;
}

/** ord → stage of a note type (its templates by content, else the usual order). */
export function ordRoles(layout: Pick<AnkiNotetypeLayout, "templates"> | undefined): Map<number, Stage | "table"> {
  const roles = new Map<number, Stage | "table">();
  layout?.templates.forEach((t, ord) => {
    const role = templateRole(t.qfmt);
    if (role !== null && ![...roles.values()].includes(role)) roles.set(ord, role);
  });
  if (roles.size < 3) return new Map(Object.entries(ORD_TO_STAGE).map(([o, r]) => [Number(o), r]));
  return roles;
}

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

const decode = (v: number | Uint8Array | undefined) => (v instanceof Uint8Array ? new TextDecoder().decode(v) : "");

/** The exact shape of note types (fields, templates, styling), by id. */
function readLayouts(db: Database, tables: Set<string>, ids: Iterable<number>): AnkiNotetypeLayout[] {
  const wanted = new Set(ids);
  const out: AnkiNotetypeLayout[] = [];
  if (tables.has("notetypes")) {
    for (const r of rows(db, "SELECT id, name, config FROM notetypes")) {
      const id = Number(r.id);
      if (!wanted.has(id)) continue;
      try {
        const cfg = protoFields(r.config as Uint8Array);
        const fields = rows(db, "SELECT name FROM fields WHERE ntid = ? ORDER BY ord", [id]).map((f) => String(f.name));
        const templates = rows(db, "SELECT name, config FROM templates WHERE ntid = ? ORDER BY ord", [id]).map((t) => {
          const tc = protoFields(t.config as Uint8Array);
          return { name: String(t.name), qfmt: decode(tc.get(1)?.[0]), afmt: decode(tc.get(2)?.[0]) };
        });
        out.push({ id, name: String(r.name), fields, sortField: Number(cfg.get(2)?.[0] ?? 0), css: decode(cfg.get(3)?.[0]), templates });
      } catch { /* unreadable note type: exported in BibleZ's own shape */ }
    }
  } else {
    const col = rows(db, "SELECT models FROM col")[0];
    type Model = { id: number; name: string; sortf?: number; css?: string; flds: { name: string; ord: number }[]; tmpls: { name: string; ord: number; qfmt: string; afmt: string }[] };
    for (const m of Object.values(JSON.parse(String(col?.models ?? "{}")) as Record<string, Model>)) {
      if (!wanted.has(Number(m.id))) continue;
      out.push({
        id: Number(m.id), name: String(m.name), sortField: Number(m.sortf ?? 0), css: String(m.css ?? ""),
        fields: [...m.flds].sort((a, b) => a.ord - b.ord).map((f) => f.name),
        templates: [...m.tmpls].sort((a, b) => a.ord - b.ord).map((t) => ({ name: t.name, qfmt: t.qfmt, afmt: t.afmt })),
      });
    }
  }
  return out;
}

/**
 * The add-on note types of an Anki package, without importing anything: lets
 * the app repair collections imported before it kept them (see saveAnkiNotetypes).
 */
export function ankiNotetypeLayouts(SQL: SqlJsStatic, bytes: Uint8Array): AnkiNotetypeLayout[] {
  const { db } = openCollection(SQL, bytes);
  try {
    const tables = new Set(rows(db, "SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => String(r.name)));
    const ids = [...notetypeFields(db)].filter(([, names]) => isBibleMemorizer(names)).map(([id]) => id);
    return readLayouts(db, tables, ids);
  } finally {
    db.close();
  }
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

/** Emojis (also keycaps like 7️⃣ and joined ones like 🧑‍🤝‍🧑), e.g. as a memory aid after a reference. */
const withoutEmojis = (s: string) =>
  s.replace(/[0-9#*]\uFE0F?\u20E3/gu, "").replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").replace(/\s+/g, " ").trim();

/**
 * "Joh 3,16", "Joh 3,16 (Luther)" or "Sprüche 12,27 🦌": the reference in a
 * field. The title keeps an emoji (the learner's memory aid), notes in brackets go.
 */
export function referenceIn(field: string): { title: string; ref: Reference } | null {
  const text = cleanField(field);
  if (!text || text.length > REFERENCE_MAX_LENGTH) return null;
  const noBrackets = text.replace(/\s*[([].*?[)\]]\s*/g, " ").trim();
  for (const [candidate, title] of [[text, text], [noBrackets, noBrackets], [withoutEmojis(noBrackets), noBrackets]] as const) {
    const ref = parseReference(candidate);
    if (isReference(ref)) return { title, ref };
  }
  return null;
}

/** Same passage (book, chapters, verses), however it is written. */
const referenceKey = (r: Reference) => [r.book, r.startChapter, r.startVerse, r.endChapter, r.endVerse].join("|");

/** Fields of the "Lyrics/Poetry Cloze Generator" (LPCG) add-on: one note per line. */
const LPCG_FIELDS = ["Line", "Context", "Title", "Sequence"];
const isLpcg = (names: string[]) => LPCG_FIELDS.every((f) => names.includes(f));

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
    .filter(([name, value]) => name !== referenceField && splitWords(cleanField(value)).length >= 3 && !/\{\{c\d+::/.test(value))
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
    const layouts = readLayouts(db, tables, notetypes.keys());
    const rolesOf = new Map([...notetypes.keys()].map((id) => [id, ordRoles(layouts.find((l) => l.id === id))]));
    const refNotetypes = new Map([...allFields].filter(([, names]) => isReferenceNotetype(names)));
    const allNotes = rows(db, "SELECT id, mid, guid, flds FROM notes ORDER BY id");
    const fieldsOf = (n: Row): Record<string, string> => {
      const names = allFields.get(Number(n.mid)) ?? [];
      const values = String(n.flds).split("\x1f");
      return Object.fromEntries(names.map((name, i) => [name, values[i] ?? ""]));
    };
    const notes = allNotes.filter((n) => notetypes.has(Number(n.mid)));
    // converted notes (simple, LPCG) go into the file's add-on note type, if it has one,
    // so the user's Anki does not get a second "Bible Memorizer" note type on export
    const usersNotetype = layouts.find((l) => notes.some((n) => Number(n.mid) === l.id))?.id ?? layouts[0]?.id ?? null;
    const refNotes = allNotes.filter((n) => refNotetypes.has(Number(n.mid)));
    const lpcgNotetypes = new Set([...allFields].filter(([, names]) => isLpcg(names)).map(([id]) => id));
    const lpcgNotes = allNotes.filter((n) => lpcgNotetypes.has(Number(n.mid)));
    const simpleNotes = allNotes
      .filter((n) => !notetypes.has(Number(n.mid)) && !refNotetypes.has(Number(n.mid)) && !lpcgNotetypes.has(Number(n.mid)))
      .flatMap((n) => {
        const verse = simpleVerseNote(fieldsOf(n));
        return verse ? [{ id: Number(n.id), mid: Number(n.mid), guid: String(n.guid), verse }] : [];
      });
    if (!notes.length && !simpleNotes.length && !lpcgNotes.length) throw new AnkiImportError("no_bible_memorizer_notes");

    const report: AnkiImportReport = {
      format, collections: [], segments: 0, reviews: 0, skippedDuplicates: 0, convertedNotes: 0, mergedNotes: 0, lpcgLines: 0, lpcgIncomplete: [], shortCollections: 0,
      ignoredNotes: allNotes.length - notes.length - refNotes.length - simpleNotes.length - lpcgNotes.length,
      ignoredTableCards: 0, fsrs: null, fsrsParamsMissing: false,
    };

    // cards and revlog of the relevant notes
    const noteIds = new Set([...notes, ...refNotes, ...simpleNotes, ...lpcgNotes].map((n) => Number(n.id)));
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

    /** A chunk studied on stage 3 elsewhere: stage 3 active from its first review, stages 1 and 2 rest. */
    const startOnStage3 = (cards: Card[], first: number) => {
      for (const c of cards) {
        if (c.stage === 1 || c.stage === 2) {
          c.unlockedAt = Math.min(c.unlockedAt ?? first, first);
          // resting since stage 3 began (not since the import: history charts read this)
          c.retiredAt = settings.allStagesAtOnce ? null : first;
        } else if (c.stage === 3) {
          c.unlockedAt = first;
        }
      }
    };
    const addToReport = (title: string, segments: number, reviews: number) => {
      report.collections.push({ title, segments, reviews, group: null });
      report.segments += segments;
      report.reviews += reviews;
    };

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
      // text pasted without a verse number gets "1" (or "0") from the add-on: for a
      // single verse the title tells the real one ("Römer 4,20" → 20)
      const named = referenceIn(title)?.ref;
      const singleVerse = named && named.startVerse !== null && named.startChapter === named.endChapter && (named.endVerse ?? named.startVerse) === named.startVerse;
      const renumber = singleVerse && new Set(verseNumbers).size === 1 && (verseNumbers[0] === "1" || verseNumbers[0] === "0") ? String(named.startVerse) : null;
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
        const fieldNumber = allZero ? "1" : verseNumbers[position]!;
        const verseNumber = renumber ?? fieldNumber;
        let text = cleanField(n.f.answer ?? "");
        for (const number of new Set([fieldNumber, verseNumber])) {
          const prefix = new RegExp(`^${number.replace(/[^\w]/g, "\\$&")}\\s+`);
          if (prefix.test(text)) text = text.replace(prefix, "");
        }
        const segment: Segment = {
          id: uid(createdAt), collectionId: collection.id, position, verseNumber,
          part: cleanField(n.f.verse_part ?? "") || "a", text, ankiNoteId: n.id, ankiGuid: n.guid,
        };
        segments.push(segment);

        // one card per stage, with the Anki card id where Anki had generated it
        const ankiCards = cardsByNote.get(n.id) ?? [];
        const roles = rolesOf.get(n.mid)!;
        report.ignoredTableCards += ankiCards.filter((c) => roles.get(Number(c.ord)) === "table").length;
        const perStage = new Map<Stage, { card: Card; reviews: Review[] }>();
        for (const stage of STAGES) {
          const anki = ankiCards.find((c) => roles.get(Number(c.ord)) === stage);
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
            // resting since the next studied stage began (not since the import: history charts read this)
            const nextStart = Math.min(...STAGES.filter((s) => s > stage).map((s) => perStage.get(s)!.reviews[0]?.reviewedAt ?? Infinity));
            card.unlockedAt = firstReview ?? Math.min(createdAt, nextStart);
            card.retiredAt = Number.isFinite(nextStart) ? Math.max(nextStart, card.unlockedAt) : now;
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
      report.collections.push({ title, segments: segments.length, reviews: collectionReviews, group: null });
      report.segments += segments.length;
      report.reviews += collectionReviews;
    }

    // add-on collections by reference: a simple note of the same verse is merged into them
    const addonByReference = new Map<string, CreatedCollection>();
    for (const c of created) {
      const r = referenceIn(c.collection.title);
      if (r && !addonByReference.has(referenceKey(r.ref))) addonByReference.set(referenceKey(r.ref), c);
    }

    // simple notes: converted into the same scheme as a new collection
    const templates = frontTemplates(db, tables);
    for (const n of simpleNotes) {
      if (existing.has(n.guid)) {
        report.skippedDuplicates++;
        continue;
      }
      const { verse } = n;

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
      const toText = most("toText");
      const toReference = most("toReference");

      // the same verse as add-on notes: no second copy; it gains the reference card instead
      const addon = addonByReference.get(referenceKey(verse.reference));
      if (addon) {
        let ref = addon.cards.find((c) => c.stage === REFERENCE_STAGE);
        if (!ref) {
          ref = addReferenceCard(addon.collection, addon.segments, now, settings);
          addon.cards.push(ref);
        }
        addon.collection.ankiSourceGuid ??= n.guid;
        const studied = toReference && !allReviews.some((r) => r.cardId === ref!.id);
        const refReviews = studied ? reviewsOfAnkiCard(Number(toReference.id), ref.id) : [];
        allReviews.push(...refReviews);
        ref.unlockedAt ??= firstAt(refReviews) ?? (settings.allStagesAtOnce || referenceReady(addon.cards) ? now : null);
        const entry = report.collections.find((c) => c.title === addon.collection.title);
        if (entry) entry.reviews += refReviews.length;
        report.reviews += refReviews.length;
        report.mergedNotes++;
        continue;
      }

      const made = createCollection(
        { title: verse.title, verses: verse.verses, source: "custom", reciteLines: settings.reciteLines },
        now,
        settings,
      );
      const { collection, segments, cards } = made;
      collection.createdAt = n.id; // Anki note id = creation time: keeps the user's order
      collection.ankiSourceGuid = n.guid;
      collection.ankiNotetypeId = usersNotetype;
      if (!cards.some((c) => c.stage === REFERENCE_STAGE)) cards.push(addReferenceCard(collection, segments, now, settings));
      let collectionReviews = 0;

      // reference → text: the verse keeps its schedule on stage 3 of every chunk
      if (toText) {
        const copies = cards.filter((c) => c.stage === 3).map((c) => reviewsOfAnkiCard(Number(toText.id), c.id));
        const first = firstAt(copies.flat());
        if (first !== null) {
          startOnStage3(cards, first);
          for (const r of copies) {
            allReviews.push(...r);
            collectionReviews += r.length;
          }
        }
      }

      // text → reference: the reference card keeps the history (and ids are new: no 1:1 export)
      const ref = cards.find((c) => c.stage === REFERENCE_STAGE)!;
      const refReviews = toReference ? reviewsOfAnkiCard(Number(toReference.id), ref.id) : [];
      allReviews.push(...refReviews);
      collectionReviews += refReviews.length;
      ref.unlockedAt = firstAt(refReviews) ?? (settings.allStagesAtOnce || referenceReady(cards) ? now : null);

      created.push(made);
      report.convertedNotes++;
      addToReport(collection.title, segments.length, collectionReviews);
    }

    // LPCG notes: one note per line, recited from the lines before (like stage 3)
    const lpcgGroups = new Map<string, { id: number; guid: string; f: Record<string, string> }[]>();
    for (const n of lpcgNotes) {
      const f = fieldsOf(n);
      const key = `${cleanField(f.Title ?? "")}\x1f${cleanField(f.Author ?? "")}`;
      lpcgGroups.set(key, [...(lpcgGroups.get(key) ?? []), { id: Number(n.id), guid: String(n.guid), f }]);
    }
    for (const group of lpcgGroups.values()) {
      group.sort((a, b) => (Number(cleanField(a.f.Sequence ?? "")) || 0) - (Number(cleanField(b.f.Sequence ?? "")) || 0) || a.id - b.id);
      if (group.some((n) => existing.has(n.guid))) {
        report.skippedDuplicates += group.length;
        continue;
      }
      const title = cleanField(group[0]!.f.Title ?? "");
      const author = cleanField(group[0]!.f.Author ?? "");
      const sequence = group.map((n) => Number(cleanField(n.f.Sequence ?? "")));
      if (sequence.some((q, i) => q !== i + 1)) {
        report.lpcgIncomplete.push({ title: title || author || "LPCG", lines: sequence });
        continue;
      }
      const named = referenceIn(title) ?? referenceIn(author);
      const lines = group.map((n) => fieldText(n.f.Line ?? "").split("\n").filter((l) => l && l !== "[Beginning]"));
      // a verse number at the start of a line begins a verse; other lines continue it
      const verses: Verse[] = [];
      const chunks: string[][] = [];
      const kept: number[] = [];
      let number = String(named?.ref.startVerse ?? 1);
      // the last verse number in the context of the first note (when its line starts mid-verse)
      const contextNumbers = fieldText(group[0]!.f.Context ?? "").split("\n").map((l) => l.match(/^(\d{1,3})\s/)?.[1]).filter(Boolean);
      if (contextNumbers.length) number = contextNumbers[contextNumbers.length - 1]!;
      lines.forEach((l, i) => {
        const line = (l[0] ?? "").replace(/\s*□\s*$/u, "").trim();
        if (!line) return;
        const m = line.match(/^(\d{1,3})\s+(.+)$/);
        const text = m ? m[2]! : line;
        if (m || !verses.length) {
          if (m) number = m[1]!;
          verses.push({ number, text });
          chunks.push([text]);
        } else {
          verses[verses.length - 1]!.text += ` ${text}`;
          chunks[chunks.length - 1]!.push(text);
        }
        kept.push(i);
      });
      if (!verses.length) continue;
      const recite = Math.max(...lines.map((l) => l.length));
      const made = createCollection(
        { title: named?.title ?? (title || author || "LPCG"), verses, chunks, source: "custom", reciteLines: recite > 0 ? recite : settings.reciteLines },
        now,
        settings,
      );
      made.collection.createdAt = group[0]!.id;
      made.collection.ankiSourceGuid = group[0]!.guid;
      made.collection.ankiNotetypeId = usersNotetype;
      let collectionReviews = 0;
      made.segments.forEach((seg, i) => {
        const note = group[kept[i]!]!;
        const anki = (cardsByNote.get(note.id) ?? []).sort((a, b) => Number(a.ord) - Number(b.ord))[0];
        const stage3 = made.cards.find((c) => c.segmentId === seg.id && c.stage === 3)!;
        const reviews = anki ? reviewsOfAnkiCard(Number(anki.id), stage3.id) : [];
        const first = firstAt(reviews);
        if (first !== null) startOnStage3(made.cards.filter((c) => c.segmentId === seg.id), first);
        allReviews.push(...reviews);
        collectionReviews += reviews.length;
      });
      const ref = made.cards.find((c) => c.stage === REFERENCE_STAGE);
      if (ref) ref.unlockedAt = settings.allStagesAtOnce || referenceReady(made.cards) ? now : null;
      created.push(made);
      report.lpcgLines += made.segments.length;
      addToReport(made.collection.title, made.segments.length, collectionReviews);
    }

    if (!created.length) throw new AnkiImportError("nothing_new");
    // short collections (single verses) go together into one group on the verse list
    created.forEach((c, i) => {
      if (c.segments.length >= SHORT_COLLECTION_SEGMENTS) return;
      c.collection.group = SHORT_GROUP;
      report.collections[i]!.group = SHORT_GROUP;
      report.shortCollections++;
    });
    return { created, reviews: allReviews, report, notetypes: layouts };
  } finally {
    db.close();
  }
}
