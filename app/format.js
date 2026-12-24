// Formatting and small HTML helpers shared by every page.
import { t, locale } from "./i18n.js";

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nf = new Intl.NumberFormat("en-US");
export const fmtInt = (n) => (n === null || n === undefined ? "–" : nf.format(n));
export const fmtSigned = (n) => (n === null || n === undefined ? "–" : (n > 0 ? "+" : n < 0 ? "−" : "") + nf.format(Math.abs(n)));
export const fmtPct = (p, digits = 2) => (p === null || p === undefined ? "–" : `${Number(p).toFixed(digits)}%`);
// A share of a company. 0 or nothing means "not in the report", and the report
// starts at 5%.
export const fmtShare = (p) => (Number(p) > 0 ? fmtPct(p) : t("under5"));
// Signed percentage points ("+1.25 pts").
export const fmtPts = (p) => (p === null || p === undefined || Number.isNaN(p) ? "–"
  : `${p >= 0.005 ? "+" : p <= -0.005 ? "−" : ""}${Math.abs(p).toFixed(2)} ${t("ptsUnit")}`);
export function fmtCompact(n) {
  if (n === null || n === undefined) return "–";
  const a = Math.abs(n);
  const s = a >= 1e9 ? `${(a / 1e9).toFixed(a >= 1e10 ? 1 : 2)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M` : nf.format(a);
  return n < 0 ? `−${s}` : s;
}
export function fmtDate(d, opts = {}) {
  if (!d) return "–";
  const dt = new Date(`${String(d).slice(0, 10)}T00:00:00Z`);
  return dt.toLocaleDateString(locale(), { day: "numeric", month: opts.month || "short", year: opts.short ? undefined : "numeric", timeZone: "UTC",
    ...(opts.weekday ? { weekday: opts.weekday === "long" ? "long" : "short" } : {}) });
}
export function fmtAgo(iso) {
  if (!iso) return "";
  const hours = (Date.now() - Date.parse(iso)) / 3600000;
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: "auto" });
  if (hours < 1) return rtf.format(-Math.max(1, Math.round(hours * 60)), "minute");
  if (hours < 48) return rtf.format(-Math.round(hours), "hour");
  return rtf.format(-Math.round(hours / 24), "day");
}
export const signClass = (n) => (n > 0 ? "pos" : n < 0 ? "neg" : "");
export const ts = (d) => Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`);

let tickerNames = {};
export const setTickerNames = (m) => { tickerNames = m || {}; };
export const tickerName = (tk) => tickerNames[tk] || "";
export const stockLink = (tk) => `<a class="ticker" href="#/stock/${esc(tk)}"${tickerNames[tk] ? ` title="${esc(tickerNames[tk])}"` : ""}>${esc(tk)}</a>`;
export const whaleLink = (id, name) => (id === null || id === undefined ? esc(name || "–") : `<a class="whale" href="#/whale/${esc(id)}">${esc(name || `#${id}`)}</a>`);
export const kindTag = (k) => `<span class="kind kind-${esc(k || "unknown")}"${k === "nominee" ? ` title="${esc(t("nomineeHelp"))}"` : ""}>${esc(t(`kind_${k || "unknown"}`))}</span>`;
export const evTag = (k) => `<span class="ev ev-${esc(k)}">${esc(t(`ev_${k}`))}</span>`;
// The CSV uses the same words as the site, in English.
export const csvKind = (k) => ({ buy: "up", sell: "down" }[k] || k);
export const sevBadge = (s) => `<span class="sev sev-${esc(s)}">${esc(t(`sev_${s}`))}</span>`;
export const ruleName = (r) => t(`rule_${r}`);

// Percentage-point change of an event (null when unknown).
export function eventPts(e) {
  const before = e.pct_before ?? (e.kind === "new" ? 0 : null);
  const after = e.pct_after ?? (e.kind === "exit" ? 0 : null);
  if (before !== null && after !== null) return after - before;
  const outstanding = e.implied_outstanding ?? e.outstanding;
  if (e.delta !== null && e.delta !== undefined && outstanding) return (e.delta / outstanding) * 100;
  return null;
}
export const isTrade = (k) => k === "buy" || k === "sell" || k === "new" || k === "exit";
