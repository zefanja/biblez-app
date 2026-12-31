import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, go } from "./App";
import { bootstrap } from "./boot";
import { refreshAccount, refreshImpulses } from "./account";
import { startBackButton } from "./backButton";
import { startDeepLinks } from "./deepLink";
import { startReminderSync } from "./reminders";
import { actions } from "./store";
import { startUnlock } from "./unlock";
import "./styles.css";

startReminderSync();
// Android: back goes to Today first, leaves the app only from there
startBackButton();
// "Open BibleZ" on the server's pages opens the installed app
startDeepLinks(go);
// iOS only: trial and full version (web and Android are free, no plugin call)
startUnlock();
// opens the profile (asks "who is learning?" first when there are several);
// the optional account is checked in the background, offline nothing changes
void bootstrap();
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
