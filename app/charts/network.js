// Force-directed ownership network: whales (circles) and stocks (squares).
import { t } from "../i18n.js";
import { esc, fmtPct, tickerName } from "../format.js";
import { showTip, hideTip } from "../ui.js";
import { loadD3 } from "./d3.js";

export const KIND_COLOR = {
  company: "var(--s1)", person: "var(--s3)", fund: "var(--s7)", government: "var(--s6)", nominee: "var(--other)", unknown: "var(--other)",
};

const short = (s, n = 22) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// nodes: [{ id, type: "stock"|"holder", label, kind, degree, leaf }]
// links: [{ source, target, pct, recent }]
// onSelect(node) when a node is clicked.
export async function ownershipNetwork(el, { nodes, links, selected = null, onSelect }) {
  const d3 = await loadD3();
  const W = Math.max(320, el.clientWidth || 800);
  // On a narrow screen the map is drawn taller than wide, so it fills a phone.
  const narrow = W < 600;
  const H = narrow ? Math.round(W * 1.2) : Math.max(420, Math.min(720, Math.round(W * 0.7)));
  const sim = nodes.map((n) => ({ ...n }));
  const byId = new Map(sim.map((n) => [n.id, n]));
  const edges = links.map((l) => ({ ...l, source: byId.get(l.source), target: byId.get(l.target) })).filter((l) => l.source && l.target);
  const radius = (n) => (n.type === "stock" ? 7 + Math.min(10, n.degree * 1.4) : n.leaf ? 4 : 6 + Math.min(12, n.degree * 1.6));

  const simulation = d3.forceSimulation(sim)
    .force("link", d3.forceLink(edges).distance((l) => (l.target.leaf ? 26 : 60)).strength(0.7))
    .force("charge", d3.forceManyBody().strength((n) => (n.leaf ? -40 : -220)))
    .force("collide", d3.forceCollide().radius((n) => radius(n) + 3))
    .force("x", d3.forceX(W / 2).strength(narrow ? 0.07 : 0.04))
    .force("y", d3.forceY(H / 2).strength(narrow ? 0.035 : 0.06))
    .stop();
  const ticks = Math.min(400, 120 + sim.length * 2);
  for (let i = 0; i < ticks; i += 1) simulation.tick();

  // Fit the layout into the viewport.
  const xs = sim.map((n) => n.x), ys = sim.map((n) => n.y);
  const minX = Math.min(...xs) - 40, maxX = Math.max(...xs) + 40, minY = Math.min(...ys) - (narrow ? 60 : 30), maxY = Math.max(...ys) + 30;
  const k = Math.min(W / (maxX - minX), H / (maxY - minY), 1.6);
  const tx = (W - k * (maxX + minX)) / 2, ty = (H - k * (maxY + minY)) / 2;

  // When the map is shrunk to fit (a phone), labels are drawn larger so they
  // stay about 10px on screen.
  const ls = Math.max(1, 1 / k);
  // Labels: stocks first, then the most connected whales. A label that would
  // overlap one already placed is left off; hovering still names the node.
  const labelled = new Set();
  // Node shapes count as taken space, so whale labels don't cover squares or circles.
  const boxes = sim.map((n) => ({ x1: n.x - radius(n), x2: n.x + radius(n), y1: n.y - radius(n), y2: n.y + radius(n), node: n.id }));
  const labelText = (n) => (n.type === "stock" ? n.label : short(n.label));
  const candidates = sim.filter((n) => n.type === "stock" || !n.leaf)
    .sort((a, b) => (a.type === b.type ? b.degree - a.degree : a.type === "stock" ? -1 : 1));
  for (const n of candidates) {
    const w = (labelText(n).length * (n.type === "stock" ? 6.6 : 5.6) + 4) * ls;
    const y = n.y + radius(n) + 11 * ls;
    const box = { x1: n.x - w / 2, x2: n.x + w / 2, y1: y - 10 * ls, y2: y + 2 * ls };
    // Tickers are always labelled; a whale label that would overlap anything is left off.
    const hit = boxes.some((b) => b.node !== n.id && box.x1 < b.x2 && box.x2 > b.x1 && box.y1 < b.y2 && box.y2 > b.y1);
    if (hit && n.type !== "stock") continue;
    boxes.push(box);
    labelled.add(n.id);
  }
  const showLabel = (n) => labelled.has(n.id);
  const neighbours = new Map(sim.map((n) => [n.id, new Set()]));
  for (const l of edges) {
    neighbours.get(l.source.id).add(l.target.id);
    neighbours.get(l.target.id).add(l.source.id);
  }

  el.innerHTML = `<svg class="network" viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="${esc(t("mapTitle"))}">
    <g class="zoom" transform="translate(${tx},${ty}) scale(${k})">
      <g class="links">${edges.map((l, i) => `<line data-l="${i}" class="link${l.recent ? " recent" : ""}" x1="${l.source.x.toFixed(1)}" y1="${l.source.y.toFixed(1)}"
        x2="${l.target.x.toFixed(1)}" y2="${l.target.y.toFixed(1)}" style="stroke-width:${(0.8 + Math.sqrt(Number(l.pct) || 0) * 0.7).toFixed(2)}"/>`).join("")}</g>
      <g class="nodes">${sim.map((n) => {
        const r = radius(n);
        const shape = n.type === "stock"
          ? `<rect x="${(n.x - r).toFixed(1)}" y="${(n.y - r).toFixed(1)}" width="${2 * r}" height="${2 * r}" rx="3" class="stock-node"/>`
          : `<circle cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="${r}" class="holder-node" style="fill:${KIND_COLOR[n.kind] || KIND_COLOR.unknown}"/>`;
        return `<g class="node${n.id === selected ? " selected" : ""}" data-id="${esc(n.id)}" tabindex="0" role="button" aria-label="${esc(n.label)}">${shape}
          ${showLabel(n) ? `<text class="node-label ${n.type}" x="${n.x.toFixed(1)}" y="${(n.y + r + 11 * ls).toFixed(1)}" text-anchor="middle"${ls > 1 ? ` style="font-size:${((n.type === "stock" ? 10.5 : 10) * ls).toFixed(1)}px;stroke-width:${(3 * ls).toFixed(1)}px"` : ""}>${esc(labelText(n))}</text>` : ""}</g>`;
      }).join("")}</g>
    </g></svg>`;

  const svg = d3.select(el.querySelector("svg"));
  const g = svg.select("g.zoom");
  // One finger or a plain scroll wheel moves the page, not the map. Two fingers,
  // ctrl + wheel (also a trackpad pinch), a mouse drag or the buttons move the map.
  const zoom = d3.zoom().scaleExtent([0.3, 6])
    .filter((ev) => (ev.type === "wheel" ? ev.ctrlKey || ev.metaKey : ev.type.startsWith("touch") ? ev.touches.length > 1 : !ev.button && !ev.ctrlKey))
    .on("zoom", (ev) => g.attr("transform", ev.transform));
  const home = d3.zoomIdentity.translate(tx, ty).scale(k);
  svg.call(zoom).call(zoom.transform, home).on("dblclick.zoom", null);
  el.insertAdjacentHTML("beforeend", `<div class="zoom-controls" role="group" aria-label="${esc(t("zoomLabel"))}">
    <button type="button" class="btn" data-zoom="in" aria-label="${esc(t("zoomIn"))}" title="${esc(t("zoomIn"))}">+</button>
    <button type="button" class="btn" data-zoom="out" aria-label="${esc(t("zoomOut"))}" title="${esc(t("zoomOut"))}">−</button>
    <button type="button" class="btn" data-zoom="reset">${esc(t("zoomReset"))}</button></div>`);
  el.querySelectorAll("[data-zoom]").forEach((b) => b.addEventListener("click", () => {
    const how = b.dataset.zoom;
    if (how === "reset") svg.transition().duration(200).call(zoom.transform, home);
    else svg.transition().duration(200).call(zoom.scaleBy, how === "in" ? 1.5 : 1 / 1.5);
  }));

  const highlight = (id) => {
    const near = id ? neighbours.get(id) : null;
    el.querySelectorAll(".node").forEach((nd) => nd.classList.toggle("dim", Boolean(near) && nd.dataset.id !== id && !near.has(nd.dataset.id)));
    el.querySelectorAll(".link").forEach((ln) => {
      const l = edges[Number(ln.dataset.l)];
      ln.classList.toggle("dim", Boolean(id) && l.source.id !== id && l.target.id !== id);
    });
  };
  el.querySelectorAll(".node").forEach((nd) => {
    const n = byId.get(nd.dataset.id);
    nd.addEventListener("mouseenter", (ev) => {
      highlight(n.id);
      const rows = [...neighbours.get(n.id)].map((id) => {
        const other = byId.get(id);
        const l = edges.find((e) => (e.source.id === n.id && e.target.id === id) || (e.target.id === n.id && e.source.id === id));
        return { label: other.label, pct: l ? l.pct : null };
      }).sort((a, b) => (b.pct || 0) - (a.pct || 0)).slice(0, 8);
      showTip(`<div class="tt-date">${esc(n.label)}${n.type === "stock" && tickerName(n.label) ? ` · ${esc(tickerName(n.label))}` : ""}</div>
        ${rows.map((r) => `<div class="tt-row"><span>${esc(short(r.label, 30))}</span><span class="num">${fmtPct(r.pct)}</span></div>`).join("")}`, ev);
    });
    nd.addEventListener("mouseleave", () => { hideTip(); highlight(selected); });
    const pick = () => { hideTip(); onSelect && onSelect(n); };
    nd.addEventListener("click", pick);
    nd.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); pick(); } });
  });
  highlight(selected);
}
