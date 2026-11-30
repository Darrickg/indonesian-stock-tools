// Small charts drawn with plain HTML/SVG: before/after ownership bars, the
// concentration meter, and sparklines.
import { t } from "../i18n.js";
import { esc, fmtPct } from "../format.js";

export const SLOTS = 8;
export const slotColor = (i) => (i < SLOTS ? `var(--s${i + 1})` : "var(--other)");

// Colour per holder id, by fixed rank (largest first), so a holder keeps its
// colour across the before and after bars.
export function colorMap(ids) {
  const m = new Map();
  ids.forEach((id, i) => m.set(String(id), slotColor(i)));
  return m;
}

// One 100% bar: whale segments + "under 5% / public" remainder.
function bar(list, colorOf, label) {
  const total = list.reduce((s, x) => s + (Number(x.pct) || 0), 0);
  const scale = Math.max(100, total);
  const segs = list.map((x) => {
    const w = ((Number(x.pct) || 0) / scale) * 100;
    const color = colorOf.get(String(x.id)) || "var(--other)";
    return `<span class="seg" style="width:${w.toFixed(3)}%;background:${color}" data-tip="${esc(`${x.name}: ${fmtPct(x.pct)}`)}"></span>`;
  }).join("");
  const rest = Math.max(0, 100 - total);
  return `<div class="ba-row"><span class="ba-label">${esc(label)}</span><div class="ba-bar">${segs}${rest > 0
    ? `<span class="seg public" style="width:${((rest / scale) * 100).toFixed(3)}%" data-tip="${esc(`${t("below5")}: ${fmtPct(rest)}`)}"></span>` : ""}</div>
    <span class="ba-total num">${fmtPct(total, 1)}</span></div>`;
}

// before/after: [{ id, name, pct }]
export function beforeAfter(before, after) {
  const rank = new Map();
  for (const x of [...after, ...before]) {
    rank.set(String(x.id), Math.max(rank.get(String(x.id)) || 0, Number(x.pct) || 0));
  }
  const order = [...rank].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const colorOf = colorMap(order);
  const sortByRank = (list) => [...list].sort((a, b) => order.indexOf(String(a.id)) - order.indexOf(String(b.id)));
  return `<div class="ba">${bar(sortByRank(before), colorOf, t("before"))}${bar(sortByRank(after), colorOf, t("after"))}</div>`;
}

// Whale-held % against the 85% (15% free float) and 92.5% (HSC) marks.
export function concentrationMeter(pct) {
  const p = Math.min(100, Math.max(0, Number(pct) || 0));
  const cls = p >= 92.5 ? "hsc" : p >= 85 ? "low-ff" : "";
  return `<div class="meter ${cls}" role="img" aria-label="${esc(`${t("whalesHold")} ${fmtPct(p, 1)}`)}">
    <div class="meter-track"><div class="meter-fill" style="width:${p}%"></div>
      <span class="meter-mark" style="left:85%" title="${esc(t("meterFF"))}"></span>
      <span class="meter-mark hsc-mark" style="left:92.5%" title="${esc(t("meterHSC"))}"></span></div>
    <div class="meter-scale"><span>0%</span><span style="left:85%" class="m85">85%</span><span style="left:92.5%" class="m925">92.5%</span></div></div>`;
}

// Step sparkline of values (null = not held).
export function sparkline(values, { w = 84, h = 22 } = {}) {
  const vals = values.map((v) => (v === null || v === undefined ? null : Number(v)));
  const present = vals.filter((v) => v !== null);
  if (present.length < 2) return "";
  const lo = Math.min(...present);
  const hi = Math.max(...present);
  const span = hi - lo || 1;
  const x = (i) => (i / (vals.length - 1)) * (w - 2) + 1;
  const y = (v) => h - 2 - ((v - lo) / span) * (h - 4);
  let d = "";
  let pen = false;
  vals.forEach((v, i) => {
    if (v === null) { pen = false; return; }
    d += pen ? ` H${x(i).toFixed(1)} V${y(v).toFixed(1)}` : ` M${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  });
  const last = present[present.length - 1];
  const first = present[0];
  return `<svg class="spark ${last > first ? "up" : last < first ? "down" : ""}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path d="${d.trim()}"/></svg>`;
}
