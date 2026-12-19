import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { refreshAccount, refreshImpulses } from "./account";
import { startBackButton } from "./backButton";
import { startReminderSync } from "./reminders";
import { actions, getState, initStore } from "./store";
import { startSync } from "./sync";
import { startUnlock } from "./unlock";
import { startWarmup } from "./warmup";
import "./styles.css";

startReminderSync();
// Android: back goes to Today first, leaves the app only from there
startBackButton();
// iOS only: trial and full version (web and Android are free, no plugin call)
startUnlock();
// the optional account is checked in the background; offline nothing changes
void initStore().then(() => {
  if (getState().error) return;
  startSync();
  startWarmup();
  void refreshAccount();
  void refreshImpulses();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    void refreshAccount(6 * 60 * 60 * 1000);
    void refreshImpulses(6 * 60 * 60 * 1000);
  }
});
// Resolves once every change is written to IndexedDB (the E2E test waits for it before reloading).
(window as unknown as { biblezFlush: () => Promise<void> }).biblezFlush = () => actions.flush();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
