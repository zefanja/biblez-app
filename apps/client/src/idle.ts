// Work that can wait (pre-computing, rescheduling reminders) runs when the main thread
// is idle, so it never lands in the middle of a tap or an animation.

export interface IdleDeadline {
  timeRemaining(): number;
}

/** Runs `fn` in the next idle period (at the latest after `timeout` ms). Returns a cancel function. */
export function whenIdle(fn: (deadline: IdleDeadline) => void, timeout = 2000): () => void {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(fn, { timeout });
    return () => cancelIdleCallback(id);
  }
  // Safari/iOS WebView: no requestIdleCallback; a short slice after a pause
  const id = setTimeout(() => {
    const end = performance.now() + 8;
    fn({ timeRemaining: () => Math.max(0, end - performance.now()) });
  }, 50);
  return () => clearTimeout(id);
}
