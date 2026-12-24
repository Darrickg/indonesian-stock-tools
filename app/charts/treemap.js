// Treemap of the day's whale activity: tile size = percentage points that
// stakes changed by, colour = whales hold more (blue) or less (red) in total.
import { t } from "../i18n.js";
import { esc, fmtPts, tickerName } from "../format.js";
import { showTip, hideTip } from "../ui.js";
import { loadD3 } from "./d3.js";

const bucket = (net) => {
  const a = Math.abs(net);
  if (a < 0.005) return "mixed"; // shows as 0.00
  const lvl = a >= 3 ? 3 : a >= 1 ? 2 : 1;
  return net > 0 ? `buy-${lvl}` : net < 0 ? `sell-${lvl}` : "mixed";
};

// items: [{ ticker, size, net, moves }]
export async function activityTreemap(el, items) {
  if (!items.length) {
    el.innerHTML = "";
    return;
  }
  const d3 = await loadD3();
  const W = Math.max(300, el.clientWidth || 760);
  const H = W < 560 ? 300 : 340;
  const root = d3.hierarchy({ children: items }).sum((d) => d.size).sort((a, b) => b.value - a.value);
  d3.treemap().size([W, H]).paddingInner(2).round(true)(root);
  el.innerHTML = `<svg class="treemap" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(t("todayMapTitle"))}">
    ${root.leaves().map((n, i) => {
      const w = n.x1 - n.x0, h = n.y1 - n.y0, d = n.data;
      const big = w > 46 && h > 30;
      const b = bucket(d.net);
      return `<a href="#/stock/${esc(d.ticker)}" data-i="${i}" class="lvl-${b === "mixed" ? 1 : b.slice(-1)}"><rect class="tile ${b}" x="${n.x0}" y="${n.y0}" width="${w}" height="${h}" rx="3"/>
        ${w > 30 && h > 14 ? `<text class="tile-label" x="${n.x0 + 5}" y="${n.y0 + 15}">${esc(d.ticker)}</text>` : ""}
        ${big ? `<text class="tile-sub" x="${n.x0 + 5}" y="${n.y0 + 28}">${esc(fmtPts(d.net))}</text>` : ""}</a>`;
    }).join("")}</svg>`;
  const leaves = root.leaves();
  el.querySelectorAll("a[data-i]").forEach((a) => {
    const d = leaves[Number(a.dataset.i)].data;
    a.addEventListener("mousemove", (ev) => showTip(`<div class="tt-date">${esc(d.ticker)} · ${esc(tickerName(d.ticker))}</div>
      <div class="num">${esc(fmtPts(d.net))}</div>${d.moves.slice(0, 6).map((m) => `<div class="tt-row"><span>${esc(m.name)}</span><span class="num">${esc(fmtPts(m.pts))}</span></div>`).join("")}`, ev));
    a.addEventListener("mouseleave", hideTip);
  });
}
