// Watchlist: starred stocks and whales (this browser only) and their recent activity.
import { t } from "../i18n.js";
import { rpc } from "../api.js";
import { esc, fmtDate, fmtPct, fmtPts, signClass, stockLink, whaleLink, evTag, kindTag, tickerName, eventPts } from "../format.js";
import { section, dataTable, starButton, emptyBox } from "../ui.js";
import { watchlist } from "../store.js";

export async function render(el, args, params, ctx) {
  const w = watchlist();
  if (!w.stocks.length && !w.whales.length) {
    el.innerHTML = `<div class="page-head"><h1>${esc(t("watchTitle"))}</h1><p class="help">${esc(t("watchHelp"))}</p></div>${emptyBox(t("watchEmpty"))}`;
    return;
  }
  const events = await rpc("api_watch", { tickers: w.stocks, holder_ids: w.whales.map((x) => x.id), n: 30 });
  if (!ctx.isCurrent()) return;
  const last = new Map();
  for (const e of events) {
    if (!last.has(e.ticker)) last.set(e.ticker, e.date);
    if (!last.has(`h${e.holder_id}`)) last.set(`h${e.holder_id}`, e.date);
  }
  el.innerHTML = `<div class="page-head"><h1>${esc(t("watchTitle"))}</h1><p class="help">${esc(t("watchHelp"))}</p></div>
    <div class="grid-2">
      ${section(t("tickers"), w.stocks.length ? `<ul class="watch-list">${w.stocks.map((tk) => `<li>${starButton("stock", tk)} ${stockLink(tk)}
        <span class="muted">${esc(tickerName(tk))}</span>${last.has(tk) ? `<span class="badge recent">${esc(fmtDate(last.get(tk)))}</span>` : ""}</li>`).join("")}</ul>` : emptyBox(), { count: w.stocks.length })}
      ${section(t("holders"), w.whales.length ? `<ul class="watch-list">${w.whales.map((x) => `<li>${starButton("whale", x.id, x.name)} ${whaleLink(x.id, x.name)}
        ${last.has(`h${x.id}`) ? `<span class="badge recent">${esc(fmtDate(last.get(`h${x.id}`)))}</span>` : ""}</li>`).join("")}</ul>` : emptyBox(), { count: w.whales.length })}
    </div>
    ${section(t("watchActivity"), '<div id="watch-table"></div>', { count: events.length })}`;
  dataTable(el.querySelector("#watch-table"), {
    columns: [
      { label: t("colDate"), cls: "num", html: (e) => `<a href="#/day/${esc(e.date)}">${esc(fmtDate(e.date))}</a>`, sort: (e) => e.date, csv: (e) => e.date },
      { label: t("colTicker"), html: (e) => stockLink(e.ticker), sort: (e) => e.ticker, csv: (e) => e.ticker },
      { label: t("colHolder"), html: (e) => `${whaleLink(e.holder_id, e.holder_name)} ${kindTag(e.holder_kind)}`, sort: (e) => e.holder_name, csv: (e) => e.holder_name },
      { label: t("colKind"), html: (e) => evTag(e.kind), sort: (e) => e.kind, csv: (e) => e.kind },
      { label: t("colPctMove"), cls: "r num", html: (e) => `${esc(fmtPct(e.pct_before))} → ${esc(fmtPct(e.pct_after))}`, csv: (e) => `${e.pct_before ?? ""} -> ${e.pct_after ?? ""}` },
      { label: t("colPts"), cls: "r num", html: (e) => `<span class="${signClass(eventPts(e))}">${esc(fmtPts(eventPts(e)))}</span>`, sort: (e) => eventPts(e), csv: (e) => eventPts(e) },
    ],
    rows: events, sortBy: 0, limit: 50, csvName: "idx-5pct-watchlist.csv",
  });
}
