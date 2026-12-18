// Fits personal FSRS parameters off the main thread (a few seconds for a large
// review history on a phone). Kept free of Capacitor/db imports.

import { optimizeFsrs, type OptimizeResult, type Review } from "@biblez/core";

export interface OptimizeRequest { reviews: Review[]; current: number[] | null }
export type OptimizeResponse =
  | { kind: "progress"; fraction: number }
  | { kind: "done"; result: OptimizeResult }
  | { kind: "error"; error: string };

self.onmessage = (e: MessageEvent<OptimizeRequest>) => {
  try {
    const result = optimizeFsrs(e.data.reviews, {
      current: e.data.current,
      onProgress: (fraction) => self.postMessage({ kind: "progress", fraction } satisfies OptimizeResponse),
    });
    self.postMessage({ kind: "done", result } satisfies OptimizeResponse);
  } catch (err) {
    self.postMessage({ kind: "error", error: String((err as Error)?.message ?? err) } satisfies OptimizeResponse);
  }
};
