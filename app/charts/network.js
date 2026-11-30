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
  const H = Math.max(420, Math.min(720, Math.round(W * 0.7)));
  const sim = nodes.map((n) => ({ ...n }));
  const byId = new Map(sim.map((n) => [n.id, n]));
  const edges = links.map((l) => ({ ...l, source: byId.get(l.source), target: byId.get(l.target) })).filter((l) => l.source && l.target);
  const radius = (n) => (n.type === "stock" ? 7 + Math.min(10, n.degree * 1.4) : n.leaf ? 4 : 6 + Math.min(12, n.degree * 1.6));

  const simulation = d3.forceSimulation(sim)
    .force("link", d3.forceLink(edges).distance((l) => (l.target.leaf ? 26 : 60)).strength(0.7))
    .force("charge", d3.forceManyBody().strength((n) => (n.leaf ? -40 : -220)))
    .force("collide", d3.forceCollide().radius((n) => radius(n) + 3))
    .force("x", d3.forceX(W / 2).strength(0.04))
    .force("y", d3.forceY(H / 2).strength(0.06))
    .stop();
  const ticks = Math.min(400, 120 + sim.length * 2);
  for (let i = 0; i < ticks; i += 1) simulation.tick();

  // Fit the layout into the viewport.
  const xs = sim.map((n) => n.x), ys = sim.map((n) => n.y);
  const minX = Math.min(...xs) - 40, maxX = Math.max(...xs) + 40, minY = Math.min(...ys) - 30, maxY = Math.max(...ys) + 30;
  const k = Math.min(W / (maxX - minX), H / (maxY - minY), 1.6);
  const tx = (W - k * (maxX + minX)) / 2, ty = (H - k * (maxY + minY)) / 2;

  const neighbours = new Map(sim.map((n) => [n.id, new Set()]));
  for (const l of edges) {
    neighbours.get(l.source.id).add(l.target.id);
    neighbours.get(l.target.id).add(l.source.id);
  }
  const showLabel = (n) => n.type === "stock" || !n.leaf;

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
          ${showLabel(n) ? `<text class="node-label ${n.type}" x="${n.x.toFixed(1)}" y="${(n.y + r + 11).toFixed(1)}" text-anchor="middle">${esc(n.type === "stock" ? n.label : short(n.label))}</text>` : ""}</g>`;
      }).join("")}</g>
    </g></svg>`;

  const svg = d3.select(el.querySelector("svg"));
  const g = svg.select("g.zoom");
  const zoom = d3.zoom().scaleExtent([0.3, 6]).on("zoom", (ev) => g.attr("transform", ev.transform));
  svg.call(zoom).call(zoom.transform, d3.zoomIdentity.translate(tx, ty).scale(k)).on("dblclick.zoom", null);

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
