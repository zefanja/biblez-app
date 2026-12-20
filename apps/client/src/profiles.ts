// Several people learning on one device (e.g. children in a family): every profile
// has its own database (db.ts), so collections, learning state, settings, reminder
// and account stay apart and the data model does not change. Only the list of
// profiles lives outside them: natively in a small database of its own, on the
// web in IndexedDB. The first profile ("main") is the database from before
// profiles existed and cannot be deleted.
//
// Choosing a profile reloads the app with it (sessionStorage keeps the choice for
// this run), so no state of the previous profile can leak into the next one. On a
// fresh start with more than one profile the app asks "Who is learning?".

import { Capacitor } from "@capacitor/core";
import { closeNativeDb, deleteDatabase, idb, openNativeDb } from "./db";
import type { T } from "./i18n";

export const MAIN_PROFILE = "main";

export interface Profile {
  id: string;
  /** Empty for the main profile until it is named: shown as "Profil 1". */
  name: string;
  /** Fixed number per profile, never reused (reminder notification ids). */
  slot: number;
  createdAt: number;
}

export interface ProfileList {
  profiles: Profile[];
  nextSlot: number;
}

const DEFAULT_LIST: ProfileList = { profiles: [{ id: MAIN_PROFILE, name: "", slot: 0, createdAt: 0 }], nextSlot: 1 };
export const MAX_PROFILES = 8;
const MAX_NAME = 30;

// ---------------------------------------------------------------- storage

const NATIVE_DB = "biblezprofiles";
const IDB_KEY = "profiles.json";
const KEY = "profiles";

/** Throws on stored data it cannot read: then nothing may be written over it. */
function parse(raw: unknown): ProfileList {
  if (raw === null || raw === undefined) return structuredClone(DEFAULT_LIST); // nothing stored yet
  const v = (typeof raw === "string" ? JSON.parse(raw) : raw) as Partial<ProfileList> | null;
  if (!v || !Array.isArray(v.profiles)) throw new Error("unreadable profile list");
  const profiles = v.profiles.filter((p): p is Profile => !!p && typeof p.id === "string" && typeof p.slot === "number");
  if (!profiles.some((p) => p.id === MAIN_PROFILE)) profiles.unshift({ ...DEFAULT_LIST.profiles[0]! });
  // slots (and the ids made from them) are never handed out twice
  const nextSlot = Math.max(Number(v.nextSlot) || 1, ...profiles.map((p) => p.slot + 1));
  return { profiles: profiles.map((p) => ({ id: p.id, name: String(p.name ?? ""), slot: p.slot, createdAt: Number(p.createdAt) || 0 })), nextSlot };
}

async function nativeKv() {
  const driver = await openNativeDb(NATIVE_DB);
  await driver.run("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  return driver;
}

/** The stored list; throws when it cannot be read (used before every change). */
async function readProfiles(): Promise<ProfileList> {
  if (Capacitor.isNativePlatform()) {
    const rows = await (await nativeKv()).all<{ value: string }>("SELECT value FROM kv WHERE key = ?", [KEY]);
    return parse(rows[0]?.value ?? null);
  }
  return parse(await idb<unknown>("readonly", (s) => s.get(IDB_KEY)));
}

/**
 * The list for showing and starting. If it cannot be read, only the main profile is
 * offered (its data is always there); changes stay refused until it can be read again.
 */
export async function loadProfiles(): Promise<ProfileList> {
  try {
    return await readProfiles();
  } catch (e) {
    console.warn("profiles unavailable", e);
    return structuredClone(DEFAULT_LIST);
  }
}

async function saveProfiles(list: ProfileList): Promise<void> {
  const value = JSON.stringify(list);
  if (Capacitor.isNativePlatform()) {
    await (await nativeKv()).run("INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)", [KEY, value]);
    return;
  }
  await idb("readwrite", (s) => s.put(value, IDB_KEY));
}

/** Closes the native connection of the list (not needed while learning). */
export async function closeProfiles(): Promise<void> {
  if (Capacitor.isNativePlatform()) await closeNativeDb(NATIVE_DB).catch(() => undefined);
}

// ---------------------------------------------------------------- changes

const cleanName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);

export async function addProfile(name: string): Promise<Profile> {
  const list = await readProfiles();
  if (list.profiles.length >= MAX_PROFILES) throw new Error("too many profiles");
  const slot = list.nextSlot;
  const profile: Profile = { id: `p${slot}`, name: cleanName(name), slot, createdAt: Date.now() };
  await saveProfiles({ profiles: [...list.profiles, profile], nextSlot: slot + 1 });
  return profile;
}

export async function renameProfile(id: string, name: string): Promise<void> {
  const list = await readProfiles();
  await saveProfiles({ ...list, profiles: list.profiles.map((p) => (p.id === id ? { ...p, name: cleanName(name) } : p)) });
}

/** Removes a profile and its database (not the main one, not the one in use: `openId`). */
export async function removeProfile(id: string, openId: string | null): Promise<void> {
  if (id === MAIN_PROFILE || id === openId || id === activeProfileId() || openId === null) throw new Error("cannot delete this profile");
  const list = await readProfiles();
  if (!list.profiles.some((p) => p.id === id)) throw new Error("unknown profile");
  await deleteDatabase(id);
  await saveProfiles({ ...list, profiles: list.profiles.filter((p) => p.id !== id) });
}

// ---------------------------------------------------------------- choice

const SESSION_KEY = "biblez.profile";

/** The profile chosen for this run of the app, if any. */
export function activeProfileId(): string | null {
  try {
    return sessionStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

/** Which profile to open at start; null = ask (more than one profile and none chosen yet). */
export function startProfile(list: ProfileList): string | null {
  const chosen = activeProfileId();
  if (chosen && list.profiles.some((p) => p.id === chosen)) return chosen;
  return list.profiles.length > 1 ? null : MAIN_PROFILE;
}

/** Opens the app with this profile: reloads, so nothing of the previous one stays in memory. */
export function chooseProfile(id: string): void {
  try {
    sessionStorage.setItem(SESSION_KEY, id);
  } catch {
    /* without sessionStorage the app asks again after the reload */
  }
  window.location.replace(`${window.location.pathname}${window.location.search}#/`);
  window.location.reload();
}

/** Remembers the profile without reloading (the app opens it right away). */
export function rememberProfile(id: string): void {
  try {
    sessionStorage.setItem(SESSION_KEY, id);
  } catch {
    /* ignore */
  }
}

/** Display name: the given one, or "Profil 1", "Profil 2", … */
export function profileName(profile: Profile, t: T): string {
  return profile.name || t("profileUnnamed", { n: profile.slot + 1 });
}
