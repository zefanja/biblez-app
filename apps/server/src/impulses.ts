// Impulses of the day that the admins of a church add in the dashboard. The app shows them
// to people signed in with an account of this server, next to the impulses it ships with
// (apps/client/src/impulses.ts). Without an account the app never asks for them.
import { AccountError, audit, requireAdmin, type Actor } from "./accounts";
import { newId } from "./crypto";
import { tx, type Db } from "./db";

export type ImpulseKind = "word" | "tip" | "enc";

export interface Impulse {
  id: string;
  /** word: Bible word with a reference; tip: learning tip; enc: encouragement */
  kind: ImpulseKind;
  /** one text per language; an empty one is not shown in that language */
  textDe: string;
  refDe: string;
  textEn: string;
  refEn: string;
  active: boolean;
  /** YYYY-MM-DD in the app's local time; null = no limit */
  startsOn: string | null;
  endsOn: string | null;
  createdAt: number;
  updatedAt: number;
}

/** What the app gets: the active impulses, and a version that changes with every edit. */
export interface AppImpulses {
  version: number;
  /** missing when the app already has this version */
  impulses?: Omit<Impulse, "active" | "createdAt" | "updatedAt">[];
}

export const MAX_IMPULSES = 500;
export const MAX_IMPULSE_TEXT = 500;
export const MAX_IMPULSE_REF = 80;

interface Row {
  id: string;
  kind: ImpulseKind;
  text_de: string;
  ref_de: string;
  text_en: string;
  ref_en: string;
  active: number;
  starts_on: string | null;
  ends_on: string | null;
  created_at: number;
  updated_at: number;
}

