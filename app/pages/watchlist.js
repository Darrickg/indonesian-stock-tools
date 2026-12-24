// Watchlist: starred stocks and whales (this browser only) and their recent activity.
import { t } from "../i18n.js";
import { rpc } from "../api.js";
import { esc, fmtDate, fmtInt, fmtPct, fmtShare, fmtPts, fmtSigned, signClass, stockLink, whaleLink, csvKind, evTag, kindTag, tickerName, eventPts, isTrade } from "../format.js";
import { section, dataTable, starButton } from "../ui.js";
import { watchlist } from "../store.js";

const N = 30;

export async function render(el, args, params, ctx) {
  const w = watchlist();
  const head = `<div class="page-head"><h1>${esc(t("watchTitle"))}</h1></div>`;
  if (!w.stocks.length && !w.whales.length) {
    el.innerHTML = `${head}<p class="day-sum">${esc(t("watchEmpty"))}</p>
      <p class="help">${esc(t("watchHow"))}</p>
      <p class="watch-start"><a class="btn" href="#/">${esc(t("watchGoToday"))}</a> <a class="btn" href="#/explore">${esc(t("watchGoExplore"))}</a></p>`;
    return;
  }
  const events = await rpc("api_watch", { tickers: w.stocks, holder_ids: w.whales.map((x) => x.id), n: N });
  if (!ctx.isCurrent()) return;
  const trades = events.filter((e) => isTrade(e.kind));
  // A holder missing from the report has an unknown share left, so no exact change.
  const gone = (e) => e.kind === "exit" && (e.pct_after === null || e.pct_after === undefined);
  // A change too small to show in points is shown in shares.
  const change = (e) => {
    if (gone(e)) return `<span class="neg">${esc(t("offList"))}</span>`;
    const p = eventPts(e);
    const small = isTrade(e.kind) && e.delta && (p === null || Math.abs(p) < 0.005);
    return `<span class="${signClass(small ? e.delta : p)}">${esc(small ? `${fmtSigned(e.delta)} ${t("sharesUnit")}` : fmtPts(p))}</span>`;
  };
  // The biggest trade on the newest day with one, and how many others that day had.
  const newest = (match) => {
    const mine = trades.filter(match);
    const day = mine.reduce((d, e) => (e.date > d ? e.date : d), "");
    const list = mine.filter((e) => e.date === day).sort((a, b) => Math.abs(eventPts(b) ?? 0) - Math.abs(eventPts(a) ?? 0));
    return list.length ? { e: list[0], more: list.length - 1 } : null;
  };
  const latest = (x, who) => (x
    ? `${esc(fmtDate(x.e.date))}: ${who(x.e)} ${gone(x.e) ? "" : evTag(x.e.kind)} <span class="num">${change(x.e)}</span>${x.more ? ` ${esc(t("watchMore", x.more))}` : ""}`
    : esc(t("watchQuiet")));
  const shareAfter = (e) => (gone(e) ? t("under5") : fmtPct(e.pct_after));
  const shareBefore = (e) => (e.kind === "new" ? fmtShare(e.pct_before) : fmtPct(e.pct_before));
  const stocks = w.stocks.map((tk) => ({ id: tk, star: starButton("stock", tk), name: `${stockLink(tk)} <span class="muted">${esc(tickerName(tk))}</span>`,
    last: newest((e) => e.ticker === tk), who: (e) => whaleLink(e.holder_id, e.holder_name) }));
  const whales = w.whales.map((x) => ({ id: String(x.id), star: starButton("whale", x.id, x.name), name: whaleLink(x.id, x.name),
    last: newest((e) => String(e.holder_id) === String(x.id)), who: (e) => stockLink(e.ticker) }));
  const list = (items) => `<ul class="watch-list">${items.map((x) => `<li>${x.star}<div><div>${x.name}</div><div class="watch-last">${latest(x.last, x.who)}</div></div></li>`).join("")}</ul>`;
  // Counts what is starred now, since a star can be taken off on this page.
  const sum = () => {
    const now = watchlist();
    const on = [...stocks.filter((x) => now.stocks.includes(x.id)), ...whales.filter((x) => now.whales.some((y) => String(y.id) === x.id))];
    return on.length ? t("watchSum", on.filter((x) => x.last).length, on.length, (n) => `<b>${fmtInt(n)}</b>`) : esc(t("watchEmpty"));
  };
  const lists = [[t("tickers"), stocks], [t("watchWhales"), whales]].filter(([, items]) => items.length)
    .map(([title, items]) => section(title, list(items), { count: items.length })).join("");

  el.innerHTML = `${head}
    <p class="day-sum" id="watch-sum">${sum()}</p>
    <div id="watch-lists" class="${stocks.length && whales.length ? "grid-2" : ""}">${lists}</div>
    <p class="help">${esc(t("watchHelp"))}</p>
    ${section(t("watchActivity"), '<div id="watch-table"></div>', { count: events.length })}`;
  // After main.js has toggled the star.
  el.querySelector("#watch-lists").addEventListener("click", (ev) => {
    if (ev.target.closest("[data-star]")) setTimeout(() => { const p = el.querySelector("#watch-sum"); if (p) p.innerHTML = sum(); });
  });
  dataTable(el.querySelector("#watch-table"), {
    columns: [
      { label: t("colDate"), cls: "num", m: "sub", html: (e) => `<a href="#/day/${esc(e.date)}">${esc(fmtDate(e.date))}</a>`, sort: (e) => e.date, csv: (e) => e.date },
      { label: t("colTicker"), m: "lead", html: (e) => stockLink(e.ticker), sort: (e) => e.ticker, csv: (e) => e.ticker },
      { label: t("colHolder"), m: "name", html: (e) => `${whaleLink(e.holder_id, e.holder_name)} ${kindTag(e.holder_kind)}`, sort: (e) => e.holder_name, csv: (e) => e.holder_name },
      { label: t("colType"), m: "sub", html: (e) => evTag(e.kind), sort: (e) => e.kind, csv: (e) => csvKind(e.kind) },
      { label: t("colFromTo"), cls: "r num", m: "sub", html: (e) => `${esc(shareBefore(e))} → ${esc(shareAfter(e))}`, csv: (e) => `${e.pct_before ?? ""} -> ${e.pct_after ?? ""}` },
      { label: t("colChanged"), cls: "r num", m: "main", html: change, sort: (e) => eventPts(e), csv: (e) => (gone(e) ? "" : eventPts(e)) },
    ],
    rows: events, sortBy: 0, limit: 50, csvName: "idx-5pct-watchlist.csv",
    csvExtra: [{ label: t("colChange"), csv: (e) => e.delta ?? "" }],
  });
}
