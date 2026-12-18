// Android back gesture (Capacitor only handles it with @capacitor/app; without
// a listener the app would close on every back). See backRoute.ts for the rules.

import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { go } from "./App";
import { backAction } from "./backRoute";

const route = () => window.location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);

export function startBackButton(): void {
  if (Capacitor.getPlatform() !== "android") return;
  void App.addListener("backButton", ({ canGoBack }) => {
    const dialogOpen = document.querySelector('[role="dialog"][aria-modal="true"]') !== null;
    switch (backAction(route(), dialogOpen, canGoBack)) {
      case "closeDialog":
        // dialogs close on Escape
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        break;
      case "exit":
        void App.exitApp();
        break;
      case "home":
        go("", true);
        break;
      case "back":
        history.back();
        break;
    }
  }).catch((e: unknown) => console.warn("back button listener failed", e));
}
