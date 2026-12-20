// Opens the app database behind the core's SqlDriver interface:
//  - native app (Android/iOS): SQLite via @capacitor-community/sqlite – a real
//    database file in the app's private storage
//  - web: SQLite via sql.js in memory, persisted to IndexedDB after each write
// The schema and all queries are the same (packages/core/src/store.ts).
// Every profile (profiles.ts) has its own database; the first one ("main") keeps
// the names from before profiles existed, so nothing has to move.

import { Capacitor } from "@capacitor/core";
import { CapacitorSQLite, SQLiteConnection } from "@capacitor-community/sqlite";
import {
  capacitorSqliteDriver, initSchema, isEmpty, loadMeta, loadSettings, loadSnapshot, makeBackup, restoreBackup, saveMeta,
  sqlJsDriver, type SqlDriver,
} from "@biblez/core";
import initSqlJs, { type Database, type SqlJsStatic } from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";

export type DbKind = "native" | "web";

// ---------------------------------------------------------------- sql.js

let sqlPromise: Promise<SqlJsStatic> | null = null;
/** sql.js is also needed on native: the Anki export builds its .apkg with it. */
export function getSqlJs(): Promise<SqlJsStatic> {
  sqlPromise ??= initSqlJs({ locateFile: () => wasmUrl, useOldExtensionFunctions: false });
  return sqlPromise;
}

// ------------------------------------------------------------- IndexedDB

const IDB_NAME = "biblez";
const IDB_STORE = "kv";
const MAIN = "main";
/** IndexedDB key of a profile's database. */
const idbKey = (profile: string) => (profile === MAIN ? "collection.sqlite" : `collection-${profile}.sqlite`);
let idbConn: Promise<IDBDatabase> | null = null;

function idbOpen(): Promise<IDBDatabase> {
  idbConn ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(IDB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(IDB_STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  return idbConn;
}

/** Runs one request and resolves only once its transaction has committed. */
export async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const conn = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = conn.transaction(IDB_STORE, mode, { durability: "strict" } as IDBTransactionOptions);
    const req = fn(tx.objectStore(IDB_STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function readIdbBytes(profile: string): Promise<Uint8Array | undefined> {
  try {
    return await idb<Uint8Array | undefined>("readonly", (s) => s.get(idbKey(profile)) as IDBRequest<Uint8Array | undefined>);
  } catch (e) {
    console.warn("IndexedDB unavailable", e);
    return undefined;
  }
}

/** Web: writes are coalesced and strictly sequential, so an older snapshot never overwrites a newer one. */
function persistingDriver(db: Database, key: string): { driver: SqlDriver; flush: () => Promise<void> } {
  let dirty = false;
  let writing: Promise<void> = Promise.resolve();
  const persist = () => {
    if (dirty) return;
    dirty = true;
    queueMicrotask(() => {
      writing = writing
        .then(async () => {
          if (!dirty) return;
          dirty = false;
          const bytes = db.export();
          await idb("readwrite", (s) => s.put(bytes, key));
        })
        .catch((e) => console.error("persist failed", e));
    });
  };
  return { driver: sqlJsDriver(db, persist), flush: () => writing };
}

// ---------------------------------------------------------------- native

/** Native database name of a profile (letters and digits only). */
export const nativeDbName = (profile: string) => (profile === MAIN ? "biblez" : `biblez${profile.replace(/[^a-z0-9]/gi, "")}`);

let sqliteConn: SQLiteConnection | null = null;
export function sqlite(): SQLiteConnection {
  sqliteConn ??= new SQLiteConnection(CapacitorSQLite);
  return sqliteConn;
}

/** Opens (or reuses) a native SQLite database. */
export async function openNativeDb(name: string): Promise<SqlDriver> {
  const s = sqlite();
  await s.checkConnectionsConsistency().catch(() => undefined);
  const existing = (await s.isConnection(name, false)).result;
  const conn = existing ? await s.retrieveConnection(name, false) : await s.createConnection(name, false, "no-encryption", 1, false);
  if (!(await conn.isDBOpen()).result) await conn.open();
  return capacitorSqliteDriver(conn);
}

export async function closeNativeDb(name: string): Promise<void> {
  if ((await sqlite().isConnection(name, false)).result) await sqlite().closeConnection(name, false);
}

/**
 * Data from an earlier app version lived in the WebView's IndexedDB. Move it
 * into the native database once (only if that is still empty).
 */
async function migrateFromWebView(target: SqlDriver): Promise<boolean> {
  if (!(await isEmpty(target))) return false;
  const bytes = await readIdbBytes(MAIN);
  if (!bytes) return false;
  const SQL = await getSqlJs();
  const old = sqlJsDriver(new SQL.Database(bytes));
  const snapshot = await loadSnapshot(old);
  if (!snapshot.collections.length) return false;
  await restoreBackup(target, makeBackup(snapshot, await loadSettings(old)));
  await saveMeta(target, "ui", await loadMeta(old, "ui", {}));
  await saveMeta(target, "migrated_from_webview", { at: Date.now() });
  return true;
}

// ----------------------------------------------------------------- open

export interface OpenedDb {
  kind: DbKind;
  driver: SqlDriver;
  /** Resolves when all writes are stored durably. */
  flush: () => Promise<void>;
  migrated: boolean;
}

export async function openDatabase(profile: string = MAIN): Promise<OpenedDb> {
  if (Capacitor.isNativePlatform()) {
    const driver = await openNativeDb(nativeDbName(profile));
    await initSchema(driver);
    const migrated = profile !== MAIN ? false : await migrateFromWebView(driver).catch((e) => {
      console.error("migration from WebView storage failed", e);
      return false;
    });
    return { kind: "native", driver, flush: async () => undefined, migrated };
  }
  const SQL = await getSqlJs();
  const bytes = await readIdbBytes(profile);
  const { driver, flush } = persistingDriver(bytes ? new SQL.Database(bytes) : new SQL.Database(), idbKey(profile));
  await initSchema(driver);
  return { kind: "web", driver, flush, migrated: false };
}

/** Opens another profile's database to read it (reminders of the other profiles); call the returned close afterwards. */
export async function openForReading(profile: string): Promise<{ driver: SqlDriver; close: () => Promise<void> }> {
  if (Capacitor.isNativePlatform()) {
    const name = nativeDbName(profile);
    const driver = await openNativeDb(name);
    await initSchema(driver);
    return { driver, close: () => closeNativeDb(name) };
  }
  const SQL = await getSqlJs();
  const bytes = await readIdbBytes(profile);
  const db = bytes ? new SQL.Database(bytes) : new SQL.Database();
  const driver = sqlJsDriver(db);
  await initSchema(driver);
  return { driver, close: async () => db.close() };
}

/** Deletes a profile's database for good (never the main one). */
export async function deleteDatabase(profile: string): Promise<void> {
  if (profile === MAIN) throw new Error("the main profile cannot be deleted");
  if (Capacitor.isNativePlatform()) {
    const name = nativeDbName(profile);
    await openNativeDb(name);
    const conn = await sqlite().retrieveConnection(name, false);
    await conn.delete();
    await closeNativeDb(name).catch(() => undefined);
    return;
  }
  await idb("readwrite", (s) => s.delete(idbKey(profile)));
}
