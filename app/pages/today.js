// Today: the latest (or a chosen) report day told as stories.
import { t } from "../i18n.js";
import { rpc, meta } from "../api.js";
import { esc, fmtDate, fmtAgo, fmtInt, fmtSigned, fmtPct, fmtPts, signClass, stockLink, whaleLink, kindTag, csvKind, evTag,
  ruleName, tickerName, eventPts, isTrade } from "../format.js";
import { section, chips, dataTable, flagList, starButton, emptyBox, matchNote, matchLine } from "../ui.js";
import { isOwnCompany, matchTransfers, matchesByEvent } from "../explain.js";
import { beforeAfter } from "../charts/bars.js";
import { activityTreemap } from "../charts/treemap.js";
import { watchlist } from "../store.js";

const SEV_WEIGHT = { high: 3, notable: 1, info: 0 };
const STORY_LIMIT = 12;

function composition(rows) {
  const m = new Map();
  for (const [side, ticker, id, name, kind, pct] of rows) {
    if (!m.has(ticker)) m.set(ticker, { before: [], after: [] });
    m.get(ticker)[side].push({ id, name, kind, pct: Number(pct) });
  }
  return m;
}

function headline(e, pts) {
  const who = e.holder_name;
  if (e.kind === "new") return t("st_new", who, e.ticker, fmtPct(e.pct_after));
  if (e.kind === "exit") return t("st_exit", who, e.ticker);
  // When the company's share count changed too, shares and percentage can go
  // opposite ways; then only the share count matches the wording.
  const agrees = pts !== null && Math.sign(pts) === Math.sign(e.delta);
  const amount = agrees && Math.abs(pts) >= 0.01 ? `${Math.abs(pts).toFixed(2)} ${t("ptsUnit")}` : `${fmtInt(Math.abs(e.delta))} ${t("sharesUnit")}`;
  return t(e.kind === "buy" ? "st_buy" : "st_sell", who, e.ticker, amount, fmtPct(e.pct_after));
}

// Group the day's trades into stock stories and whale stories, ranked.
export function buildStories(events, flags, comp) {
  const trades = events.filter((e) => isTrade(e.kind)).map((e) => ({ ...e, pts: eventPts(e) }));
  const byHolder = new Map();
  for (const e of trades) {
    if (!byHolder.has(e.holder_id)) byHolder.set(e.holder_id, []);
    byHolder.get(e.holder_id).push(e);
  }
  const whaleStories = [...byHolder.values()].filter((list) => new Set(list.map((e) => e.ticker)).size >= 3).map((list) => ({
    type: "whale", holder_id: list[0].holder_id, holder_name: list[0].holder_name, holder_kind: list[0].holder_kind,
    moves: list.sort((a, b) => Math.abs(b.pts || 0) - Math.abs(a.pts || 0)),
    score: list.reduce((s, e) => s + Math.abs(e.pts || 0.2), 0) + 2,
  }));
  const absorbed = new Set(whaleStories.map((w) => w.holder_id));

  const byTicker = new Map();
  for (const e of trades) {
    if (!byTicker.has(e.ticker)) byTicker.set(e.ticker, []);
    byTicker.get(e.ticker).push(e);
  }
  const flagsByTicker = new Map();
  for (const f of flags) {
    if (!f.ticker) continue;
    if (!flagsByTicker.has(f.ticker)) flagsByTicker.set(f.ticker, []);
    flagsByTicker.get(f.ticker).push(f);
  }
  const stockStories = [];
  for (const [ticker, list] of byTicker) {
    if (list.every((e) => absorbed.has(e.holder_id))) continue;
    const c = comp.get(ticker) || { before: [], after: [] };
    const top = (side) => [...c[side]].sort((a, b) => b.pct - a.pct)[0];
    const tb = top("before"), ta = top("after");
    const control = Boolean(tb && ta && String(tb.id) !== String(ta.id) && Math.abs(tb.pct - ta.pct) > 0.01);
    const fl = flagsByTicker.get(ticker) || [];
    const net = list.reduce((s, e) => s + (e.pts || 0), 0);
    stockStories.push({
      type: "stock", ticker, moves: list.sort((a, b) => Math.abs(b.pts || 0) - Math.abs(a.pts || 0)), net, control, flags: fl, comp: c,
      score: list.reduce((s, e) => s + Math.abs(e.pts || 0.2) + (e.kind === "new" || e.kind === "exit" ? 0.5 : 0), 0)
        + fl.reduce((s, f) => s + SEV_WEIGHT[f.severity] + (f.rule.startsWith("crowd") ? 1.5 : 0), 0) + (control ? 3 : 0),
    });
  }
  return [...stockStories, ...whaleStories].sort((a, b) => b.score - a.score);
}

