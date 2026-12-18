// What Android's back gesture does on a route. No imports, so tests can load it.
//
// - an open dialog (sheet) closes first
// - Today (and the welcome screen on first start) leaves the app
// - the other tabs and studying go straight to Today
// - pages opened from a tab (a collection, adding a verse, …) go back one step
//   (to their tab, from there to Today); without history to Today

export type BackAction = "closeDialog" | "exit" | "home" | "back";

const TABS = new Set(["verses", "progress", "settings"]);

export function backAction(route: readonly string[], dialogOpen: boolean, canGoBack: boolean): BackAction {
  if (dialogOpen) return "closeDialog";
  const page = route[0] ?? "";
  if (page === "" || page === "welcome") return "exit";
  if (TABS.has(page) || page === "study") return "home";
  return canGoBack ? "back" : "home";
}
