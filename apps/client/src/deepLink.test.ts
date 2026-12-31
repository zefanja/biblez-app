// The dashboard's "Open BibleZ" and the app have to agree on the link.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { appLinks } from "../../admin/src/openApp";
import { deepLinkRoute } from "./deepLink";

const android = { userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 8) Chrome/140 Mobile", maxTouchPoints: 5 };
const iphone = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari", maxTouchPoints: 5 };
const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari";
const church = "https://gemeinde-a.biblez.de";
const route = `account/here/tom.neu/${encodeURIComponent(church)}`;

it("Android: the app answers the intent link, else the browser opens the web app", () => {
  const { href, web } = appLinks("tom.neu", church, android);
  expect(web).toBeNull();
  const m = /^intent:\/\/(.+)#Intent;scheme=(\w+);package=([\w.]+);S\.browser_fallback_url=([^;]+);end$/.exec(href)!;
  expect(deepLinkRoute(`${m[2]}://${m[1]}`)).toBe(route);
  expect(m[3]).toBe("de.biblez.app");
  expect(decodeURIComponent(m[4]!)).toBe(`${church}/#/account/here/tom.neu`);
});

it("iPhone and iPad: app link, with the web app next to it", () => {
  for (const nav of [iphone, { userAgent: mac, maxTouchPoints: 5 }]) {
    const { href, web } = appLinks("tom.neu", church, nav);
    expect(deepLinkRoute(href)).toBe(route);
    expect(web).toBe("/#/account/here/tom.neu");
  }
});

it("computers: the web app", () => {
  expect(appLinks("tom", church, { userAgent: mac, maxTouchPoints: 0 })).toEqual({ href: "/#/account/here/tom", web: null });
});

it("never takes over a stranger's server", () => {
  for (const server of ["https://evil.example", "http://app.biblez.de", "https://biblez.de.evil.example", "https://evilbiblez.de", "https://a.b.biblez.de", "https://x@evil.example", ""])
    expect(deepLinkRoute(`biblez://open?user=tom&server=${encodeURIComponent(server)}`), server).toBe("");
  expect(deepLinkRoute("biblez://open")).toBe("");
  expect(deepLinkRoute("biblez://other?user=tom")).toBeNull();
  expect(deepLinkRoute("https://app.biblez.de/")).toBeNull();
});

it("the link is registered in both apps", () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  expect(read("../android/app/src/main/AndroidManifest.xml")).toContain('<data android:scheme="biblez" android:host="open" />');
  expect(read("../ios/App/App/Info.plist")).toMatch(/CFBundleURLSchemes<\/key>\s*<array>\s*<string>biblez<\/string>/);
});