function moveRow(e, { showTicker = false, note = "" } = {}) {
  return `<li><span class="mv-who">${showTicker ? stockLink(e.ticker) : `${whaleLink(e.holder_id, e.holder_name)} ${e.holder_kind === "nominee" ? kindTag("nominee") : ""}`}</span>
    ${evTag(e.kind)}<span class="num ${signClass(e.pts ?? e.delta)}">${e.pts !== null && Math.abs(e.pts) >= 0.005 ? esc(fmtPts(e.pts)) : `${esc(fmtSigned(e.delta))} ${esc(t("sharesUnit"))}`}</span>
    <span class="num muted">${e.kind === "exit" ? esc(t("leftList")) : `→ ${esc(fmtPct(e.pct_after))}`}</span>${matchLine(note)}</li>`;
}

const names = (list) => list.map((e) => e.holder_name).join(` ${t("and")} `);
const matchText = (m) => t("ex_match", fmtInt(m.shares), names(m.from), names(m.to));

// What the report does and doesn't say about a stock's changes that day.
// inHead: the headline already tells the matching shares.
function storyNotes(s, matches, inHead) {
  const notes = inHead ? [] : matches.map((m) => `${matchText(m)}.`);
  if (matches.length) notes.push(t("ex_why"));
  const own = s.moves.find((e) => isOwnCompany(e.holder_name, tickerName(s.ticker)));
  if (own) notes.push(t("ex_own", own.holder_name));
  if (s.moves.some((e) => e.kind !== "new" && e.kind !== "exit" && e.delta * e.pts < 0 && Math.abs(e.pts) >= 0.005)) notes.push(t("ex_split"));
  // On an exit the shares are no longer listed, so there is nothing to explain.
  const nominees = s.moves.filter((e) => e !== own && e.kind !== "exit" && e.holder_kind === "nominee");
  if (nominees.length) notes.push(nominees.length > 1 ? t("ex_nominees") : t("ex_nominee", nominees[0].holder_name));
  return notes.length ? `<p class="story-note">${notes.map(esc).join(" ")}</p>` : "";
}

// Which way a story went, for its left bar. Tiny nets count as mixed.
const dirClass = (net) => (net > 0.005 ? "dir-buy" : net < -0.005 ? "dir-sell" : "dir-mixed");

function storyCard(s, noteOf) {
  if (s.type === "whale") {
    const net = s.moves.reduce((sum, e) => sum + (e.pts || 0), 0);
    return `<article class="story whale-story ${dirClass(net)}">
      <header><span class="story-kicker">${esc(t("rule_spree"))}</span>${starButton("whale", s.holder_id, s.holder_name)}</header>
      <h3>${whaleLink(s.holder_id, s.holder_name)}</h3>
      <p class="headline">${esc(t("st_whale", s.holder_name, new Set(s.moves.map((e) => e.ticker)).size))}</p>
      <ul class="moves">${s.moves.slice(0, 8).map((e) => moveRow(e, { showTicker: true, note: noteOf(e) })).join("")}</ul></article>`;
  }
  const matches = matchTransfers(s.moves);
  const allMatched = matches.length === 1 && matches[0].from.length + matches[0].to.length === s.moves.length;
  const head = allMatched ? matchText(matches[0]) : s.moves.length === 1 ? headline(s.moves[0], s.moves[0].pts) : t("st_multi", s.ticker, s.moves.length, fmtPts(s.net));
  const badges = [
    s.control ? `<span class="badge control">${esc(t("st_control"))}</span>` : "",
    ...s.flags.filter((f) => f.rule !== "big_move" || s.moves.length > 1).slice(0, 4).map((f) => `<span class="badge sev-${esc(f.severity)}">${esc(ruleName(f.rule))}${f.detail && f.detail.length ? ` (${f.detail.length})` : ""}</span>`),
  ].join("");
  return `<article class="story ${dirClass(s.net)}">
    <header><span class="story-ticker">${stockLink(s.ticker)}</span><span class="story-company">${esc(tickerName(s.ticker))}</span>${starButton("stock", s.ticker)}</header>
    <p class="headline">${esc(head)}</p>
    ${storyNotes(s, matches, allMatched)}
    <ul class="moves">${s.moves.slice(0, 6).map((e) => moveRow(e)).join("")}${s.moves.length > 6 ? `<li class="muted">+${s.moves.length - 6}</li>` : ""}</ul>
    ${s.comp.before.length || s.comp.after.length ? beforeAfter(s.comp.before, s.comp.after) : ""}
    ${badges ? `<div class="badges">${badges}</div>` : ""}</article>`;
}

