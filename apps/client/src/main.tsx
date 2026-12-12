import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { refreshAccount } from "./account";
import { startReminderSync } from "./reminders";
import { actions, getState, initStore } from "./store";
import { startSync } from "./sync";
import "./styles.css";

startReminderSync();
// the optional account is checked in the background; offline nothing changes
void initStore().then(() => {
  if (!getState().error) startSync();
  void refreshAccount();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void refreshAccount(6 * 60 * 60 * 1000);
});
// Resolves once every change is written to IndexedDB (the E2E test waits for it before reloading).
(window as unknown as { biblezFlush: () => Promise<void> }).biblezFlush = () => actions.flush();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
