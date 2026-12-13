import { useSyncExternalStore } from "react";
import { de, en, type Key } from "./i18n-strings";

export type Lang = "de" | "en";

const dicts: Record<Lang, Record<Key, string>> = { de, en };
export type TKey = Key;
export type T = (key: Key, vars?: Record<string, string | number>) => string;

// ---------------------------------------------------------------- language

const STORAGE = "biblez-admin-lang";
let lang: Lang = (() => {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE) : null;
  if (saved === "de" || saved === "en") return saved;
  return typeof navigator !== "undefined" && !navigator.language.toLowerCase().startsWith("de") ? "en" : "de";
})();
const listeners = new Set<() => void>();

export function setLang(l: Lang) {
  lang = l;
  localStorage.setItem(STORAGE, l);
  document.documentElement.lang = l;
  listeners.forEach((f) => f());
}

export function useLang(): Lang {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => lang,
  );
}

export function translate(l: Lang): T {
  return (key, vars = {}) => (dicts[l][key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`));
}

export function useT(): T {
  return translate(useLang());
}

/** Text for an error from the API (falls back to the generic message). */
export function errorText(t: T, e: unknown): string {
  const code = e && typeof e === "object" && "code" in e ? String((e as { code: string }).code) : "internal";
  const key = `err.${code}` as Key;
  return key in de ? t(key) : t("err.internal");
}

export function formatDate(l: Lang, ms: number | null, withTime = false): string {
  if (!ms) return "";
  return new Intl.DateTimeFormat(l === "de" ? "de-DE" : "en-GB", withTime ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" }).format(ms);
}

/** 1536 → "1,5 KB" (de) / "1.5 KB" (en). */
export function formatBytes(l: Lang, bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  const n = new Intl.NumberFormat(l === "de" ? "de-DE" : "en-GB", { maximumFractionDigits: i === 0 || v >= 100 ? 0 : 1 }).format(v);
  return `${n} ${units[i]}`;
}
