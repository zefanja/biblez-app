// Replays the cards for the progress screen ahead of time, in small idle slices,
// so opening the tab does not stall (the replay is cached per card in the core).
import { warmProgressHistory } from "@biblez/core";
import { whenIdle } from "./idle";
import { getState, onDataChange } from "./store";

export function startWarmup(): void {
  let cancel: (() => void) | null = null;
  const slice = () => {
    cancel = whenIdle((deadline) => {
      cancel = null;
      const { snapshot, settings, ready } = getState();
      if (!ready) return;
      // leave a little of the idle period for the browser
      const done = warmProgressHistory(snapshot, settings, () => deadline.timeRemaining() < 3);
      if (!done) slice();
    }, 10_000);
  };
  const restart = () => {
    cancel?.();
    slice();
  };
  onDataChange(restart);
  restart();
}
