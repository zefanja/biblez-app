import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { startReminderSync } from "./reminders";
import { actions, initStore } from "./store";
import "./styles.css";

startReminderSync();
void initStore();
// Resolves once every change is written to IndexedDB (the E2E test waits for it before reloading).
(window as unknown as { biblezFlush: () => Promise<void> }).biblezFlush = () => actions.flush();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
