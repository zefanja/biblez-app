// "Open BibleZ" on the dashboard's pages: the installed app if there is one, else the web app.
// The app's side is apps/client/src/deepLink.ts (biblez://open), registered in AndroidManifest.xml
// and Info.plist.
//
// Android: an intent link; the browser itself falls back to the web address when no installed app
//   (or an older version without the link) answers.
// iPhone/iPad: Safari does not tell a page whether an app is installed and shows an error if it is
//   not, so the page offers the web app next to the app.
// Everything else: the web app.

const PACKAGE = "de.biblez.app";

export interface AppLinks {
  /** the main button */
  href: string;
  /** the web app, where the main button cannot fall back to it by itself */
  web: string | null;
}

/**
 * The web app's sign-in (apps/client, route #/account/here/<user name>): user name filled in, today's
 * cards when already signed in. Without a web app the server leads "/" to /admin/, and the browser
 * keeps the route: then Login (screens/Login.tsx) fills in the user name.
 */
export const webSignIn = (username = "") => `/#/account/here/${encodeURIComponent(username)}`;

export function appLinks(username: string, origin: string, nav: { userAgent: string; maxTouchPoints: number }): AppLinks {
  const web = webSignIn(username);
  const query = `open?user=${encodeURIComponent(username)}&server=${encodeURIComponent(origin)}`;
  if (/Android/i.test(nav.userAgent))
    return { href: `intent://${query}#Intent;scheme=biblez;package=${PACKAGE};S.browser_fallback_url=${encodeURIComponent(origin + web)};end`, web: null };
  // iPads call themselves Macs, but Macs have no touch screen
  if (/iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1)) return { href: `biblez://${query}`, web };
  return { href: web, web: null };
}
