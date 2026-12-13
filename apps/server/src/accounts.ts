import { dummyPasswordHash, hashPassword, newId, newSetupCode, newToken, normalizeSetupCode, sha256, verifyPassword } from "./crypto";
import { tx, type Db } from "./db";

// ------------------------------------------------------------------ types

/** admin: everything; groupadmin: the groups they lead and their members; member: own account. */
export type Role = "admin" | "groupadmin" | "member";
export type GroupRole = "leader" | "member";
export type Status = "pending" | "active" | "disabled";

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
  return u.password_hash ? "active" : "pending";
}

function audit(db: Db, actor: Actor | null, action: string, target?: { type: string; id: string; name: string }, detail = "") {
  db.prepare(
    "INSERT INTO audit_log (at, actor_id, actor_name, action, target_type, target_id, target_name, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(Date.now(), actor?.id ?? null, actor?.username ?? null, action, target?.type ?? null, target?.id ?? null, target?.name ?? null, detail);
}

function getRow(db: Db, id: string): UserRow {
  const row = db.prepare("SELECT * FROM user WHERE id = ?").get(id) as UserRow | undefined;
  if (!row) throw new AccountError("userNotFound", 404);
  return row;
}

// row_id, tbl, scope and the keys: a rough per-row overhead on top of the JSON
const STORAGE_SQL = `SELECT COALESCE(SUM(LENGTH(CAST(data AS BLOB)) + LENGTH(row_id) + LENGTH(tbl) + COALESCE(LENGTH(scope), 0) + 24), 0) AS bytes,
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

function requireAdmin(actor: Actor) {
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

/** Creates a person (status "pending") and returns the one-time setup code. Only admins; there is no self sign-up. */
export function createUser(db: Db, actor: Actor | null, input: UserInput): { user: User; setupCode: string; setupExpiresAt: number } {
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
    return { user: toUser(db, getRow(db, id)), setupCode: code, setupExpiresAt: expiresAt };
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
    db.prepare(
      `UPDATE user SET username = ?, display_name = ?, email = ?, role = ?, minor = ?, parental_consent_at = ?, parental_consent_by = ?, note = ?, updated_at = ?
       WHERE id = ?`,
    ).run(username, displayName, email, role, minor ? 1 : 0, consentAt, consentBy, note, now, id);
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

/** New one-time code; the old password and all sessions stop working. */
export function resetAccess(db: Db, actor: Actor | null, id: string): { user: User; setupCode: string; setupExpiresAt: number } {
  if (actor) requireStaff(actor);
  const now = Date.now();
  return tx(db, () => {
    const u = getRow(db, id);
    if (actor) requireManage(db, actor, u);
    db.prepare("UPDATE user SET password_hash = NULL, updated_at = ? WHERE id = ?").run(now, id);
    db.prepare("DELETE FROM session WHERE user_id = ?").run(id);
    const { code, expiresAt } = issueSetupCode(db, id, now);
    audit(db, actor, "user.reset", { type: "user", id, name: u.username });
    return { user: toUser(db, getRow(db, id)), setupCode: code, setupExpiresAt: expiresAt };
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
    active: n("SELECT COUNT(*) AS n FROM user WHERE disabled_at IS NULL AND password_hash IS NOT NULL"),
    pending: n("SELECT COUNT(*) AS n FROM user WHERE disabled_at IS NULL AND password_hash IS NULL"),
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
    storageBytes: n(
      "SELECT COALESCE(SUM(LENGTH(CAST(data AS BLOB)) + LENGTH(row_id) + LENGTH(tbl) + COALESCE(LENGTH(scope), 0) + 24), 0) AS n FROM sync_row",
    ),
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
  return tx(db, () => startSession(db, u, userAgent, Date.now()));
}

/** First sign-in (or after a reset): username + one-time code → own password. */
export async function completeSetup(db: Db, usernameInput: unknown, codeInput: unknown, password: unknown, userAgent = ""): Promise<Session> {
  const username = typeof usernameInput === "string" ? usernameInput.trim().toLowerCase() : "";
  const code = normalizeSetupCode(typeof codeInput === "string" ? codeInput : "");
  const pw = checkPassword(password);
  const now = Date.now();
  const row = db
    .prepare("SELECT u.*, s.code_hash, s.expires_at AS code_expires FROM user u JOIN setup_code s ON s.user_id = u.id WHERE u.username = ?")
    .get(username) as (UserRow & { code_hash: string; code_expires: number }) | undefined;
  if (!row || row.code_hash !== sha256(code)) throw new AccountError("wrongSetupCode", 401);
  if (row.code_expires < now) throw new AccountError("setupCodeExpired", 401);
  if (row.disabled_at) throw new AccountError("accountDisabled", 403);
  const hash = await hashPassword(pw);
  return tx(db, () => {
    // the code may have been used or replaced while hashing
    const still = db.prepare("SELECT 1 FROM setup_code WHERE user_id = ? AND code_hash = ?").get(row.id, row.code_hash);
    if (!still) throw new AccountError("wrongSetupCode", 401);
    db.prepare("UPDATE user SET password_hash = ?, updated_at = ? WHERE id = ?").run(hash, now, row.id);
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
  if (!row || row.session_expires < now || row.disabled_at || !row.password_hash) return null;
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
