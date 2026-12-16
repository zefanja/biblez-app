// Sync of the learning data with the account (only while signed in).
// The work happens in @biblez/core (runSync): only changed rows go to the server and
// only rows changed since the last sync come back. This module decides WHEN to sync:
// app start, back in the foreground, a few seconds after a change, by hand.
import {
  disableSync, enableSync, encodeSyncRequest, loadSyncState, pendingChanges, runSync, wipeLearningData,
  type SyncRequest, type SyncResponse,
} from "@biblez/core";
import { AccountError, callApi, endSession } from "./account";
import { actions, database, getState, onDataChange, reloadData } from "./store";

/** Pause after a change before it is sent (several reviews in a row go together). */
const PUSH_DELAY_MS = 4000;
/** Pulls when the app comes back to the foreground, at most this often. */
const PULL_EVERY_MS = 60_000;

let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function session() {
  return getState().account.session;
}

const errorCode = (e: unknown) => (e instanceof AccountError ? e.code : "internal");

async function send(req: SyncRequest): Promise<SyncResponse> {
  const a = getState().account;
  if (!a.session) throw new Error("sync_off");
  const { body, gzip } = encodeSyncRequest(req);
  return callApi<SyncResponse>(a.server, "/sync", { method: "POST", raw: body, gzip, token: a.session.token, timeoutMs: 60_000 });
}

/**
 * After signing in, or while the first sync is still open: connects this device's
 * learning data with the account's. Asks only when both have data.
 */
async function connect(): Promise<boolean> {
  const a = getState().account;
  const s = a.session;
  if (!s) return false;
  const db = database();
  const current = await loadSyncState(db);
  if (current?.userId === s.user.id) return true;
  if (current) await disableSync(db); // data of another account: start over

  const status = await callApi<{ rows: number }>(a.server, "/sync", { token: s.token, timeoutMs: 15_000 });
  const snap = getState().snapshot;
  const localHasData = snap.collections.length > 0 || snap.reviews.length > 0;
  if (status.rows === 0 || !localHasData) {
    await enableSync(db, s.user.id, status.rows === 0);
  } else {
    actions.setSync({ status: "choice", error: undefined });
    return false;
  }
  return true;
}

async function runOnce() {
  if (!session()) return;
  const prev = getState().sync;
  if (prev.status === "choice") return;
  actions.setSync({ status: "syncing", progress: 0 });
  try {
    if (!(await connect())) return;
    const db = database();
    const onProgress = (p: { sent: number; received: number }) => actions.setSync({ progress: p.sent + p.received });
    let r;
    try {
      r = await runSync(db, send, { onProgress });
    } catch (e) {
      // the account's data was removed on the server: upload this device's data again
      if (!(e instanceof AccountError && e.code === "syncReset")) throw e;
      await enableSync(db, session()!.user.id, true);
      r = await runSync(db, send, { onProgress });
    }
    if (r.received > 0) await reloadData();
    const st = await loadSyncState(db);
    actions.setSync({ status: "idle", lastSyncAt: st?.lastSyncAt ?? Date.now(), error: undefined, progress: undefined });
  } catch (e) {
    if (!session()) return; // signed out meanwhile
    if (e instanceof AccountError && e.code === "notSignedIn") {
      await endSession();
      return;
    }
    actions.setSync({ status: "error", error: errorCode(e), progress: undefined });
  }
}

/** Syncs now (or right after the sync that is running). */
export function syncNow(): Promise<void> {
  clearTimeout(timer);
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await runOnce();
    } while (again && session());
  })().finally(() => {
    running = null;
  });
  return running;
}

/** For the choice after signing in: keep both, or replace this device's data with the account's. */
export async function chooseSync(mode: "merge" | "account") {
  const s = session();
  if (!s) return;
  const db = database();
  if (mode === "account") {
    await wipeLearningData(db);
    await enableSync(db, s.user.id, false);
  } else {
    await enableSync(db, s.user.id, true);
  }
  if (mode === "account") await reloadData();
  actions.setSync({ status: "idle" });
  await syncNow();
}

/**
 * Signing out: nothing is sent any more. Changes are still noted on the device, so
 * signing in again with the same account sends only those (another account starts over).
 */
export function pauseSync() {
  clearTimeout(timer);
  actions.setSync({ status: "off", error: undefined });
}

/** Wires up the triggers; call once after the store is ready. */
export function startSync() {
  onDataChange(() => {
    if (!session() || getState().sync.status === "choice") return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      // only when something is waiting to be sent (a reload after a pull changes nothing)
      if ((await pendingChanges(database())) > 0) void syncNow();
    }, PUSH_DELAY_MS);
  });
  document.addEventListener("visibilitychange", () => {
    if (!session()) return;
    if (document.visibilityState === "hidden") {
      // send what is waiting before the app is put away
      void pendingChanges(database()).then((n) => {
        if (n > 0) void syncNow();
      });
    } else {
      const last = getState().sync.lastSyncAt ?? 0;
      if (Date.now() - last > PULL_EVERY_MS) void syncNow();
    }
  });
  window.addEventListener("online", () => {
    if (session()) void syncNow();
  });
  void loadSyncState(database()).then((st) => {
    if (st) actions.setSync({ lastSyncAt: st.lastSyncAt });
    if (session()) void syncNow();
  });
}
