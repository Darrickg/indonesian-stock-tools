// Map: which big holders sit behind which companies.
import { t } from "../i18n.js";
import { rpc, meta } from "../api.js";
import { esc, fmtDate, fmtPct, stockLink, whaleLink, kindTag, tickerName } from "../format.js";
import { dataTable, emptyBox } from "../ui.js";
import { ownerMap } from "../charts/ownermap.js";
import { EXCLUDED, holdersWithSeveral } from "../holder-list.js";

const MAX_COMPANIES = 30;

// Company names without the "PT" and "Tbk" every listed company carries.
const plainName = (s) => s.replace(/\b(PT|Tbk)\b\.?/gi, "").replace(/[\s,]+$/, "").trim();

// What to draw for a set of companies: the holders that link two or more of
// them, plus any that must show (the picked holder, or every holder of the
// picked company). Past MAX_COMPANIES, the widest holders' companies are kept.
function picture(stocks, edges, mustShow = new Set(), { mustKeep = null } = {}) {
  const rows = edges.filter((e) => stocks.has(e.tk));
  const degree = new Map();
  for (const e of rows) degree.set(e.hid, (degree.get(e.hid) || 0) + 1);
  let links = rows.filter((e) => degree.get(e.hid) > 1 || mustShow.has(e.hid));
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
  const dateIdx = m.dates.indexOf(date);
  const recentFrom = m.dates[Math.max(0, dateIdx - 29)];

  const holderInfo = new Map(data.holders.map(([id, name, kind, country]) => [id, { name, kind, country }]));
  const edges = data.edges.map(([tk, hid, pct, shares, from]) => ({ tk, hid, pct: Number(pct), shares, from }));
  const several = holdersWithSeveral(edges, holderInfo, includeAll);
  // Old links to a group (g:TICKER) open that company.
  const focus = (params.get("f") || (several.length ? `h:${several[0].hid}` : "")).replace(/^g:/, "t:");

  // Banks, brokers, the state and funds are named as such: they often hold for others.
  const ownerNote = (hid, n) => {
    const kind = (holderInfo.get(hid) || {}).kind;
    return EXCLUDED.has(kind) ? `${t(`kind_${kind}`)}, ${t("ownerNote", n)}` : t("ownerNote", n);
  };
  const holderName = (hid) => (holderInfo.get(hid) || {}).name || `#${hid}`;

  // What to draw: one company or one holder; at first, the holder with the most companies.
  let title = "";
  let sum = "";
  let pic = null;
  let selected = null;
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
  }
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
    <button type="button" class="btn map-jump">${esc(t("mapPick"))}</button>
    <div class="map-layout">
      <aside class="card groups-panel">
        <h2>${esc(t("mapList"))}<span class="count">${several.length}</span></h2>
        <p class="help">${esc(t("mapListHelp"))}</p>
        <input type="search" id="list-filter" placeholder="${esc(t("mapFilter"))}" aria-label="${esc(t("mapFilter"))}">
        <ol class="group-list">${several.map((h, i) => `<li data-i="${i}"><button type="button" data-holder="${h.hid}" aria-pressed="${selected === `h:${h.hid}`}">
          <span class="g-title">${esc(holderName(h.hid))}</span><span class="g-stats muted">${esc(t("mapListRow", h.rows.length, h.rows.map((e) => e.tk).join(", ")))}</span></button></li>`).join("")}</ol>
        <p class="state" id="no-match" hidden>${esc(t("mapNothing"))}</p>
        <label class="check"><input type="checkbox" id="include-all" ${includeAll ? "checked" : ""}> ${esc(t("includeNominees"))}</label>
      </aside>
      <div class="map-main">
        <section class="card">
          <header class="card-head"><h2>${esc(title)}</h2>
            <div class="seg-toggle" role="group"><button type="button" data-v="" aria-pressed="${!listView}">${esc(t("graphView"))}</button><button type="button" data-v="list" aria-pressed="${listView}">${esc(t("listView"))}</button></div></header>
          ${pic && !listView ? `<p class="help">${esc(t("mapHelp"))}</p>` : ""}
          ${pic && !listView && ftype === "h" && pic.companies.size > 1 ? `<p class="help">${esc(t("mapOnly"))}</p>` : ""}
          ${cut && !listView ? `<p class="help">${esc(t("mapCut", pic.companies.size))}</p>` : ""}
          <label class="slider"><span>${esc(t("asOf"))} <strong class="num" id="as-of-label">${esc(fmtDate(date))}</strong></span>
            <input type="range" id="as-of" min="0" max="${m.dates.length - 1}" value="${dateIdx}" aria-label="${esc(t("asOf"))}"></label>
          <div id="graph">${pic ? "" : emptyBox(t(ftype === "h" ? "mapNoHolder" : "mapNoData"))}</div>
        </section>
        <section class="card" id="node-info" aria-live="polite"></section>
      </div>
    </div>`;

  // Controls. On a phone the list sits below the map, so a button leads to it.
  el.querySelector(".map-jump").addEventListener("click", () => {
    el.querySelector(".groups-panel").scrollIntoView({ block: "start" });
    el.querySelector("#list-filter").focus({ preventScroll: true });
  });
  const slider = el.querySelector("#as-of");
  slider.addEventListener("input", () => { el.querySelector("#as-of-label").textContent = fmtDate(m.dates[Number(slider.value)]); });
  slider.addEventListener("change", () => go({ f: focus, d: m.dates[Number(slider.value)] === m.latest ? null : m.dates[Number(slider.value)] }));
  el.querySelector("#include-all").addEventListener("change", (ev) => go({ f: focus, all: ev.target.checked ? "1" : null }));
  el.querySelectorAll(".seg-toggle button").forEach((b) => b.addEventListener("click", () => go({ v: b.dataset.v || null })));
  el.querySelectorAll("[data-holder]").forEach((b) => b.addEventListener("click", () => go({ f: `h:${b.dataset.holder}` }, { top: true })));
  el.querySelector("#list-filter").addEventListener("input", (ev) => {
    const q = ev.target.value.trim().toUpperCase();
    let shown = 0;
    el.querySelectorAll(".group-list li").forEach((li) => {
      const h = several[Number(li.dataset.i)];
      const hit = !q || holderName(h.hid).toUpperCase().includes(q) || h.rows.some((e) => e.tk.includes(q));
      li.hidden = !hit;
      shown += hit ? 1 : 0;
    });
    el.querySelector("#no-match").hidden = shown > 0;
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
