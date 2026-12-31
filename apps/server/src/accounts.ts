import { dummyPasswordHash, hashPassword, newId, newSetupCode, newToken, normalizeSetupCode, sha256, verifyPassword } from "./crypto";
import { tx, type Db } from "./db";

// ------------------------------------------------------------------ types

/** admin: everything; groupadmin: the groups they lead and their members; member: own account. */
export type Role = "admin" | "groupadmin" | "member";
export type GroupRole = "leader" | "member";
/** pending: waits for the setup code; unconfirmed: registered themselves, e-mail not confirmed yet. */
export type Status = "pending" | "unconfirmed" | "active" | "disabled";

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  role: Role;
  minor: number;
  parental_consent_at: number | null;
  parental_consent_by: string | null;
  note: string;
  password_hash: string | null;
  disabled_at: number | null;
  last_login_at: number | null;
  created_at: number;
  created_by: string | null;
  updated_at: number;
  last_active_at: number | null;
  signup: "pending" | "done" | null;
  email_verified_at: number | null;
}

/** Learning data a person keeps on the server (synced rows). */
export interface Storage {
  /** approximate bytes in the database, deleted rows included */
  bytes: number;
  /** rows that hold data (not deleted) */
  rows: number;
  collections: number;
}

export interface User {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  /** when the current address was confirmed (link in an e-mail) */
  emailVerifiedAt: number | null;
  /** registered themselves (not created by an admin) */
  selfSignup: boolean;
  role: Role;
  status: Status;
  minor: boolean;
  parentalConsentAt: number | null;
  note: string;
  lastLoginAt: number | null;
  /** last time the person used the dashboard or the app with their account */
  lastActiveAt: number | null;
  storage: Storage;
  createdAt: number;
  updatedAt: number;
  /** pending only: when the current setup code runs out */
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
    /** only for those who manage the group (admins, the group's groupadmins); null for other leaders */
    lastActiveAt: number | null;
    storageBytes: number | null;
  }[];
}

/** Who performs an action (for permissions and the audit log). */
export interface Actor {
  id: string;
  username: string;
  role: Role;
}

/** Expected failure with a stable code; the HTTP layer maps it to a status and the UI translates it. */
export class AccountError extends Error {
  constructor(
    public code: string,
    public status: 400 | 401 | 403 | 404 | 409 | 413 | 429 = 400,
  ) {
    super(code);
  }
}

export const SETUP_CODE_DAYS = 14;
/** A sign-up that is not confirmed within this time is deleted (the user name is free again). */
export const VERIFY_HOURS = 48;
export const RESET_HOURS = 2;
export const SESSION_DAYS = 30;
export const MIN_PASSWORD = 8;
const DAY = 86_400_000;
const ACTIVE_PRECISION = 60_000;

// ------------------------------------------------------------------ validation

const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,31}$/i;

function cleanUsername(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!USERNAME_RE.test(s)) throw new AccountError("invalidUsername");
  return s.toLowerCase();
}
function cleanText(v: unknown, max: number, code: string, required = false): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (required && !s) throw new AccountError(code);
  if (s.length > max) throw new AccountError(code);
  return s;
}
// Names people choose themselves go into the confirmation mail, to an address they also choose:
// no links, or strangers could send advertising through this server.
const TLDS = "com|net|org|info|biz|de|at|ch|eu|uk|us|ru|cn|io|co|me|tv|cc|app|dev|xyz|top|shop|store|site|online|link|click|live|vip|club|pro";
const DOMAIN_RE = new RegExp(`[\\p{L}\\p{N}]\\.(${TLDS})(?![\\p{L}\\p{N}])`, "iu");
/** also unknown endings, but only in lower case: "Dr.Meier" is a name */
const LINK_RE = /:\/\/|\/|@|\bwww\.|[\p{L}\p{N}]\.[a-z]{2,}(?![\p{L}\p{N}])/u;
function noLinks(displayName: string, username: string) {
  if (LINK_RE.test(displayName) || DOMAIN_RE.test(displayName) || DOMAIN_RE.test(username)) throw new AccountError("linkInName");
  if (/[\p{Cc}\u2028\u2029]/u.test(displayName)) throw new AccountError("invalidDisplayName");
}
function cleanEmail(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) return null;
  if (s.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new AccountError("invalidEmail");
  return s;
}
function cleanRole(v: unknown): Role {
  if (v === "admin" || v === "groupadmin" || v === "member") return v;
  throw new AccountError("invalidRole");
}
function cleanGroupRole(v: unknown): GroupRole {
  if (v === "leader" || v === "member") return v;
  throw new AccountError("invalidRole");
}
export function checkPassword(v: unknown): string {
  if (typeof v !== "string" || [...v].length < MIN_PASSWORD) throw new AccountError("passwordTooShort");
  if (v.length > 200) throw new AccountError("passwordTooLong");
  return v;
}

// ------------------------------------------------------------------ helpers

function status(u: UserRow): Status {
  if (u.disabled_at) return "disabled";
  if (u.signup === "pending") return "unconfirmed";
  return u.password_hash ? "active" : "pending";
}

