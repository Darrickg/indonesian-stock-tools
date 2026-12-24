// Stock page: concentration, ownership over time, whales, custodians, history.
import { t } from "../i18n.js";
import { rpc, meta } from "../api.js";
import { esc, fmtDate, fmtInt, fmtSigned, fmtPct, fmtPts, signClass, whaleLink, stockLink, kindTag, csvKind, evTag, eventPts, isTrade, ts } from "../format.js";
import { section, dataTable, flagList, starButton, emptyBox, chips } from "../ui.js";
import { concentrationMeter, sparkline, slotColor } from "../charts/bars.js";
import { matchTransfers } from "../explain.js";
import { stackedOwnership } from "../charts/stacked.js";

const CHARTED = 7;

// Start of the current unbroken holding.
function heldSince(intervals) {
  let since = intervals[intervals.length - 1].from;
  for (let i = intervals.length - 1; i > 0 && intervals[i - 1].to === intervals[i].from; i -= 1) since = intervals[i - 1].from;
  return since;
}
const pctOn = (intervals, d) => {
  const iv = intervals.find((i) => i.from <= d && (!i.to || i.to > d));
  return iv ? Number(iv.pct) : null;
};

export async function render(el, args, params, ctx) {
  const ticker = String(args[0] || "").toUpperCase();
  const [m, data] = await Promise.all([meta(), rpc("api_stock", { t: ticker })]);
  if (!ctx.isCurrent()) return;
  if (!data.ticker && !data.positions.length) {
    el.innerHTML = emptyBox(t("notFound"));
    return;
  }
  const holders = data.holders;
  const hname = (id) => (holders[id] ? holders[id][0] : `#${id}`);
  const hkind = (id) => (holders[id] ? holders[id][1] : "unknown");

  const byHolder = new Map();
  for (const [hid, from, to, shares, pct, accounts] of data.positions) {
    if (!byHolder.has(hid)) byHolder.set(hid, []);
    byHolder.get(hid).push({ from, to, shares, pct: Number(pct), accounts });
  }
  const current = [...byHolder].map(([id, ivs]) => ({ id, ivs, cur: ivs.find((i) => !i.to) })).filter((h) => h.cur)
    .sort((a, b) => b.cur.pct - a.cur.pct);
  const whalePct = current.reduce((s, h) => s + h.cur.pct, 0);

  // Colours by peak share (entity), shared by chart, table and legend.
  const ranked = [...byHolder].map(([id, ivs]) => ({ id, ivs, peak: Math.max(...ivs.map((i) => i.pct)) })).sort((a, b) => b.peak - a.peak);
  const charted = ranked.slice(0, CHARTED);
  const colorOf = new Map(charted.map((h, i) => [String(h.id), slotColor(i)]));
  const others = ranked.slice(CHARTED).flatMap((h) => h.ivs);

  // Accounts per holder (current) and custody history.
  const accounts = new Map();
  for (const [hid, account, from, to, shares, type] of data.accounts) {
    if (!accounts.has(hid)) accounts.set(hid, []);
    accounts.get(hid).push({ account, from, to, shares, type });
  }

  const events = data.events;
  // Changes where the same number of shares left one holder and turned up with
  // another in the same report.
  const matched = new Map();
  for (const date of new Set(events.map((e) => e.date))) {
    for (const m of matchTransfers(events.filter((e) => e.date === date))) {
      const names = (list) => list.map((e) => hname(e.holder_id)).join(` ${t("and")} `);
      for (const e of m.from) matched.set(e, t("ex_to", names(m.to)));
      for (const e of m.to) matched.set(e, t("ex_from", names(m.from)));
    }
  }
  const firstDay = data.positions.length ? data.positions[0][1] : m.dates[0];
  const allDays = m.dates.filter((d) => d >= firstDay);
  const range = params.get("range") || "1y";
  const rangeStart = range === "3m" ? ts(m.latest) - 92 * 86400000 : range === "1y" ? ts(m.latest) - 366 * 86400000 : 0;
  const days = allDays.filter((d) => ts(d) >= rangeStart);
  const recentDays = m.dates.slice(-30);

  const badges = [
    whalePct >= 92.5 ? `<span class="badge sev-high">${esc(t("hscCertain"))}</span>` : "",
    whalePct >= 85 && whalePct < 92.5 ? `<span class="badge sev-notable">${esc(t("ffBelow"))}</span>` : "",
  ].join("");

  // Related stocks through current whales.
  const related = new Map();
  for (const [tk, hid, pct] of data.related) {
    if (!related.has(tk)) related.set(tk, []);
    related.get(tk).push({ hid, pct: Number(pct) });
  }
  const relatedRows = [...related].map(([tk, list]) => ({ tk, list })).sort((a, b) => b.list.length - a.list.length || a.tk.localeCompare(b.tk));

  const bold = (x) => `<b>${esc(x)}</b>`;
  el.innerHTML = `
    <div class="entity-head">
      <div><h1>${esc(ticker)} ${starButton("stock", ticker)}</h1>
        <p class="muted entity-sub">${esc((data.ticker && data.ticker.name) || "")}</p></div>
      <div class="entity-actions"><a class="btn" href="#/map?f=${encodeURIComponent(`t:${ticker}`)}">${esc(t("openInMap"))}</a></div>
    </div>
    <div class="entity-grid">
      <div class="entity-sum">
        <p class="day-sum stock-sum">${t("stockSum", bold(fmtPct(whalePct, 1)), esc(ticker), bold(fmtPct(Math.max(0, 100 - whalePct), 1)))}</p>
        ${concentrationMeter(whalePct)}${badges ? `<div class="badges">${badges}</div>` : ""}
        <p class="help">${esc(t("concentrationHelp"))}</p>
      </div>
      ${section(t("flagsTitle"), flagList(data.flags.map((f) => ({ ...f, ticker, holder_name: hname(f.holder_id) })), { showDate: true, limit: 3 }), { count: data.flags.length })}
    </div>
    ${section(t("composition"), `${chips("range", [["3m", t("range3m")], ["1y", t("range1y")], ["all", t("rangeAll")]], range)}
      <div id="stack" class="chart"></div>
      <div class="legend">${charted.map((h) => `<span><span class="swatch" style="background:${colorOf.get(String(h.id))}"></span>${esc(hname(h.id))}</span>`).join("")}
        ${others.length ? `<span><span class="swatch" style="background:var(--other)"></span>${esc(t("others"))}</span>` : ""}
        <span><span class="swatch public"></span>${esc(t("everyoneElse"))}</span>
        <span><span class="mark-key up">▲</span>${esc(t("ev_buy"))}</span><span><span class="mark-key down">▼</span>${esc(t("ev_sell"))}</span></div>`,
      { help: t("compositionHelp") })}
    ${section(t("holdersNow"), '<div id="holders-table"></div>', { count: current.length })}
    ${section(t("timeline"), '<div id="events-table"></div>', { count: events.length, help: matched.size ? t("timelineHelp") : "" })}
    ${relatedRows.length ? section(t("related"), `<ul class="related">${relatedRows.slice(0, 40).map((r) => `<li>${stockLink(r.tk)}
      <span class="muted">${r.list.map((x) => `${esc(hname(x.hid))} ${fmtPct(x.pct, 1)}`).join(", ")}</span></li>`).join("")}</ul>`, { count: relatedRows.length }) : ""}`;

  el.querySelectorAll('[data-chip="range"]').forEach((c) => c.addEventListener("click", () => {
    location.hash = `#/stock/${ticker}?range=${c.dataset.value}&keep=1`;
  }));
  stackedOwnership(el.querySelector("#stack"), {
    days,
    series: charted.map((h) => ({ id: h.id, name: hname(h.id), color: colorOf.get(String(h.id)), intervals: h.ivs })),
    others,
    markers: events.filter((e) => isTrade(e.kind)).map((e) => ({ date: e.date, kind: e.kind })),
  });

  // Current whales with sparkline and expandable custodians.
  dataTable(el.querySelector("#holders-table"), {
    columns: [
      { label: t("colHolder"), html: (h) => `${colorOf.has(String(h.id)) ? `<span class="swatch" style="background:${colorOf.get(String(h.id))}"></span>` : ""}${whaleLink(h.id, hname(h.id))} ${kindTag(hkind(h.id))}`,
        sort: (h) => hname(h.id), csv: (h) => hname(h.id) },
      { label: t("colPct"), cls: "r num", html: (h) => fmtPct(h.cur.pct), sort: (h) => h.cur.pct },
      { label: t("colShares"), cls: "r num", html: (h) => fmtInt(h.cur.shares), sort: (h) => h.cur.shares },
      { label: t("colTrend"), cls: "r", html: (h) => sparkline(recentDays.map((d) => pctOn(h.ivs, d))), csv: () => "" },
      { label: t("colSince"), cls: "num", html: (h) => esc(fmtDate(heldSince(h.ivs))), sort: (h) => heldSince(h.ivs) },
      { label: t("colAccounts"), html: (h) => {
        const list = accounts.get(h.id) || [];
        const open = list.filter((a) => !a.to);
        const moves = list.filter((a) => a.to || a.from > h.ivs[0].from).length;
        return `<details class="custody"><summary>${open.length}</summary><ul>${open.sort((a, b) => b.shares - a.shares).map((a) =>
          `<li><span class="cust cust-${esc(a.type)}">${esc(t("custodianTypes")[a.type] || a.type)}</span> ${esc(a.account)} <span class="num muted">${fmtInt(a.shares)}</span></li>`).join("")}</ul>
          ${moves ? `<p class="muted">${esc(t("custodyHistory"))}:</p><ul class="cust-hist">${list.filter((a) => a.to).slice(-8).reverse().map((a) =>
            `<li class="num muted">${esc(fmtDate(a.from))} → ${esc(fmtDate(a.to))}, ${esc(a.account)}, ${fmtInt(a.shares)}</li>`).join("")}</ul>` : ""}</details>`;
      }, sort: (h) => (accounts.get(h.id) || []).filter((a) => !a.to).length },
    ],
    rows: current, sortBy: 1, limit: 30, csvName: `idx-5pct-${ticker}-holders.csv`,
  });

  dataTable(el.querySelector("#events-table"), {
    columns: [
      { label: t("colDate"), cls: "num", html: (e) => (data.sources[e.date] ? `<a href="${esc(data.sources[e.date])}" target="_blank" rel="noopener" title="${esc(t("sourceFile"))}">${esc(fmtDate(e.date))}</a>` : esc(fmtDate(e.date))), sort: (e) => e.date, csv: (e) => e.date },
      { label: t("colHolder"), html: (e) => `${whaleLink(e.holder_id, hname(e.holder_id))}${matched.has(e) ? `<div class="ev-match">${esc(matched.get(e))}</div>` : ""}`, sort: (e) => hname(e.holder_id), csv: (e) => hname(e.holder_id) },
      { label: t("colKind"), html: (e) => evTag(e.kind), sort: (e) => e.kind, csv: (e) => csvKind(e.kind) },
      { label: t("colChange"), cls: "r num", html: (e) => `<span class="${signClass(isTrade(e.kind) ? e.delta : 0)}"${e.note ? ` data-tip="${esc(e.note)}"` : ""}>${e.kind === "shuffle" ? `⇄ ${esc(fmtInt(e.moved))}` : esc(fmtSigned(e.delta))}</span>`, sort: (e) => e.delta, csv: (e) => e.delta },
      { label: t("colPctMove"), cls: "r num", html: (e) => `${esc(fmtPct(e.pct_before))} → ${e.kind === "exit" && e.pct_after === null ? `<span class="muted">${esc(t("leftList"))}</span>` : esc(fmtPct(e.pct_after))}`, csv: (e) => `${e.pct_before ?? ""} -> ${e.pct_after ?? ""}` },
      { label: t("colPts"), cls: "r num", html: (e) => `<span class="${signClass(eventPts(e))}">${esc(fmtPts(eventPts(e)))}</span>`, sort: (e) => eventPts(e), csv: (e) => eventPts(e) },
    ],
    rows: events, sortBy: 0, limit: 25, csvName: `idx-5pct-${ticker}-history.csv`,
    csvExtra: [{ label: t("colNote"), csv: (e) => matched.get(e) || "" }],
  });
}
