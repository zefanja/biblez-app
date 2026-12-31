// Types mirror apps/server/src/accounts.ts (JSON over /api).

export type Role = "admin" | "groupadmin" | "member";
export type GroupRole = "leader" | "member";
export type Status = "pending" | "unconfirmed" | "active" | "disabled";

export interface User {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  emailVerifiedAt: number | null;
  selfSignup: boolean;
  role: Role;
  status: Status;
  minor: boolean;
  parentalConsentAt: number | null;
  note: string;
  lastLoginAt: number | null;
  lastActiveAt: number | null;
  storage: { bytes: number; rows: number; collections: number };
  createdAt: number;
  updatedAt: number;
  setupExpiresAt: number | null;
  groups: { id: string; name: string; role: GroupRole }[];
}

export interface Group {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  memberCount: number;
  leaderCount: number;
}

export interface GroupDetail extends Group {
  members: {
    id: string;
    username: string;
    displayName: string;
    status: Status;
    role: GroupRole;
    addedAt: number;
    /** null unless you manage the group */
    lastActiveAt: number | null;
    storageBytes: number | null;
  }[];
}

export interface AuditEntry {
  id: number;
  at: number;
  actorName: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  targetName: string | null;
  detail: string;
}

export interface Overview {
  people: number;
  active: number;
  pending: number;
  unconfirmed: number;
  disabled: number;
  admins: number;
  groupadmins: number;
  minors: number;
  groups: number;
  withoutGroup: number;
  expiredCodes: number;
  activeLast30: number;
  storageBytes: number;
  recent: AuditEntry[];
}

export interface Access {
  user: User;
  setupCode: string;
  setupExpiresAt: number;
  /** the code was mailed to this address (invitation) */
  invitedTo: string | null;
}

/** Error with the server's code (e.g. "usernameTaken"); i18n has a text for each. */
export class ApiError extends Error {
  constructor(
    public code: string,
    public status: number,
  ) {
    super(code);
  }
}

let onSignedOut: () => void = () => {};
export function setSignedOutHandler(fn: () => void) {
  onSignedOut = fn;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: method === "GET" ? {} : { "content-type": "application/json" },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
  } catch {
    throw new ApiError("offline", 0);
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    if (res.status === 401 && json.error === "notSignedIn") onSignedOut();
    throw new ApiError(json.error ?? "internal", res.status);
  }
  return json as T;
}

/** What the server offers without an account (GET /api/health). */
export interface ServerInfo {
  /** name of the church (settings), null if not set */
  name: string | null;
  /** short name of the church on a multi-church server, null otherwise */
  tenant: string | null;
  signup: boolean;
  passwordReset: boolean;
  privacyUrl: string | null;
  /** main server of a multi-church server: "https://{tenant}.biblez.de", null otherwise */
  churchUrl: string | null;
  /** terms of use of the operator; sign-up then needs them accepted */
  termsUrl: string | null;
}

/** Settings of this server / church (admins). */
export interface Settings {
  name: string;
  /** null: the server's default (signupDefault) */
  signup: boolean | null;
  privacyUrl: string;
  /** the server can send e-mails (needed for sign-up) */
  mail: boolean;
  signupDefault: boolean;
  privacyUrlDefault: string;
}

/** An impulse of the day for the app (apps/server/src/impulses.ts). */
export type ImpulseKind = "word" | "tip" | "enc";
export interface Impulse {
  id: string;
  kind: ImpulseKind;
  textDe: string;
  refDe: string;
  textEn: string;
  refEn: string;
  active: boolean;
  /** YYYY-MM-DD or null */
  startsOn: string | null;
  endsOn: string | null;
  createdAt: number;
  updatedAt: number;
}
export type ImpulseInput = Omit<Impulse, "id" | "createdAt" | "updatedAt">;

export interface SignUp {
  username: string;
  displayName: string;
  email: string;
  password: string;
  adult: boolean;
  consent: boolean;
  terms: boolean;
  lang: string;
  /** trap for bots: people never see this field */
  subject: string;
}

