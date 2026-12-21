// Map: which big holders sit behind which companies, grouped by shared holders.
import { t } from "../i18n.js";
import { rpc, meta } from "../api.js";
import { esc, fmtDate, fmtPct, stockLink, whaleLink, kindTag, tickerName } from "../format.js";
import { dataTable, emptyBox } from "../ui.js";
import { ownerMap } from "../charts/ownermap.js";

const EXCLUDED = new Set(["nominee", "government", "fund"]);
const MAX_COMPANIES = 30;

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

// Company names without the "PT" and "Tbk" every listed company carries.
const plainName = (s) => s.replace(/\b(PT|Tbk)\b\.?/gi, "").replace(/[\s,]+$/, "").trim();

// What to draw for a set of companies: the holders that link two or more of
// them, plus any that must show (the picked holder, or every holder of the
// picked company). `only` limits it to a group's own linking holders. Past MAX_COMPANIES, the widest holders' companies are kept.
function picture(stocks, edges, mustShow = new Set(), { mustKeep = null, only = null } = {}) {
  const rows = edges.filter((e) => stocks.has(e.tk));
  const degree = new Map();
  for (const e of rows) degree.set(e.hid, (degree.get(e.hid) || 0) + 1);
  let links = rows.filter((e) => !only || only.has(e.hid)).filter((e) => degree.get(e.hid) > 1 || mustShow.has(e.hid));
  if (stocks.size > MAX_COMPANIES) {
    const keep = new Set(mustKeep ? [mustKeep] : []);
    const wide = [...links].sort((a, b) => mustShow.has(b.hid) - mustShow.has(a.hid) || degree.get(b.hid) - degree.get(a.hid) || a.hid - b.hid || b.pct - a.pct);
    for (const e of wide) if (keep.size < MAX_COMPANIES) keep.add(e.tk);
    links = links.filter((e) => keep.has(e.tk));
    const left = links.reduce((m, e) => m.set(e.hid, (m.get(e.hid) || 0) + 1), new Map());
    links = links.filter((e) => left.get(e.hid) > 1 || mustShow.has(e.hid));
  }
  const count = (key) => links.reduce((m, e) => m.set(e[key], (m.get(e[key]) || 0) + 1), new Map());
  return { rows, links, owners: count("hid"), companies: count("tk") };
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

  // Banks, brokers, the state and funds are named as such: they often hold for others.
  const ownerNote = (hid, n) => {
    const kind = (holderInfo.get(hid) || {}).kind;
    return EXCLUDED.has(kind) ? `${t(`kind_${kind}`)}, ${t("ownerNote", n)}` : t("ownerNote", n);
  };
  const holderName = (hid) => (holderInfo.get(hid) || {}).name || `#${hid}`;

  // What to draw: one company, one holder, a group, or the largest group.
  let title = "";
  let sum = "";
  let pic = null;
  let selected = null;
  const focused = focus.startsWith("t:") || focus.startsWith("h:");
  const [ftype, fval] = focus.split(":");
  const bold = (n) => `<b>${n}</b>`;
  if (ftype === "t") {
    const own = edges.filter((e) => e.tk === fval);
    const holders = new Set(own.map((e) => e.hid));
    const stocks = new Set(edges.filter((e) => holders.has(e.hid)).map((e) => e.tk));
    title = tickerName(fval) ? `${fval}, ${tickerName(fval)}` : fval;
    selected = `t:${fval}`;
    if (stocks.size) {
      pic = picture(stocks, edges, holders, { mustKeep: fval });
      sum = t("mapSumStock", esc(fval), holders.size, stocks.size - 1, bold);
    }
  } else if (ftype === "h") {
    const id = Number(fval);
    const stocks = new Set(edges.filter((e) => e.hid === id).map((e) => e.tk));
    title = holderInfo.has(id) ? holderName(id) : "";
    selected = `h:${id}`;
    if (stocks.size) {
      // A holder of one company has no links to show, so show who else is in it.
      const others = stocks.size === 1 ? edges.filter((e) => stocks.has(e.tk)).map((e) => e.hid) : [id];
      pic = picture(stocks, edges, new Set(others));
      sum = t("mapSumHolder", `<b>${esc(holderName(id))}</b>`, stocks.size, bold);
    }
  } else {
    const g = ftype === "g" ? groups.find((x) => x.stocks.has(fval)) : groups[0];
    if (g) {
      title = g.title;
      pic = picture(g.stocks, edges, new Set(), { only: new Set(g.linkers) });
      sum = t("mapSumGroup", g.stocks.size, g.linkers.length, bold);
      const widest = [...pic.owners].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
      selected = widest ? `h:${widest[0]}` : null;
    }
  }
  const activeAnchor = ftype === "g" ? fval : !focus && groups[0] ? groups[0].anchor : null;
  const go = (updates, { top = false } = {}) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(updates)) {
      if (v === null || v === "") p.delete(k);
      else p.set(k, v);
    }
    if (top) p.delete("keep");
    else p.set("keep", "1");
    location.hash = `#/map?${p}`;
  };

  const cut = pic && pic.companies.size < new Set(pic.rows.map((e) => e.tk)).size;
  el.innerHTML = `
    <div class="page-head"><h1>${esc(t("mapTitle"))}</h1></div>
    ${sum ? `<p class="day-sum">${sum}</p>` : ""}
    <div class="map-layout">
      <aside class="card groups-panel">
        <h2>${esc(t("groups"))}<span class="count">${groups.length}</span></h2>
        <p class="help">${esc(t("groupsHelp"))}</p>
        <input type="search" id="group-filter" placeholder="${esc(t("filterGroups"))}" aria-label="${esc(t("filterGroups"))}">
        <ol class="group-list">${groups.map((g, i) => `<li data-i="${i}"><button type="button" data-anchor="${esc(g.anchor)}" aria-pressed="${g.anchor === activeAnchor}">
          <span class="g-title">${esc(g.title)}</span><span class="g-stats muted">${esc(t("groupStocks", g.stocks.size))}, ${esc(t("groupWhales", g.linkers.length))}</span></button></li>`).join("")}</ol>
        <p class="state" id="no-groups" hidden>${esc(t("mapNothing"))}</p>
        <label class="check"><input type="checkbox" id="include-all" ${includeAll ? "checked" : ""}> ${esc(t("includeNominees"))}</label>
      </aside>
      <div class="map-main">
        <section class="card">
          <header class="card-head"><h2>${esc(title)}</h2>
            <div class="seg-toggle" role="group"><button type="button" data-v="" aria-pressed="${!listView}">${esc(t("graphView"))}</button><button type="button" data-v="list" aria-pressed="${listView}">${esc(t("listView"))}</button></div></header>
          ${pic && !listView ? `<p class="help">${esc(t("mapHelp"))}</p>` : ""}
          ${pic && !focused && !listView ? `<p class="help">${esc(t("mapOnly"))}</p>` : ""}
          ${cut && !listView ? `<p class="help">${esc(t("mapCut", pic.companies.size))}</p>` : ""}
          <label class="slider"><span>${esc(t("asOf"))} <strong class="num" id="as-of-label">${esc(fmtDate(date))}</strong></span>
            <input type="range" id="as-of" min="0" max="${m.dates.length - 1}" value="${dateIdx}" aria-label="${esc(t("asOf"))}"></label>
          <div id="graph">${pic ? "" : emptyBox(t("mapNoData"))}</div>
        </section>
        <section class="card" id="node-info" aria-live="polite"></section>
      </div>
    </div>`;

  // Controls.
  const slider = el.querySelector("#as-of");
  slider.addEventListener("input", () => { el.querySelector("#as-of-label").textContent = fmtDate(m.dates[Number(slider.value)]); });
  slider.addEventListener("change", () => go({ d: m.dates[Number(slider.value)] === m.latest ? null : m.dates[Number(slider.value)] }));
  el.querySelector("#include-all").addEventListener("change", (ev) => go({ all: ev.target.checked ? "1" : null }));
  el.querySelectorAll(".seg-toggle button").forEach((b) => b.addEventListener("click", () => go({ v: b.dataset.v || null })));
  el.querySelectorAll("[data-anchor]").forEach((b) => b.addEventListener("click", () => go({ f: `g:${b.dataset.anchor}` }, { top: true })));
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
  const showInfo = (nodeId) => {
    const isStock = nodeId.startsWith("t:");
    const key = isStock ? nodeId.slice(2) : Number(nodeId.slice(2));
    const rows = edges.filter((e) => (isStock ? e.tk : e.hid) === key).sort((a, b) => b.pct - a.pct);
    info.innerHTML = `<header class="card-head"><h2>${isStock ? `${stockLink(key)} <span class="muted">${esc(tickerName(key))}</span>` : `${whaleLink(key, holderName(key))} ${kindTag((holderInfo.get(key) || {}).kind)}`}</h2>
      <div class="actions">${nodeId === focus ? "" : `<button type="button" class="btn" data-focus>${esc(t("focusHere"))}</button>`}
        <a class="btn" href="${isStock ? `#/stock/${esc(key)}` : `#/whale/${key}`}">${esc(t("openPage"))}</a></div></header>
      <p class="help">${esc(t(isStock ? "infoStock" : "infoHolder", rows.length))}</p>
      <ul class="node-holdings">${rows.map((e) => `<li>${isStock ? whaleLink(e.hid, holderName(e.hid)) : `<span>${stockLink(e.tk)} <span class="muted">${esc(tickerName(e.tk))}</span></span>`}
        ${e.from >= recentFrom ? `<span class="badge recent">${esc(t("changedOn", fmtDate(e.from)))}</span>` : ""}<span class="num">${fmtPct(e.pct)}</span></li>`).join("")}</ul>`;
    const btn = info.querySelector("[data-focus]");
    if (btn) btn.addEventListener("click", () => go({ f: nodeId }, { top: true }));
  };

  if (!pic) { info.hidden = true; return; }
  const graphEl = el.querySelector("#graph");
  if (listView) {
    dataTable(graphEl, {
      columns: [
        { label: t("colTicker"), html: (r) => stockLink(r.tk), sort: (r) => r.tk, csv: (r) => r.tk },
        { label: t("colHolder"), html: (r) => `${whaleLink(r.hid, (holderInfo.get(r.hid) || {}).name)} ${kindTag((holderInfo.get(r.hid) || {}).kind)}`, sort: (r) => (holderInfo.get(r.hid) || {}).name, csv: (r) => (holderInfo.get(r.hid) || {}).name },
        { label: t("colPct"), cls: "r num", html: (r) => fmtPct(r.pct), sort: (r) => r.pct },
        { label: t("recentChange"), cls: "num", html: (r) => (r.from >= recentFrom ? esc(fmtDate(r.from)) : ""), sort: (r) => r.from },
      ],
      rows: pic.rows, sortBy: 0, desc: false, limit: 100, csvName: `idx-5pct-map-${date}.csv`,
    });
  } else {
    ownerMap(graphEl, {
      owners: [...pic.owners].map(([hid, n]) => ({ id: `h:${hid}`, name: holderName(hid), note: ownerNote(hid, n) })),
      companies: [...pic.companies.keys()].map((tk) => ({ id: `t:${tk}`, name: tk, note: plainName(tickerName(tk)) })),
      links: pic.links.map((e) => ({ owner: `h:${e.hid}`, company: `t:${e.tk}`, pct: e.pct })),
      selected, heads: [t("mapHolders"), t("mapCompanies")], onSelect: showInfo,
    });
  }
  if (selected) showInfo(selected);
}
