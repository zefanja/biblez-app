import { buildQueue, collectionProgress, SHORT_GROUP, shortlist } from "@biblez/core";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useT } from "./i18n";
import { AccountScreen } from "./screens/Account";
import { Add } from "./screens/Add";
import { CollectionDetail, Verses } from "./screens/Verses";
import { Read, Welcome } from "./screens/Onboarding";
import { Memorize } from "./screens/Memorize";
import { Partner } from "./screens/Partner";
import { Progress } from "./screens/Progress";
import { Recite } from "./screens/Recite";
import { Similar } from "./screens/Similar";
import { Split } from "./screens/Split";
import { PrivacyScreen } from "./screens/Privacy";
import { ProfilePicker } from "./screens/Profiles";
import { SettingsScreen } from "./screens/Settings";
import { Study } from "./screens/Study";
import { Today } from "./screens/Today";
import { UnlockScreen } from "./screens/Unlock";
import { hideSplash } from "./splash";
import { useApp } from "./store";
import { Icon, Logo } from "./ui";
import { isLockedRoute, useUnlock } from "./unlock";

// ---------------------------------------------------------------- routing

function subscribe(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}
export function useRoute(): string[] {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
}
export function go(path: string, replace = false) {
  const url = `#/${path.replace(/^\//, "")}`;
  if (replace) window.location.replace(url);
  else window.location.hash = url;
}

/**
 * The page (window) scrolls, so without this a new screen would open as far down as the
 * last one was. A screen starts at the top; going back to one (the list after a
 * collection) finds it where you left it. A tab always opens at the top (see Nav).
 */
const scrollPositions = new Map<string, number>();
function useScrollMemory(key: string, ready: boolean) {
  useEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    const save = () => scrollPositions.set(key, window.scrollY);
    window.addEventListener("scroll", save, { passive: true });
    return () => window.removeEventListener("scroll", save);
  }, [key]);
  useLayoutEffect(() => {
    if (ready) window.scrollTo(0, scrollPositions.get(key) ?? 0);
  }, [key, ready]);
}

// ------------------------------------------------------------------ chrome

/** True while the media query matches (re-renders on change). */
function useMedia(query: string): boolean {
  const mql = typeof window !== "undefined" && window.matchMedia ? window.matchMedia(query) : null;
  return useSyncExternalStore(
    (cb) => {
      mql?.addEventListener("change", cb);
      return () => mql?.removeEventListener("change", cb);
    },
    () => mql?.matches ?? false,
  );
}

type TabId = "today" | "verses" | "progress" | "settings";

/** At most this many collections in the sidebar; the verse list has them all. */
const SIDEBAR_COLLECTIONS = 7;

/**
 * Main navigation, one markup for three widths (styles.css):
 * phone – tab bar at the bottom; from 720 px – rail on the left;
 * from 1100 px – sidebar with the collections and "add verse".
 */
function Nav({ active, collectionId }: { active: TabId; collectionId?: string }) {
  const t = useT();
  const { snapshot, settings, ui } = useApp();
  // the collections and "add verse" only exist in the sidebar (1100 px+, see styles.css)
  const sidebar = useMedia("(min-width: 1100px)");
  const now = Date.now();
  const tab = (id: TabId, href: string, icon: "sun" | "book" | "chart" | "sliders", label: string) => (
    <a className="tab" href={href} aria-current={active === id ? "page" : undefined} onClick={() => scrollPositions.delete(href.replace(/^#\/?/, ""))}>
      <Icon name={icon} size={24} />
      <span>{label}</span>
    </a>
  );
  const queue = sidebar ? buildQueue(snapshot, now, settings) : undefined;
  const all = sidebar ? snapshot.collections.map((c) => collectionProgress(snapshot, c.id, now, settings, queue)) : [];
  // short collections share one entry, as in the verse list – except the one that is open
  const grouped = all.filter((p) => p.collection.group === SHORT_GROUP && p.collection.id !== collectionId);
  const collections = shortlist(all.filter((p) => !grouped.includes(p)), SIDEBAR_COLLECTIONS, collectionId, ui.lang);
  const groupDue = grouped.reduce((sum, p) => sum + p.dueToday, 0);
  return (
    <div className="tabs">
      <a className="nav-brand" href="#/" aria-label="BibleZ">
        <Logo />
      </a>
      <nav aria-label={t("mainNav")}>
        {tab("today", "#/", "sun", t("today"))}
        {tab("verses", "#/verses", "book", t("verses"))}
        {tab("progress", "#/progress", "chart", t("progress"))}
        {tab("settings", "#/settings", "sliders", t("settings"))}
      </nav>
      {all.length > 0 && (
        <div className="nav-collections">
          <span className="label">{t("collectionsProgress")}</span>
          <div className="nav-collection-list">
            {collections.map((p) => (
              <a key={p.collection.id} href={`#/verse/${p.collection.id}`} className="nav-collection" aria-current={p.collection.id === collectionId ? "page" : undefined}>
                <span className="nav-collection-title">{p.collection.title}</span>
                {p.dueToday > 0 ? <span className="badge warn-b">{t("due", { n: p.dueToday })}</span>
                  : p.newWaiting > 0 ? <span className="badge quiet">{t("newWaiting", { n: p.newWaiting })}</span>
                  : p.verses.length > 0 && p.verses.every((v) => v.safe) ? <span className="badge ok">{t("isSafe")}</span> : null}
              </a>
            ))}
            {grouped.length > 0 && (
              <a href="#/verses" className="nav-collection">
                <span className="nav-collection-title">{t("groupShort")}</span>
                {groupDue > 0 && <span className="badge warn-b">{t("due", { n: groupDue })}</span>}
              </a>
            )}
          </div>
          {collections.length + grouped.length < all.length && <a href="#/verses" className="nav-collection nav-all">{t("collectionsAll", { n: all.length })}</a>}
        </div>
      )}
      {sidebar && (
        <a className="btn secondary nav-add" href="#/add" style={{ borderStyle: "dashed" }}>
          <Icon name="plus" size={18} />
          {t("addVerse")}
        </a>
      )}
    </div>
  );
}

/**
 * App-wide hint while a sync takes long (e.g. the first one): shown only after a second,
 * so the quick background syncs after each change don't flicker.
 */
function SyncIndicator() {
  const t = useT();
  const { sync, ui } = useApp();
  const syncing = sync.status === "syncing";
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!syncing) return setShow(false);
    const timer = setTimeout(() => setShow(true), 1000);
    return () => clearTimeout(timer);
  }, [syncing]);
  if (!syncing || !show) return null;
  return (
    <div className="sync-pill" role="status" data-testid="sync-pill">
      <span className="spinner small" aria-hidden="true" />
      {sync.progress ? t("syncProgress", { n: sync.progress.toLocaleString(ui.lang) }) : t("syncSyncing")}
    </div>
  );
}