const toImpulse = (r: Row): Impulse => ({
  id: r.id,
  kind: r.kind,
  textDe: r.text_de,
  refDe: r.ref_de,
  textEn: r.text_en,
  refEn: r.ref_en,
  active: !!r.active,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** Bumped with every change, so the app downloads the list only when something changed. */
function version(db: Db): number {
  const r = db.prepare("SELECT value FROM setting WHERE key = 'impulses_version'").get() as { value: string } | undefined;
  return r ? Number(r.value) || 0 : 0;
}
function bump(db: Db) {
  const v = String(version(db) + 1);
  // UPDATE + INSERT OR IGNORE, like the other settings
  db.prepare("UPDATE setting SET value = ? WHERE key = 'impulses_version'").run(v);
  db.prepare("INSERT OR IGNORE INTO setting (key, value) VALUES ('impulses_version', ?)").run(v);
}

function getRow(db: Db, id: string): Row {
  const r = db.prepare("SELECT * FROM impulse WHERE id = ?").get(id) as Row | undefined;
  if (!r) throw new AccountError("impulseNotFound", 404);
  return r;
}

/** Short label for the audit log. */
const label = (r: { text_de: string; text_en: string }) => {
  const t = (r.text_de || r.text_en).replace(/\s+/g, " ");
  return t.length > 40 ? `${t.slice(0, 39)}…` : t;
};

// ------------------------------------------------------------------ validation

export interface ImpulseInput {
  kind?: unknown;
  textDe?: unknown;
  refDe?: unknown;
  textEn?: unknown;
  refEn?: unknown;
  active?: unknown;
  startsOn?: unknown;
  endsOn?: unknown;
}

function text(v: unknown, max: number): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw new AccountError("badRequest");
  const s = v.trim();
  if (s.length > max) throw new AccountError("impulseTooLong");
  return s;
}

function day(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new AccountError("invalidDate");
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new AccountError("invalidDate");
  return v;
}

/** The full impulse after applying the input to the current values (or to an empty one). */
function clean(input: ImpulseInput, cur?: Row) {
  const kind = input.kind === undefined && cur ? cur.kind : input.kind;
  if (kind !== "word" && kind !== "tip" && kind !== "enc") throw new AccountError("invalidImpulseKind");
  const pick = (v: unknown, old: string | undefined, max: number) => (v === undefined && cur ? (old ?? "") : text(v, max));
  const textDe = pick(input.textDe, cur?.text_de, MAX_IMPULSE_TEXT);
  const textEn = pick(input.textEn, cur?.text_en, MAX_IMPULSE_TEXT);
  // a reference only for Bible words, and only next to a text in that language
  const refDe = kind === "word" && textDe ? pick(input.refDe, cur?.ref_de, MAX_IMPULSE_REF) : "";
  const refEn = kind === "word" && textEn ? pick(input.refEn, cur?.ref_en, MAX_IMPULSE_REF) : "";
  if (!textDe && !textEn) throw new AccountError("impulseTextMissing");
  let active = cur ? !!cur.active : true;
  if (input.active !== undefined) {
    if (typeof input.active !== "boolean") throw new AccountError("badRequest");
    active = input.active;
  }
  const startsOn = input.startsOn === undefined && cur ? cur.starts_on : day(input.startsOn);
  const endsOn = input.endsOn === undefined && cur ? cur.ends_on : day(input.endsOn);
  if (startsOn && endsOn && endsOn < startsOn) throw new AccountError("invalidDateRange");
  return { kind, textDe, refDe, textEn, refEn, active: active ? 1 : 0, startsOn, endsOn };
}

// ------------------------------------------------------------------ admins

export function listImpulses(db: Db, actor: Actor): Impulse[] {
  requireAdmin(actor);
  return (db.prepare("SELECT * FROM impulse ORDER BY created_at DESC, id").all() as unknown as Row[]).map(toImpulse);
}

export function createImpulse(db: Db, actor: Actor, input: ImpulseInput): Impulse {
  requireAdmin(actor);
  const v = clean(input);
  return tx(db, () => {
    const n = (db.prepare("SELECT COUNT(*) AS n FROM impulse").get() as { n: number }).n;
    if (n >= MAX_IMPULSES) throw new AccountError("tooManyImpulses", 409);
    const id = newId();
    const now = Date.now();
    db.prepare(
      `INSERT INTO impulse (id, kind, text_de, ref_de, text_en, ref_en, active, starts_on, ends_on, created_at, created_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, v.kind, v.textDe, v.refDe, v.textEn, v.refEn, v.active, v.startsOn, v.endsOn, now, actor.id, now);
    bump(db);
    const row = getRow(db, id);
    audit(db, actor, "impulse.create", { type: "impulse", id, name: label(row) });
    return toImpulse(row);
  });
}

export function updateImpulse(db: Db, actor: Actor, id: string, input: ImpulseInput): Impulse {
  requireAdmin(actor);
  return tx(db, () => {
    const v = clean(input, getRow(db, id));
    db.prepare(
      `UPDATE impulse SET kind = ?, text_de = ?, ref_de = ?, text_en = ?, ref_en = ?, active = ?, starts_on = ?, ends_on = ?, updated_at = ?
       WHERE id = ?`,
    ).run(v.kind, v.textDe, v.refDe, v.textEn, v.refEn, v.active, v.startsOn, v.endsOn, Date.now(), id);
    bump(db);
    const row = getRow(db, id);
    audit(db, actor, "impulse.update", { type: "impulse", id, name: label(row) });
    return toImpulse(row);
  });
}

export function deleteImpulse(db: Db, actor: Actor, id: string): void {
  requireAdmin(actor);
  tx(db, () => {
    const row = getRow(db, id);
    db.prepare("DELETE FROM impulse WHERE id = ?").run(id);
    bump(db);
    audit(db, actor, "impulse.delete", { type: "impulse", id, name: label(row) });
  });
}

// ------------------------------------------------------------------ the app

/**
 * The active impulses for anyone signed in. With `known` (the version the app has) the list
 * is left out when nothing changed. Dates are checked by the app (its local day).
 */
export function appImpulses(db: Db, known?: number): AppImpulses {
  const v = version(db);
  if (known === v) return { version: v };
  const rows = db.prepare("SELECT * FROM impulse WHERE active = 1 ORDER BY created_at, id").all() as unknown as Row[];
  return {
    version: v,
    impulses: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      textDe: r.text_de,
      refDe: r.ref_de,
      textEn: r.text_en,
      refEn: r.ref_en,
      startsOn: r.starts_on,
      endsOn: r.ends_on,
    })),
  };
}
