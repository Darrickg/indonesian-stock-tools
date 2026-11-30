// Reader: drop an IDX 5% XLSX or PDF and see its changes right away, parsed in
// the browser with the pipeline's own parser. Useful when a new file is out but
// the automatic run hasn't loaded it yet. Nothing is uploaded.
import { t } from "../i18n.js";
import { meta } from "../api.js";
import { esc, fmtInt, fmtSigned, fmtPct, fmtDate, signClass, stockLink } from "../format.js";
import { section, dataTable, emptyBox } from "../ui.js";

const IDX_PAGE = "https://www.idx.co.id/id/perusahaan-tercatat/data-kepemilikan-saham/";

// Kept across re-renders (language switch, coming back to the tab).
let last = null; // { name, payload }
let worker = null;
let job = null;
let nextId = 1;

function version() {
  const s = document.querySelector('script[src*="app/main.js"]');
  return s ? new URL(s.src).search : "";
}

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL(`../reader-worker.js${version()}`, import.meta.url));
  worker.onmessage = (ev) => {
    const msg = ev.data || {};
    if (!job || msg.jobId !== job.id) return;
    if (msg.type === "progress") job.onStep(msg.step);
    else if (msg.type === "result") { job.resolve(msg.payload); job = null; }
    else if (msg.type === "error") { job.reject(new Error(msg.error)); job = null; }
  };
  worker.onerror = () => {
    if (job) { job.reject(new Error("WORKER")); job = null; }
    worker = null;
  };
  return worker;
}

function fileKind(file) {
  const name = (file.name || "").toLowerCase();
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (name.endsWith(".xlsx") || file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") return "xlsx";
  return "";
}

async function parse(file, kind, onStep) {
  if (job) throw new Error("BUSY");
  const w = getWorker();
  const buffer = await file.arrayBuffer();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    job = { id, resolve, reject, onStep };
    w.postMessage({ type: "parse", jobId: id, fileKind: kind, buffer }, [buffer]);
  });
}

// One row per holder: the combined total when the holder has several accounts.
function rowsOf(payload) {
  return payload.groups.map((g) => {
    const main = g.total || g.entries[0] || {};
    return {
      ticker: g.ticker,
      owner: g.owner || "–",
      country: g.country || "",
      shares: main.shares_owned,
      sharesChange: main.shares_change,
      pct: main.pct_owned,
      pctChange: main.pct_change,
      entries: g.entries,
      adjust: isAdjust(main),
    };
  });
}

// Same rule as the pipeline's corporate-action check: shares ×1.5+ (or ÷1.5+)
// with an unchanged % is a split or bonus shares, not a trade.
function isAdjust(e) {
  const after = e.shares_owned;
  const before = after - (e.shares_change || 0);
  if (!before || !after || e.pct_change === null || e.pct_change === undefined) return false;
  const ratio = after / before;
  return Math.abs(e.pct_change) < 0.02 && (ratio >= 1.5 || ratio <= 1 / 1.5);
}

const pctMove = (p, shares) => {
  if (p === null || p === undefined) return "–";
  if (Math.abs(p) < 0.005 && shares) return shares > 0 ? "+<0.01" : "−<0.01";
  return `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p).toFixed(2)}`;
};

function accountsCell(r) {
  if (r.entries.length < 2) return `<span class="muted">${esc(r.entries[0] ? r.entries[0].sekuritas || "–" : "–")}</span>`;
  return `<details class="accounts"><summary>${esc(t("readerAccounts", r.entries.length))}</summary><ul>${r.entries.map((e) =>
    `<li><span>${esc(e.sekuritas || "–")}</span><span class="num">${esc(fmtInt(e.shares_owned))}
      <span class="${signClass(e.shares_change)}">${e.shares_change ? `(${esc(fmtSigned(e.shares_change))})` : ""}</span></span></li>`).join("")}</ul></details>`;
}

function dateNote(payload, m) {
  const d = payload.reportDate;
  const latest = m && m.latest;
  const onSite = d && m && m.dates && m.dates.includes(d);
  const head = d ? `<p class="reader-date"><strong>${esc(t("readerReportFor", fmtDate(d)))}${payload.prevDate ? ` · ${esc(t("readerComparedTo", fmtDate(payload.prevDate)))}` : ""}</strong>
    ${onSite ? `<br><a href="${d === latest ? "#/" : `#/day/${esc(d)}`}">${esc(t("readerOnSite"))}</a>` : ""}</p>` : "";
  if (onSite) return head;
  // Not on the site yet (or unknown): say what this quick read can't show.
  const lines = [];
  if (d && latest && d > latest) lines.push(t("readerNewer", fmtDate(latest)));
  if (payload.prevDate && latest && payload.prevDate > latest) lines.push(t("readerGap", fmtDate(latest), fmtDate(d)));
  lines.push(t("readerPartial"));
  return `${head}<div class="notice" role="note"><p class="notice-title">${esc(t("readerProcessingTitle"))}</p>${lines.map((l) => `<p>${esc(l)}</p>`).join("")}</div>`;
}

