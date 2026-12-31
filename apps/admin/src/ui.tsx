import { cloneElement, useCallback, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import { api, type Access, type GroupRole, type Role, type ServerInfo, type Status } from "./api";
import { errorText, formatDate, useLang, useT } from "./i18n";
import { appLinks } from "./openApp";

type IconName = "home" | "people" | "groups" | "list" | "user" | "plus" | "back" | "close" | "search" | "copy" | "print" | "logout" | "key" | "chevron" | "check" | "bulb" | "settings";

const PATHS: Record<IconName, ReactNode> = {
  settings: (<><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" /><circle cx="15" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="18" r="2" /></>),
  home: (<><path d="M4 11l8-7 8 7" /><path d="M6 10v10h12V10" /></>),
  people: (<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5" /><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.8.8 3 2.5 3.5 5.2" /></>),
  groups: (<><rect x="3" y="4" width="7" height="7" rx="2" /><rect x="14" y="4" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></>),
  list: <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />,
  user: (<><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4.5 4.2-6.5 8-6.5s7 2 8 6.5" /></>),
  plus: <path d="M12 5v14M5 12h14" />,
  back: <path d="M15 18l-6-6 6-6" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  search: (<><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></>),
  copy: (<><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>),
  print: (<><path d="M6 9V3h12v6" /><rect x="3" y="9" width="18" height="8" rx="2" /><path d="M7 14h10v7H7z" /></>),
  logout: (<><path d="M15 4h4v16h-4" /><path d="M10 8l-4 4 4 4M6 12h10" /></>),
  key: (<><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M17 6l3 3" /></>),
  chevron: <path d="M9 6l6 6-6 6" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  bulb: (<><path d="M9 18h6M10 22h4" /><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z" /></>),
};

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
      {PATHS[name]}
    </svg>
  );
}

export function Logo() {
  return (
    <svg width="30" height="30" viewBox="0 0 100 100" aria-hidden="true">
      <rect width="100" height="100" rx="22" fill="var(--accent)" />
      <g transform="translate(50 51) scale(1.5) translate(-50 -53.81)">
        <path d="M50 36 C44 27 24 26 22 43 C21 57 36 67 50 78 C64 67 79 57 78 43 C76 26 56 27 50 36 Z" fill="var(--on-accent)" />
        <path d="M50 68 V47" stroke="var(--accent)" strokeWidth="4" strokeLinecap="round" />
        <path d="M50 59 C43 59.5 37 55 36 47 C44 47 49.5 51 50 59 Z" fill="var(--accent)" />
        <path d="M50 53 C50.5 44.5 56.5 39 65 38 C65 46.5 58.5 52 50 53 Z" fill="var(--accent)" />
      </g>
    </svg>
  );
}

export function StatusBadge({ status }: { status: Status }) {
  const t = useT();
  const text = { pending: t("statusPending"), unconfirmed: t("statusUnconfirmed"), active: t("statusActive"), disabled: t("statusDisabled") }[status];
  return <span className={`badge status-${status}`}>{text}</span>;
}

export function RoleBadge({ role }: { role: Role | GroupRole }) {
  const t = useT();
  if (role === "member") return null;
  const label = role === "admin" ? t("roleAdmin") : role === "groupadmin" ? t("roleGroupAdmin") : t("roleLeader");
  return <span className={`badge role-${role}`}>{label}</span>;
}

/** Initials in a circle (no photos: nothing personal is uploaded). */
export function Avatar({ name, muted }: { name: string; muted?: boolean }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return (
    <span className={`avatar${muted ? " muted" : ""}`} aria-hidden="true">
      {initials || "?"}
    </span>
  );
}

/** Label + control + hint; the hint is linked with aria-describedby (not part of the label). */
export function Field({ label, hint, optional, children }: { label: string; hint?: string; optional?: boolean; children: ReactElement<{ id?: string; "aria-describedby"?: string }> }) {
  const t = useT();
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {optional && <span className="hint"> ({t("optional")})</span>}
      </label>
      {cloneElement(children, { id, "aria-describedby": hint ? `${id}-hint` : undefined })}
      {hint && (
        <span className="hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  const t = useT();
  if (!error) return null;
  return (
    <p className="error" role="alert">
      {errorText(t, error)}
    </p>
  );
}

/** Modal dialog on the native <dialog> element (focus trap and Esc for free). */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const t = useT();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className={`dialog${wide ? " wide" : ""}`} aria-label={title} onCancel={(e) => (e.preventDefault(), onClose())}>
      <div className="dialog-head">
        <h2>{title}</h2>
        <button className="icon-btn" onClick={onClose} aria-label={t("close")}>
          <Icon name="close" />
        </button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}

/** "Are you sure?" with the action's own button text. */
export function Confirm({
  text,
  action,
  danger,
  onConfirm,
  onClose,
  children,
}: {
  text: string;
  action: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
  /** extra choices under the text (e.g. "send by e-mail") */
  children?: ReactNode;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog title={action} onClose={onClose}>
      <p>{text}</p>
      {children}
      <ErrorNote error={error} />
      <div className="actions">
        <button className="btn secondary" onClick={onClose}>
          {t("cancel")}
        </button>
        <button
          className={`btn ${danger ? "danger-fill" : "primary"}`}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
              onClose();
            } catch (e) {
              setError(e);
              setBusy(false);
            }
          }}
        >
          {action}
        </button>
      </div>
    </Dialog>
  );
}

export function setupUrl(username?: string): string {
  return `${window.location.origin}${window.location.pathname}#/setup${username ? `?user=${encodeURIComponent(username)}` : ""}`;
}

/** The one-time code after creating a person or resetting access: copy or print it. */
export function AccessCard({ access, onDone }: { access: Access; onDone: () => void }) {
  const t = useT();
  const lang = useLang();
  const [copied, setCopied] = useState(false);
  const until = formatDate(lang, access.setupExpiresAt);
  const text = [
    t("printTitle"),
    `${t("username")}: ${access.user.username}`,
    `${t("setupCode")}: ${access.setupCode} (${t("accessValid", { date: until })})`,
    t("accessHow", { url: setupUrl(access.user.username) }),
  ].join("\n");
  return (
    <Dialog title={t("accessTitle", { name: access.user.displayName })} onClose={onDone}>
      {access.invitedTo ? (
        <p className="note" role="status" data-testid="access-invited">
          {t("invitedTo", { email: access.invitedTo })}
        </p>
      ) : (
        <p className="muted">{t("accessIntro")}</p>
      )}
      <div className="access-card print-area">
        <div className="print-only print-head">
          <Logo /> <strong>{t("printTitle")}</strong>
        </div>
        <div className="print-only">{access.user.displayName}</div>
        <dl>
          <dt>{t("username")}</dt>
          <dd className="mono" data-testid="access-username">
            {access.user.username}
          </dd>
          <dt>{t("setupCode")}</dt>
          <dd className="mono code" data-testid="access-code">
            {access.setupCode}
          </dd>
        </dl>
        <p className="small muted">{t("accessValid", { date: until })}</p>
        <p className="small">{t("accessHow", { url: setupUrl(access.user.username) })}</p>
      </div>
      <div className="actions">
        <button
          className="btn secondary"
          onClick={async () => {
            await navigator.clipboard?.writeText(text).catch(() => {});
            setCopied(true);
          }}
        >
          <Icon name={copied ? "check" : "copy"} /> {copied ? t("copied") : t("copy")}
        </button>
        <button className="btn secondary" onClick={() => window.print()}>
          <Icon name="print" /> {t("print")}
        </button>
        <button className="btn primary" onClick={onDone}>
          {t("done")}
        </button>
      </div>
    </Dialog>
  );
}

/** Loads data once (and again via reload); shows errors through ErrorNote. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: unknown; reload: () => void; setData: (d: T) => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    load().then(
      (d) => live && setData(d),
      (e) => live && setError(e),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  return { data, error, reload, setData };
}

export function Toast({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return;
    const id = setTimeout(onDone, 3000);
    return () => clearTimeout(id);
  }, [message, onDone]);
  return message ? (
    <div className="toast" role="status">
      {message}
    </div>
  ) : null;
}

/** Suggests a user name from a display name: "Lena Müller" → "lena.mueller". */
export function suggestUsername(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, ".")
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/^[._-]+/, "")
    .replace(/\.{2,}/g, ".")
    .slice(0, 32);
}

