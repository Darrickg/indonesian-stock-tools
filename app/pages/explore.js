// Explore: preset screens over the last N report days.
import { t } from "../i18n.js";
import { rpc } from "../api.js";
import { esc, fmtDate, fmtInt, fmtPct, fmtPts, fmtSigned, signClass, stockLink, whaleLink, kindTag, tickerName } from "../format.js";
import { section, dataTable } from "../ui.js";
import { concentrationMeter } from "../charts/bars.js";

const GROUPS = [
  ["g_stakes", ["accumulating", "distributing", "clusters", "streaks"]],
  ["g_list", ["new", "exits"]],
  ["g_stocks", ["squeeze", "custody", "scores"]],
];
const PRESETS = GROUPS.flatMap(([, list]) => list);
const PERIODS = [5, 30, 90, 250];
const KINDS = ["person", "company", "fund", "government", "nominee"];

const pts = (r) => Number(r.pct_end) - Number(r.pct_start);
// 0 in the data means "not in the report", and the report starts at 5%.
const share = (p) => (Number(p) > 0 ? fmtPct(p) : t("under5"));
const tickerCol = () => ({ label: t("colTicker"), m: "lead", html: (r) => stockLink(r.ticker), sort: (r) => r.ticker, csv: (r) => r.ticker });
const companyCol = () => ({ label: t("colTicker"), m: "lead", html: (r) => `${stockLink(r.ticker)} <span class="muted">${esc(tickerName(r.ticker))}</span>`, sort: (r) => r.ticker, csv: (r) => r.ticker });
const holderCol = () => ({ label: t("colHolder"), m: "name", html: (r) => `${whaleLink(r.holder_id, r.holder_name)} ${kindTag(r.holder_kind)}`, sort: (r) => r.holder_name, csv: (r) => r.holder_name });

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

  const href = (p) => `#/explore/${p}?n=${n}${kind ? `&k=${kind}` : ""}`;
  el.innerHTML = `
    <div class="page-head"><h1>${esc(t("exploreTitle"))}</h1></div>
    <p class="day-sum explore-sum" id="sum" aria-live="polite"></p>
    <div class="explore-layout">
      <nav class="explore-nav" aria-label="${esc(t("pickList"))}">${GROUPS.map(([g, list]) => `<h2>${esc(t(g))}</h2>
        <ul>${list.map((p) => `<li><a href="${href(p)}"${p === preset ? ' aria-current="page"' : ""}>${esc(t(`p_${p}`))}</a></li>`).join("")}</ul>`).join("")}</nav>
      <div>
        <div class="filters">
          <label class="explore-pick">${esc(t("pickList"))} <select id="preset">${GROUPS.map(([g, list]) => `<optgroup label="${esc(t(g))}">${list.map((p) => `<option value="${p}" ${p === preset ? "selected" : ""}>${esc(t(`p_${p}`))}</option>`).join("")}</optgroup>`).join("")}</select></label>
          <label>${esc(t("period"))} <select id="period">${PERIODS.map((p) => `<option value="${p}" ${p === n ? "selected" : ""}>${esc(t("reports", p))}</option>`).join("")}</select></label>
          ${["squeeze", "scores", "clusters"].includes(preset) ? "" : `<label>${esc(t("holderKind"))} <select id="kind"><option value="">${esc(t("allKinds"))}</option>${KINDS.map((k) => `<option value="${k}" ${k === kind ? "selected" : ""}>${esc(t(`kind_${k}`))}</option>`).join("")}</select></label>`}
        </div>
        ${section(t(`p_${preset}`), '<div id="results"></div>', { help: t(`h_${preset}`) })}
      </div>
    </div>`;
  el.querySelector("#preset").addEventListener("change", (ev) => go(ev.target.value));
  el.querySelector("#period").addEventListener("change", (ev) => go(preset, { n: ev.target.value }));
  const kindSel = el.querySelector("#kind");
  if (kindSel) kindSel.addEventListener("change", (ev) => go(preset, { k: ev.target.value || null }));

  const bold = (x) => `<b>${fmtInt(x)}</b>`;
  const per = t("inReports", n);
  const say = (...parts) => { el.querySelector("#sum").innerHTML = [...parts, kindSel && kind && esc(t("onlyKind", t(`kind_${kind}`)))].filter(Boolean).join(" "); };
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
      say(t("s_clusters", rows.filter((x) => x.buyers.length >= 3).length, rows.filter((x) => x.sellers.length >= 3).length, per, bold));
      dataTable(out, {
        columns: [
          companyCol(),
          { label: t("colBuyers"), cls: "r num pos", m: "sub", html: (x) => fmtInt(x.buyers.length), sort: (x) => x.buyers.length },
          { label: t("colSellers"), cls: "r num neg", m: "sub", html: (x) => fmtInt(x.sellers.length), sort: (x) => x.sellers.length },
          { label: t("colNet"), cls: "r num", m: "main", html: (x) => `<span class="${signClass(x.net)}">${esc(fmtPts(x.net))}</span>`, sort: (x) => x.net },
          { label: t("colNames"), m: "name", html: (x) => names(x.buyers.length >= x.sellers.length ? x.buyers : x.sellers), csv: (x) => [...x.buyers, ...x.sellers].map((r) => r.holder_name).join("; ") },
        ],
        rows, sortBy: 1, csvName: csv,
      });
      return;
    }
    const up = preset === "accumulating";
    const rows = byKind(moves.rows).filter((r) => (up ? pts(r) > 0 : pts(r) < 0));
    const top = [...rows].sort((a, b) => Math.abs(pts(b)) - Math.abs(pts(a)))[0];
    say(t(`s_${preset}`, rows.length, per, bold),
      top && t("s_biggest", whaleLink(top.holder_id, top.holder_name), stockLink(top.ticker), share(top.pct_start), share(top.pct_end)));
    dataTable(out, {
      columns: [tickerCol(), holderCol(),
        { label: t("colFromTo"), cls: "r num", m: "sub", html: (r) => `${esc(share(r.pct_start))} → ${esc(share(r.pct_end))}`, csv: (r) => `${r.pct_start} -> ${r.pct_end}` },
        { label: t("colChanged"), cls: "r num", m: "main", html: (r) => `<span class="${signClass(pts(r))}">${esc(fmtPts(pts(r)))}</span>`, sort: (r) => Math.abs(pts(r)), csv: (r) => pts(r) },
        { label: t("colBuySell"), cls: "num", m: "sub", html: (r) => esc(t("daysBuySell", r.buy_days, r.sell_days)), sort: (r) => (up ? r.buy_days : r.sell_days), csv: (r) => `${r.buy_days}/${r.sell_days}` },
        { label: t("colLastMove"), cls: "num", m: "sub", html: (r) => esc(fmtDate(r.last_move)), sort: (r) => r.last_move },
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
    if (preset === "streaks") {
      const top = [...rows].sort((a, b) => (b.detail.length || 0) - (a.detail.length || 0))[0];
      const buys = rows.filter((f) => f.rule === "buy_streak").length;
      say(t("s_streaks", buys, rows.length - buys, per, bold),
        top && t("s_longest", whaleLink(top.holder_id, top.holder_name), stockLink(top.ticker), fmtInt(top.detail.length)));
    } else {
      say(t(`s_${preset}`, rows.length, per, bold));
    }
    const date = { label: t("colDate"), cls: "num", m: "sub", html: (f) => `<a href="#/day/${esc(f.date)}">${esc(fmtDate(f.date))}</a>`, sort: (f) => f.date, csv: (f) => f.date };
    dataTable(out, preset === "streaks" ? {
      columns: [tickerCol(), holderCol(),
        { label: t("colStreak"), cls: "r num", m: "main", html: (f) => `<span class="${f.rule === "buy_streak" ? "pos" : "neg"}">${f.rule === "buy_streak" ? "▲" : "▼"} ${esc(t("inRow", fmtInt(f.detail.length)))}</span>`, sort: (f) => f.detail.length || 0, csv: (f) => `${f.rule} ${f.detail.length}` },
        { label: t("colChange"), cls: "r num", m: "sub", html: (f) => esc(fmtSigned(f.detail.total_delta)), sort: (f) => Number(f.detail.total_delta) || 0 },
        { label: t("colRunSince"), cls: "num", m: "sub", html: (f) => esc(fmtDate(f.detail.since)), sort: (f) => f.detail.since },
        { ...date, label: t("colReached") },
      ],
      rows, sortBy: 2, csvName: csv,
    } : {
      columns: [tickerCol(), holderCol(),
        { label: t(preset === "new" ? "colPctNow" : "colPctLast"), cls: "r num", m: "main", html: (f) => fmtPct(f.detail.pct ?? f.detail.pct_before), sort: (f) => Number(f.detail.pct ?? f.detail.pct_before ?? 0) },
        ...(preset === "exits" ? [{ label: t("colHow"), m: "sub", html: (f) => esc(t(f.detail.explicit ? "soldOut" : "offList")), sort: (f) => (f.detail.explicit ? 1 : 0), csv: (f) => t(f.detail.explicit ? "soldOut" : "offList") }] : []),
        date,
      ],
      rows, sortBy: preset === "exits" ? 4 : 3, csvName: csv,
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
      const held = rows.filter((r) => r.now >= 80);
      say(t("s_squeeze", held.length, bold));
      dataTable(out, {
        columns: [
          companyCol(),
          { label: t("colWhalePct"), cls: "meter-cell", m: "name", html: (r) => `<span class="num">${fmtPct(r.now, 1)}</span>${concentrationMeter(r.now)}`, sort: (r) => r.now, csv: (r) => r.now },
          { label: `${t("colThen")} (${fmtDate(data.since)})`, cls: "r num", m: "sub", html: (r) => fmtPct(r.then, 1), sort: (r) => r.then, csv: (r) => r.then },
          { label: t("colChanged"), cls: "r num", m: "sub", html: (r) => (r.then === null ? "–" : `<span class="${signClass(r.now - r.then)}">${esc(fmtPts(r.now - r.then))}</span>`), sort: (r) => (r.then === null ? null : r.now - r.then), csv: (r) => (r.then === null ? "" : r.now - r.then) },
          { label: t("colWhales"), cls: "r num", m: "sub", html: (r) => fmtInt(r.holders), sort: (r) => r.holders },
        ],
        rows: held, sortBy: 1, csvName: csv,
      });
    } else {
      const scored = rows.filter((r) => r.score !== null);
      say(t("s_scores", scored.length, per, bold));
      dataTable(out, {
        columns: [
          companyCol(),
          { label: t("colScore"), cls: "score-cell", m: "name", html: (r) => `<span class="score"><span class="score-fill" style="width:${r.score}%"></span></span><span class="num">${fmtInt(r.score)}</span>`, sort: (r) => r.score, csv: (r) => r.score },
          { label: t("colNet"), cls: "r num", m: "main", html: (r) => `<span class="${signClass(r.net)}">${esc(fmtPts(r.net))}</span>`, sort: (r) => r.net, csv: (r) => r.net },
          { label: t("colBuyers"), cls: "r num pos", m: "sub", html: (r) => fmtInt(r.buyers), sort: (r) => r.buyers },
          { label: t("colSellers"), cls: "r num neg", m: "sub", html: (r) => fmtInt(r.sellers), sort: (r) => r.sellers },
          { label: t("colWhalePct"), cls: "r num", m: "sub", html: (r) => fmtPct(r.now, 1), sort: (r) => r.now },
        ],
        rows: scored, sortBy: 1, csvName: csv,
      });
    }
    return;
  }

  // custody
  const moves = await rpc("api_custody", { n });
  if (!ctx.isCurrent()) return;
  const intoBank = params.get("bank") === "1";
  // The API lists each account's balance before and after; show what left and
  // what arrived, so an account that only went down never counts as a destination.
  const moved = (list, other) => list.map(([name, shares, type]) => [name, shares - ((other.find((a) => a[0] === name) || [])[1] || 0), type]).filter((a) => a[1] > 0);
  const rows = byKind(moves).map((r) => ({ ...r, from: moved(r.from, r.to), to: moved(r.to, r.from) })).filter((r) => !intoBank || r.to.some((a) => a[2] === "bank" || a[2] === "pledge"));
  say(t("s_custody", rows.length, per, bold), intoBank && esc(t("onlyBank")));
  const accts = (list) => (!list.length ? `<span class="muted small">${esc(t("custodyInternal"))}</span>` : "") + list.map(([name, shares, type]) => `<span class="cust cust-${esc(type)}">${esc(t("custodianTypes")[type] || type)}</span> ${esc(name)} <span class="num muted">${fmtInt(shares)}</span>`).join("<br>");
  out.innerHTML = `<label class="check"><input type="checkbox" id="into-bank" ${intoBank ? "checked" : ""}> ${esc(t("intoBank"))}</label><div id="custody-table"></div>`;
  out.querySelector("#into-bank").addEventListener("change", (ev) => go(preset, { bank: ev.target.checked ? "1" : null }));
  dataTable(out.querySelector("#custody-table"), {
    columns: [
      tickerCol(), holderCol(),
      { label: t("colMoved"), cls: "r num", m: "main", html: (r) => `${fmtInt(r.moved)}${r.outstanding ? ` <span class="muted">(${fmtPct((r.moved / r.outstanding) * 100)})</span>` : ""}`, sort: (r) => (r.outstanding ? r.moved / r.outstanding : 0), csv: (r) => r.moved },
      { label: t("colFrom"), m: "sub", html: (r) => accts(r.from), csv: (r) => r.from.map((a) => a[0]).join("; ") },
      { label: t("colTo"), m: "sub", html: (r) => accts(r.to), csv: (r) => r.to.map((a) => a[0]).join("; ") },
      { label: t("colDate"), cls: "num", m: "sub", html: (r) => esc(fmtDate(r.date)), sort: (r) => r.date, csv: (r) => r.date },
    ],
    rows, sortBy: 5, csvName: csv,
  });
}
