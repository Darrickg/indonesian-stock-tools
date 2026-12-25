// Whale page: portfolio, holdings over time, activity, co-holders, names.
import { t } from "../i18n.js";
import { rpc, meta } from "../api.js";
import { esc, fmtDate, fmtInt, fmtSigned, fmtPct, fmtPts, signClass, whaleLink, stockLink, kindTag, csvKind, evTag, eventPts, isTrade, tickerName } from "../format.js";
import { section, dataTable, flagList, starButton, emptyBox, matchNote, matchLine } from "../ui.js";
import { matchesByEvent } from "../explain.js";
import { holdingsGantt, activityCalendar } from "../charts/timeline.js";

const GANTT_ROWS = 30;

function heldSince(intervals) {
  let since = intervals[intervals.length - 1].from;
  for (let i = intervals.length - 1; i > 0 && intervals[i - 1].to === intervals[i].from; i -= 1) since = intervals[i - 1].from;
  return since;
}

export async function render(el, args, params, ctx) {
  const id = Number(args[0]);
  const [m, data] = await Promise.all([meta(), rpc("api_whale", { hid: id })]);
  if (!ctx.isCurrent()) return;
  if (!data.holder) {
    el.innerHTML = emptyBox(t("notFound"));
    return;
  }
  const h = data.holder;
  ctx.setTitle(h.display_name);
  const byTicker = new Map();
  for (const [tk, from, to, shares, pct] of data.positions) {
    if (!byTicker.has(tk)) byTicker.set(tk, []);
    byTicker.get(tk).push({ from, to, shares, pct: Number(pct) });
  }
  const holdings = [...byTicker].map(([tk, ivs]) => ({ tk, ivs, cur: ivs.find((i) => !i.to) })).filter((x) => x.cur)
    .sort((a, b) => b.cur.pct - a.cur.pct);

  const evByTicker = new Map();
  const counts = new Map();
  for (const e of data.events) {
    if (!isTrade(e.kind)) continue;
    const up = e.kind === "buy" || e.kind === "new";
    if (!evByTicker.has(e.ticker)) evByTicker.set(e.ticker, []);
    evByTicker.get(e.ticker).push({ date: e.date, up });
    const c = counts.get(e.date) || { buy: 0, sell: 0 };
    c[up ? "buy" : "sell"] += 1;
    counts.set(e.date, c);
  }
  const ganttRows = [...byTicker].map(([tk, ivs]) => ({ ticker: tk, intervals: ivs, events: evByTicker.get(tk) || [],
    first: ivs[0].from, peak: Math.max(...ivs.map((i) => i.pct)) }))
    .sort((a, b) => b.peak - a.peak).slice(0, GANTT_ROWS).sort((a, b) => a.first.localeCompare(b.first));

  // Co-holders: whales that share stocks with this one.
  const co = new Map();
  for (const [hid, tk, pct] of data.co) {
    if (!co.has(hid)) co.set(hid, []);
    co.get(hid).push({ tk, pct: Number(pct) });
  }
  const coRows = [...co].map(([hid, list]) => ({ hid, list, info: data.co_holders[hid] || ["", "unknown", 0] }))
    .sort((a, b) => b.list.length - a.list.length || b.info[2] - a.info[2]);

  const others = data.names.filter((n) => n[0] !== h.display_name);

  el.innerHTML = `
    <div class="entity-head">
      <div><h1>${esc(h.display_name)} ${starButton("whale", h.id, h.display_name)}</h1>
        <p class="muted entity-sub">${kindTag(h.kind)}${h.country ? ` ${esc(h.country)}` : ""}<br>
          ${esc(`${t("firstSeen")} ${fmtDate(h.first_seen)}, ${t("lastSeen")} ${fmtDate(h.last_seen)}.`.replace(/^./, (c) => c.toUpperCase()))}
          ${h.kind === "nominee" ? `<br>${esc(t("nomineeHelp"))}` : ""}</p></div>
      <div class="entity-actions"><a class="btn" href="#/map?f=${encodeURIComponent(`h:${h.id}`)}">${esc(t("openInMap"))}</a></div>
    </div>
    <p class="day-sum whale-sum">${t("whaleSum", holdings.length, (x) => `<b>${esc(fmtInt(x))}</b>`)}</p>
    ${section(t("portfolio"), '<div id="holdings-table"></div>', { count: holdings.length })}
    ${section(t("portfolioTimeline"), `<div id="gantt" class="chart"></div>${byTicker.size > GANTT_ROWS ? `<p class="muted small">${GANTT_ROWS} / ${byTicker.size}</p>` : ""}`, { help: t("ganttHelp") })}
    <div class="grid-2">
      ${section(t("activity"), `<div id="calendar"></div><div class="legend cal-legend"><span><span class="swatch cal buy-3"></span>${esc(t("ev_buy"))}</span><span><span class="swatch cal sell-3"></span>${esc(t("ev_sell"))}</span></div>`, { help: t("activityHelp") })}
      ${section(t("flagsTitle"), flagList(data.flags.map((f) => ({ ...f, holder_name: h.display_name })), { showDate: true, limit: 6 }), { count: data.flags.length })}
    </div>
    ${coRows.length ? section(t("coHolders"), '<div id="co-table"></div>', { help: t("coHoldersHelp"), count: coRows.length }) : ""}
    ${section(t("timeline"), `<p class="help" id="events-help" hidden>${esc(t("timelineHelp"))}</p><div id="events-table"></div>`, { count: data.events.length })}
    ${section(t("namesUsed"), `<div id="names-table"></div>
      ${data.aliases.length ? `<details class="more"><summary>${esc(t("matching"))} (${data.aliases.length})</summary><p class="help">${esc(t("matchHelp"))}</p>
        <ul class="aliases">${data.aliases.map(([key, reason, on, detail]) => `<li><span class="num muted">${esc(fmtDate(on))}</span> ${esc(key)}
          <span class="muted">(${esc(t(`reason_${reason}`))}${detail && detail.ticker ? `, ${esc(detail.ticker)}` : ""}${detail && detail.shares ? `, ${fmtInt(detail.shares)}` : ""})</span></li>`).join("")}</ul></details>` : ""}`,
      { count: others.length + 1 })}`;

  dataTable(el.querySelector("#holdings-table"), {
    columns: [
      { label: t("colTicker"), html: (x) => stockLink(x.tk), sort: (x) => x.tk, csv: (x) => x.tk },
      { label: t("colCompany"), cls: "muted", html: (x) => esc(tickerName(x.tk)), csv: (x) => tickerName(x.tk) },
      { label: t("colPct"), cls: "r num", html: (x) => fmtPct(x.cur.pct), sort: (x) => x.cur.pct },
      { label: t("colShares"), cls: "r num", html: (x) => fmtInt(x.cur.shares), sort: (x) => x.cur.shares },
      { label: t("colSince"), cls: "num", html: (x) => esc(fmtDate(heldSince(x.ivs))), sort: (x) => heldSince(x.ivs) },
    ],
    rows: holdings, sortBy: 2, limit: 40, csvName: `idx-5pct-holder-${h.id}.csv`,
  });
  holdingsGantt(el.querySelector("#gantt"), { rows: ganttRows, start: ganttRows.length ? ganttRows[0].first : m.dates[0], end: m.latest });
  activityCalendar(el.querySelector("#calendar"), { days: m.dates, counts });

  if (coRows.length) {
    dataTable(el.querySelector("#co-table"), {
      columns: [
        { label: t("colHolder"), html: (r) => `${whaleLink(r.hid, r.info[0])} ${kindTag(r.info[1])}`, sort: (r) => r.info[0], csv: (r) => r.info[0] },
        { label: t("sharedNow"), html: (r) => r.list.map((x) => stockLink(x.tk)).join(" "), sort: (r) => r.list.length, csv: (r) => r.list.map((x) => x.tk).join(" ") },
        { label: t("sharedEver"), cls: "r num", html: (r) => fmtInt(r.info[2]), sort: (r) => r.info[2] },
      ],
      rows: coRows, sortBy: 1, limit: 15,
    });
  }

  // Notes about matching shares, filled in below once the request returns.
  let matched = new Map();
  const changeKey = (e) => `${e.date}|${e.ticker}`;
  const note = (e) => (isTrade(e.kind) ? matchNote(matched.get(changeKey(e))) : "");
  const redrawEvents = dataTable(el.querySelector("#events-table"), {
    columns: [
      { label: t("colDate"), cls: "num", html: (e) => esc(fmtDate(e.date)), sort: (e) => e.date, csv: (e) => e.date },
      { label: t("colTicker"), html: (e) => `${stockLink(e.ticker)}${matchLine(note(e))}`, sort: (e) => e.ticker, csv: (e) => e.ticker },
      { label: t("colKind"), html: (e) => evTag(e.kind), sort: (e) => e.kind, csv: (e) => csvKind(e.kind) },
      { label: t("colChange"), cls: "r num", html: (e) => `<span class="${signClass(isTrade(e.kind) ? e.delta : 0)}">${e.kind === "shuffle" ? `⇄ ${esc(fmtInt(e.moved))}` : esc(fmtSigned(e.delta))}</span>`, sort: (e) => e.delta, csv: (e) => e.delta },
      { label: t("colPctMove"), cls: "r num", html: (e) => `${esc(fmtPct(e.pct_before))} → ${e.kind === "exit" && e.pct_after === null ? `<span class="muted">${esc(t("leftList"))}</span>` : esc(fmtPct(e.pct_after))}`, csv: (e) => `${e.pct_before ?? ""} -> ${e.pct_after ?? ""}` },
      { label: t("colPts"), cls: "r num", html: (e) => `<span class="${signClass(eventPts(e))}">${esc(fmtPts(eventPts(e)))}</span>`, sort: (e) => eventPts(e), csv: (e) => eventPts(e) },
    ],
    rows: data.events, sortBy: 0, limit: 25, csvName: `idx-5pct-holder-${h.id}-history.csv`,
    csvExtra: [{ label: t("colNote"), csv: note }],
  });
  // The other holders' changes come from their own request, so the page doesn't
  // wait for it and still works if it fails.
  if (data.events.length) {
    rpc("api_whale_peers", { hid: id }).then((peers) => {
      matched = new Map([...matchesByEvent(peers)].filter(([e]) => Number(e.holder_id) === id).map(([e, m]) => [changeKey(e), m]));
      if (!matched.size || !ctx.isCurrent()) return;
      el.querySelector("#events-help").hidden = false;
      redrawEvents();
    }).catch(() => {});
  }

  dataTable(el.querySelector("#names-table"), {
    columns: [
      { label: t("colName"), html: (n) => esc(n[0]), sort: (n) => n[0] },
      { label: t("colFirst"), cls: "num", html: (n) => esc(fmtDate(n[1])), sort: (n) => n[1] },
      { label: t("colLast"), cls: "num", html: (n) => esc(fmtDate(n[2])), sort: (n) => n[2] },
      { label: t("colDays"), cls: "r num", html: (n) => fmtInt(n[3]), sort: (n) => n[3] },
    ],
    rows: data.names, sortBy: 3, limit: 8,
  });
}
