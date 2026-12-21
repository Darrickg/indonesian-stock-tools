// Map: ownership network of whales and stocks, grouped by shared whales.
import { t } from "../i18n.js";
import { rpc, meta } from "../api.js";
import { esc, fmtDate, fmtPct, stockLink, whaleLink, kindTag, tickerName } from "../format.js";
import { section, dataTable, emptyBox } from "../ui.js";
import { ownershipNetwork, KIND_COLOR } from "../charts/network.js";

const EXCLUDED = new Set(["nominee", "government", "fund"]);
const BIG_GROUP = 30;
const MAX_NEIGHBOURS = 40;

// Connected components of stocks linked by whales holding 2+ of them.
export function buildGroups(edges, holderInfo, includeAll) {
  const stocksOf = new Map();
  for (const e of edges) {
    if (!stocksOf.has(e.hid)) stocksOf.set(e.hid, new Set());
    stocksOf.get(e.hid).add(e.tk);
  }
  const parent = new Map();
  const find = (x) => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  const union = (a, b) => {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const linkers = [];
  for (const [hid, set] of stocksOf) {
    const kind = (holderInfo.get(hid) || {}).kind;
    if (set.size < 2 || (!includeAll && EXCLUDED.has(kind))) continue;
    linkers.push(hid);
    const [first, ...rest] = [...set];
    for (const tk of rest) union(first, tk);
    if (!rest.length) union(first, first);
  }
  const comps = new Map();
  for (const tk of parent.keys()) {
    const r = find(tk);
    if (!comps.has(r)) comps.set(r, { stocks: new Set(), linkers: [] });
    comps.get(r).stocks.add(tk);
  }
  for (const hid of linkers) {
    const tk = [...stocksOf.get(hid)][0];
    comps.get(find(tk)).linkers.push(hid);
  }
  return [...comps.values()].filter((g) => g.stocks.size >= 2).map((g) => {
    const named = [...g.linkers].sort((a, b) => stocksOf.get(b).size - stocksOf.get(a).size);
    const anchor = [...g.stocks].sort((a, b) => {
      const da = edges.filter((e) => e.tk === a && g.linkers.includes(e.hid)).length;
      const db = edges.filter((e) => e.tk === b && g.linkers.includes(e.hid)).length;
      return db - da || a.localeCompare(b);
    })[0];
    return { ...g, anchor, title: named.slice(0, 2).map((hid) => (holderInfo.get(hid) || {}).name || `#${hid}`).join(" / ") };
  }).sort((a, b) => b.stocks.size - a.stocks.size || b.linkers.length - a.linkers.length);
}

// Nodes and links for a set of stocks plus all their holders.
function subgraph(stocks, edges, holderInfo, recentFrom, { dropSmallLeaves = false, extraHolders = new Set() } = {}) {
  const inSet = edges.filter((e) => stocks.has(e.tk));
  const degree = new Map();
  for (const e of inSet) degree.set(e.hid, (degree.get(e.hid) || 0) + 1);
  const keep = inSet.filter((e) => !dropSmallLeaves || degree.get(e.hid) > 1 || e.pct >= 10 || extraHolders.has(e.hid));
  const holders = new Set(keep.map((e) => e.hid));
  const stockDegree = new Map();
  for (const e of keep) stockDegree.set(e.tk, (stockDegree.get(e.tk) || 0) + 1);
  const nodes = [
    ...[...stocks].map((tk) => ({ id: `t:${tk}`, type: "stock", label: tk, degree: stockDegree.get(tk) || 0 })),
    ...[...holders].map((hid) => {
      const info = holderInfo.get(hid) || {};
      return { id: `h:${hid}`, type: "holder", label: info.name || `#${hid}`, kind: info.kind || "unknown", degree: degree.get(hid), leaf: degree.get(hid) === 1 };
    }),
  ];
  const links = keep.map((e) => ({ source: `h:${e.hid}`, target: `t:${e.tk}`, pct: e.pct, recent: e.from >= recentFrom }));
  return { nodes, links, rows: keep };
}

export async function render(el, args, params, ctx) {
  const m = await meta();
  const date = params.get("d") && m.dates.includes(params.get("d")) ? params.get("d") : m.latest;
  const data = await rpc("api_holdings", { d: date });
  if (!ctx.isCurrent()) return;
  const includeAll = params.get("all") === "1";
  const listView = params.get("v") === "list";
  const focus = params.get("f") || "";
  const dateIdx = m.dates.indexOf(date);
  const recentFrom = m.dates[Math.max(0, dateIdx - 29)];

  const holderInfo = new Map(data.holders.map(([id, name, kind, country]) => [id, { name, kind, country }]));
  const edges = data.edges.map(([tk, hid, pct, shares, from]) => ({ tk, hid, pct: Number(pct), shares, from }));
  const groups = buildGroups(edges, holderInfo, includeAll);

  // What to draw: a node's neighbourhood, a group, or the largest group.
  let title = "";
  let graph = null;
  let selected = null;
  const [ftype, fval] = focus.split(":");
  if (ftype === "t" || ftype === "h") {
    const id = ftype === "t" ? fval : Number(fval);
    selected = `${ftype}:${id}`;
    const stocks = new Set();
    const extra = new Set();
    if (ftype === "t") {
      stocks.add(id);
      for (const e of edges.filter((x) => x.tk === id)) {
        extra.add(e.hid);
        const theirs = edges.filter((x) => x.hid === e.hid).sort((a, b) => b.pct - a.pct).slice(0, MAX_NEIGHBOURS);
        theirs.forEach((x) => stocks.add(x.tk));
      }
    } else {
      extra.add(id);
      edges.filter((x) => x.hid === id).forEach((x) => stocks.add(x.tk));
    }
    title = t("neighbourhood", ftype === "t" ? id : (holderInfo.get(id) || {}).name || `#${id}`);
    graph = stocks.size ? subgraph(stocks, edges, holderInfo, recentFrom, { dropSmallLeaves: stocks.size > BIG_GROUP, extraHolders: extra }) : null;
  } else {
    const g = (ftype === "g" && groups.find((x) => x.stocks.has(fval))) || groups[0];
    if (g) {
      title = `${g.title}: ${t("groupStocks", g.stocks.size)}`;
      graph = subgraph(g.stocks, edges, holderInfo, recentFrom, { dropSmallLeaves: g.stocks.size > BIG_GROUP });
    }
  }
  const activeAnchor = ftype === "g" ? fval : !focus && groups[0] ? groups[0].anchor : null;
  const go = (updates) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(updates)) {
      if (v === null || v === "") p.delete(k);
      else p.set(k, v);
    }
    p.set("keep", "1");
    location.hash = `#/map?${p}`;
  };

  el.innerHTML = `
    <div class="page-head"><h1>${esc(t("mapTitle"))}</h1><p class="help">${esc(t("mapHelp"))}</p></div>
    <div class="map-controls">
      <label class="slider"><span>${esc(t("asOf"))} <strong class="num" id="as-of-label">${esc(fmtDate(date))}</strong></span>
        <input type="range" id="as-of" min="0" max="${m.dates.length - 1}" value="${dateIdx}" aria-label="${esc(t("asOf"))}"></label>
      <label class="check"><input type="checkbox" id="include-all" ${includeAll ? "checked" : ""}> ${esc(t("includeNominees"))}</label>
      <div class="seg-toggle" role="group"><button type="button" data-v="" aria-pressed="${!listView}">${esc(t("graphView"))}</button><button type="button" data-v="list" aria-pressed="${listView}">${esc(t("listView"))}</button></div>
    </div>
    <div class="map-layout">
      <aside class="card groups-panel">
        <h2>${esc(t("groups"))}<span class="count">${groups.length}</span></h2>
        <input type="search" id="group-filter" placeholder="${esc(t("filterGroups"))}" aria-label="${esc(t("filterGroups"))}">
        <ol class="group-list">${groups.map((g, i) => `<li data-i="${i}"><button type="button" data-anchor="${esc(g.anchor)}" aria-pressed="${g.anchor === activeAnchor}">
          <span class="g-title">${esc(g.title)}</span><span class="g-stats muted">${esc(t("groupStocks", g.stocks.size))}, ${esc(t("groupWhales", g.linkers.length))}</span></button></li>`).join("")}</ol>
        <p class="state" id="no-groups" hidden>${esc(t("mapNothing"))}</p>
      </aside>
      <div class="map-main">
        <section class="card">
          <header class="card-head"><h2>${esc(title)}</h2></header>
          <div class="legend map-legend">${["company", "person", "fund", "government", "nominee"].map((k) => `<span><span class="dot" style="background:${KIND_COLOR[k]}"></span>${esc(t(`kind_${k}`))}</span>`).join("")}
            <span><span class="sq"></span>${esc(t("tickers"))}</span><span><span class="line-key recent"></span>${esc(t("recentChange"))}</span></div>
          <div id="graph" class="chart">${graph ? "" : emptyBox(t("mapNothing"))}</div>
          ${graph && !listView ? `<p class="help map-hint">${esc(t("zoomHint"))}</p>` : ""}
        </section>
        <section class="card" id="node-info"><p class="muted">${esc(t("selectNode"))}</p></section>
      </div>
    </div>`;

  // Controls.
  const slider = el.querySelector("#as-of");
  slider.addEventListener("input", () => { el.querySelector("#as-of-label").textContent = fmtDate(m.dates[Number(slider.value)]); });
  slider.addEventListener("change", () => go({ d: m.dates[Number(slider.value)] === m.latest ? null : m.dates[Number(slider.value)] }));
  el.querySelector("#include-all").addEventListener("change", (ev) => go({ all: ev.target.checked ? "1" : null }));
  el.querySelectorAll(".seg-toggle button").forEach((b) => b.addEventListener("click", () => go({ v: b.dataset.v || null })));
  el.querySelectorAll("[data-anchor]").forEach((b) => b.addEventListener("click", () => go({ f: `g:${b.dataset.anchor}` })));
  el.querySelector("#group-filter").addEventListener("input", (ev) => {
    const q = ev.target.value.trim().toUpperCase();
    let shown = 0;
    el.querySelectorAll(".group-list li").forEach((li) => {
      const g = groups[Number(li.dataset.i)];
      const hit = !q || [...g.stocks].some((tk) => tk.includes(q))
        || g.linkers.some((hid) => ((holderInfo.get(hid) || {}).name || "").toUpperCase().includes(q));
      li.hidden = !hit;
      shown += hit ? 1 : 0;
    });
    el.querySelector("#no-groups").hidden = shown > 0;
  });

  const info = el.querySelector("#node-info");
  const showInfo = (node, fromTap = true) => {
    const isStock = node.type === "stock";
    const key = isStock ? node.label : Number(node.id.slice(2));
    const rows = isStock ? edges.filter((e) => e.tk === key) : edges.filter((e) => e.hid === key);
    info.innerHTML = `<header class="card-head"><h2>${isStock ? `${stockLink(key)} <span class="muted">${esc(tickerName(key))}</span>` : `${whaleLink(key, node.label)} ${kindTag(node.kind)}`}</h2>
      <div class="actions"><button type="button" class="btn" data-focus="${esc(node.id)}">${esc(t("focusHere"))}</button>
        <a class="btn" href="${isStock ? `#/stock/${esc(key)}` : `#/whale/${key}`}">${esc(t("openPage"))}</a></div></header>
      <ul class="node-holdings">${rows.sort((a, b) => b.pct - a.pct).map((e) => `<li>${isStock ? whaleLink(e.hid, (holderInfo.get(e.hid) || {}).name) : stockLink(e.tk)}
        <span class="num">${fmtPct(e.pct)}</span>${e.from >= recentFrom ? `<span class="badge recent">${esc(fmtDate(e.from))}</span>` : ""}</li>`).join("")}</ul>`;
    info.querySelector("[data-focus]").addEventListener("click", () => go({ f: node.id }));
    // On a phone, bring the details into view only when they are entirely off screen.
    if (fromTap && window.matchMedia("(max-width: 900px)").matches && info.getBoundingClientRect().top > window.innerHeight) {
      info.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  };

  if (!graph) return;
  const graphEl = el.querySelector("#graph");
  if (listView) {
    dataTable(graphEl, {
      columns: [
        { label: t("colTicker"), html: (r) => stockLink(r.tk), sort: (r) => r.tk, csv: (r) => r.tk },
        { label: t("colHolder"), html: (r) => `${whaleLink(r.hid, (holderInfo.get(r.hid) || {}).name)} ${kindTag((holderInfo.get(r.hid) || {}).kind)}`, sort: (r) => (holderInfo.get(r.hid) || {}).name, csv: (r) => (holderInfo.get(r.hid) || {}).name },
        { label: t("colPct"), cls: "r num", html: (r) => fmtPct(r.pct), sort: (r) => r.pct },
        { label: t("recentChange"), cls: "num", html: (r) => (r.from >= recentFrom ? esc(fmtDate(r.from)) : ""), sort: (r) => r.from },
      ],
      rows: graph.rows, sortBy: 0, desc: false, limit: 100, csvName: `idx-5pct-map-${date}.csv`,
    });
  } else {
    await ownershipNetwork(graphEl, { ...graph, selected, onSelect: showInfo });
  }
  if (selected) {
    const node = graph.nodes.find((n) => n.id === selected);
    if (node) showInfo(node, false);
  }
}
