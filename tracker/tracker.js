/* IDX Whale Tracker: reads the pipeline's tables from Supabase (read-only). */
(function () {
  "use strict";

  const CFG = window.TRACKER_CONFIG;
  const view = document.getElementById("view");
  const tooltip = document.getElementById("tooltip");

  // ---------- i18n ----------
  const I18N = {
    en: {
      eyebrow: "Indonesia Stock Tools", langLabel: "Language", title: "IDX Whale Tracker",
      subtitle: "Every trading day: who crossed 5%, who left, and who keeps buying or selling.",
      navFeed: "Daily feed", navFlags: "Flags", navMovers: "Movers", navReader: "5% file reader",
      moversTitle: (a, b) => `Biggest moves over the last 30 report days (${a} – ${b})`,
      accumulators: "Accumulating", distributors: "Reducing", colMove: "% change", colNet: "Net shares",
      colDays: "Buy / sell days", colLast: "Last move",
      searchPlaceholder: "Ticker, company or holder", disclaimerTitle: "Disclaimer",
      disclaimer: 'Built from KSEI/IDX "holders above 5%" reports. Names are matched automatically and may be wrong; percentages and changes are as reported and can contain errors. History before June 2026 is read from PDF reports, where some accounts can end up under the wrong holder name. Not investment advice.',
      builtBy: "Built by", loading: "Loading…", error: "Could not load data.", empty: "Nothing here yet.",
      noData: "No report days have been ingested yet.", dataThrough: "data through",
      reportDay: "Report day", prev: "← Previous", next: "Next →", vsPrev: "compared with",
      tileEvents: "Changes", tileFlags: "Flags", tileNew: "New whales", tileExit: "Exits", tileBuy: "Buys", tileSell: "Sells",
      flagsTitle: "Worth a look", eventsTitle: "All changes", all: "All",
      kind_new: "New", kind_exit: "Exit", kind_buy: "Buy", kind_sell: "Sell", kind_shuffle: "Shuffle", kind_adjust: "Corporate action",
      sev_high: "High", sev_notable: "Notable", sev_info: "Info",
      colTicker: "Ticker", colHolder: "Holder", colType: "Type", colChange: "Shares change", colShares: "Shares after",
      colPct: "% before → after", colSince: "Since", colPctNow: "%", colSharesNow: "Shares", colDate: "Date",
      colKind: "Kind", colAccounts: "Accounts", colCompany: "Company",
      currentHolders: "Current 5%+ holders", ownershipOverTime: "5%+ ownership over time", history: "Changes",
      flagsFor: "Flags", holdings: "Current 5%+ holdings", otherNames: "Also reported as",
      firstSeen: "first seen", lastSeen: "last seen", kind_person: "Person", kind_company: "Company",
      kind_fund: "Fund / institution", kind_government: "Government", kind_unknown: "Unknown",
      leftList: "left the 5% list", showMore: "Show more", searchResults: "Search results",
      tickers: "Tickers", holders: "Holders", noResults: "No matches.", recentFlags: "Flags, last 30 report days",
      rule: "Rule", rule_all: "All rules", top8: "Showing the 8 largest holders; all are in the table.",
      chartNote: "Each line is one holder's reported % of the company. Lines end when a holder leaves the 5% list.",
      pctAxis: "% of company",
      quality: "Data check", qualityHelp: "Share of holders whose accounts add up to the combined total printed in the report. XLSX reports are close to 100%; older PDF reports are around 90%, so some PDF-era holdings may sit under the wrong name.",
    },
    id: {
      eyebrow: "Indonesia Stock Tools", langLabel: "Bahasa", title: "Pelacak Paus IDX",
      subtitle: "Setiap hari bursa: siapa yang menembus 5%, siapa yang keluar, dan siapa yang terus membeli atau menjual.",
      navFeed: "Ringkasan harian", navFlags: "Sorotan", navMovers: "Pergerakan", navReader: "Pembaca file 5%",
      moversTitle: (a, b) => `Pergerakan terbesar dalam 30 hari laporan terakhir (${a} – ${b})`,
      accumulators: "Menambah", distributors: "Mengurangi", colMove: "Perubahan %", colNet: "Saham bersih",
      colDays: "Hari beli / jual", colLast: "Gerakan terakhir",
      searchPlaceholder: "Kode, emiten, atau pemegang", disclaimerTitle: "Disclaimer",
      disclaimer: 'Dibangun dari laporan KSEI/IDX "pemegang saham di atas 5%". Nama dicocokkan otomatis dan bisa keliru; persentase dan perubahan sesuai laporan dan bisa mengandung kesalahan. Data sebelum Juni 2026 dibaca dari laporan PDF, sehingga sebagian rekening bisa tercatat atas nama pemegang yang salah. Bukan saran investasi.',
      builtBy: "Dibuat oleh", loading: "Memuat…", error: "Gagal memuat data.", empty: "Belum ada data.",
      noData: "Belum ada hari laporan yang dimuat.", dataThrough: "data sampai",
      reportDay: "Hari laporan", prev: "← Sebelumnya", next: "Berikutnya →", vsPrev: "dibanding",
      tileEvents: "Perubahan", tileFlags: "Sorotan", tileNew: "Paus baru", tileExit: "Keluar", tileBuy: "Beli", tileSell: "Jual",
      flagsTitle: "Layak diperhatikan", eventsTitle: "Semua perubahan", all: "Semua",
      kind_new: "Baru", kind_exit: "Keluar", kind_buy: "Beli", kind_sell: "Jual", kind_shuffle: "Pindah rekening", kind_adjust: "Aksi korporasi",
      sev_high: "Tinggi", sev_notable: "Penting", sev_info: "Info",
      colTicker: "Kode", colHolder: "Pemegang", colType: "Jenis", colChange: "Perubahan saham", colShares: "Saham setelah",
      colPct: "% sebelum → sesudah", colSince: "Sejak", colPctNow: "%", colSharesNow: "Saham", colDate: "Tanggal",
      colKind: "Jenis", colAccounts: "Rekening", colCompany: "Emiten",
      currentHolders: "Pemegang 5%+ saat ini", ownershipOverTime: "Kepemilikan 5%+ dari waktu ke waktu", history: "Perubahan",
      flagsFor: "Sorotan", holdings: "Kepemilikan 5%+ saat ini", otherNames: "Juga dilaporkan sebagai",
      firstSeen: "pertama terlihat", lastSeen: "terakhir terlihat", kind_person: "Perorangan", kind_company: "Perusahaan",
      kind_fund: "Dana / institusi", kind_government: "Pemerintah", kind_unknown: "Tidak diketahui",
      leftList: "keluar dari daftar 5%", showMore: "Tampilkan lagi", searchResults: "Hasil pencarian",
      tickers: "Kode saham", holders: "Pemegang", noResults: "Tidak ada hasil.", recentFlags: "Sorotan, 30 hari laporan terakhir",
      rule: "Aturan", rule_all: "Semua aturan", top8: "Menampilkan 8 pemegang terbesar; semuanya ada di tabel.",
      chartNote: "Setiap garis adalah % kepemilikan satu pemegang menurut laporan. Garis berhenti saat pemegang keluar dari daftar 5%.",
      pctAxis: "% perusahaan",
      quality: "Cek data", qualityHelp: "Persentase pemegang yang total rekeningnya sama dengan saham gabungan di laporan. Laporan XLSX mendekati 100%; laporan PDF lama sekitar 90%, jadi sebagian kepemilikan era PDF bisa tercatat atas nama yang salah.",
    },
  };
  const RULES = {
    new_whale: { en: "New whale", id: "Paus baru" },
    exit: { en: "Exit", id: "Keluar" },
    buy_streak: { en: "Buying streak", id: "Beli beruntun" },
    sell_streak: { en: "Selling streak", id: "Jual beruntun" },
    big_move: { en: "Big move", id: "Gerakan besar" },
    shuffle: { en: "Account shuffle", id: "Pindah rekening" },
    crowd_buy: { en: "Crowd buying", id: "Beli bersama" },
    crowd_sell: { en: "Crowd selling", id: "Jual bersama" },
    spree: { en: "Whale spree", id: "Aksi beruntun paus" },
  };
  // Flag text is built from rule + detail (not the stored English title) so it
  // follows the page language. Templates live in flag-text.js (shared with the digest).
  const flagText = (f) => window.FlagText.flagText({ ...f, holder_name: f.holder ? f.holder.display_name : "" }, lang);

  let lang = "id";
  try { lang = localStorage.getItem("idx_lang") || "id"; } catch (_) { /* storage blocked */ }
  const langParam = new URLSearchParams(location.search).get("lang");
  if (langParam && I18N[langParam]) lang = langParam;
  if (!I18N[lang]) lang = "id";
  const t = (k) => (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;
  const ruleName = (r) => (RULES[r] ? RULES[r][lang] : r);

  function applyStatic() {
    document.documentElement.lang = lang;
    document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    document.querySelectorAll("[data-i18n-aria]").forEach((el) => { el.setAttribute("aria-label", t(el.dataset.i18nAria)); });
    document.querySelectorAll(".lang-btn").forEach((b) => b.classList.toggle("active", b.dataset.lang === lang));
    document.title = t("title");
  }
  document.querySelectorAll(".lang-btn").forEach((b) => b.addEventListener("click", () => {
    lang = b.dataset.lang;
    try { localStorage.setItem("idx_lang", lang); } catch (_) { /* ignore */ }
    applyStatic();
    route();
  }));

  // ---------- formatting ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const nf = new Intl.NumberFormat("en-US");
  const fmtInt = (n) => (n === null || n === undefined ? "–" : nf.format(n));
  const fmtSigned = (n) => (n === null || n === undefined ? "–" : (n > 0 ? "+" : n < 0 ? "−" : "") + nf.format(Math.abs(n)));
  const fmtPct = (p) => (p === null || p === undefined ? "–" : `${Number(p).toFixed(2)}%`);
  function fmtDate(d, short) {
    if (!d) return "–";
    const dt = new Date(`${d}T00:00:00Z`);
    return dt.toLocaleDateString(lang === "id" ? "id-ID" : "en-GB", { day: "numeric", month: "short", year: short ? undefined : "numeric", timeZone: "UTC" });
  }
  const signClass = (n) => (n > 0 ? "pos" : n < 0 ? "neg" : "");
  let tickerNames = new Map();
  const tickerLink = (tk) =>
    `<a class="ticker" href="#/ticker/${esc(tk)}"${tickerNames.get(tk) ? ` title="${esc(tickerNames.get(tk))}"` : ""}>${esc(tk)}</a>`;
  async function loadTickerNames() {
    try {
      const rows = await api("tickers?select=ticker,name&limit=5000");
      tickerNames = new Map(rows.map((r) => [r.ticker, r.name]));
    } catch (_) { /* names are optional */ }
  }
  const holderLink = (h) => (h ? `<a href="#/holder/${h.id}">${esc(h.display_name)}</a>` : "–");
  const kindTag = (k) => `<span class="tag ${esc(k)}">${esc(t(`kind_${k}`))}</span>`;
  const sevBadge = (s) => `<span class="sev ${esc(s)}">${esc(t(`sev_${s}`))}</span>`;
  const SEV_ORDER = { high: 0, notable: 1, info: 2 };
  const RULE_ORDER = { new_whale: 0, big_move: 1, exit: 2, crowd_buy: 3, crowd_sell: 3, spree: 4,
    buy_streak: 5, sell_streak: 5, shuffle: 6 };

  // ---------- data ----------
  async function api(path) {
    const resp = await fetch(`${CFG.supabaseUrl}/rest/v1/${path}`, { headers: { apikey: CFG.supabaseKey } });
    if (!resp.ok) throw new Error(`${resp.status} ${await resp.text()}`);
    return resp.json();
  }
  const HOLDER = "holder:holders(id,display_name,kind)";

  function setLoading() { view.innerHTML = `<p class="loading">${esc(t("loading"))}</p>`; }
  function setError(err) {
    console.error(err);
    view.innerHTML = `<p class="error">${esc(t("error"))}</p>`;
  }

  // ---------- shared renderers ----------
  function flagList(flags, { showDate = false, showTicker = true, limit = Infinity } = {}) {
    if (!flags.length) return `<p class="empty">${esc(t("empty"))}</p>`;
    const sorted = [...flags].sort((a, b) =>
      (showDate ? b.report_date.localeCompare(a.report_date) : 0) || SEV_ORDER[a.severity] - SEV_ORDER[b.severity] ||
      (RULE_ORDER[a.rule] ?? 9) - (RULE_ORDER[b.rule] ?? 9) || ((b.detail && b.detail.points) || 0) - ((a.detail && a.detail.points) || 0));
    const shown = sorted.slice(0, limit);
    const more = sorted.length > shown.length
      ? `<div class="more"><button type="button" data-more-flags>${esc(t("showMore"))} (${sorted.length - shown.length})</button></div>` : "";
    return `<ul class="flags">${shown.map((f) => `
      <li>${sevBadge(f.severity)}
        <div><div>${esc(flagText(f))}</div>
          <div class="meta">${esc(ruleName(f.rule))}${showTicker && f.ticker ? ` · ${tickerLink(f.ticker)}` : ""}${f.holder ? ` · ${holderLink(f.holder)}` : ""}${showDate ? ` · ${esc(fmtDate(f.report_date))}` : ""}</div>
        </div></li>`).join("")}</ul>${more}`;
  }

  function pctCell(e) {
    if (e.pct_after === null && e.kind === "exit") return `<span class="muted">${esc(fmtPct(e.pct_before))} → ${esc(t("leftList"))}</span>`;
    return `${esc(fmtPct(e.pct_before))} → ${esc(fmtPct(e.pct_after))}`;
  }

  function eventsTable(events, { showTicker = true, showHolder = true, showDate = false } = {}) {
    if (!events.length) return `<p class="empty">${esc(t("empty"))}</p>`;
    return `<div class="table-wrap"><table><thead><tr>
      ${showDate ? `<th>${esc(t("colDate"))}</th>` : ""}
      ${showTicker ? `<th>${esc(t("colTicker"))}</th>` : ""}
      ${showHolder ? `<th>${esc(t("colHolder"))}</th>` : ""}
      <th>${esc(t("colType"))}</th><th class="r">${esc(t("colChange"))}</th>
      <th class="r">${esc(t("colShares"))}</th><th class="r">${esc(t("colPct"))}</th></tr></thead><tbody>
      ${events.map((e) => `<tr>
        ${showDate ? `<td class="num">${esc(fmtDate(e.report_date))}</td>` : ""}
        ${showTicker ? `<td>${tickerLink(e.ticker)}</td>` : ""}
        ${showHolder ? `<td>${holderLink(e.holder)}</td>` : ""}
        <td>${kindTag(e.kind)}</td>
        <td class="r num ${signClass(e.kind === "shuffle" || e.kind === "adjust" ? 0 : e.delta)}"${e.note ? ` title="${esc(e.note)}"` : ""}>${e.kind === "shuffle" ? `⇄ ${esc(fmtInt(e.moved))}` : esc(fmtSigned(e.delta))}</td>
        <td class="r num">${e.kind === "exit" && e.delta === null ? "–" : esc(fmtInt(e.shares_after))}</td>
        <td class="r num">${pctCell(e)}</td></tr>`).join("")}
      </tbody></table></div>`;
  }

  // Size of a change, for ordering: % points of the company, else share count.
  const moveSize = (e) => {
    if (e.pct_before !== null && e.pct_after !== null) return Math.abs(e.pct_after - e.pct_before);
    if (e.delta !== null && e.implied_outstanding) return Math.abs(e.delta / e.implied_outstanding) * 100;
    return e.kind === "exit" ? Math.abs(e.pct_before || 0) : 0;
  };

  // ---------- feed ----------
  let daysCache = null;
  async function reportDays() {
    if (!daysCache) daysCache = await api("report_days?select=report_date,prev_date,events,flags,holders,balance_rate,source_format&order=report_date.desc&limit=1000");
    return daysCache;
  }

  async function renderFeed(date) {
    setLoading();
    const days = await reportDays();
    if (!days.length) { view.innerHTML = `<p class="empty">${esc(t("noData"))}</p>`; return; }
    const idx = Math.max(0, date ? days.findIndex((d) => d.report_date === date) : 0);
    const day = days[idx];
    const [events, flags] = await Promise.all([
      api(`events?select=*,${HOLDER}&report_date=eq.${day.report_date}&limit=2000`),
      api(`flags?select=*,${HOLDER}&report_date=eq.${day.report_date}&limit=1000`),
    ]);
    const count = (k) => events.filter((e) => e.kind === k).length;
    const kinds = ["new", "exit", "buy", "sell", "shuffle", "adjust"].filter((k) => events.some((e) => e.kind === k));
    let filter = "all";

    view.innerHTML = `
      <div class="day-bar">
        <button type="button" id="day-prev" ${idx >= days.length - 1 ? "disabled" : ""}>${esc(t("prev"))}</button>
        <h2>${esc(t("reportDay"))} ${esc(fmtDate(day.report_date))}</h2>
        <button type="button" id="day-next" ${idx === 0 ? "disabled" : ""}>${esc(t("next"))}</button>
        <input type="date" id="day-pick" aria-label="${esc(t("reportDay"))}" value="${esc(day.report_date)}"
          min="${esc(days[days.length - 1].report_date)}" max="${esc(days[0].report_date)}">
        <span class="muted">${day.prev_date ? `${esc(t("vsPrev"))} ${esc(fmtDate(day.prev_date))}` : ""}</span>
        ${day.balance_rate !== null && day.balance_rate !== undefined ? `<span class="quality ${day.balance_rate >= 0.97 ? "good" : "fair"}" title="${esc(t("qualityHelp"))}">${esc(t("quality"))}: ${(day.balance_rate * 100).toFixed(1)}% · ${esc((day.source_format || "").toUpperCase())}</span>` : ""}
      </div>
      <div class="tiles">
        ${[["tileEvents", events.length], ["tileFlags", flags.length], ["tileNew", count("new")], ["tileExit", count("exit")],
           ["tileBuy", count("buy")], ["tileSell", count("sell")]].map(([k, v]) =>
          `<div class="tile"><div class="label">${esc(t(k))}</div><div class="value">${fmtInt(v)}</div></div>`).join("")}
      </div>
      <section class="card"><h2>${esc(t("flagsTitle"))}<span class="count">${flags.length}</span></h2><div id="feed-flags"></div></section>
      <section class="card"><h2>${esc(t("eventsTitle"))}<span class="count">${events.length}</span></h2>
        <div class="chips" role="group">${["all", ...kinds].map((k) =>
          `<button type="button" class="chip" data-kind="${k}" aria-pressed="${k === "all"}">${esc(k === "all" ? t("all") : t(`kind_${k}`))}</button>`).join("")}</div>
        <div id="events-body"></div></section>`;
    const flagsBox = document.getElementById("feed-flags");
    const drawFlags = (limit) => {
      flagsBox.innerHTML = flagList(flags, { limit });
      const btn = flagsBox.querySelector("[data-more-flags]");
      if (btn) btn.onclick = () => drawFlags(Infinity);
    };
    drawFlags(12);
    const body = document.getElementById("events-body");
    const draw = () => {
      const rows = events.filter((e) => filter === "all" || e.kind === filter).sort((a, b) => moveSize(b) - moveSize(a));
      body.innerHTML = eventsTable(rows);
    };
    view.querySelectorAll(".chip").forEach((c) => c.addEventListener("click", () => {
      filter = c.dataset.kind;
      view.querySelectorAll(".chip").forEach((x) => x.setAttribute("aria-pressed", String(x === c)));
      draw();
    }));
    draw();
    document.getElementById("day-pick").onchange = (ev) => {
      const want = ev.target.value;
      if (!want) return;
      // Nearest report day on or before the picked date (else the earliest).
      const hit = days.find((d) => d.report_date <= want) || days[days.length - 1];
      location.hash = hit.report_date === days[0].report_date ? "#/" : `#/day/${hit.report_date}`;
    };
    document.getElementById("day-prev").onclick = () => { location.hash = `#/day/${days[idx + 1].report_date}`; };
    document.getElementById("day-next").onclick = () => { location.hash = idx === 1 ? "#/" : `#/day/${days[idx - 1].report_date}`; };
  }

  // ---------- flags ----------
  async function renderFlags() {
    setLoading();
    const days = await reportDays();
    if (!days.length) { view.innerHTML = `<p class="empty">${esc(t("noData"))}</p>`; return; }
    const since = days[Math.min(days.length - 1, 29)].report_date;
    const flags = await api(`flags?select=*,${HOLDER}&report_date=gte.${since}&order=report_date.desc&limit=3000`);
    const rules = [...new Set(flags.map((f) => f.rule))].sort();
    let rule = "all";
    view.innerHTML = `<section class="card"><h2>${esc(t("recentFlags"))}<span class="count">${flags.length}</span></h2>
      <div class="chips" role="group">${["all", ...rules].map((r) =>
        `<button type="button" class="chip" data-rule="${esc(r)}" aria-pressed="${r === "all"}">${esc(r === "all" ? t("rule_all") : ruleName(r))}</button>`).join("")}</div>
      <div id="flags-body"></div></section>`;
    const body = document.getElementById("flags-body");
    const draw = () => { body.innerHTML = flagList(flags.filter((f) => rule === "all" || f.rule === rule), { showDate: true }); };
    view.querySelectorAll(".chip").forEach((c) => c.addEventListener("click", () => {
      rule = c.dataset.rule;
      view.querySelectorAll(".chip").forEach((x) => x.setAttribute("aria-pressed", String(x === c)));
      draw();
    }));
    draw();
  }

  // ---------- movers ----------
  async function renderMovers() {
    setLoading();
    const rows = await api("movers_30d?select=*&limit=20000");
    if (!rows.length) { view.innerHTML = `<p class="empty">${esc(t("noData"))}</p>`; return; }
    const withMove = rows.filter((r) => r.pct_start !== null && r.pct_end !== null)
      .map((r) => ({ ...r, move: r.pct_end - r.pct_start }));
    const up = withMove.filter((r) => r.move > 0).sort((a, b) => b.move - a.move).slice(0, 25);
    const down = withMove.filter((r) => r.move < 0).sort((a, b) => a.move - b.move).slice(0, 25);
    const table = (list) => list.length ? `<div class="table-wrap"><table><thead><tr>
        <th>${esc(t("colTicker"))}</th><th>${esc(t("colHolder"))}</th><th class="r">${esc(t("colMove"))}</th>
        <th class="r">${esc(t("colNet"))}</th><th class="r">${esc(t("colDays"))}</th><th>${esc(t("colLast"))}</th></tr></thead><tbody>
        ${list.map((r) => `<tr><td>${tickerLink(r.ticker)}</td><td>${holderLink({ id: r.holder_id, display_name: r.holder_name })}</td>
          <td class="r num ${signClass(r.move)}">${esc(fmtPct(r.pct_start))} → ${esc(fmtPct(r.pct_end))}</td>
          <td class="r num ${signClass(r.net_shares)}">${esc(fmtSigned(r.net_shares))}</td>
          <td class="r num">${r.buy_days} / ${r.sell_days}</td><td class="num">${esc(fmtDate(r.last_move))}</td></tr>`).join("")}
      </tbody></table></div>` : `<p class="empty">${esc(t("empty"))}</p>`;
    const titleFn = I18N[lang].moversTitle || I18N.en.moversTitle;
    view.innerHTML = `<p class="muted">${esc(titleFn(fmtDate(rows[0].window_start), fmtDate(rows[0].window_end)))}</p>
      <section class="card"><h2>▲ ${esc(t("accumulators"))}<span class="count">${up.length}</span></h2>${table(up)}</section>
      <section class="card"><h2>▼ ${esc(t("distributors"))}<span class="count">${down.length}</span></h2>${table(down)}</section>`;
  }

  // ---------- ownership chart ----------
  function ownershipChart(series, lastDay) {
    // series: [{ id, name, color, intervals: [{from, to, pct}] }]
    const W = 760, H = 280, M = { top: 12, right: series.length <= 4 ? 150 : 16, bottom: 26, left: 44 };
    const ts = (d) => Date.parse(`${d}T00:00:00Z`);
    const allFrom = series.flatMap((s) => s.intervals.map((i) => ts(i.from)));
    const x0 = Math.min(...allFrom), x1 = Math.max(ts(lastDay), x0 + 86400000);
    const maxPct = Math.max(5, ...series.flatMap((s) => s.intervals.map((i) => i.pct || 0)));
    const step = maxPct > 50 ? 20 : maxPct > 20 ? 10 : 5;
    const yMax = Math.ceil((maxPct * 1.05) / step) * step;
    const sx = (v) => M.left + ((v - x0) / (x1 - x0)) * (W - M.left - M.right);
    const sy = (p) => M.top + (1 - p / yMax) * (H - M.top - M.bottom);

    const yTicks = [];
    for (let v = 0; v <= yMax; v += step) yTicks.push(v);
    const xTicks = [];
    const span = x1 - x0;
    const monthStep = span > 400 * 86400000 ? 6 : span > 150 * 86400000 ? 2 : 1;
    const d0 = new Date(x0);
    for (let d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + 1, 1)); d.getTime() <= x1; d.setUTCMonth(d.getUTCMonth() + monthStep)) {
      xTicks.push(d.getTime());
    }
    let monthLabel = (v) => new Date(v).toLocaleDateString(lang === "id" ? "id-ID" : "en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });
    if (xTicks.length < 2) {
      // Short history: label the first and last report days instead of months.
      xTicks.length = 0;
      xTicks.push(x0, x1);
      monthLabel = (v) => new Date(v).toLocaleDateString(lang === "id" ? "id-ID" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    }

    const paths = series.map((s) => {
      let dStr = "";
      let prevEnd = null;
      for (const iv of s.intervals) {
        const xa = sx(ts(iv.from)), xb = sx(iv.to ? ts(iv.to) : x1), y = sy(iv.pct || 0);
        dStr += prevEnd === iv.from ? ` V${y.toFixed(1)} H${xb.toFixed(1)}` : ` M${xa.toFixed(1)},${y.toFixed(1)} H${xb.toFixed(1)}`;
        prevEnd = iv.to;
      }
      const last = s.intervals[s.intervals.length - 1];
      const end = { x: sx(last.to ? ts(last.to) : x1), y: sy(last.pct || 0), open: !last.to };
      return { s, d: dStr.trim(), end };
    });

    // Direct labels for <= 4 series, nudged apart vertically.
    let labels = "";
    if (series.length <= 4) {
      const placed = paths.filter((p) => p.end.open).map((p) => ({ p, y: p.end.y })).sort((a, b) => a.y - b.y);
      for (let i = 1; i < placed.length; i += 1) placed[i].y = Math.max(placed[i].y, placed[i - 1].y + 13);
      labels = placed.map(({ p, y }) => {
        const name = p.s.name.length > 22 ? `${p.s.name.slice(0, 21)}…` : p.s.name;
        return `<text class="label" x="${(p.end.x + 10).toFixed(1)}" y="${(y + 4).toFixed(1)}">${esc(name)}</text>`;
      }).join("");
    }

    const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t("ownershipOverTime"))}">
      <g class="axis">${yTicks.map((v) => `<line class="${v === 0 ? "baseline" : "gridline"}" x1="${M.left}" x2="${W - M.right}" y1="${sy(v)}" y2="${sy(v)}"/>
        <text x="${M.left - 8}" y="${sy(v) + 4}" text-anchor="end">${v}%</text>`).join("")}
        ${xTicks.map((v) => `<text x="${sx(v)}" y="${H - 6}" text-anchor="middle">${esc(monthLabel(v))}</text>`).join("")}</g>
      ${paths.map((p) => `<path class="series" d="${p.d}" style="stroke:${p.s.color}"/>`).join("")}
      ${paths.map((p) => `<circle class="end" cx="${p.end.x.toFixed(1)}" cy="${p.end.y.toFixed(1)}" r="4.5" style="fill:${p.s.color}"/>`).join("")}
      ${labels}
      <line class="crosshair" id="xhair" y1="${M.top}" y2="${H - M.bottom}" visibility="hidden"/>
      <rect id="hit" x="${M.left}" y="${M.top}" width="${W - M.left - M.right}" height="${H - M.top - M.bottom}" fill="transparent"/>
    </svg>`;
    const legend = series.length >= 2 ? `<div class="legend">${series.map((s) =>
      `<span><span class="swatch" style="background:${s.color}"></span>${esc(s.name)}</span>`).join("")}</div>` : "";

    const mount = (el) => {
      const svgEl = el.querySelector("svg");
      const hit = el.querySelector("#hit");
      const xhair = el.querySelector("#xhair");
      const valueAt = (s, v) => {
        const iv = s.intervals.find((i) => ts(i.from) <= v && (!i.to || v < ts(i.to)));
        return iv ? iv.pct : null;
      };
      hit.addEventListener("mousemove", (ev) => {
        const pt = svgEl.createSVGPoint();
        pt.x = ev.clientX; pt.y = ev.clientY;
        const loc = pt.matrixTransform(svgEl.getScreenCTM().inverse());
        const v = x0 + ((loc.x - M.left) / (W - M.left - M.right)) * (x1 - x0);
        xhair.setAttribute("x1", loc.x); xhair.setAttribute("x2", loc.x); xhair.setAttribute("visibility", "visible");
        const rows = series.map((s) => ({ s, p: valueAt(s, v) })).filter((r) => r.p !== null).sort((a, b) => b.p - a.p);
        tooltip.innerHTML = `<div class="tt-date">${esc(fmtDate(new Date(v).toISOString().slice(0, 10)))}</div>${rows.length ? rows.map((r) =>
          `<div class="tt-row"><span><span class="swatch" style="background:${r.s.color}"></span>${esc(r.s.name)}</span><span class="num">${fmtPct(r.p)}</span></div>`).join("") : `<div class="muted">–</div>`}`;
        tooltip.hidden = false;
        const tw = tooltip.offsetWidth;
        tooltip.style.left = `${Math.min(window.innerWidth - tw - 8, ev.clientX + 14)}px`;
        tooltip.style.top = `${ev.clientY + 14}px`;
      });
      hit.addEventListener("mouseleave", () => { tooltip.hidden = true; xhair.setAttribute("visibility", "hidden"); });
    };
    return { html: `<div class="chart">${svg}</div>${legend}<p class="muted" style="font-size:.8rem;margin:.4rem 0 0">${esc(t("chartNote"))}</p>`, mount };
  }

  // Start of the current unbroken holding (intervals sorted by valid_from).
  function heldSince(intervals) {
    let since = intervals[intervals.length - 1].from;
    for (let i = intervals.length - 1; i > 0 && intervals[i - 1].to === intervals[i].from; i -= 1) since = intervals[i - 1].from;
    return since;
  }

  // ---------- ticker ----------
  async function renderTicker(ticker) {
    setLoading();
    ticker = ticker.toUpperCase();
    const [positions, events, flags, days] = await Promise.all([
      api(`positions?select=*,${HOLDER}&ticker=eq.${encodeURIComponent(ticker)}&order=valid_from&limit=5000`),
      api(`events?select=*,${HOLDER}&ticker=eq.${encodeURIComponent(ticker)}&order=report_date.desc&limit=300`),
      api(`flags?select=*,${HOLDER}&ticker=eq.${encodeURIComponent(ticker)}&order=report_date.desc&limit=200`),
      reportDays(),
    ]);
    if (!positions.length && !events.length) { view.innerHTML = `<p class="empty">${esc(t("noResults"))}</p>`; return; }
    const lastDay = days.length ? days[0].report_date : positions[positions.length - 1].valid_from;

    const byHolder = new Map();
    for (const p of positions) {
      if (!byHolder.has(p.holder_id)) byHolder.set(p.holder_id, { holder: p.holder, intervals: [] });
      byHolder.get(p.holder_id).intervals.push({ from: p.valid_from, to: p.valid_to, pct: p.pct, shares: p.shares, accounts: p.accounts });
    }
    const current = [...byHolder.values()].map((h) => ({ ...h, cur: h.intervals.find((i) => !i.to) })).filter((h) => h.cur)
      .sort((a, b) => (b.cur.pct || 0) - (a.cur.pct || 0));
    // Chart: holders ranked by largest % ever held; color follows that rank (entity), max 8.
    const ranked = [...byHolder.values()].map((h) => ({ ...h, max: Math.max(...h.intervals.map((i) => i.pct || 0)) }))
      .sort((a, b) => b.max - a.max);
    const charted = ranked.slice(0, 8).map((h, i) => ({ id: h.holder.id, name: h.holder.display_name, color: `var(--s${i + 1})`, intervals: h.intervals }));
    const colorOf = new Map(charted.map((s) => [s.id, s.color]));
    const chart = ownershipChart(charted, lastDay);

    view.innerHTML = `
      <div class="entity-head"><h2 class="mono">${esc(ticker)}</h2>${tickerNames.get(ticker) ? `<span class="facts">${esc(tickerNames.get(ticker))}</span>` : ""}</div>
      <section class="card"><h2>${esc(t("ownershipOverTime"))}</h2>${chart.html}
        ${ranked.length > 8 ? `<p class="muted" style="font-size:.8rem">${esc(t("top8"))}</p>` : ""}</section>
      <div class="grid-2">
        <section class="card"><h2>${esc(t("currentHolders"))}<span class="count">${current.length}</span></h2>
          <div class="table-wrap"><table><thead><tr><th>${esc(t("colHolder"))}</th><th class="r">${esc(t("colSharesNow"))}</th>
            <th class="r">${esc(t("colPctNow"))}</th><th class="r">${esc(t("colAccounts"))}</th><th>${esc(t("colSince"))}</th></tr></thead><tbody>
            ${current.map((h) => `<tr><td>${colorOf.has(h.holder.id) ? `<span class="swatch" style="background:${colorOf.get(h.holder.id)}"></span>` : ""}${holderLink(h.holder)}</td>
              <td class="r num">${fmtInt(h.cur.shares)}</td><td class="r num">${fmtPct(h.cur.pct)}</td><td class="r num">${h.cur.accounts}</td>
              <td class="num">${esc(fmtDate(heldSince(h.intervals)))}</td></tr>`).join("")}
          </tbody></table></div></section>
        <section class="card"><h2>${esc(t("flagsFor"))}<span class="count">${flags.length}</span></h2>${flagList(flags, { showDate: true, showTicker: false })}</section>
      </div>
      <section class="card"><h2>${esc(t("history"))}<span class="count">${events.length}</span></h2>${eventsTable(events, { showTicker: false, showDate: true })}</section>`;
    chart.mount(view.querySelector(".chart"));
  }

  // ---------- holder ----------
  async function renderHolder(id) {
    setLoading();
    const [holders, positions, events, flags, names] = await Promise.all([
      api(`holders?select=*&id=eq.${Number(id)}`),
      api(`positions?select=*&holder_id=eq.${Number(id)}&order=valid_from&limit=5000`),
      api(`events?select=*&holder_id=eq.${Number(id)}&order=report_date.desc&limit=300`),
      api(`flags?select=*&holder_id=eq.${Number(id)}&order=report_date.desc&limit=200`),
      api(`holder_names?select=name,first_seen,last_seen&holder_id=eq.${Number(id)}&order=last_seen.desc`),
    ]);
    const h = holders[0];
    if (!h) { view.innerHTML = `<p class="empty">${esc(t("noResults"))}</p>`; return; }
    const byTicker = new Map();
    for (const p of positions) {
      if (!byTicker.has(p.ticker)) byTicker.set(p.ticker, []);
      byTicker.get(p.ticker).push({ from: p.valid_from, to: p.valid_to, pct: p.pct, shares: p.shares });
    }
    const holdings = [...byTicker].map(([ticker, ivs]) => ({ ticker, cur: ivs.find((i) => !i.to), since: heldSince(ivs) }))
      .filter((x) => x.cur).sort((a, b) => (b.cur.pct || 0) - (a.cur.pct || 0));
    const others = names.filter((n) => n.name !== h.display_name);
    view.innerHTML = `
      <div class="entity-head"><h2>${esc(h.display_name)}</h2>
        <div class="facts"><span>${esc(t(`kind_${h.kind}`))}</span>${h.country ? `<span>${esc(h.country)}</span>` : ""}
          <span>${esc(t("firstSeen"))} ${esc(fmtDate(h.first_seen))}</span><span>${esc(t("lastSeen"))} ${esc(fmtDate(h.last_seen))}</span></div></div>
      ${others.length ? `<p class="muted" style="font-size:.85rem;margin-top:-.4rem">${esc(t("otherNames"))}: ${others.slice(0, 8).map((n) => esc(n.name)).join(" · ")}</p>` : ""}
      <div class="grid-2">
        <section class="card"><h2>${esc(t("holdings"))}<span class="count">${holdings.length}</span></h2>
          ${holdings.length ? `<div class="table-wrap"><table><thead><tr><th>${esc(t("colTicker"))}</th><th>${esc(t("colCompany"))}</th>
            <th class="r">${esc(t("colSharesNow"))}</th><th class="r">${esc(t("colPctNow"))}</th><th>${esc(t("colSince"))}</th></tr></thead><tbody>
            ${holdings.map((x) => `<tr><td>${tickerLink(x.ticker)}</td><td class="muted">${esc(tickerNames.get(x.ticker) || "")}</td>
              <td class="r num">${fmtInt(x.cur.shares)}</td><td class="r num">${fmtPct(x.cur.pct)}</td><td class="num">${esc(fmtDate(x.since))}</td></tr>`).join("")}
          </tbody></table></div>` : `<p class="empty">${esc(t("empty"))}</p>`}</section>
        <section class="card"><h2>${esc(t("flagsFor"))}<span class="count">${flags.length}</span></h2>${flagList(flags, { showDate: true })}</section>
      </div>
      <section class="card"><h2>${esc(t("history"))}<span class="count">${events.length}</span></h2>${eventsTable(events, { showHolder: false, showDate: true })}</section>`;
  }

  // ---------- search ----------
  async function renderSearch(q) {
    setLoading();
    const query = q.trim();
    const pattern = encodeURIComponent(`*${query.replace(/[*,()]/g, " ")}*`);
    const [holders, tickers, companies] = await Promise.all([
      api(`holders?select=id,display_name,kind,last_seen&display_name=ilike.${pattern}&order=last_seen.desc&limit=30`),
      /^[A-Za-z]{1,4}$/.test(query)
        ? api(`tickers?select=ticker&ticker=ilike.${encodeURIComponent(`${query.toUpperCase()}*`)}&limit=200`)
        : Promise.resolve([]),
      api(`tickers?select=ticker&name=ilike.${pattern}&limit=50`),
    ]);
    const tks = [...new Set([...tickers, ...companies].map((r) => r.ticker))].sort();
    if (tks.length === 1 && tks[0] === query.toUpperCase() && !holders.length) { location.hash = `#/ticker/${tks[0]}`; return; }
    view.innerHTML = `<section class="card"><h2>${esc(t("searchResults"))}</h2>
      ${tks.length ? `<h3 class="muted" style="font-size:.85rem">${esc(t("tickers"))}</h3><ul>${tks.map((tk) =>
        `<li>${tickerLink(tk)} <span class="muted">${esc(tickerNames.get(tk) || "")}</span></li>`).join("")}</ul>` : ""}
      ${holders.length ? `<h3 class="muted" style="font-size:.85rem">${esc(t("holders"))}</h3><ul>${holders.map((h) =>
        `<li>${holderLink(h)} <span class="muted">· ${esc(t(`kind_${h.kind}`))} · ${esc(t("lastSeen"))} ${esc(fmtDate(h.last_seen))}</span></li>`).join("")}</ul>` : ""}
      ${!tks.length && !holders.length ? `<p class="empty">${esc(t("noResults"))}</p>` : ""}</section>`;
  }

  document.getElementById("search-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const q = document.getElementById("search-input").value.trim();
    if (q) location.hash = /^[A-Za-z]{4}$/.test(q) ? `#/ticker/${q.toUpperCase()}` : `#/search/${encodeURIComponent(q)}`;
  });

  // ---------- router ----------
  async function route() {
    const parts = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
    const section = parts[0] || "feed";
    document.querySelectorAll(".tabs a[data-route]").forEach((a) =>
      a.classList.toggle("active", a.dataset.route === (section === "day" ? "feed" : section)));
    tooltip.hidden = true;
    try {
      if (section === "flags") await renderFlags();
      else if (section === "movers") await renderMovers();
      else if (section === "ticker" && parts[1]) await renderTicker(parts[1]);
      else if (section === "holder" && parts[1]) await renderHolder(parts[1]);
      else if (section === "search" && parts[1]) await renderSearch(parts[1]);
      else if (section === "day" && parts[1]) await renderFeed(parts[1]);
      else await renderFeed(null);
    } catch (err) {
      setError(err);
    }
    window.scrollTo({ top: 0 });
  }

  async function status() {
    try {
      const days = await reportDays();
      if (days.length) document.getElementById("data-status").textContent = `${t("dataThrough")} ${fmtDate(days[0].report_date)}`;
    } catch (_) { /* ignore */ }
  }

  window.addEventListener("hashchange", route);
  applyStatic();
  loadTickerNames().then(route);
  status();
})();