function drawResults(el, m) {
  const out = el.querySelector("#reader-out");
  if (!last) { out.innerHTML = ""; return; }
  const { payload, name } = last;
  const rows = rowsOf(payload);
  const s = payload.summary || {};
  const buyers = rows.filter((r) => r.sharesChange > 0 && !r.adjust).length;
  const sellers = rows.filter((r) => r.sharesChange < 0 && !r.adjust).length;
  out.innerHTML = `${dateNote(payload, m)}
    <div class="kpis reader-kpis">
      ${[["readerHolders", rows.length, ""], ["readerBuying", buyers, "pos"], ["readerSelling", sellers, "neg"], ["readerStocks", s.tickers, ""], ["readerRows", s.total_rows, "muted"]]
        .map(([k, v, cls]) => `<div class="kpi"><div class="kpi-label">${esc(t(k))}</div><div class="kpi-value ${cls}">${esc(fmtInt(v))}</div></div>`).join("")}
    </div>
    ${section(t("readerChanges"), `<input type="search" id="reader-filter" class="filter-input" placeholder="${esc(t("readerFilter"))}" aria-label="${esc(t("readerFilter"))}"><div id="reader-table"></div>`,
      { count: rows.length, help: t("readerChangesHelp", name) })}`;
  const tableEl = out.querySelector("#reader-table");
  const draw = (q) => {
    const needle = q.trim().toUpperCase();
    const shown = needle ? rows.filter((r) => r.ticker.toUpperCase().includes(needle) || r.owner.toUpperCase().includes(needle)) : rows;
    dataTable(tableEl, {
      columns: [
        { label: t("colTicker"), html: (r) => stockLink(r.ticker), sort: (r) => r.ticker, csv: (r) => r.ticker },
        { label: t("colHolder"), html: (r) => `${esc(r.owner)}${r.country ? ` <span class="muted">${esc(r.country)}</span>` : ""}`, sort: (r) => r.owner, csv: (r) => r.owner },
        { label: t("colShares"), cls: "r num", html: (r) => esc(fmtInt(r.shares)), sort: (r) => r.shares, csv: (r) => r.shares },
        { label: t("colChange"), cls: "r num", html: (r) => `<span class="${r.adjust ? "muted" : signClass(r.sharesChange)}">${esc(fmtSigned(r.sharesChange))}</span>`, sort: (r) => r.sharesChange, csv: (r) => r.sharesChange },
        { label: t("colPct"), cls: "r num", html: (r) => esc(fmtPct(r.pct)), sort: (r) => r.pct, csv: (r) => r.pct },
        { label: t("colPts"), cls: "r num", html: (r) => (r.adjust ? `<span class="ev ev-adjust" title="${esc(t("readerAdjustHelp"))}">${esc(t("ev_adjust"))}</span>`
          : `<span class="${signClass(r.pctChange || r.sharesChange)}">${esc(pctMove(r.pctChange, r.sharesChange))}</span>`), sort: (r) => r.pctChange, csv: (r) => r.pctChange },
        { label: t("readerAccountsCol"), html: accountsCell, sort: (r) => r.entries.length, csv: (r) => r.entries.map((e) => e.sekuritas).join(" | ") },
      ],
      rows: shown, sortBy: 3, limit: 100, csvName: `idx-5pct-${payload.reportDate || "file"}.csv`,
    });
  };
  draw("");
  out.querySelector("#reader-filter").addEventListener("input", (ev) => draw(ev.target.value));
}

export async function render(el, args, params, ctx) {
  const m = await meta().catch(() => null);
  if (!ctx.isCurrent()) return;
  el.innerHTML = `<div class="page-head"><h1>${esc(t("readerTitle"))}</h1>
      <p class="help">${esc(t("readerHelp"))} <a href="${IDX_PAGE}" target="_blank" rel="noopener noreferrer">${esc(t("readerSource"))}</a></p></div>
    <label class="dropzone" id="dropzone" tabindex="0">
      <input type="file" id="reader-file" accept=".pdf,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden>
      <span class="dz-icon" aria-hidden="true">⇪</span>
      <strong>${esc(t("readerDrop"))}</strong>
      <span class="muted">${esc(t("readerDropSub"))}</span>
    </label>
    <p class="reader-status" id="reader-status" role="status" aria-live="polite"></p>
    <div id="reader-out"></div>`;
  const zone = el.querySelector("#dropzone");
  const input = el.querySelector("#reader-file");
  const status = el.querySelector("#reader-status");
  const setStatus = (text, cls = "") => { status.textContent = text; status.className = `reader-status ${cls}`; };

  async function handle(file) {
    const kind = fileKind(file);
    if (!kind) { setStatus(t("readerWrongType"), "neg"); return; }
    zone.classList.add("busy");
    last = null;
    el.querySelector("#reader-out").innerHTML = "";
    setStatus(t("readerReading", file.name));
    try {
      const payload = await parse(file, kind, (step) => setStatus(t(`readerStep_${step}`)));
      last = { name: file.name, payload };
      if (!payload.groups.length) setStatus(t("readerNoChanges"));
      else setStatus("");
      drawResults(el, m);
    } catch (err) {
      console.error(err);
      const code = err && err.message;
      setStatus(code === "BUSY" ? t("readerBusy") : code === "NO_ROWS" || /Invalid PDF|password|zip|end of central/i.test(code || "")
        ? t("readerNotIdx") : code === "WORKER" ? t("readerCrashed") : t("readerFailed", code || ""), "neg");
    } finally {
      zone.classList.remove("busy");
      input.value = "";
    }
  }

  input.addEventListener("change", () => { if (input.files[0]) handle(input.files[0]); });
  zone.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); input.click(); }
  });
  zone.addEventListener("dragover", (ev) => { ev.preventDefault(); zone.classList.add("over"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", (ev) => {
    ev.preventDefault();
    zone.classList.remove("over");
    const [file] = ev.dataTransfer.files;
    if (file) handle(file);
  });
  if (last) drawResults(el, m);
  else el.querySelector("#reader-out").innerHTML = emptyBox(t("readerPrivacy"));
}