export function App() {
  const app = useApp();
  const t = useT();
  const route = useRoute();
  const unlock = useUnlock();
  useScrollMemory(route.join("/"), app.ready && !app.choosingProfile);

  useEffect(() => {
    const root = document.documentElement;
    if (app.ui.theme === "auto") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", app.ui.theme);
    root.setAttribute("data-font", app.ui.fontSize);
    root.lang = app.ui.lang;
  }, [app.ui.theme, app.ui.fontSize, app.ui.lang]);

  // the start screen from index.html stays until the data is loaded
  useEffect(() => {
    if (app.ready) hideSplash();
  }, [app.ready]);

  if (!app.ready) return null;
  // several profiles and none chosen yet: "Who is learning?"
  if (app.choosingProfile) return <div className="screen"><ProfilePicker atStart /></div>;
  if (app.error) {
    return (
      <div className="screen">
        <h2>{t("errorStart")}</h2>
        <pre className="small muted" style={{ whiteSpace: "pre-wrap" }}>{app.error}</pre>
      </div>
    );
  }

  const [page = "", arg, arg2, arg3] = route;
  const firstRun = !app.ui.onboarded && app.snapshot.collections.length === 0;

  let content: React.ReactNode;
  let tabs: TabId | null = null;
  // section shown in the rail/sidebar on wide screens for pages that have no tab bar on the phone
  let section: TabId | null = null;
  // pages with room for several columns on wide screens
  let wide = false;
  // screen as tall as the window: only its scrollable part scrolls, buttons stay at the bottom
  let fixed = false;
  switch (page) {
    case "profiles":
      content = <ProfilePicker atStart={false} />;
      break;
    case "welcome":
      content = <Welcome />;
      break;
    case "read":
      content = <Read collectionId={arg ?? ""} />;
      break;
    case "study":
      content = <Study collectionId={arg} />;
      fixed = true;
      break;
    case "verses":
      content = <Verses />;
      tabs = "verses";
      wide = true;
      break;
    case "verse":
      content = <CollectionDetail collectionId={arg ?? ""} />;
      section = "verses";
      break;
    case "recite":
      content = <Recite collectionId={arg ?? ""} />;
      section = "verses";
      break;
    case "memorize":
      content = <Memorize collectionId={arg ?? ""} />;
      section = "verses";
      break;
    case "partner":
      content = <Partner collectionId={arg ?? ""} />;
      section = "verses";
      break;
    case "similar":
      content = <Similar collectionId={arg ?? ""} />;
      section = "verses";
      break;
    case "split":
      content = <Split collectionId={arg ?? ""} />;
      section = "verses";
      break;
    case "add":
      content = <Add />;
      section = "verses";
      break;
    case "progress":
      content = <Progress />;
      tabs = "progress";
      wide = true;
      break;
    case "account":
      content = <AccountScreen key={route.join("/")} here={arg === "here"} user={arg2} from={arg3} />;
      section = "settings";
      break;
    case "settings":
      content = <SettingsScreen />;
      tabs = "settings";
      break;
    case "unlock":
      content = <UnlockScreen />;
      break;
    case "privacy":
      content = <PrivacyScreen />;
      section = "settings";
      break;
    default:
      if (firstRun) {
        content = <Welcome />;
      } else {
        content = <Today />;
        tabs = "today";
        wide = true;
      }
  }

  // iOS before and after the trial: learning and adding verses lead to the full version (reading,
  // progress, settings, export and sync stay free)
  if (isLockedRoute(page, unlock)) {
    content = <UnlockScreen />;
    tabs = null;
    section = null;
    wide = false;
    fixed = false;
  }

  const navFor = tabs ?? section;
  const collectionId = page === "verse" || section === "verses" ? arg : undefined;
  return (
    <div className={`app${navFor ? " has-nav" : ""}${tabs ? " has-tabs" : ""}`}>
      {navFor && <Nav active={navFor} collectionId={collectionId} />}
      {page !== "settings" && page !== "account" && <SyncIndicator />}
      <main className={`screen${tabs ? " with-tabs" : ""}${fixed ? " fixed" : ""}${wide ? " wide" : ""}`}>{content}</main>
    </div>
  );
}