export function audit(db: Db, actor: Actor | null, action: string, target?: { type: string; id: string; name: string }, detail = "") {
  db.prepare(
    "INSERT INTO audit_log (at, actor_id, actor_name, action, target_type, target_id, target_name, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(Date.now(), actor?.id ?? null, actor?.username ?? null, action, target?.type ?? null, target?.id ?? null, target?.name ?? null, detail);
}

function getRow(db: Db, id: string): UserRow {
  const row = db.prepare("SELECT * FROM user WHERE id = ?").get(id) as UserRow | undefined;
  if (!row) throw new AccountError("userNotFound", 404);
  return row;
}

/** What a synced row takes, roughly: content, ids and a little overhead; deleted rows count too. */
const ROW_BYTES = "SUM(COALESCE(OCTET_LENGTH(data), 0) + LENGTH(row_id) + LENGTH(tbl) + COALESCE(LENGTH(scope), 0) + 24)";
/** Synced data of one account; the same figure the dashboard shows and the limit counts. */
export const storageBytesOf = (db: Db, userId: string) =>
  (db.prepare(`SELECT COALESCE(${ROW_BYTES}, 0) AS n FROM sync_row WHERE user_id = ?`).get(userId) as { n: number }).n;
const STORAGE_SQL = `SELECT COALESCE(${ROW_BYTES}, 0) AS bytes,
  COALESCE(SUM(data IS NOT NULL), 0) AS rows, COALESCE(SUM(data IS NOT NULL AND tbl = 'collection'), 0) AS collections
  FROM sync_row WHERE user_id = ?`;

function storageOf(db: Db, userId: string): Storage {
  const r = db.prepare(STORAGE_SQL).get(userId) as unknown as Storage;
  return { bytes: r.bytes, rows: r.rows, collections: r.collections };
}

function toUser(db: Db, u: UserRow): User {
  const groups = db
    .prepare("SELECT g.id, g.name, m.role FROM membership m JOIN grp g ON g.id = m.group_id WHERE m.user_id = ? ORDER BY g.name COLLATE NOCASE")
    .all(u.id) as User["groups"];
  const code = db.prepare("SELECT expires_at FROM setup_code WHERE user_id = ?").get(u.id) as { expires_at: number } | undefined;
  const st = status(u);
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    email: u.email,
    emailVerifiedAt: u.email_verified_at,
    selfSignup: u.signup !== null,
    role: u.role,
    status: st,
    minor: !!u.minor,
    parentalConsentAt: u.parental_consent_at,
    note: u.note,
    lastLoginAt: u.last_login_at,
    lastActiveAt: u.last_active_at,
    storage: storageOf(db, u.id),
    createdAt: u.created_at,
    updatedAt: u.updated_at,
    setupExpiresAt: st === "pending" ? (code?.expires_at ?? null) : null,
    groups: groups.map((g) => ({ ...g })),
  };
}

function activeAdminCount(db: Db, exceptId?: string): number {
  const r = db
    .prepare("SELECT COUNT(*) AS n FROM user WHERE role = 'admin' AND disabled_at IS NULL AND id != ?")
    .get(exceptId ?? "") as { n: number };
  return r.n;
}

/** Stores a fresh one-time code (replacing an old one) and returns it in clear text, once. */
function issueSetupCode(db: Db, userId: string, now: number): { code: string; expiresAt: number } {
  const code = newSetupCode();
  const expiresAt = now + SETUP_CODE_DAYS * DAY;
  db.prepare("DELETE FROM setup_code WHERE user_id = ?").run(userId);
  db.prepare("INSERT INTO setup_code (user_id, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?)").run(userId, sha256(code), expiresAt, now);
  return { code, expiresAt };
}

export function requireAdmin(actor: Actor) {
  if (actor.role !== "admin") throw new AccountError("forbidden", 403);
}

function requireStaff(actor: Actor) {
  if (actor.role !== "admin" && actor.role !== "groupadmin") throw new AccountError("forbidden", 403);
}

/** Groups the person leads (for a groupadmin: the groups they manage). */
function ledGroupIds(db: Db, userId: string): Set<string> {
  const rows = db.prepare("SELECT group_id FROM membership WHERE user_id = ? AND role = 'leader'").all(userId) as { group_id: string }[];
  return new Set(rows.map((r) => r.group_id));
}

function groupIdsOf(db: Db, userId: string): string[] {
  return (db.prepare("SELECT group_id FROM membership WHERE user_id = ?").all(userId) as { group_id: string }[]).map((r) => r.group_id);
}

/** Admins see everyone; a groupadmin the people in the groups they lead (and themselves). */
function canSee(db: Db, actor: Actor, userId: string): boolean {
  if (actor.role === "admin" || actor.id === userId) return true;
  if (actor.role !== "groupadmin") return false;
  const led = ledGroupIds(db, actor.id);
  return groupIdsOf(db, userId).some((g) => led.has(g));
}

/** May change this person's account? A groupadmin only members (not admins or other groupadmins) of their groups. */
function requireManage(db: Db, actor: Actor, u: UserRow) {
  if (actor.role === "admin") return;
  if (actor.role !== "groupadmin" || u.role !== "member" || u.id === actor.id || !canSee(db, actor, u.id)) throw new AccountError("forbidden", 403);
}

/** Admins manage every group, a groupadmin the groups they lead. */
function requireGroupManager(db: Db, actor: Actor, groupId: string) {
  if (actor.role === "admin") return;
  if (actor.role !== "groupadmin" || !isLeader(db, groupId, actor.id)) throw new AccountError("forbidden", 403);
}

// ------------------------------------------------------------------ people

export interface UserInput {
  username?: unknown;
  displayName?: unknown;
  email?: unknown;
  role?: unknown;
  minor?: unknown;
  parentalConsent?: unknown;
  note?: unknown;
  groups?: unknown;
}

export function listUsers(db: Db, actor: Actor, filter: { q?: string; status?: string; group?: string } = {}): User[] {
  requireStaff(actor);
  const all = db.prepare("SELECT * FROM user ORDER BY display_name COLLATE NOCASE, username").all() as unknown as UserRow[];
  const rows = actor.role === "admin" ? all : all.filter((r) => canSee(db, actor, r.id));
  const q = filter.q?.trim().toLowerCase();
  return rows
    .map((r) => toUser(db, r))
    .filter((u) => !q || u.displayName.toLowerCase().includes(q) || u.username.includes(q) || (u.email ?? "").toLowerCase().includes(q))
    .filter((u) => !filter.status || u.status === filter.status || (filter.status === "admin" && u.role !== "member"))
    .filter((u) => !filter.group || (filter.group === "none" ? u.groups.length === 0 : u.groups.some((g) => g.id === filter.group)));
}

export function getUser(db: Db, actor: Actor, id: string): User {
  requireStaff(actor);
  const u = getRow(db, id);
  if (!canSee(db, actor, id)) throw new AccountError("userNotFound", 404);
  return toUser(db, u);
}

/** A new one-time code; invitedTo: the address it is mailed to (invitation), or null. */
export interface Access {
  user: User;
  setupCode: string;
  setupExpiresAt: number;
  invitedTo: string | null;
}

/** Notes that the code goes out by mail (the caller sends it); needs an address. */
function markInvited(db: Db, actor: Actor | null, u: UserRow): string {
  if (!u.email) throw new AccountError("emailRequired");
  db.prepare("UPDATE setup_code SET sent_to = ? WHERE user_id = ?").run(u.email, u.id);
  audit(db, actor, "user.invite", { type: "user", id: u.id, name: u.username });
  return u.email;
}

