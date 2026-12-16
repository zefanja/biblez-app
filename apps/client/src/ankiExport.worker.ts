// Builds the .apkg off the main thread: sql.js + zip take seconds for large
// collections and would otherwise freeze the UI (no spinner, no taps).
// Kept free of Capacitor/db imports so the worker bundle stays small.

import { exportApkg, type Settings, type Snapshot } from "@biblez/core";
import initSqlJs from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";

export interface AnkiExportRequest { snapshot: Snapshot; settings: Settings }
export type AnkiExportResponse =
  | { ok: true; bytes: Uint8Array; notes: number; reviews: number }
  | { ok: false; error: string };

self.onmessage = (e: MessageEvent<AnkiExportRequest>) => {
  void (async () => {
    try {
      const SQL = await initSqlJs({ locateFile: () => wasmUrl, useOldExtensionFunctions: false });
      const res = exportApkg(SQL, e.data.snapshot, { settings: e.data.settings });
      const msg: AnkiExportResponse = { ok: true, bytes: res.bytes, notes: res.noteCount, reviews: res.reviewCount };
      self.postMessage(msg, { transfer: [res.bytes.buffer] });
    } catch (err) {
      const msg: AnkiExportResponse = { ok: false, error: String((err as Error)?.message ?? err) };
      self.postMessage(msg);
    }
  })();
};