/** What the server offers (sign-up, reset by e-mail); null while loading or offline. */
export function useServerInfo(): ServerInfo | null {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      api.health().then(
        (r) => live && setInfo(r),
        () => {},
      );
    void load();
    // the settings page saved: name or sign-up may have changed
    window.addEventListener(INFO_EVENT, load);
    return () => {
      live = false;
      window.removeEventListener(INFO_EVENT, load);
    };
  }, []);
  return info;
}

const INFO_EVENT = "biblez-server-info";
/** A text with "{terms}" in it: the terms of use as a link there (opens in a new tab). */
export function WithTermsLink({ text, url, label }: { text: string; url: string; label: string }) {
  const [before, after = ""] = text.split("{terms}");
  return (
    <>
      {before}
      <a href={url} target="_blank" rel="noopener noreferrer">
        {label}
      </a>
      {after}
    </>
  );
}

/** Tells every useServerInfo to load again. */
export function serverInfoChanged() {
  window.dispatchEvent(new Event(INFO_EVENT));
}

/** Leads to the installed app, else to the web app (openApp.ts). */
export function OpenApp({ username = "", label, className = "btn primary" }: { username?: string; label: string; className?: string }) {
  const t = useT();
  const { href, web } = appLinks(username, window.location.origin, navigator);
  return (
    <>
      <a className={className} href={href}>
        {label}
      </a>
      {web && (
        <a className="btn ghost" href={web}>
          {t("openWeb")}
        </a>
      )}
    </>
  );
}
