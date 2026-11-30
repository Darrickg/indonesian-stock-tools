// Whale page charts: holdings Gantt (one row per stock) and activity calendar.
import { t, locale } from "../i18n.js";
import { esc, fmtDate, fmtPct, ts } from "../format.js";
import { showTip, hideTip } from "../ui.js";

// rows: [{ ticker, intervals:[{from,to,pct}], events:[{date, up}] }] ; end = last report day
export function holdingsGantt(el, { rows, start, end }) {
  if (!rows.length) {
    el.innerHTML = "";
    return;
  }
  const rowH = 22, W = Math.max(320, Math.round(el.clientWidth || 760)), M = { top: 6, right: 10, bottom: 24, left: 64 };
  const H = M.top + rows.length * rowH + M.bottom;
  const x0 = ts(start), x1 = Math.max(ts(end), x0 + 86400000);
  const sx = (d) => M.left + ((ts(d) - x0) / (x1 - x0)) * (W - M.left - M.right);
  const maxPct = Math.max(5, ...rows.flatMap((r) => r.intervals.map((i) => Number(i.pct) || 0)));
  const shade = (p) => (0.22 + 0.78 * Math.min(1, (Number(p) || 0) / maxPct)).toFixed(2);
  const years = [];
  for (let y = new Date(x0).getUTCFullYear() + 1; Date.UTC(y, 0, 1) <= x1; y += 1) years.push(y);
  const halfYears = years.flatMap((y) => [`${y}-01-01`, `${y}-07-01`]).filter((d) => ts(d) > x0 && ts(d) < x1);
  const label = (d) => new Date(ts(d)).toLocaleDateString(locale(), { month: "short", year: "numeric", timeZone: "UTC" });

  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t("portfolioTimeline"))}">
    <g class="axis">${halfYears.map((d) => `<line class="gridline" x1="${sx(d)}" x2="${sx(d)}" y1="${M.top}" y2="${H - M.bottom}"/>
      <text x="${sx(d)}" y="${H - 6}" text-anchor="middle">${esc(label(d))}</text>`).join("")}</g>
    ${rows.map((r, k) => {
      const y = M.top + k * rowH;
      return `<g class="g-row" data-row="${k}">
        <a href="#/stock/${esc(r.ticker)}"><text class="g-label" x="${M.left - 8}" y="${y + 15}" text-anchor="end">${esc(r.ticker)}</text></a>
        ${r.intervals.map((iv, j) => {
          const xa = sx(iv.from), xb = sx(iv.to || end);
          return `<rect class="g-bar" data-iv="${j}" x="${xa.toFixed(1)}" y="${y + 4}" width="${Math.max(1.5, xb - xa).toFixed(1)}" height="${rowH - 8}" rx="2" style="opacity:${shade(iv.pct)}"/>`;
        }).join("")}
        ${r.events.map((e) => `<text class="g-tick ${e.up ? "up" : "down"}" x="${sx(e.date).toFixed(1)}" y="${y + 3}" text-anchor="middle">${e.up ? "▲" : "▼"}</text>`).join("")}
      </g>`;
    }).join("")}
  </svg>`;
  el.querySelectorAll(".g-bar").forEach((rect) => {
    const r = rows[Number(rect.closest(".g-row").dataset.row)];
    const iv = r.intervals[Number(rect.dataset.iv)];
    rect.addEventListener("mousemove", (ev) => showTip(`<div class="tt-date">${esc(r.ticker)}</div>
      <div>${esc(fmtDate(iv.from))} → ${esc(iv.to ? fmtDate(iv.to) : t("nowPct"))}</div><div class="num">${fmtPct(iv.pct)}</div>`, ev));
    rect.addEventListener("mouseleave", hideTip);
  });
}

// days: report dates (ascending). counts: Map(date -> { buy, sell }) for trade events.
export function activityCalendar(el, { days, counts }) {
  const last = days[days.length - 1];
  const fromTs = ts(last) - 365 * 86400000;
  const shown = days.filter((d) => ts(d) >= fromTs);
  if (!shown.length) {
    el.innerHTML = "";
    return;
  }
  const cell = 12, gap = 2;
  const monday = (d) => {
    const x = new Date(ts(d));
    const wd = (x.getUTCDay() + 6) % 7;
    return ts(d) - wd * 86400000;
  };
  const week0 = monday(shown[0]);
  const weeks = Math.floor((monday(last) - week0) / (7 * 86400000)) + 1;
  const W = 34 + weeks * (cell + gap), H = 16 + 5 * (cell + gap);
  const level = (c) => {
    if (!c) return "lvl-0";
    const net = c.buy - c.sell;
    const mag = Math.min(3, Math.ceil(Math.abs(net) / 2));
    return net > 0 ? `buy-${mag}` : net < 0 ? `sell-${mag}` : "mixed";
  };
  const months = [];
  let prevMonth = "";
  const cells = shown.map((d) => {
    const wd = (new Date(ts(d)).getUTCDay() + 6) % 7;
    if (wd > 4) return "";
    const w = Math.floor((monday(d) - week0) / (7 * 86400000));
    const x = 34 + w * (cell + gap), y = 16 + wd * (cell + gap);
    if (d.slice(0, 7) !== prevMonth) {
      prevMonth = d.slice(0, 7);
      months.push(`<text x="${x}" y="10">${esc(new Date(ts(d)).toLocaleDateString(locale(), { month: "short", timeZone: "UTC" }))}</text>`);
    }
    const c = counts.get(d);
    return `<rect class="cal ${level(c)}" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2" data-d="${d}"/>`;
  }).join("");
  const dayNames = [0, 2, 4].map((i) => {
    const name = new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(locale(), { weekday: "short", timeZone: "UTC" });
    return `<text x="0" y="${16 + i * (cell + gap) + 10}">${esc(name)}</text>`;
  }).join("");
  el.innerHTML = `<div class="cal-wrap"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(t("activity"))}">
    <g class="axis">${months.join("")}${dayNames}</g>${cells}</svg></div>`;
  el.querySelectorAll("rect.cal").forEach((r) => {
    r.addEventListener("mousemove", (ev) => {
      const c = counts.get(r.dataset.d) || { buy: 0, sell: 0 };
      showTip(`<div class="tt-date">${esc(fmtDate(r.dataset.d, { weekday: true }))}</div>
        <div>${esc(t("ev_buy"))}: ${c.buy} · ${esc(t("ev_sell"))}: ${c.sell}</div>`, ev);
    });
    r.addEventListener("mouseleave", hideTip);
  });
}
