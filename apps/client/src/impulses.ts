// Impulses of the day: the ones the app ships with (Today.tsx) and, for people signed in
// with an account, the ones the admins of their church add in the dashboard
// (apps/server/src/impulses.ts). Without an account the app never asks the server for them.
// No imports from the store: the choice of the day is a pure function (impulses.test.ts).

export type ImpulseKind = "word" | "tip" | "enc";

/** An impulse from the church's server, as GET /api/impulses sends it. */
export interface RemoteImpulse {
  id: string;
  kind: ImpulseKind;
  textDe: string;
  refDe: string;
  textEn: string;
  refEn: string;
  /** YYYY-MM-DD, the device's local day; null = no limit */
  startsOn: string | null;
  endsOn: string | null;
}

/** Stored in the meta table (not in backups, not synced); belongs to one account. */
export interface RemoteImpulses {
  server: string;
  userId: string;
  version: number;
  fetchedAt: number;
  items: RemoteImpulse[];
}

/** What the Today screen shows. */
export type ShownImpulse =
  | { source: "app"; index: number }
  | { source: "church"; kind: ImpulseKind; text: string; ref: string };

/** Every this many days the app shows one of the church's impulses (when there are any for today). */
export const CHURCH_EVERY = 3;

/** The local calendar day as YYYY-MM-DD. */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Days since 1970 for the local calendar day (the same all day long, changes at midnight). */
export function dayNumber(d: Date): number {
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
}

/** The church's impulses that can be shown today in this language. */
export function churchImpulsesFor(items: RemoteImpulse[], lang: "de" | "en", day: string): RemoteImpulse[] {
  return items.filter((i) => (lang === "de" ? i.textDe : i.textEn) && (!i.startsOn || i.startsOn <= day) && (!i.endsOn || i.endsOn >= day));
}

/**
 * The impulse of the day: every third day one of the church's (if there is one for today),
 * otherwise the app's own, in their fixed rotation.
 */
export function impulseOfTheDay(now: Date, builtinCount: number, remote: RemoteImpulse[], lang: "de" | "en"): ShownImpulse {
  const n = dayNumber(now);
  const church = churchImpulsesFor(remote, lang, localDay(now));
  if (church.length && n % CHURCH_EVERY === 0) {
    const i = church[Math.floor(n / CHURCH_EVERY) % church.length]!;
    return lang === "de" ? { source: "church", kind: i.kind, text: i.textDe, ref: i.refDe } : { source: "church", kind: i.kind, text: i.textEn, ref: i.refEn };
  }
  return { source: "app", index: n % builtinCount };
}

/** Keeps only well-formed impulses from the server's answer. */
export function cleanRemote(v: unknown): RemoteImpulse[] {
  if (!Array.isArray(v)) return [];
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  const day = (x: unknown) => (typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null);
  return v
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .filter((x) => x.kind === "word" || x.kind === "tip" || x.kind === "enc")
    .map((x) => ({
      id: str(x.id),
      kind: x.kind as ImpulseKind,
      textDe: str(x.textDe),
      refDe: str(x.refDe),
      textEn: str(x.textEn),
      refEn: str(x.refEn),
      startsOn: day(x.startsOn),
      endsOn: day(x.endsOn),
    }))
    .filter((x) => x.textDe || x.textEn);
}
