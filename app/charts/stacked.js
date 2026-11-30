// Stacked step-area chart of a stock's ownership over report days: one band
// per charted whale, an "other whales" band, and the under-5% remainder.
import { t, locale } from "../i18n.js";
import { esc, fmtDate, fmtPct, ts } from "../format.js";
import { showTip, hideTip } from "../ui.js";

// days: ["YYYY-MM-DD", ...] ascending. series: [{ id, name, color, intervals:[{from,to,pct}] }]
// others: intervals of all non-charted whales. markers: [{ date, kind }]
export function stackedOwnership(el, { days, series, others, markers = [] }) {
  if (days.length < 2) {
    el.innerHTML = "";
    return;
  }
  const W = Math.max(320, Math.round(el.clientWidth || 760)), H = W < 560 ? 240 : 300, M = { top: 10, right: 12, bottom: 44, left: 40 };
  const n = days.length;
  const pctOn = (intervals, d) => {
    let sum = 0;
    for (const iv of intervals) {
      if (iv.from <= d && (!iv.to || iv.to > d)) sum += Number(iv.pct) || 0;
    }
    return sum;
  };
  const rows = days.map((d) => {
    const vals = series.map((s) => pctOn(s.intervals, d));
    const other = pctOn(others, d);
    return { d, vals, other, total: vals.reduce((a, b) => a + b, 0) + other };
  });
  const yMax = Math.max(100, ...rows.map((r) => r.total));
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;
  const xAt = (i) => M.left + (i / (n - 1)) * plotW;
  const yAt = (v) => M.top + (1 - v / yMax) * plotH;

  // Bands from the bottom: charted whales (largest first), other whales, public.
  const layers = [...series.map((s, k) => ({ color: s.color, name: s.name, get: (r) => r.vals[k] })),
    { color: "var(--other)", name: t("others"), get: (r) => r.other }];
  const base = new Array(n).fill(0);
  const paths = [];
  for (const layer of layers) {
    const top = rows.map((r, i) => base[i] + layer.get(r));
    if (top.some((v, i) => v > base[i])) {
      let d = `M${xAt(0).toFixed(1)},${yAt(top[0]).toFixed(1)}`;
      for (let i = 1; i < n; i += 1) d += ` H${xAt(i).toFixed(1)} V${yAt(top[i]).toFixed(1)}`;
      for (let i = n - 1; i > 0; i -= 1) d += ` V${yAt(base[i]).toFixed(1)} H${xAt(i - 1).toFixed(1)}`;
      d += ` V${yAt(base[0]).toFixed(1)} Z`;
      paths.push(`<path class="band" d="${d}" style="fill:${layer.color}"/>`);
    }
    top.forEach((v, i) => { base[i] = v; });
  }
  // Public remainder up to 100%.
  let pub = `M${xAt(0).toFixed(1)},${yAt(100).toFixed(1)} H${xAt(n - 1).toFixed(1)}`;
  for (let i = n - 1; i > 0; i -= 1) pub += ` V${yAt(Math.min(100, base[i])).toFixed(1)} H${xAt(i - 1).toFixed(1)}`;
  pub += ` V${yAt(Math.min(100, base[0])).toFixed(1)} Z`;

  const yTicks = [0, 25, 50, 75, 100];
  const firstTs = ts(days[0]);
  const lastTs = ts(days[n - 1]);
  const spanDays = (lastTs - firstTs) / 86400000;
  const monthStep = spanDays > 700 ? 6 : spanDays > 300 ? 3 : spanDays > 120 ? 1 : 0;
  const xTicks = [];
  if (monthStep) {
    let lastKey = "";
    days.forEach((d, i) => {
      const m = Number(d.slice(5, 7)) - 1;
      const key = d.slice(0, 7);
      if (key !== lastKey && m % monthStep === 0 && i > 0) xTicks.push(i);
      lastKey = key;
    });
  } else {
    for (let k = 0; k < 5; k += 1) xTicks.push(Math.round((k / 4) * (n - 1)));
  }
  const tickLabel = (i) => (monthStep
    ? new Date(ts(days[i])).toLocaleDateString(locale(), { month: "short", year: "2-digit", timeZone: "UTC" })
    : fmtDate(days[i], { short: true }));

  const markY = H - M.bottom + 16;
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  const marks = markers.filter((m) => dayIndex.has(m.date)).map((m) => {
    const x = xAt(dayIndex.get(m.date)).toFixed(1);
    const up = m.kind === "buy" || m.kind === "new";
    return `<path class="mark ${up ? "up" : "down"}" d="${up ? `M${x},${markY - 4} l4,7 h-8z` : `M${x},${markY + 3} l4,-7 h-8z`}"/>`;
  }).join("");

  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t("composition"))}">
    <path class="band public" d="${pub}"/>
    <g>${yTicks.map((v) => `<line class="gridline" x1="${M.left}" x2="${W - M.right}" y1="${yAt(v)}" y2="${yAt(v)}"/>`).join("")}</g>
    ${paths.join("")}
    <g class="axis">${yTicks.map((v) => `<text x="${M.left - 6}" y="${yAt(v) + 4}" text-anchor="end">${v}%</text>`).join("")}
      ${xTicks.map((i) => `<text x="${xAt(i)}" y="${H - 4}" text-anchor="middle">${esc(tickLabel(i))}</text>`).join("")}</g>
    ${marks}
    <line class="crosshair" x1="0" x2="0" y1="${M.top}" y2="${H - M.bottom}" visibility="hidden"/>
    <rect class="hit" x="${M.left}" y="${M.top}" width="${plotW}" height="${plotH + 24}" fill="transparent"/>
  </svg>`;

  const svg = el.querySelector("svg");
  const hair = el.querySelector(".crosshair");
  const hit = el.querySelector(".hit");
  const move = (ev) => {
    const pt = svg.createSVGPoint();
    pt.x = ev.clientX;
    pt.y = ev.clientY;
    const loc = pt.matrixTransform(svg.getScreenCTM().inverse());
    const i = Math.max(0, Math.min(n - 1, Math.round(((loc.x - M.left) / plotW) * (n - 1))));
    const x = xAt(i);
    hair.setAttribute("x1", x);
    hair.setAttribute("x2", x);
    hair.setAttribute("visibility", "visible");
    const r = rows[i];
    const items = series.map((s, k) => ({ name: s.name, color: s.color, v: r.vals[k] })).filter((x2) => x2.v > 0);
    if (r.other > 0) items.push({ name: t("others"), color: "var(--other)", v: r.other });
    items.push({ name: t("everyoneElse"), color: "var(--public)", v: Math.max(0, 100 - r.total) });
    showTip(`<div class="tt-date">${esc(fmtDate(r.d))}</div>${items.map((x2) =>
      `<div class="tt-row"><span><span class="swatch" style="background:${x2.color}"></span>${esc(x2.name)}</span><span class="num">${fmtPct(x2.v)}</span></div>`).join("")}`, ev);
  };
  hit.addEventListener("mousemove", move);
  hit.addEventListener("touchstart", (ev) => move(ev.touches[0]), { passive: true });
  hit.addEventListener("mouseleave", () => { hideTip(); hair.setAttribute("visibility", "hidden"); });
}
