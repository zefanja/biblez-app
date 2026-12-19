// Optional account on a BibleZ server (apps/server). The app works fully without it;
// the account is only for syncing the learning data between devices (sync.ts) and,
// later, community features.
// The app signs in with a bearer token (not the dashboard's cookie), so it also works
// from the native apps, whose origin differs from the server's.
import { Capacitor } from "@capacitor/core";
import { actions, getState, type AccountUser } from "./store";
import { pauseSync, syncNow } from "./sync";

/** Error with the server's code ("wrongCredentials", …) or a local one ("offline", "notBiblez"). */
export class AccountError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

/** Server the app suggests: set at build time (VITE_BIBLEZ_SERVER) or, on the web, the page's own origin. */
export function suggestedServer(): string {
  const env = (import.meta.env.VITE_BIBLEZ_SERVER as string | undefined)?.trim();
  if (env) return normalizeServer(env);
  if (!Capacitor.isNativePlatform() && typeof location !== "undefined" && /^https?:$/.test(location.protocol)) return location.origin;
  return "";
}

/** "biblez.gemeinde.de" → "https://biblez.gemeinde.de"; drops a trailing "/" or "/admin". */
export function normalizeServer(input: string): string {
  let s = input.trim();
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    const path = u.pathname.replace(/\/(admin\/?.*)?$/, "").replace(/\/+$/, "");
    return `${u.protocol}//${u.host}${path}`;
  } catch {
    return s;
  }
}

/** Shown on the server among the signed-in devices. */
function deviceName(): string {
  const p = Capacitor.getPlatform();
  return p === "android" ? "BibleZ-App (Android)" : p === "ios" ? "BibleZ-App (iOS)" : "BibleZ (Web)";
}

interface CallInit {
  method?: string;
  body?: unknown;
  /** body that is already encoded (sync: JSON or gzipped JSON) */
  raw?: string | Uint8Array;
  gzip?: boolean;
  token?: string;
  timeoutMs?: number;
}

/** JSON call to the account server; errors become AccountError with the server's code. */
export async function callApi<T>(server: string, path: string, init: CallInit = {}): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 15000);
  const payload = init.raw ?? (init.body ? JSON.stringify(init.body) : undefined);
  let res: Response;
  try {
    res = await fetch(`${server}/api${path}`, {
      method: init.method ?? (payload ? "POST" : "GET"),
      headers: {
        ...(payload ? { "content-type": "application/json" } : {}),
        ...(init.gzip ? { "content-encoding": "gzip" } : {}),
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: payload as BodyInit | undefined,
      credentials: "omit",
      signal: ctrl.signal,
    });
  } catch {
    throw new AccountError("offline");
  } finally {
    clearTimeout(timer);
  }
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!json) throw new AccountError(res.ok ? "notBiblez" : "offline");
  if (!res.ok) throw new AccountError(json.error ?? "internal");
  return json;
}
const call = callApi;

/** True if a BibleZ server answers at this address. */
export async function isBiblezServer(server: string, timeoutMs = 4000): Promise<boolean> {
  if (!server) return false;
  try {
    const r = await call<{ service?: string }>(server, "/health", { timeoutMs });
    return r.service === "biblez";
  } catch {
    return false;
  }
}

async function requireServer(server: string) {
  const r = await call<{ service?: string }>(server, "/health").catch((e: unknown) => {
    // a site that is reachable but not BibleZ answers with HTML or 404
    throw e instanceof AccountError && e.code !== "offline" ? new AccountError("notBiblez") : e;
  });
  if (r.service !== "biblez") throw new AccountError("notBiblez");
}

interface SessionResponse {
  user: AccountUser & Record<string, unknown>;
  token: string;
  expiresAt: number;
}

async function store(server: string, r: SessionResponse) {
  const now = Date.now();
  const user: AccountUser = { id: r.user.id, username: r.user.username, displayName: r.user.displayName, role: r.user.role };
  await actions.setAccount({ ...getState().account, server, username: user.username, endedByServer: false, session: { token: r.token, user, signedInAt: now, checkedAt: now } });
  void syncNow();
  return user;
}

