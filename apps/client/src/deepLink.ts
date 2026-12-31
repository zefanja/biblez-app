// Links that open the installed app: biblez://open?user=<name>&server=<address>, used by the
// dashboard's "Open BibleZ" (apps/admin/src/openApp.ts).

import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { DEFAULT_SERVER, defaultServer, normalizeServer } from "./account";

/**
 * Any web page can make such a link, so it must not lead people to type their password for a
 * stranger's server: only the default server and the churches next to it are taken over.
 */
export function isKnownServer(server: string): boolean {
  if (server === defaultServer()) return true;
  const parent = new URL(DEFAULT_SERVER).host.replace(/^[^.]+\./, "");
  const m = /^https:\/\/([a-z0-9-]+)\.(.+)$/.exec(server);
  return !!m && m[2] === parent;
}

/** The route for a link, or null if it is none of ours. */
export function deepLinkRoute(url: string): string | null {
  const m = /^biblez:\/\/open\/?(?:\?([^#]*))?(?:#.*)?$/i.exec(url);
  if (!m) return null;
  const q = new URLSearchParams(m[1] ?? "");
  const user = q.get("user") ?? "";
  const server = normalizeServer(q.get("server") ?? "");
  if (!/^[a-z0-9][a-z0-9._-]{1,31}$/i.test(user) || !isKnownServer(server)) return "";
  return `account/here/${encodeURIComponent(user)}/${encodeURIComponent(server)}`;
}

export function startDeepLinks(go: (route: string) => void): void {
  if (!Capacitor.isNativePlatform()) return;
  // also delivers the link that started the app
  void App.addListener("appUrlOpen", ({ url }) => {
    const route = deepLinkRoute(url);
    // "" = just open the app, wherever it is
    if (route) go(route);
  }).catch((e: unknown) => console.warn("link listener failed", e));
}
