// Intipaus: hash router and page shell. Pages live in app/pages/ and
// export render(el, args, params, ctx); each reads the Supabase api_* functions.
import { t, getLang, setLang } from "./i18n.js";
import { meta } from "./api.js";
import { esc, fmtDate, setTickerNames } from "./format.js";
import { view, loading, errorBox, showTip, hideTip } from "./ui.js";
import { toggleStar } from "./store.js";
import { parseHash } from "./route.js";
import { otherMode, switchTheme, onSystemChange } from "./theme.js";

const PAGES = {
  today: () => import("./pages/today.js"),
  map: () => import("./pages/map.js"),
  explore: () => import("./pages/explore.js"),
  watchlist: () => import("./pages/watchlist.js"),
  stock: () => import("./pages/stock.js"),
  whale: () => import("./pages/whale.js"),
  search: () => import("./pages/search.js"),
  reader: () => import("./pages/reader.js"),
};
// Old v1 links keep working.
const ALIASES = { ticker: "stock", holder: "whale", day: "today", flags: "explore", movers: "explore", feed: "today" };
const LEGACY_PRESET = { flags: "streaks", movers: "accumulating" };

// Browser tab title. The front page keeps the full site title.
const TAB = { map: "navMap", explore: "navExplore", watchlist: "navWatch", reader: "navReader" };
function setTitle(text) {
  document.title = text ? `${text} | Intipaus` : t("docTitle");
}

function applyStatic() {
  document.documentElement.lang = getLang();
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => { el.setAttribute("aria-label", t(el.dataset.i18nAria)); });
  document.querySelectorAll(".lang-btn").forEach((b) => b.classList.toggle("active", b.dataset.lang === getLang()));
  themeButton();
}

// The button names the mode it switches to.
function themeButton() {
  const b = document.getElementById("theme-btn");
  if (!b) return; // an older cached page without the button
  b.textContent = t(otherMode() === "dark" ? "themeDark" : "themeLight");
}

// Counts in Umami. Never send which stock, holder or star it was.
const count = (event, data) => window.umami?.track(event, data);

let current = 0;
let opened = "";
async function route() {
  const id = ++current;
  const ctx = { isCurrent: () => id === current, setTitle };
  let { parts, params } = parseHash();
  let page = parts[0] || "today";
  let args = parts.slice(1);
  if (LEGACY_PRESET[page]) args = [LEGACY_PRESET[page]];
  page = ALIASES[page] || page;
  if (!PAGES[page]) page = "today";
  setTitle(TAB[page] ? t(TAB[page]) : page === "stock" && args[0] ? t("docStock", args[0].toUpperCase()) : "");
  // One count per stock or whale opened, not per filter change or language switch.
  const target = `${page}/${args[0] || ""}`;
  if (target !== opened && page === "stock") count("Open stock page");
  if (target !== opened && page === "whale") count("Open whale page");
  opened = target;
  document.querySelectorAll(".tabs a[data-route]").forEach((a) => a.classList.toggle("active", a.dataset.route === page));
  hideTip();
  const el = view();
  el.innerHTML = loading();
  try {
    const mod = await PAGES[page]();
    if (!ctx.isCurrent()) return;
    await mod.render(el, args, params, ctx);
  } catch (err) {
    console.error(err);
    if (ctx.isCurrent()) el.innerHTML = errorBox();
  }
  if (ctx.isCurrent() && !params.has("keep")) window.scrollTo({ top: 0 });
}

// ---------- global wiring ----------
document.querySelectorAll(".lang-btn").forEach((b) => b.addEventListener("click", () => {
  if (b.dataset.lang !== getLang()) count("Language switch", { to: b.dataset.lang });
  setLang(b.dataset.lang);
  applyStatic();
  status();
  route();
}));

document.getElementById("theme-btn")?.addEventListener("click", () => {
  const to = otherMode();
  switchTheme();
  themeButton();
  count("Theme switch", { to });
});
onSystemChange(themeButton);

document.getElementById("search-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const input = document.getElementById("search-input");
  const q = input.value.trim();
  if (!q) return;
  input.blur();
  const m = await meta().catch(() => null);
  const code = q.toUpperCase();
  location.hash = m && m.tickers[code] !== undefined ? `#/stock/${code}` : `#/search/${encodeURIComponent(q)}`;
});

document.addEventListener("click", (ev) => {
  const star = ev.target.closest("[data-star]");
  if (!star) return;
  ev.preventDefault();
  const on = toggleStar(star.dataset.star, star.dataset.star === "stock" ? star.dataset.id : Number(star.dataset.id), star.dataset.name);
  star.classList.toggle("on", on);
  star.setAttribute("aria-pressed", String(on));
  star.textContent = on ? "★" : "☆";
  star.title = t(on ? "unstar" : "star");
  if (on) count("Star added", { type: star.dataset.star });
});

// Any element with data-tip gets the shared tooltip.
document.addEventListener("pointermove", (ev) => {
  const el = ev.target.closest && ev.target.closest("[data-tip]");
  if (el) showTip(esc(el.dataset.tip), ev);
});
document.addEventListener("pointerout", (ev) => {
  if (ev.target.closest && ev.target.closest("[data-tip]")) hideTip();
});
window.addEventListener("scroll", hideTip, { passive: true });

async function status() {
  try {
    const m = await meta();
    setTickerNames(m.tickers);
    if (m.latest) document.getElementById("data-status").textContent = `${t("dataThrough")} ${fmtDate(m.latest)}`;
  } catch (_) { /* the page shows its own error */ }
}

window.addEventListener("hashchange", () => {
  route();
  // Umami only counts the first page load by itself; count each tab and page change too.
  window.umami?.track((p) => ({ ...p, url: location.pathname + location.hash }));
});
applyStatic();
status().then(route);