export const api = {
  health: () => call<ServerInfo>("GET", "/health"),
  signup: (data: SignUp) => call<{ ok: true }>("POST", "/auth/signup", data),
  resend: (username: string, password: string, lang: string) => call<{ ok: true }>("POST", "/auth/resend", { username, password, lang }),
  confirmEmail: (token: string) => call<{ user: { username: string; displayName: string } }>("POST", "/auth/confirm", { token }),
  forgot: (login: string, lang: string) => call<{ ok: true }>("POST", "/auth/forgot", { login, lang }),
  resetPassword: (token: string, password: string) => call<{ user: User }>("POST", "/auth/reset", { token, password }),
  deleteAccount: (username: string, password: string) => call<{ ok: true }>("POST", "/auth/delete-account", { username, password }),
  me: () => call<{ user: User; leads: Group[] }>("GET", "/me"),
  login: (username: string, password: string) => call<{ user: User }>("POST", "/auth/login", { username, password }),
  setup: (username: string, code: string, password: string) => call<{ user: User }>("POST", "/auth/setup", { username, code, password }),
  logout: () => call<{ ok: true }>("POST", "/auth/logout"),
  changePassword: (current: string, next: string) => call<{ ok: true }>("POST", "/me/password", { current, next }),

  settings: () => call<Settings>("GET", "/admin/settings"),
  saveSettings: (data: { name?: string; signup?: boolean | null; privacyUrl?: string }) => call<Settings>("PATCH", "/admin/settings", data),

  impulses: () => call<{ impulses: Impulse[] }>("GET", "/admin/impulses"),
  createImpulse: (data: ImpulseInput) => call<{ impulse: Impulse }>("POST", "/admin/impulses", data),
  updateImpulse: (id: string, data: Partial<ImpulseInput>) => call<{ impulse: Impulse }>("PATCH", `/admin/impulses/${id}`, data),
  deleteImpulse: (id: string) => call<{ ok: true }>("DELETE", `/admin/impulses/${id}`),

  overview: () => call<Overview>("GET", "/admin/overview"),
  audit: (limit = 200) => call<{ entries: AuditEntry[] }>("GET", `/admin/audit?limit=${limit}`),

  users: (f: { q?: string; status?: string; group?: string } = {}) => {
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();
    return call<{ users: User[] }>("GET", `/admin/users${qs ? `?${qs}` : ""}`);
  },
  user: (id: string) => call<{ user: User }>("GET", `/admin/users/${id}`),
  createUser: (data: Record<string, unknown>) => call<Access>("POST", "/admin/users", data),
  updateUser: (id: string, data: Record<string, unknown>) => call<{ user: User }>("PATCH", `/admin/users/${id}`, data),
  /** invite: mail the new code to the person (lang: language of the mail) */
  resetAccess: (id: string, invite = false, lang = "de") => call<Access>("POST", `/admin/users/${id}/reset`, invite ? { invite, lang } : {}),
  disable: (id: string) => call<{ user: User }>("POST", `/admin/users/${id}/disable`),
  confirmSignup: (id: string) => call<{ user: User }>("POST", `/admin/users/${id}/confirm`),
  enable: (id: string) => call<{ user: User }>("POST", `/admin/users/${id}/enable`),
  deleteUser: (id: string) => call<{ ok: true }>("DELETE", `/admin/users/${id}`),

  groups: () => call<{ groups: Group[] }>("GET", "/groups"),
  group: (id: string) => call<{ group: GroupDetail }>("GET", `/groups/${id}`),
  createGroup: (name: string, description: string) => call<{ group: Group }>("POST", "/admin/groups", { name, description }),
  updateGroup: (id: string, data: { name?: string; description?: string }) => call<{ group: Group }>("PATCH", `/admin/groups/${id}`, data),
  deleteGroup: (id: string) => call<{ ok: true }>("DELETE", `/admin/groups/${id}`),
  setMember: (groupId: string, userId: string, role: GroupRole) => call<{ group: GroupDetail }>("PUT", `/admin/groups/${groupId}/members/${userId}`, { role }),
  removeMember: (groupId: string, userId: string) => call<{ group: GroupDetail }>("DELETE", `/admin/groups/${groupId}/members/${userId}`),
};