export async function render(el, args, params, ctx) {
  const m = await meta();
  if (!m.latest) {
    el.innerHTML = emptyBox(t("noReport"));
    return;
  }
  const date = args[0] && /^\d{4}-\d{2}-\d{2}$/.test(args[0]) ? args[0] : null;
  const data = await rpc("api_day", { d: date });
  if (!ctx.isCurrent()) return;
  if (!data.day) {
    el.innerHTML = emptyBox(t("notFound"));
    return;
  }
  const day = data.day;
  const events = data.events;
  const comp = composition(data.composition);
  // A holder that vanished from the list was closed as of the first report it
  // was missing from; show it in the "before" bar of its exit story anyway.
  for (const e of events) {
    if (e.kind !== "exit" || !e.pct_before) continue;
    if (!comp.has(e.ticker)) comp.set(e.ticker, { before: [], after: [] });
    const c = comp.get(e.ticker);
    if (!c.before.some((x) => String(x.id) === String(e.holder_id))) c.before.push({ id: e.holder_id, name: e.holder_name, kind: e.holder_kind, pct: Number(e.pct_before) });
  }
  // Matching shares per change, by stock and holder (one change each a day).
  const changeKey = (e) => `${e.ticker}|${e.holder_id}`;
  const matched = new Map([...matchesByEvent(events)].map(([e, m]) => [changeKey(e), matchNote(m)]));
  const noteOf = (e) => matched.get(changeKey(e)) || "";
  const card = (s) => storyCard(s, noteOf);
  const stories = buildStories(events, data.flags, comp);
  const trades = events.filter((e) => isTrade(e.kind));
  const house = events.filter((e) => !isTrade(e.kind));
  const count = (pred) => new Set(events.filter(pred).map((e) => e.holder_id)).size; // whales, not moves

  // Watchlist strip.
  const w = watchlist();
  const watched = (w.stocks.length || w.whales.length)
    ? events.filter((e) => w.stocks.includes(e.ticker) || w.whales.some((x) => String(x.id) === String(e.holder_id))) : null;

  const dayLink = (d) => (d === m.latest ? "#/" : `#/day/${d}`);
  const quality = day.balance_rate !== null && day.balance_rate !== undefined
    ? `<span class="quality${day.balance_rate < 0.98 ? " fair" : ""}" tabindex="0" data-tip="${esc(t("qualityHelp"))}">${esc(t("quality"))}: ${esc(fmtPct(day.balance_rate * 100, day.balance_rate >= 0.9995 ? 0 : 1))}</span>` : "";
  const metaBits = [
    day.prev_date ? esc(t("comparedWith", fmtDate(day.prev_date))) : "",
    day.published_at ? esc(t("published", fmtAgo(day.published_at))) : "",
  ].filter(Boolean);
  const metaText = metaBits.length ? `${metaBits.join(", ").replace(/^./, (c) => c.toUpperCase())}.` : "";
  const bold = (n, cls = "") => `<b${cls && n ? ` class="${cls}"` : ""}>${esc(fmtInt(n))}</b>`;
  const daySum = t("daySum", count((e) => e.kind === "buy" || e.kind === "new"), count((e) => e.kind === "sell" || e.kind === "exit"),
    count((e) => e.kind === "new"), count((e) => e.kind === "exit"), bold);

  el.innerHTML = `
    <div class="day-head">
      <div class="day-title">
        <h1>${esc(fmtDate(day.report_date, { weekday: "long", month: "long" }))}</h1>
        <p class="day-meta">${metaText}
          ${day.source_url ? `<a href="${esc(day.source_url)}" rel="noopener" target="_blank">${esc(t("sourceOriginal"))}</a>.` : ""} ${quality}</p>
      </div>
      <div class="day-nav">
        <a class="btn${day.prev_day ? "" : " disabled"}" ${day.prev_day ? `href="${dayLink(day.prev_day)}"` : 'aria-disabled="true"'} aria-label="${esc(t("prevDay"))}" title="${esc(t("prevDay"))}">←</a>
        <input type="date" id="day-pick" aria-label="${esc(t("pickDay"))}" value="${esc(day.report_date)}" min="${esc(m.dates[0])}" max="${esc(m.latest)}">
        <a class="btn${day.next_day ? "" : " disabled"}" ${day.next_day ? `href="${dayLink(day.next_day)}"` : 'aria-disabled="true"'} aria-label="${esc(t("nextDay"))}" title="${esc(t("nextDay"))}">→</a>
      </div>
    </div>
    <p class="day-sum">${daySum}</p>
    ${watched ? section(t("watchToday"), watched.length ? `<ul class="moves watch-moves">${watched.map((e) => `<li>${stockLink(e.ticker)} ${whaleLink(e.holder_id, e.holder_name)} ${evTag(e.kind)}
      <span class="num ${signClass(eventPts(e))}">${esc(fmtPts(eventPts(e)))}</span></li>`).join("")}</ul>` : `<p class="muted">${esc(t("watchNothing"))}</p>`, { cls: "watch-card" }) : ""}
    <div class="today-grid">
      <div class="today-main">
        ${section(t("storiesTitle"), stories.length ? `<div class="stories">${stories.slice(0, STORY_LIMIT).map(card).join("")}</div>
          ${stories.length > STORY_LIMIT ? `<details class="more"><summary>${esc(t("showAll", stories.length))}</summary><div class="stories">${stories.slice(STORY_LIMIT).map(card).join("")}</div></details>` : ""}` : emptyBox(),
          { help: t("storiesHelp"), count: stories.length, cls: "plain" })}
      </div>
      <aside class="today-side">
        ${section(t("todayMapTitle"), '<div id="treemap" class="chart"></div>', { help: t("todayMapHelp") })}
        ${section(t("housekeepingTitle"), house.length ? `<ul class="moves compact">${house.slice(0, 12).map((e) => `<li>${stockLink(e.ticker)} ${whaleLink(e.holder_id, e.holder_name)} ${evTag(e.kind)}
          <span class="num muted">${e.kind === "shuffle" ? `⇄ ${esc(fmtInt(e.moved))}` : esc(fmtSigned(e.delta))}</span></li>`).join("")}</ul>${house.length > 12 ? `<p class="muted">+${house.length - 12}</p>` : ""}` : emptyBox(),
          { help: t("housekeepingHelp"), count: house.length })}
        ${data.flags.length ? `<details class="card flags-card"><summary><h2>${esc(t("flagsTitle"))}<span class="count">${data.flags.length}</span></h2></summary>${flagList(data.flags.map((f) => ({ ...f, date: day.report_date })), { limit: 50 })}</details>` : ""}
      </aside>
    </div>
    ${section(t("allChanges"), `<div class="filters">${chips("kind", [["all", t("all")], ...["buy", "sell", "new", "exit", "shuffle", "adjust"]
      .filter((k) => events.some((e) => e.kind === k)).map((k) => [k, t(`ev_${k}`)])], "all")}
      <select id="holder-kind" aria-label="${esc(t("holderKind"))}"><option value="">${esc(t("allKinds"))}</option>${["person", "company", "fund", "government", "nominee"]
        .map((k) => `<option value="${k}">${esc(t(`kind_${k}`))}</option>`).join("")}</select></div><div id="all-table"></div>`,
      { count: events.length, help: matched.size ? t("timelineHelp") : "" })}`;

  // Date picker: nearest report day on or before the chosen date.
  el.querySelector("#day-pick").addEventListener("change", (ev) => {
    const want = ev.target.value;
    if (!want) return;
    const hit = [...m.dates].reverse().find((d) => d <= want) || m.dates[0];
    location.hash = dayLink(hit);
  });

  // Treemap of trades.
  const byTicker = new Map();
  for (const e of trades) {
    const pts = eventPts(e);
    if (!byTicker.has(e.ticker)) byTicker.set(e.ticker, { ticker: e.ticker, size: 0, net: 0, moves: [] });
    const x = byTicker.get(e.ticker);
    x.size += Math.abs(pts ?? 0.05);
    x.net += pts || 0;
    x.moves.push({ name: e.holder_name, pts });
  }
  activityTreemap(el.querySelector("#treemap"), [...byTicker.values()].map((x) => ({ ...x, size: Math.max(0.05, x.size) })));

  // All changes table with filters.
  let kind = "all";
  let hkind = "";
  const tableEl = el.querySelector("#all-table");
  const columns = [
    { label: t("colTicker"), html: (e) => stockLink(e.ticker), sort: (e) => e.ticker, csv: (e) => e.ticker },
    { label: t("colHolder"), html: (e) => `${whaleLink(e.holder_id, e.holder_name)} ${kindTag(e.holder_kind)}${matchLine(noteOf(e))}`, sort: (e) => e.holder_name, csv: (e) => e.holder_name },
    { label: t("colKind"), html: (e) => evTag(e.kind), sort: (e) => e.kind, csv: (e) => csvKind(e.kind) },
    { label: t("colChange"), cls: "r num", html: (e) => `<span class="${signClass(isTrade(e.kind) ? e.delta : 0)}"${e.note ? ` data-tip="${esc(e.note)}"` : ""}>${e.kind === "shuffle" ? `⇄ ${esc(fmtInt(e.moved))}` : esc(fmtSigned(e.delta))}</span>`,
      sort: (e) => (e.kind === "shuffle" ? e.moved : e.delta), csv: (e) => (e.kind === "shuffle" ? e.moved : e.delta) },
    { label: t("colPctMove"), cls: "r num", html: (e) => (e.kind === "exit" && e.pct_after === null ? `${esc(fmtPct(e.pct_before))} → <span class="muted">${esc(t("leftList"))}</span>` : `${esc(fmtPct(e.pct_before))} → ${esc(fmtPct(e.pct_after))}`),
      sort: (e) => e.pct_after ?? 0, csv: (e) => `${e.pct_before ?? ""} -> ${e.pct_after ?? ""}` },
    { label: t("colPts"), cls: "r num", html: (e) => `<span class="${signClass(eventPts(e))}">${esc(fmtPts(eventPts(e)))}</span>`, sort: (e) => Math.abs(eventPts(e) ?? 0), csv: (e) => eventPts(e) },
  ];
  const drawTable = () => dataTable(tableEl, {
    columns, rows: events.filter((e) => (kind === "all" || e.kind === kind) && (!hkind || e.holder_kind === hkind)),
    sortBy: 5, limit: 40, csvName: `idx-5pct-changes-${day.report_date}.csv`,
    csvExtra: [{ label: t("colNote"), csv: noteOf }],
  });
  el.querySelectorAll('[data-chip="kind"]').forEach((c) => c.addEventListener("click", () => {
    kind = c.dataset.value;
    el.querySelectorAll('[data-chip="kind"]').forEach((x) => x.setAttribute("aria-pressed", String(x === c)));
    drawTable();
  }));
  el.querySelector("#holder-kind").addEventListener("change", (ev) => { hkind = ev.target.value; drawTable(); });
  drawTable();
}
