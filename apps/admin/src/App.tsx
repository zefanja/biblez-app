import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { api, setSignedOutHandler, type Group, type User } from "./api";
import { setLang, useLang, useT } from "./i18n";
import { Account } from "./screens/Account";
import { Activity } from "./screens/Activity";
import { GroupDetailScreen, Groups } from "./screens/Groups";
import { Impulses } from "./screens/Impulses";
import { ConfirmEmail, DeleteAccount, Forgot, Login, ResetPassword, Setup, SignUp } from "./screens/Login";
import { Overview } from "./screens/Overview";
import { People } from "./screens/People";
import { PersonScreen } from "./screens/Person";
import { Settings } from "./screens/Settings";
import { hideSplash } from "./splash";
import { Icon, Logo, Toast, useServerInfo } from "./ui";

// ---------------------------------------------------------------- routing

function subscribe(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}
export function useRoute(): { parts: string[]; query: URLSearchParams } {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const [path = "", qs = ""] = hash.replace(/^#\/?/, "").split("?");
  return { parts: path.split("/").filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(qs) };
}
export function go(path: string, replace = false) {
  const url = `#/${path.replace(/^\//, "")}`;
  if (replace) window.location.replace(url);
  else window.location.hash = url;
}

// ---------------------------------------------------------------- session

interface SessionCtx {
  me: User;
  leads: Group[];
  refresh: () => Promise<void>;
  toast: (msg: string) => void;
}
const Session = createContext<SessionCtx | null>(null);
export function useSession(): SessionCtx {
  const s = useContext(Session);
  if (!s) throw new Error("no session");
  return s;
}

export function App() {
  const [state, setState] = useState<{ me: User; leads: Group[] } | null | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);
  const lang = useLang();
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const refresh = useCallback(async () => {
    try {
      const r = await api.me();
      setState({ me: r.user, leads: r.leads });
    } catch {
      setState(null);
    }
  }, []);
  useEffect(() => {
    setSignedOutHandler(() => setState(null));
    void refresh();
  }, [refresh]);

  // the start screen from index.html stays until we know whether someone is signed in
  useEffect(() => {
    if (state !== undefined) hideSplash();
  }, [state]);

  // a message for after a page change (e.g. "password changed" after the reset link)
  useEffect(() => {
    const msg = state ? sessionStorage.getItem(TOAST_KEY) : null;
    if (!msg) return;
    sessionStorage.removeItem(TOAST_KEY);
    setToast(msg);
  }, [state]);

  const { parts } = useRoute();
  if (state === undefined) return null;
  // links from e-mails (and the page that deletes an account) work whether or not someone is
  // signed in on this browser
  if (state === null || parts[0] === "confirm" || parts[0] === "reset" || parts[0] === "delete-account") return <SignedOut onSignedIn={refresh} />;
  return (
    <Session.Provider value={{ ...state, refresh, toast: setToast }}>
      <Shell />
      <Toast message={toast} onDone={() => setToast(null)} />
    </Session.Provider>
  );
}

export const TOAST_KEY = "biblez-admin-toast";

function SignedOut({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const { parts } = useRoute();
  const screens: Record<string, ReactNode> = {
    setup: <Setup onDone={onSignedIn} />,
    signup: <SignUp />,
    confirm: <ConfirmEmail />,
    forgot: <Forgot />,
    reset: <ResetPassword onDone={onSignedIn} />,
    "delete-account": <DeleteAccount />,
  };
  return (
    <div className="signed-out">
      <div className="auth-box">
        <div className="brand-row">
          <Logo />
          <span className="brand">BibleZ</span>
          <span className="grow" />
          <LangSwitch />
        </div>
        <ChurchName />
        {screens[parts[0] ?? ""] ?? <Login onDone={onSignedIn} />}
      </div>
    </div>
  );
}

/** Name of the church on the sign-in pages (settings; on a multi-church server tells them apart). */
function ChurchName() {
  const info = useServerInfo();
  return info?.name ? (
    <p className="church-name" data-testid="church-name">
      {info.name}
    </p>
  ) : null;
}

export function LangSwitch() {
  const lang = useLang();
  const t = useT();
  return (
    <div className="lang" role="group" aria-label={t("language")}>
      {(["de", "en"] as const).map((l) => (
        <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- chrome

function Shell() {
  const t = useT();
  const { me, leads } = useSession();
  const { parts } = useRoute();
  const admin = me.role === "admin";
  // groupadmins manage the people of the groups they lead
  const groupAdmin = me.role === "groupadmin";
  const section = parts[0] ?? "";
  const info = useServerInfo();

  // members only have their account (and the groups they lead)
  useEffect(() => {
    const allowed = groupAdmin ? ["account", "groups", "people"] : ["account", "groups"];
    if (!admin && !allowed.includes(section)) go(leads.length || groupAdmin ? "groups" : "account", true);
    if (["setup", "login", "signup", "forgot"].includes(section)) go("", true);
  }, [admin, groupAdmin, section, leads.length]);

  const link = (href: string, icon: Parameters<typeof Icon>[0]["name"], label: string, active: boolean) => (
    <a className="nav-link" href={`#/${href}`} aria-current={active ? "page" : undefined}>
      <Icon name={icon} />
      <span>{label}</span>
    </a>
  );

  let screen: ReactNode = null;
  if (section === "account") screen = <Account />;
  else if (section === "groups") screen = parts[1] ? <GroupDetailScreen id={parts[1]} /> : <Groups />;
  else if ((admin || groupAdmin) && section === "people") screen = parts[1] ? <PersonScreen id={parts[1]} /> : <People />;
  else if (admin && section === "activity") screen = <Activity />;
  else if (admin && section === "impulses") screen = <Impulses />;
  else if (admin && section === "settings") screen = <Settings />;
  else if (admin) screen = <Overview />;

  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand-row" href="#/">
          <Logo />
          <span className="brand">BibleZ</span>
          <span className="brand-sub">{t("brandSub")}</span>
        </a>
        {info?.name && (
          <div className="church-name" data-testid="church-name">
            {info.name}
          </div>
        )}
        <nav aria-label={t("mainNav")}>
          {admin && link("", "home", t("navOverview"), section === "")}
          {(admin || groupAdmin) && link("people", "people", t("navPeople"), section === "people")}
          {(admin || groupAdmin || leads.length > 0) && link("groups", "groups", admin ? t("navGroups") : t("navMyGroups"), section === "groups")}
          {admin && link("activity", "list", t("navActivity"), section === "activity")}
          {admin && link("impulses", "bulb", t("navImpulses"), section === "impulses")}
          {admin && link("settings", "settings", t("navSettings"), section === "settings")}
          {link("account", "user", t("navAccount"), section === "account")}
        </nav>
        <div className="grow" />
        <div className="sidebar-foot">
          <div className="small muted me-line">{me.displayName}</div>
          <div className="row">
            <LangSwitch />
            <SignOutButton />
          </div>
        </div>
      </aside>
      <main className="main">{screen}</main>
    </div>
  );
}

export function SignOutButton() {
  const t = useT();
  const { refresh } = useSession();
  return (
    <button
      className="btn ghost small-btn"
      onClick={async () => {
        await api.logout().catch(() => {});
        go("", true);
        await refresh();
      }}
    >
      <Icon name="logout" size={18} /> {t("signOut")}
    </button>
  );
}
