// Light or dark mode. Follows the device until the visitor picks the other one;
// picking the device's own mode again goes back to following it.
// index.html applies a saved choice before the styles load.
const KEY = "idx_theme";
const system = window.matchMedia("(prefers-color-scheme: dark)");
const systemMode = () => (system.matches ? "dark" : "light");

export const themeMode = () => document.documentElement.dataset.theme || systemMode();
export const otherMode = () => (themeMode() === "dark" ? "light" : "dark");

export function switchTheme() {
  const next = otherMode();
  const follow = next === systemMode();
  if (follow) delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = next;
  try {
    if (follow) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch (_) { /* storage blocked: the choice lasts for this visit */ }
}

export const onSystemChange = (fn) => system.addEventListener("change", fn);