export async function signIn(serverInput: string, username: string, password: string): Promise<AccountUser> {
  const server = normalizeServer(serverInput);
  await requireServer(server);
  const r = await call<SessionResponse>(server, "/auth/login", { body: { username, password, client: "app", device: deviceName() } });
  return store(server, r);
}

/** First sign-in with the one-time setup code from the church's administrators. */
export async function setUp(serverInput: string, username: string, code: string, password: string): Promise<AccountUser> {
  const server = normalizeServer(serverInput);
  await requireServer(server);
  const r = await call<SessionResponse>(server, "/auth/setup", { body: { username, code, password, client: "app", device: deviceName() } });
  return store(server, r);
}

/** What a server offers without an account; null if no BibleZ server answers. */
export interface ServerInfo {
  signup: boolean;
  passwordReset: boolean;
  privacyUrl: string | null;
}

export async function serverInfo(serverInput: string, timeoutMs = 4000): Promise<ServerInfo | null> {
  const server = normalizeServer(serverInput);
  if (!server) return null;
  try {
    const r = await call<Partial<ServerInfo> & { service?: string }>(server, "/health", { timeoutMs });
    if (r.service !== "biblez") return null;
    return { signup: r.signup === true, passwordReset: r.passwordReset === true, privacyUrl: typeof r.privacyUrl === "string" ? r.privacyUrl : null };
  } catch {
    return null;
  }
}

/**
 * Self sign-up (where the server allows it). The server sends a confirmation link by e-mail;
 * signing in works once it is opened.
 */
export async function signUp(
  serverInput: string,
  data: { username: string; displayName: string; email: string; password: string; adult: boolean; lang: string },
): Promise<void> {
  const server = normalizeServer(serverInput);
  await requireServer(server);
  await call(server, "/auth/signup", { body: data });
}

/** Another confirmation mail for a sign-up that is not confirmed yet. */
export async function resendConfirmation(serverInput: string, username: string, password: string, lang: string): Promise<void> {
  await call(normalizeServer(serverInput), "/auth/resend", { body: { username, password, lang } });
}

/** "Forgot password": the server mails a link (it opens the server's page for a new password). */
export async function requestPasswordReset(serverInput: string, login: string, lang: string): Promise<void> {
  const server = normalizeServer(serverInput);
  await requireServer(server);
  await call(server, "/auth/forgot", { body: { login, lang } });
}

/**
 * Signs out on this device; the learning data stays. Works offline (the token is dropped locally).
 * Changes keep being noted, so signing in again with the same account sends only those.
 */
export async function signOut(): Promise<void> {
  const a = getState().account;
  if (a.session) await call(a.server, "/auth/logout", { body: {}, token: a.session.token, timeoutMs: 5000 }).catch(() => {});
  pauseSync();
  await actions.setAccount({ ...getState().account, session: null, endedByServer: false });
}

/** The server no longer accepts the session (access reset, account disabled). */
export async function endSession(): Promise<void> {
  pauseSync();
  await actions.setAccount({ ...getState().account, session: null, endedByServer: true });
}

/**
 * Checks the session in the background (app start, back in the foreground).
 * Offline: nothing changes. Ended by the server (reset, disabled): signed out with a notice.
 */
export async function refreshAccount(maxAgeMs = 0): Promise<void> {
  const a = getState().account;
  if (!a.session || Date.now() - a.session.checkedAt < maxAgeMs) return;
  try {
    const r = await call<{ user: AccountUser }>(a.server, "/me", { token: a.session.token, timeoutMs: 8000 });
    const cur = getState().account;
    if (cur.session?.token !== a.session.token) return;
    const user: AccountUser = { id: r.user.id, username: r.user.username, displayName: r.user.displayName, role: r.user.role };
    await actions.setAccount({ ...cur, username: user.username, session: { ...cur.session, user, checkedAt: Date.now() } });
  } catch (e) {
    if (e instanceof AccountError && e.code === "notSignedIn" && getState().account.session?.token === a.session.token) await endSession();
  }
}

export async function dismissAccountNotice() {
  await actions.setAccount({ ...getState().account, endedByServer: false });
}

/** Page of the dashboard where people manage their account (password etc.). */
export function manageUrl(server: string): string {
  return `${server}/admin/#/account`;
}

