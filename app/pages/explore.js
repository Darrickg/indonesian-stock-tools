// Explore: preset screens over the last N report days.
import { t } from "../i18n.js";
import { rpc } from "../api.js";
import { esc, fmtDate, fmtInt, fmtPct, fmtPts, signClass, stockLink, whaleLink, kindTag, tickerName } from "../format.js";
import { section, chips, dataTable, emptyBox, flagText } from "../ui.js";
import { concentrationMeter } from "../charts/bars.js";

const PRESETS = ["accumulating", "distributing", "clusters", "streaks", "new", "exits", "squeeze", "custody", "scores"];
const PERIODS = [5, 30, 90, 250];
const KINDS = ["person", "company", "fund", "government", "nominee"];

const pts = (r) => Number(r.pct_end) - Number(r.pct_start);
const holderCols = () => [
  { label: t("colTicker"), html: (r) => stockLink(r.ticker), sort: (r) => r.ticker, csv: (r) => r.ticker },
  { label: t("colHolder"), html: (r) => `${whaleLink(r.holder_id, r.holder_name)} ${kindTag(r.holder_kind)}`, sort: (r) => r.holder_name, csv: (r) => r.holder_name },
];

export async function render(el, args, params, ctx) {
  const preset = PRESETS.includes(args[0]) ? args[0] : "accumulating";
  const n = PERIODS.includes(Number(params.get("n"))) ? Number(params.get("n")) : 30;
  const kind = KINDS.includes(params.get("k")) ? params.get("k") : "";
  const go = (p, updates = {}) => {
    const q = new URLSearchParams(params);
    for (const [k, v] of Object.entries(updates)) {
      if (v === null || v === "") q.delete(k);
      else q.set(k, v);
    }
    q.set("keep", "1");
    location.hash = `#/explore/${p}?${q}`;
  };

  el.innerHTML = `
    <div class="page-head"><h1>${esc(t("exploreTitle"))}</h1></div>
    <nav class="preset-tabs" aria-label="${esc(t("exploreTitle"))}">${PRESETS.map((p) => `<a href="#/explore/${p}?n=${n}${kind ? `&k=${kind}` : ""}" class="${p === preset ? "active" : ""}">${esc(t(`p_${p}`))}</a>`).join("")}</nav>
    <div class="filters">
      <label>${esc(t("period"))} <select id="period">${PERIODS.map((p) => `<option value="${p}" ${p === n ? "selected" : ""}>${esc(t("reports", p))}</option>`).join("")}</select></label>
      ${["squeeze", "scores", "clusters"].includes(preset) ? "" : `<label>${esc(t("holderKind"))} <select id="kind"><option value="">${esc(t("allKinds"))}</option>${KINDS.map((k) => `<option value="${k}" ${k === kind ? "selected" : ""}>${esc(t(`kind_${k}`))}</option>`).join("")}</select></label>`}
    </div>
    ${section(t(`p_${preset}`), '<div id="results"></div>', { help: t(`h_${preset}`) })}`;
  el.querySelector("#period").addEventListener("change", (ev) => go(preset, { n: ev.target.value }));
  const kindSel = el.querySelector("#kind");
  if (kindSel) kindSel.addEventListener("change", (ev) => go(preset, { k: ev.target.value || null }));

  const out = el.querySelector("#results");
  const byKind = (rows) => rows.filter((r) => !kind || r.holder_kind === kind);
  const csv = `idx-5pct-${preset}-${n}.csv`;

  if (preset === "accumulating" || preset === "distributing" || preset === "clusters") {
    const moves = await rpc("api_moves", { n });
    if (!ctx.isCurrent()) return;
    if (preset === "clusters") {
      const byTicker = new Map();
      for (const r of moves.rows) {
        if (!byTicker.has(r.ticker)) byTicker.set(r.ticker, { ticker: r.ticker, buyers: [], sellers: [], net: 0 });
        const x = byTicker.get(r.ticker);
        const p = pts(r);
        if (p > 0) x.buyers.push(r);
        if (p < 0) x.sellers.push(r);
        x.net += p;
      }
      const rows = [...byTicker.values()].filter((x) => x.buyers.length >= 3 || x.sellers.length >= 3);
      const names = (list) => list.slice(0, 5).map((r) => whaleLink(r.holder_id, r.holder_name)).join(", ") + (list.length > 5 ? ` +${list.length - 5}` : "");
      dataTable(out, {
        columns: [
          { label: t("colTicker"), html: (x) => `${stockLink(x.ticker)} <span class="muted">${esc(tickerName(x.ticker))}</span>`, sort: (x) => x.ticker, csv: (x) => x.ticker },
          { label: t("colBuyers"), cls: "r num pos", html: (x) => fmtInt(x.buyers.length), sort: (x) => x.buyers.length },
          { label: t("colSellers"), cls: "r num neg", html: (x) => fmtInt(x.sellers.length), sort: (x) => x.sellers.length },
          { label: t("colNet"), cls: "r num", html: (x) => `<span class="${signClass(x.net)}">${esc(fmtPts(x.net))}</span>`, sort: (x) => x.net },
          { label: t("holders"), html: (x) => names(x.buyers.length >= x.sellers.length ? x.buyers : x.sellers), csv: (x) => [...x.buyers, ...x.sellers].map((r) => r.holder_name).join("; ") },
        ],
        rows, sortBy: 1, csvName: csv,
      });
      return;
    }
    const up = preset === "accumulating";
    const rows = byKind(moves.rows).filter((r) => (up ? pts(r) > 0 : pts(r) < 0));
    dataTable(out, {
      columns: [...holderCols(),
        { label: t("colPctMove"), cls: "r num", html: (r) => `${fmtPct(r.pct_start)} → ${fmtPct(r.pct_end)}`, csv: (r) => `${r.pct_start} -> ${r.pct_end}` },
        { label: t("colPts"), cls: "r num", html: (r) => `<span class="${signClass(pts(r))}">${esc(fmtPts(pts(r)))}</span>`, sort: (r) => Math.abs(pts(r)), csv: (r) => pts(r) },
        { label: t("colBuySell"), cls: "r num", html: (r) => `${r.buy_days} / ${r.sell_days}`, sort: (r) => (up ? r.buy_days : r.sell_days), csv: (r) => `${r.buy_days}/${r.sell_days}` },
        { label: t("colLastMove"), cls: "num", html: (r) => esc(fmtDate(r.last_move)), sort: (r) => r.last_move },
      ],
      rows, sortBy: 3, csvName: csv,
    });
    return;
  }

  if (preset === "streaks" || preset === "new" || preset === "exits") {
    const flags = await rpc("api_flags", { n });
    if (!ctx.isCurrent()) return;
    const rules = preset === "streaks" ? ["buy_streak", "sell_streak"] : preset === "new" ? ["new_whale"] : ["exit"];
    let rows = byKind(flags.filter((f) => rules.includes(f.rule)));
    if (preset === "streaks") {
      // Longest streak per (ticker, holder, direction).
      const best = new Map();
      for (const f of rows) {
        const key = `${f.ticker}|${f.holder_id}|${f.rule}`;
        if (!best.has(key) || (f.detail.length || 0) > (best.get(key).detail.length || 0)) best.set(key, f);
      }
      rows = [...best.values()];
    }
    dataTable(out, {
      columns: [
        { label: t("colDate"), cls: "num", html: (f) => `<a href="#/day/${esc(f.date)}">${esc(fmtDate(f.date))}</a>`, sort: (f) => f.date, csv: (f) => f.date },
        { label: t("colTicker"), html: (f) => stockLink(f.ticker), sort: (f) => f.ticker, csv: (f) => f.ticker },
        { label: t("colHolder"), html: (f) => `${whaleLink(f.holder_id, f.holder_name)} ${kindTag(f.holder_kind)}`, sort: (f) => f.holder_name, csv: (f) => f.holder_name },
        preset === "streaks"
          ? { label: t("colStreak"), cls: "r num", html: (f) => `<span class="${f.rule === "buy_streak" ? "pos" : "neg"}">${f.rule === "buy_streak" ? "▲" : "▼"} ${fmtInt(f.detail.length)}</span>`, sort: (f) => f.detail.length || 0, csv: (f) => `${f.rule} ${f.detail.length}` }
          : { label: t("colPct"), cls: "r num", html: (f) => fmtPct(f.detail.pct ?? f.detail.pct_before), sort: (f) => Number(f.detail.pct ?? f.detail.pct_before ?? 0) },
        { label: t("flagsTitle"), html: (f) => esc(flagText(f)), csv: (f) => flagText(f) },
      ],
      rows, sortBy: preset === "streaks" ? 3 : 0, csvName: csv,
    });
    return;
  }

  if (preset === "squeeze" || preset === "scores") {
    const data = await rpc("api_tickers", { n });
    if (!ctx.isCurrent()) return;
    const rows = data.rows.map(([ticker, now, holders, then, net, buyers, sellers, score]) => ({
      ticker, now: Number(now), holders, then: then === null ? null : Number(then), net: net === null ? null : Number(net), buyers, sellers, score,
    }));
    if (preset === "squeeze") {
      dataTable(out, {
        columns: [
          { label: t("colTicker"), html: (r) => `${stockLink(r.ticker)} <span class="muted">${esc(tickerName(r.ticker))}</span>`, sort: (r) => r.ticker, csv: (r) => r.ticker },
          { label: t("colWhalePct"), cls: "meter-cell", html: (r) => `<span class="num">${fmtPct(r.now, 1)}</span>${concentrationMeter(r.now)}`, sort: (r) => r.now, csv: (r) => r.now },
          { label: `${t("colThen")} (${fmtDate(data.since)})`, cls: "r num", html: (r) => fmtPct(r.then, 1), sort: (r) => r.then, csv: (r) => r.then },
          { label: t("colPts"), cls: "r num", html: (r) => (r.then === null ? "–" : `<span class="${signClass(r.now - r.then)}">${esc(fmtPts(r.now - r.then))}</span>`), sort: (r) => (r.then === null ? null : r.now - r.then), csv: (r) => (r.then === null ? "" : r.now - r.then) },
          { label: t("holders"), cls: "r num", html: (r) => fmtInt(r.holders), sort: (r) => r.holders },
        ],
        rows: rows.filter((r) => r.now >= 80), sortBy: 1, csvName: csv,
      });
    } else {
      dataTable(out, {
        columns: [
          { label: t("colTicker"), html: (r) => `${stockLink(r.ticker)} <span class="muted">${esc(tickerName(r.ticker))}</span>`, sort: (r) => r.ticker, csv: (r) => r.ticker },
          { label: t("colScore"), cls: "score-cell", html: (r) => `<span class="score"><span class="score-fill" style="width:${r.score}%"></span></span><span class="num">${fmtInt(r.score)}</span>`, sort: (r) => r.score, csv: (r) => r.score },
          { label: t("colNet"), cls: "r num", html: (r) => `<span class="${signClass(r.net)}">${esc(fmtPts(r.net))}</span>`, sort: (r) => r.net, csv: (r) => r.net },
          { label: t("colBuyers"), cls: "r num pos", html: (r) => fmtInt(r.buyers), sort: (r) => r.buyers },
          { label: t("colSellers"), cls: "r num neg", html: (r) => fmtInt(r.sellers), sort: (r) => r.sellers },
          { label: t("colWhalePct"), cls: "r num", html: (r) => fmtPct(r.now, 1), sort: (r) => r.now },
        ],
        rows: rows.filter((r) => r.score !== null), sortBy: 1, csvName: csv,
      });
    }
    return;
  }

  // custody
  const moves = await rpc("api_custody", { n });
  if (!ctx.isCurrent()) return;
  const intoBank = params.get("bank") === "1";
  const rows = byKind(moves).filter((r) => !intoBank || r.to.some((a) => a[2] === "bank" || a[2] === "pledge"));
  const accts = (list) => (!list.length ? `<span class="muted small">${esc(t("custodyInternal"))}</span>` : "") + list.map(([name, shares, type]) => `<span class="cust cust-${esc(type)}">${esc(t("custodianTypes")[type] || type)}</span> ${esc(name)} <span class="num muted">${fmtInt(shares)}</span>`).join("<br>");
  out.innerHTML = `<label class="check"><input type="checkbox" id="into-bank" ${intoBank ? "checked" : ""}> ${esc(t("intoBank"))}</label><div id="custody-table"></div>`;
  out.querySelector("#into-bank").addEventListener("change", (ev) => go(preset, { bank: ev.target.checked ? "1" : null }));
  dataTable(out.querySelector("#custody-table"), {
    columns: [
      { label: t("colDate"), cls: "num", html: (r) => esc(fmtDate(r.date)), sort: (r) => r.date, csv: (r) => r.date },
      ...holderCols(),
      { label: t("colMoved"), cls: "r num", html: (r) => `${fmtInt(r.moved)}${r.outstanding ? `<br><span class="muted">${fmtPct((r.moved / r.outstanding) * 100)}</span>` : ""}`, sort: (r) => (r.outstanding ? r.moved / r.outstanding : 0), csv: (r) => r.moved },
      { label: t("colFrom"), html: (r) => accts(r.from), csv: (r) => r.from.map((a) => a[0]).join("; ") },
      { label: t("colTo"), html: (r) => accts(r.to), csv: (r) => r.to.map((a) => a[0]).join("; ") },
    ],
    rows, sortBy: 0, csvName: csv,
  });
}
