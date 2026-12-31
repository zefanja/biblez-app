// Optional account on a BibleZ server (apps/server). The app works fully without it;
// the account is only for syncing the learning data between devices (sync.ts) and,
// later, community features.
// The app signs in with a bearer token (not the dashboard's cookie), so it also works
// from the native apps, whose origin differs from the server's.
import { Capacitor } from "@capacitor/core";
import { cleanRemote } from "./impulses";
import { actions, getState, type AccountUser } from "./store";
import { pauseSync, syncNow } from "./sync";

/** Error with the server's code ("wrongCredentials", …) or a local one ("offline", "notBiblez"). */
export class AccountError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

/** The BibleZ server everyone uses unless they enter their own (in the app and on the web). */
export const DEFAULT_SERVER = "https://app.biblez.de";

/** Server the sign-in starts with: DEFAULT_SERVER, or another one set at build time (VITE_BIBLEZ_SERVER). */
export function defaultServer(): string {
  const env = (import.meta.env.VITE_BIBLEZ_SERVER as string | undefined)?.trim();
  return env ? normalizeServer(env) : DEFAULT_SERVER;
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
  void refreshImpulses();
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
  /** terms of use of the server's operator: sign-up needs them accepted */
  termsUrl: string | null;
}

export async function serverInfo(serverInput: string, timeoutMs = 4000): Promise<ServerInfo | null> {
  const server = normalizeServer(serverInput);
  if (!server) return null;
  try {
    const r = await call<Partial<ServerInfo> & { service?: string }>(server, "/health", { timeoutMs });
    if (r.service !== "biblez") return null;
    return {
      signup: r.signup === true,
      passwordReset: r.passwordReset === true,
      privacyUrl: typeof r.privacyUrl === "string" ? r.privacyUrl : null,
      termsUrl: typeof r.termsUrl === "string" && /^https?:\/\//.test(r.termsUrl) ? r.termsUrl : null,
    };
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
  data: { username: string; displayName: string; email: string; password: string; adult: boolean; consent: boolean; terms: boolean; lang: string; subject: string },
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
  await actions.setImpulses(null);
}

/**
 * Deletes the signed-in account on the server, with everything synced to it (the password is
 * asked again). The learning data stays on this device; the app goes on without an account.
 */
export async function deleteAccount(password: string): Promise<void> {
  const a = getState().account;
  if (!a.session) return;
  await call(a.server, "/auth/delete-account", { body: { username: a.session.user.username, password } });
  pauseSync();
  await actions.setAccount({ ...getState().account, session: null, endedByServer: false });
  await actions.setImpulses(null);
}

/** The server no longer accepts the session (access reset, account disabled). */
export async function endSession(): Promise<void> {
  pauseSync();
  await actions.setAccount({ ...getState().account, session: null, endedByServer: true });
  await actions.setImpulses(null);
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

/**
 * Fetches the church's impulses of the day (signed in only; without an account the app sends
 * nothing anywhere). Sends the version it has, so the list comes only when it changed.
 * Offline or on errors the stored ones stay.
 */
export async function refreshImpulses(maxAgeMs = 0): Promise<void> {
  const a = getState().account;
  const s = a.session;
  if (!s) return;
  const cur = getState().impulses;
  const mine = cur && cur.server === a.server && cur.userId === s.user.id ? cur : null;
  if (mine && Date.now() - mine.fetchedAt < maxAgeMs) return;
  try {
    const q = mine ? `?v=${mine.version}` : "";
    const r = await call<{ version: number; impulses?: unknown }>(a.server, `/impulses${q}`, { token: s.token, timeoutMs: 10_000 });
    // signed out or another account meanwhile
    const now = getState().account;
    if (now.session?.token !== s.token) return;
    const items = r.impulses === undefined && mine ? mine.items : cleanRemote(r.impulses);
    await actions.setImpulses({ server: a.server, userId: s.user.id, version: Number(r.version) || 0, fetchedAt: Date.now(), items });
  } catch {
    // an older server without impulses (404), offline: keep what there is
  }
}

export async function dismissAccountNotice() {
  await actions.setAccount({ ...getState().account, endedByServer: false });
}

/** Page of the dashboard where people manage their account (password etc.). */
export function manageUrl(server: string): string {
  return `${server}/admin/#/account`;
}