/**
 * Creates a person (status "pending") and returns the one-time setup code. Staff only
 * (people can also sign up themselves where the server allows it, see signUp).
 * invite: the code is mailed to the person's address (the caller sends the mail).
 */
export function createUser(db: Db, actor: Actor | null, input: UserInput, invite = false): Access {
  if (actor) requireStaff(actor);
  const username = cleanUsername(input.username);
  const displayName = cleanText(input.displayName, 80, "invalidDisplayName", true);
  const email = cleanEmail(input.email);
  const role = cleanRole(input.role ?? "member");
  const minor = input.minor === true;
  if (minor && input.parentalConsent !== true) throw new AccountError("parentalConsentRequired");
  const note = cleanText(input.note, 500, "invalidNote");
  const groups = parseGroupList(input.groups);
  if (actor?.role === "groupadmin") {
    // a groupadmin adds members to their own groups only
    if (role !== "member") throw new AccountError("forbidden", 403);
    if (!groups.length) throw new AccountError("groupRequired");
    const led = ledGroupIds(db, actor.id);
    if (groups.some((g) => !led.has(g.id))) throw new AccountError("forbidden", 403);
  }
  const now = Date.now();
  return tx(db, () => {
    if (db.prepare("SELECT 1 FROM user WHERE username = ?").get(username)) throw new AccountError("usernameTaken", 409);
    const id = newId();
    db.prepare(
      `INSERT INTO user (id, username, display_name, email, role, minor, parental_consent_at, parental_consent_by, note, created_at, created_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, username, displayName, email, role, minor ? 1 : 0, minor ? now : null, minor ? (actor?.id ?? null) : null, note, now, actor?.id ?? null, now);
    for (const g of groups) addMembershipRow(db, g.id, id, g.role, now);
    const { code, expiresAt } = issueSetupCode(db, id, now);
    audit(db, actor, "user.create", { type: "user", id, name: username }, role === "member" ? "" : role);
    const invitedTo = invite ? markInvited(db, actor, getRow(db, id)) : null;
    return { user: toUser(db, getRow(db, id)), setupCode: code, setupExpiresAt: expiresAt, invitedTo };
  });
}

function parseGroupList(v: unknown): { id: string; role: GroupRole }[] {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new AccountError("invalidGroup");
  return v.map((g) => {
    if (typeof g === "string") return { id: g, role: "member" as const };
    if (g && typeof g === "object" && typeof (g as { id: unknown }).id === "string")
      return { id: (g as { id: string }).id, role: cleanGroupRole((g as { role?: unknown }).role ?? "member") };
    throw new AccountError("invalidGroup");
  });
}

export function updateUser(db: Db, actor: Actor, id: string, input: UserInput): User {
  requireStaff(actor);
  const now = Date.now();
  return tx(db, () => {
    const u = getRow(db, id);
    requireManage(db, actor, u);
    const username = input.username === undefined ? u.username : cleanUsername(input.username);
    const displayName = input.displayName === undefined ? u.display_name : cleanText(input.displayName, 80, "invalidDisplayName", true);
    const email = input.email === undefined ? u.email : cleanEmail(input.email);
    const role = input.role === undefined ? u.role : cleanRole(input.role);
    if (role !== u.role && actor.role !== "admin") throw new AccountError("forbidden", 403);
    const note = input.note === undefined ? u.note : cleanText(input.note, 500, "invalidNote");
    const minor = input.minor === undefined ? !!u.minor : input.minor === true;
    let consentAt = u.parental_consent_at;
    let consentBy = u.parental_consent_by;
    if (minor && !u.minor) {
      if (input.parentalConsent !== true) throw new AccountError("parentalConsentRequired");
      consentAt = now;
      consentBy = actor.id;
    } else if (!minor) {
      consentAt = null;
      consentBy = null;
    }
    if (u.role === "admin" && role !== "admin") {
      if (id === actor.id) throw new AccountError("cannotChangeOwnRole", 409);
      if (activeAdminCount(db, id) === 0) throw new AccountError("lastAdmin", 409);
    }
    if (username !== u.username && db.prepare("SELECT 1 FROM user WHERE username = ? AND id != ?").get(username, id))
      throw new AccountError("usernameTaken", 409);
    const verifiedAt = email === u.email ? u.email_verified_at : null;
    db.prepare(
      `UPDATE user SET username = ?, display_name = ?, email = ?, email_verified_at = ?, role = ?, minor = ?, parental_consent_at = ?, parental_consent_by = ?, note = ?, updated_at = ?
       WHERE id = ?`,
    ).run(username, displayName, email, verifiedAt, role, minor ? 1 : 0, consentAt, consentBy, note, now, id);
    // links sent to the old address stop working
    if (email !== u.email) db.prepare("DELETE FROM email_token WHERE user_id = ?").run(id);
    const changes = [
      username !== u.username && "username",
      displayName !== u.display_name && "name",
      email !== u.email && "email",
      role !== u.role && `role:${role}`,
      minor !== !!u.minor && (minor ? "minor" : "adult"),
      note !== u.note && "note",
    ].filter(Boolean);
    if (changes.length) audit(db, actor, "user.update", { type: "user", id, name: username }, changes.join(","));
    return toUser(db, getRow(db, id));
  });
}

/** New one-time code; the old password and all sessions stop working. invite: as in createUser. */
export function resetAccess(db: Db, actor: Actor | null, id: string, invite = false): Access {
  if (actor) requireStaff(actor);
  const now = Date.now();
  return tx(db, () => {
    const u = getRow(db, id);
    if (actor) requireManage(db, actor, u);
    db.prepare("UPDATE user SET password_hash = NULL, signup = CASE WHEN signup IS NULL THEN NULL ELSE 'done' END, updated_at = ? WHERE id = ?").run(now, id);
    db.prepare("DELETE FROM session WHERE user_id = ?").run(id);
    db.prepare("DELETE FROM email_token WHERE user_id = ?").run(id);
    if (invite && !u.email) throw new AccountError("emailRequired");
    const { code, expiresAt } = issueSetupCode(db, id, now);
    audit(db, actor, "user.reset", { type: "user", id, name: u.username });
    const invitedTo = invite ? markInvited(db, actor, getRow(db, id)) : null;
    return { user: toUser(db, getRow(db, id)), setupCode: code, setupExpiresAt: expiresAt, invitedTo };
  });
}

export function setDisabled(db: Db, actor: Actor, id: string, disabled: boolean): User {
  requireStaff(actor);
  const now = Date.now();
  return tx(db, () => {
    const u = getRow(db, id);
    requireManage(db, actor, u);
    if (disabled) {
      if (id === actor.id) throw new AccountError("cannotDisableSelf", 409);
      if (u.role === "admin" && activeAdminCount(db, id) === 0) throw new AccountError("lastAdmin", 409);
      db.prepare("UPDATE user SET disabled_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
      db.prepare("DELETE FROM session WHERE user_id = ?").run(id);
    } else {
      db.prepare("UPDATE user SET disabled_at = NULL, updated_at = ? WHERE id = ?").run(now, id);
    }
    audit(db, actor, disabled ? "user.disable" : "user.enable", { type: "user", id, name: u.username });
    return toUser(db, getRow(db, id));
  });
}

export function deleteUser(db: Db, actor: Actor, id: string): void {
  requireStaff(actor);
  tx(db, () => {
    const u = getRow(db, id);
    if (id === actor.id) throw new AccountError("cannotDeleteSelf", 409);
    requireManage(db, actor, u);
    if (actor.role !== "admin") {
      // the account belongs to other groups too: only an admin may delete it
      const led = ledGroupIds(db, actor.id);
      if (groupIdsOf(db, id).some((g) => !led.has(g))) throw new AccountError("inOtherGroups", 409);
    }
    if (u.role === "admin" && activeAdminCount(db, id) === 0) throw new AccountError("lastAdmin", 409);
    db.prepare("DELETE FROM user WHERE id = ?").run(id);
    audit(db, actor, "user.delete", { type: "user", id, name: u.username });
  });
}

// ------------------------------------------------------------------ groups

function groupRow(db: Db, id: string): Group {
  const g = db
    .prepare(
      `SELECT g.id, g.name, g.description, g.created_at AS createdAt, g.updated_at AS updatedAt,
         (SELECT COUNT(*) FROM membership m WHERE m.group_id = g.id) AS memberCount,
         (SELECT COUNT(*) FROM membership m WHERE m.group_id = g.id AND m.role = 'leader') AS leaderCount
       FROM grp g WHERE g.id = ?`,
    )
    .get(id) as Group | undefined;
  if (!g) throw new AccountError("groupNotFound", 404);
  return { ...g };
}

function isLeader(db: Db, groupId: string, userId: string): boolean {
  return !!db.prepare("SELECT 1 FROM membership WHERE group_id = ? AND user_id = ? AND role = 'leader'").get(groupId, userId);
}

/** Admins see every group; everyone else the groups they lead. */
export function listGroups(db: Db, actor: Actor): Group[] {
  const ids = (
    actor.role === "admin"
      ? db.prepare("SELECT id FROM grp ORDER BY name COLLATE NOCASE").all()
      : db
          .prepare("SELECT g.id FROM grp g JOIN membership m ON m.group_id = g.id WHERE m.user_id = ? AND m.role = 'leader' ORDER BY g.name COLLATE NOCASE")
          .all(actor.id)
  ) as { id: string }[];
  return ids.map((r) => groupRow(db, r.id));
}

/** Admins and the group's leaders may look at a group (leaders read only). */
export function getGroup(db: Db, actor: Actor, id: string): GroupDetail {
  const g = groupRow(db, id);
  if (actor.role !== "admin" && !isLeader(db, id, actor.id)) throw new AccountError("forbidden", 403);
  const manager = actor.role === "admin" || actor.role === "groupadmin";
  const rows = db
    .prepare(
      `SELECT u.*, m.role AS group_role, m.added_at FROM membership m JOIN user u ON u.id = m.user_id
       WHERE m.group_id = ? ORDER BY m.role = 'leader' DESC, u.display_name COLLATE NOCASE`,
    )
    .all(id) as unknown as (UserRow & { group_role: GroupRole; added_at: number })[];
  return {
    ...g,
    members: rows.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.display_name,
      status: status(u),
      role: u.group_role,
      addedAt: u.added_at,
      lastActiveAt: manager ? u.last_active_at : null,
      storageBytes: manager ? storageOf(db, u.id).bytes : null,
    })),
  };
}

export function createGroup(db: Db, actor: Actor, input: { name?: unknown; description?: unknown }): Group {
  requireAdmin(actor);
  const name = cleanText(input.name, 80, "invalidGroupName", true);
  const description = cleanText(input.description, 500, "invalidDescription");
  const now = Date.now();
  return tx(db, () => {
    if (db.prepare("SELECT 1 FROM grp WHERE name = ?").get(name)) throw new AccountError("groupNameTaken", 409);
    const id = newId();
    db.prepare("INSERT INTO grp (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(id, name, description, now, now);
    audit(db, actor, "group.create", { type: "group", id, name });
    return groupRow(db, id);
  });
}

export function updateGroup(db: Db, actor: Actor, id: string, input: { name?: unknown; description?: unknown }): Group {
  return tx(db, () => {
    const g = groupRow(db, id);
    requireGroupManager(db, actor, id);
    const name = input.name === undefined ? g.name : cleanText(input.name, 80, "invalidGroupName", true);
    const description = input.description === undefined ? g.description : cleanText(input.description, 500, "invalidDescription");
    if (name !== g.name && db.prepare("SELECT 1 FROM grp WHERE name = ? AND id != ?").get(name, id)) throw new AccountError("groupNameTaken", 409);
    db.prepare("UPDATE grp SET name = ?, description = ?, updated_at = ? WHERE id = ?").run(name, description, Date.now(), id);
    audit(db, actor, "group.update", { type: "group", id, name });
    return groupRow(db, id);
  });
}

export function deleteGroup(db: Db, actor: Actor, id: string): void {
  requireAdmin(actor);
  tx(db, () => {
    const g = groupRow(db, id);
    db.prepare("DELETE FROM grp WHERE id = ?").run(id);
    audit(db, actor, "group.delete", { type: "group", id, name: g.name });
  });
}

function addMembershipRow(db: Db, groupId: string, userId: string, role: GroupRole, now: number) {
  groupRow(db, groupId);
  // UPDATE + INSERT OR IGNORE (never REPLACE: see CLAUDE.md)
  db.prepare("UPDATE membership SET role = ? WHERE group_id = ? AND user_id = ?").run(role, groupId, userId);
  db.prepare("INSERT OR IGNORE INTO membership (group_id, user_id, role, added_at) VALUES (?, ?, ?, ?)").run(groupId, userId, role, now);
}

/** Adds a person to a group or changes their role in it. */
export function setMembership(db: Db, actor: Actor, groupId: string, userId: string, role: unknown): GroupDetail {
  const r = cleanGroupRole(role ?? "member");
  tx(db, () => {
    const u = getRow(db, userId);
    const g = groupRow(db, groupId);
    requireGroupManager(db, actor, groupId);
    if (actor.role !== "admin") {
      // a groupadmin keeps their own place and moves members they manage (from their other groups)
      if (userId === actor.id) throw new AccountError("cannotChangeOwnRole", 409);
      if (!canSee(db, actor, userId)) throw new AccountError("userNotFound", 404);
      requireManage(db, actor, u);
    }
    const had = db.prepare("SELECT role FROM membership WHERE group_id = ? AND user_id = ?").get(groupId, userId) as { role: string } | undefined;
    addMembershipRow(db, groupId, userId, r, Date.now());
    if (had?.role !== r) audit(db, actor, had ? "group.role" : "group.add", { type: "group", id: groupId, name: g.name }, `${u.username}:${r}`);
  });
  return getGroup(db, actor, groupId);
}

export function removeMembership(db: Db, actor: Actor, groupId: string, userId: string): GroupDetail {
  tx(db, () => {
    const g = groupRow(db, groupId);
    const u = getRow(db, userId);
    requireGroupManager(db, actor, groupId);
    if (actor.role !== "admin") {
      if (userId === actor.id) throw new AccountError("cannotChangeOwnRole", 409);
      requireManage(db, actor, u);
    }
    const res = db.prepare("DELETE FROM membership WHERE group_id = ? AND user_id = ?").run(groupId, userId);
    if (res.changes) audit(db, actor, "group.remove", { type: "group", id: groupId, name: g.name }, u.username);
  });
  return getGroup(db, actor, groupId);
}

// ------------------------------------------------------------------ overview

export interface Overview {
  people: number;
  active: number;
  pending: number;
  /** registered themselves, e-mail not confirmed yet */
  unconfirmed: number;
  disabled: number;
  admins: number;
  groupadmins: number;
  minors: number;
  groups: number;
  withoutGroup: number;
  expiredCodes: number;
  activeLast30: number;
  /** learning data of everyone, approximate bytes */
  storageBytes: number;
  recent: AuditEntry[];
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

export function overview(db: Db, actor: Actor): Overview {
  requireAdmin(actor);
  const now = Date.now();
  const n = (sql: string, ...args: (string | number)[]) => (db.prepare(sql).get(...args) as { n: number }).n;
  return {
    people: n("SELECT COUNT(*) AS n FROM user"),
    active: n("SELECT COUNT(*) AS n FROM user WHERE disabled_at IS NULL AND password_hash IS NOT NULL AND signup IS NOT 'pending'"),
    pending: n("SELECT COUNT(*) AS n FROM user WHERE disabled_at IS NULL AND password_hash IS NULL"),
    unconfirmed: n("SELECT COUNT(*) AS n FROM user WHERE disabled_at IS NULL AND signup = 'pending'"),
    disabled: n("SELECT COUNT(*) AS n FROM user WHERE disabled_at IS NOT NULL"),
    admins: n("SELECT COUNT(*) AS n FROM user WHERE role = 'admin' AND disabled_at IS NULL"),
    groupadmins: n("SELECT COUNT(*) AS n FROM user WHERE role = 'groupadmin' AND disabled_at IS NULL"),
    minors: n("SELECT COUNT(*) AS n FROM user WHERE minor = 1"),
    groups: n("SELECT COUNT(*) AS n FROM grp"),
    withoutGroup: n("SELECT COUNT(*) AS n FROM user u WHERE NOT EXISTS (SELECT 1 FROM membership m WHERE m.user_id = u.id)"),
    expiredCodes: n(
      "SELECT COUNT(*) AS n FROM user u JOIN setup_code s ON s.user_id = u.id WHERE u.password_hash IS NULL AND u.disabled_at IS NULL AND s.expires_at < ?",
      now,
    ),
    activeLast30: n("SELECT COUNT(*) AS n FROM user WHERE last_active_at >= ?", now - 30 * DAY),
    storageBytes: n(`SELECT COALESCE(${ROW_BYTES}, 0) AS n FROM sync_row`),
    recent: auditLog(db, actor, 12),
  };
}

export function auditLog(db: Db, actor: Actor, limit = 100): AuditEntry[] {
  requireAdmin(actor);
  return (
    db
      .prepare(
        `SELECT id, at, actor_name AS actorName, action, target_type AS targetType, target_id AS targetId, target_name AS targetName, detail
         FROM audit_log ORDER BY id DESC LIMIT ?`,
      )
      .all(Math.min(Math.max(1, limit), 500)) as unknown as AuditEntry[]
  ).map((e) => ({ ...e }));
}

// ------------------------------------------------------------------ sign-in

export interface Session {
  token: string;
  expiresAt: number;
  user: User;
}

function startSession(db: Db, u: UserRow, userAgent: string, now: number): Session {
  const token = newToken();
  const expiresAt = now + SESSION_DAYS * DAY;
  db.prepare("INSERT INTO session (token_hash, user_id, created_at, expires_at, last_seen_at, user_agent) VALUES (?, ?, ?, ?, ?, ?)").run(
    sha256(token),
    u.id,
    now,
    expiresAt,
    now,
    userAgent.slice(0, 200),
  );
  db.prepare("UPDATE user SET last_login_at = ?, last_active_at = ? WHERE id = ?").run(now, now, u.id);
  db.prepare("DELETE FROM session WHERE expires_at < ?").run(now);
  return { token, expiresAt, user: toUser(db, getRow(db, u.id)) };
}

export async function login(db: Db, usernameInput: unknown, password: unknown, userAgent = ""): Promise<Session> {
  const username = typeof usernameInput === "string" ? usernameInput.trim().toLowerCase() : "";
  const pw = typeof password === "string" ? password : "";
  const u = db.prepare("SELECT * FROM user WHERE username = ?").get(username) as UserRow | undefined;
  // same work whether or not the user exists
  const ok = await verifyPassword(pw, u?.password_hash ?? (await dummyPasswordHash()));
  if (!u || !u.password_hash || !ok) throw new AccountError("wrongCredentials", 401);
  if (u.disabled_at) throw new AccountError("accountDisabled", 403);
  if (u.signup === "pending") throw new AccountError("emailNotConfirmed", 403);
  return tx(db, () => startSession(db, u, userAgent, Date.now()));
}

/**
 * Deletes one's own account with everything synced to it (username + password, no session
 * needed: the app, and the page linked from the app stores, use it). Also for a disabled or
 * unconfirmed account; never for the last active admin of the church.
 */
export async function deleteOwnAccount(db: Db, usernameInput: unknown, password: unknown): Promise<void> {
  const username = typeof usernameInput === "string" ? usernameInput.trim().toLowerCase() : "";
  const pw = typeof password === "string" ? password : "";
  const u = db.prepare("SELECT * FROM user WHERE username = ?").get(username) as UserRow | undefined;
  const ok = await verifyPassword(pw, u?.password_hash ?? (await dummyPasswordHash()));
  if (!u || !u.password_hash || !ok) throw new AccountError("wrongCredentials", 401);
  tx(db, () => {
    const row = db.prepare("SELECT * FROM user WHERE id = ?").get(u.id) as UserRow | undefined;
    if (!row) throw new AccountError("wrongCredentials", 401);
    if (row.role === "admin" && !row.disabled_at && activeAdminCount(db, row.id) === 0) throw new AccountError("lastAdmin", 409);
    db.prepare("DELETE FROM user WHERE id = ?").run(row.id);
    audit(db, { id: row.id, username: row.username, role: row.role }, "user.deleteSelf", { type: "user", id: row.id, name: row.username });
  });
}

/** First sign-in (or after a reset): username + one-time code → own password. */
export async function completeSetup(db: Db, usernameInput: unknown, codeInput: unknown, password: unknown, userAgent = ""): Promise<Session> {
  const username = typeof usernameInput === "string" ? usernameInput.trim().toLowerCase() : "";
  const code = normalizeSetupCode(typeof codeInput === "string" ? codeInput : "");
  const pw = checkPassword(password);
  const now = Date.now();
  const row = db
    .prepare("SELECT u.*, s.code_hash, s.expires_at AS code_expires, s.sent_to FROM user u JOIN setup_code s ON s.user_id = u.id WHERE u.username = ?")
    .get(username) as (UserRow & { code_hash: string; code_expires: number; sent_to: string | null }) | undefined;
  if (!row || row.code_hash !== sha256(code)) throw new AccountError("wrongSetupCode", 401);
  if (row.code_expires < now) throw new AccountError("setupCodeExpired", 401);
  if (row.disabled_at) throw new AccountError("accountDisabled", 403);
  const hash = await hashPassword(pw);
  return tx(db, () => {
    // the code may have been used or replaced while hashing
    const still = db.prepare("SELECT 1 FROM setup_code WHERE user_id = ? AND code_hash = ?").get(row.id, row.code_hash);
    if (!still) throw new AccountError("wrongSetupCode", 401);
    // a code that came by mail to the current address confirms it
    const confirmed = !!row.sent_to && row.sent_to.toLowerCase() === row.email?.toLowerCase();
    db.prepare("UPDATE user SET password_hash = ?, email_verified_at = CASE WHEN ? THEN ? ELSE email_verified_at END, updated_at = ? WHERE id = ?").run(
      hash,
      confirmed ? 1 : 0,
      now,
      now,
      row.id,
    );
    db.prepare("DELETE FROM setup_code WHERE user_id = ?").run(row.id);
    audit(db, { id: row.id, username: row.username, role: row.role }, "user.setup", { type: "user", id: row.id, name: row.username });
    return startSession(db, getRow(db, row.id), userAgent, now);
  });
}

/** Resolves a session token (cookie or bearer); extends it while in use. */
export function sessionUser(db: Db, token: string | undefined): { actor: Actor; user: User; tokenHash: string } | null {
  if (!token) return null;
  const hash = sha256(token);
  const now = Date.now();
  const row = db
    .prepare("SELECT u.*, s.expires_at AS session_expires, s.last_seen_at FROM session s JOIN user u ON u.id = s.user_id WHERE s.token_hash = ?")
    .get(hash) as (UserRow & { session_expires: number; last_seen_at: number }) | undefined;
  if (!row || row.session_expires < now || row.disabled_at || !row.password_hash || row.signup === "pending") return null;
  if (now - row.last_seen_at > 60 * 60 * 1000)
    db.prepare("UPDATE session SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?").run(now, now + SESSION_DAYS * DAY, hash);
  // last activity, to the minute (one write per person and minute at most)
  if (!row.last_active_at || now - row.last_active_at > ACTIVE_PRECISION) {
    db.prepare("UPDATE user SET last_active_at = ? WHERE id = ?").run(now, row.id);
    row.last_active_at = now;
  }
  return { actor: { id: row.id, username: row.username, role: row.role }, user: toUser(db, row), tokenHash: hash };
}

export function logout(db: Db, token: string | undefined) {
  if (token) db.prepare("DELETE FROM session WHERE token_hash = ?").run(sha256(token));
}

/** Own password; signs out every other session. */
export async function changePassword(db: Db, actor: Actor, current: unknown, next: unknown, keepTokenHash: string): Promise<void> {
  const pw = checkPassword(next);
  const u = getRow(db, actor.id);
  if (!u.password_hash || !(await verifyPassword(typeof current === "string" ? current : "", u.password_hash)))
    throw new AccountError("wrongPassword", 400);
  const hash = await hashPassword(pw);
  tx(db, () => {
    db.prepare("UPDATE user SET password_hash = ?, updated_at = ? WHERE id = ?").run(hash, Date.now(), actor.id);
    db.prepare("DELETE FROM session WHERE user_id = ? AND token_hash != ?").run(actor.id, keepTokenHash);
    audit(db, actor, "user.password", { type: "user", id: actor.id, name: actor.username });
  });
}

/** First start: if nobody exists yet, create an admin and return its setup code. */
export function bootstrapAdmin(db: Db, username = "admin"): { username: string; setupCode: string; setupExpiresAt: number } | null {
  const n = (db.prepare("SELECT COUNT(*) AS n FROM user").get() as { n: number }).n;
  if (n > 0) return null;
  const r = createUser(db, null, { username, displayName: "Administrator", role: "admin" });
  return { username: r.user.username, setupCode: r.setupCode, setupExpiresAt: r.setupExpiresAt };
}

// ------------------------------------------------------------------ self sign-up, e-mail links

/** Link for an e-mail; the token is returned in clear text once and stored as SHA-256. */
export interface EmailLink {
  user: User;
  /** the address the link goes to */
  email: string;
  token: string;
  expiresAt: number;
}

function issueEmailToken(db: Db, u: UserRow, purpose: "verify" | "reset", now: number): EmailLink {
  const token = newToken();
  const expiresAt = now + (purpose === "verify" ? VERIFY_HOURS : RESET_HOURS) * 3_600_000;
  // one valid link per purpose: an older one stops working
  db.prepare("DELETE FROM email_token WHERE user_id = ? AND purpose = ?").run(u.id, purpose);
  db.prepare("INSERT INTO email_token (token_hash, user_id, purpose, email, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    sha256(token),
    u.id,
    purpose,
    u.email!,
    expiresAt,
    now,
  );
  return { user: toUser(db, getRow(db, u.id)), email: u.email!, token, expiresAt };
}

/** Sign-ups that were never confirmed free their user name again. */
export function purgeUnconfirmed(db: Db, now = Date.now()): number {
  return Number(db.prepare("DELETE FROM user WHERE signup = 'pending' AND created_at < ?").run(now - VERIFY_HOURS * 3_600_000).changes);
}

export interface SignUpInput {
  username?: unknown;
  displayName?: unknown;
  email?: unknown;
  password?: unknown;
  /** confirms the person is at least 16 (younger people need their parents' consent, brief §13) */
  adult?: unknown;
  /** explicit consent to storing the account's data, which may reveal the person's faith (Art. 9 GDPR) */
  consent?: unknown;
}

/**
 * What the sign-up leads to. The answer to the client is the same in every case ("check your
 * mail"), so nobody learns through the form which addresses have an account.
 *   created  – new account, confirmation link for the address
 *   resent   – same user name and address as a sign-up not confirmed yet: a new link
 *   exists   – the address already belongs to an account: a note to that address instead
 */
export type SignUpResult = { kind: "created" | "resent"; link: EmailLink } | { kind: "exists"; email: string; users: User[]; resend: EmailLink[] };

/** Self sign-up: the account stays "unconfirmed" until the link in the e-mail is opened. */
export async function signUp(db: Db, input: SignUpInput): Promise<SignUpResult> {
  const username = cleanUsername(input.username);
  const displayName = cleanText(input.displayName, 80, "invalidDisplayName", true);
  noLinks(displayName, username);
  const email = cleanEmail(input.email);
  if (!email) throw new AccountError("invalidEmail");
  const pw = checkPassword(input.password);
  if (input.adult !== true) throw new AccountError("adultRequired");
  if (input.consent !== true) throw new AccountError("consentRequired");
  const hash = await hashPassword(pw);
  const now = Date.now();
  return tx(db, () => {
    purgeUnconfirmed(db, now);
    const same = db.prepare("SELECT * FROM user WHERE username = ?").get(username) as UserRow | undefined;
    if (same) {
      // registered before and the mail got lost: a fresh link, the password stays
      if (same.signup === "pending" && same.email?.toLowerCase() === email.toLowerCase() && !same.disabled_at)
        return { kind: "resent" as const, link: issueEmailToken(db, same, "verify", now) };
      throw new AccountError("usernameTaken", 409);
    }
    const owners = db.prepare("SELECT * FROM user WHERE email = ? COLLATE NOCASE AND disabled_at IS NULL").all(email) as unknown as UserRow[];
    if (owners.length) {
      const resend = owners.filter((o) => o.signup === "pending").map((o) => issueEmailToken(db, o, "verify", now));
      return { kind: "exists" as const, email, users: owners.map((o) => toUser(db, o)), resend };
    }
    const id = newId();
    db.prepare(
      `INSERT INTO user (id, username, display_name, email, role, password_hash, signup, consent_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'member', ?, 'pending', ?, ?, ?)`,
    ).run(id, username, displayName, email, hash, now, now, now);
    const row = getRow(db, id);
    audit(db, { id, username, role: "member" }, "user.signup", { type: "user", id, name: username });
    return { kind: "created" as const, link: issueEmailToken(db, row, "verify", now) };
  });
}

/** A new confirmation link, for someone who knows the password of their unconfirmed sign-up. */
export async function resendConfirmation(db: Db, usernameInput: unknown, password: unknown): Promise<EmailLink | null> {
  const username = typeof usernameInput === "string" ? usernameInput.trim().toLowerCase() : "";
  const u = db.prepare("SELECT * FROM user WHERE username = ?").get(username) as UserRow | undefined;
  const ok = await verifyPassword(typeof password === "string" ? password : "", u?.password_hash ?? (await dummyPasswordHash()));
  if (!u || !u.password_hash || !ok) throw new AccountError("wrongCredentials", 401);
  if (u.disabled_at) throw new AccountError("accountDisabled", 403);
  if (u.signup !== "pending" || !u.email) return null;
  return tx(db, () => issueEmailToken(db, getRow(db, u.id), "verify", Date.now()));
}

interface TokenRow {
  token_hash: string;
  user_id: string;
  purpose: "verify" | "reset";
  email: string;
  expires_at: number;
}

function emailToken(db: Db, token: unknown, purpose: "verify" | "reset", now: number): { t: TokenRow; u: UserRow } {
  const raw = typeof token === "string" ? token.trim() : "";
  const t = raw ? (db.prepare("SELECT * FROM email_token WHERE token_hash = ? AND purpose = ?").get(sha256(raw), purpose) as TokenRow | undefined) : undefined;
  if (!t) throw new AccountError("invalidLink");
  if (t.expires_at < now) throw new AccountError("linkExpired");
  const u = getRow(db, t.user_id);
  // the address was changed after the link was sent
  if (u.email?.toLowerCase() !== t.email.toLowerCase()) throw new AccountError("invalidLink");
  if (u.disabled_at) throw new AccountError("accountDisabled", 403);
  return { t, u };
}

/**
 * The link from the confirmation mail: the address is confirmed, the account can sign in.
 * Opening it again (second click, or a mail scanner was first) says the same until it expires.
 */
export function confirmEmail(db: Db, token: unknown): User {
  const now = Date.now();
  return tx(db, () => {
    const { u } = emailToken(db, token, "verify", now);
    if (u.signup === "done" && u.email_verified_at) return toUser(db, u);
    db.prepare("UPDATE user SET email_verified_at = ?, signup = CASE WHEN signup = 'pending' THEN 'done' ELSE signup END, updated_at = ? WHERE id = ?").run(
      now,
      now,
      u.id,
    );
    audit(db, { id: u.id, username: u.username, role: u.role }, "user.confirm", { type: "user", id: u.id, name: u.username });
    return toUser(db, getRow(db, u.id));
  });
}

/** An admin confirms a sign-up by hand (e.g. the mail never arrived). */
export function confirmSignup(db: Db, actor: Actor, id: string): User {
  requireAdmin(actor);
  const now = Date.now();
  return tx(db, () => {
    const u = getRow(db, id);
    if (u.signup !== "pending") throw new AccountError("notUnconfirmed", 409);
    db.prepare("UPDATE user SET signup = 'done', updated_at = ? WHERE id = ?").run(now, id);
    db.prepare("DELETE FROM email_token WHERE user_id = ? AND purpose = 'verify'").run(id);
    audit(db, actor, "user.confirmByAdmin", { type: "user", id, name: u.username });
    return toUser(db, getRow(db, id));
  });
}

/**
 * "Forgot password": a reset link to the address of the account, found by user name or
 * e-mail (an address can belong to several accounts, e.g. a family: one link each).
 * Returns nothing to tell the client: the answer is always the same.
 */
export function requestPasswordReset(db: Db, login: unknown): EmailLink[] {
  const s = typeof login === "string" ? login.trim() : "";
  if (!s || s.length > 200) return [];
  const now = Date.now();
  return tx(db, () => {
    const rows = (
      s.includes("@")
        ? db.prepare("SELECT * FROM user WHERE email = ? COLLATE NOCASE").all(s)
        : db.prepare("SELECT * FROM user WHERE username = ?").all(s.toLowerCase())
    ) as unknown as UserRow[];
    return rows.filter((u) => u.email && !u.disabled_at).map((u) => issueEmailToken(db, u, "reset", now));
  });
}

/** The link from the reset mail: new password, every device signed out, then a new session. */
export async function resetPassword(db: Db, token: unknown, password: unknown, userAgent = ""): Promise<Session> {
  const pw = checkPassword(password);
  emailToken(db, token, "reset", Date.now());
  const hash = await hashPassword(pw);
  const now = Date.now();
  return tx(db, () => {
    // checked again: the link may have been used while hashing
    const { u } = emailToken(db, token, "reset", now);
    // the link reached the address: it is confirmed too
    db.prepare(
      "UPDATE user SET password_hash = ?, email_verified_at = ?, signup = CASE WHEN signup = 'pending' THEN 'done' ELSE signup END, updated_at = ? WHERE id = ?",
    ).run(hash, now, now, u.id);
    db.prepare("DELETE FROM session WHERE user_id = ?").run(u.id);
    db.prepare("DELETE FROM setup_code WHERE user_id = ?").run(u.id);
    db.prepare("DELETE FROM email_token WHERE user_id = ?").run(u.id);
    audit(db, { id: u.id, username: u.username, role: u.role }, "user.passwordReset", { type: "user", id: u.id, name: u.username });
    return startSession(db, getRow(db, u.id), userAgent, now);
  });
}

// ------------------------------------------------------------------ settings

/** What the admins of this server (or church, see tenants.ts) set in the dashboard. */
export interface Settings {
  /** name of the church or group, shown in the dashboard and on the sign-in pages */
  name: string;
  /** self sign-up; null: the server's default (BIBLEZ_SIGNUP) */
  signup: boolean | null;
  /** link to the privacy policy on the sign-up form; "" = the server's default */
  privacyUrl: string;
}

export function getSettings(db: Db): Settings {
  const rows = db.prepare("SELECT key, value FROM setting").all() as { key: string; value: string }[];
  const v = new Map(rows.map((r) => [r.key, r.value]));
  const signup = v.get("signup");
  return { name: v.get("name") ?? "", signup: signup === undefined ? null : signup === "on", privacyUrl: v.get("privacy_url") ?? "" };
}

function cleanUrl(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) return "";
  if (s.length > 300 || !/^https?:\/\/[^\s]+$/i.test(s)) throw new AccountError("invalidUrl");
  return s;
}

/** Writes the given settings (admins only); the others stay. */
export function setSettings(db: Db, actor: Actor | null, input: { name?: unknown; signup?: unknown; privacyUrl?: unknown }): Settings {
  if (actor) requireAdmin(actor);
  const put = (key: string, value: string) => {
    // UPDATE + INSERT OR IGNORE, like everywhere (setting is referenced by nothing, but one way of writing)
    db.prepare("UPDATE setting SET value = ? WHERE key = ?").run(value, key);
    db.prepare("INSERT OR IGNORE INTO setting (key, value) VALUES (?, ?)").run(key, value);
  };
  return tx(db, () => {
    const changed: string[] = [];
    if (input.name !== undefined) {
      put("name", cleanText(input.name, 80, "invalidName"));
      changed.push("name");
    }
    if (input.signup !== undefined) {
      if (input.signup === null) db.prepare("DELETE FROM setting WHERE key = 'signup'").run();
      else if (typeof input.signup === "boolean") put("signup", input.signup ? "on" : "off");
      else throw new AccountError("badRequest");
      changed.push("signup");
    }
    if (input.privacyUrl !== undefined) {
      put("privacy_url", cleanUrl(input.privacyUrl));
      changed.push("privacyUrl");
    }
    if (changed.length) audit(db, actor, "settings.update", undefined, changed.join(","));
    return getSettings(db);
  });
}
