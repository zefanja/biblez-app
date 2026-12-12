// Fades out the start screen that tools/vite-splash.mjs puts into index.html.
export function hideSplash() {
  const el = document.getElementById("splash");
  if (!el || el.classList.contains("done")) return;
  el.classList.add("done");
  setTimeout(() => el.remove(), 300);
}
