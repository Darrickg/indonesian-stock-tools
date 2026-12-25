// Shared UI pieces: sections, tooltip, sortable tables with CSV export, stars, flag lists.
import { t, getLang } from "./i18n.js";
import { esc, fmtDate, sevBadge, ruleName, stockLink, whaleLink } from "./format.js";
import { isStarred } from "./store.js";

export const view = () => document.getElementById("view");
export const loading = () => `<p class="state">${esc(t("loading"))}</p>`;
export const errorBox = () => `<p class="state error">${esc(t("error"))}</p>`;
export const emptyBox = (msg) => `<p class="state">${esc(msg || t("empty"))}</p>`;

export function section(title, body, { count, help, actions = "", id = "", cls = "" } = {}) {
  return `<section class="card ${cls}"${id ? ` id="${id}"` : ""}>
    <header class="card-head"><h2>${esc(title)}${count !== undefined ? `<span class="count">${esc(count)}</span>` : ""}</h2>${actions}</header>
    ${help ? `<p class="help">${esc(help)}</p>` : ""}${body}</section>`;
}

// ---------- tooltip ----------
const tip = () => document.getElementById("tooltip");
export function showTip(html, ev) {
  const el = tip();
  el.innerHTML = html;
  el.hidden = false;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const x = Math.min(window.innerWidth - w - 8, ev.clientX + 14);
  const y = ev.clientY + 14 + h > window.innerHeight ? ev.clientY - h - 10 : ev.clientY + 14;
  el.style.left = `${Math.max(8, x)}px`;
  el.style.top = `${Math.max(8, y)}px`;
}
export const hideTip = () => { tip().hidden = true; };

// ---------- stars ----------
export function starButton(type, id, name) {
  const on = isStarred(type, id);
  return `<button type="button" class="star${on ? " on" : ""}" data-star="${type}" data-id="${esc(id)}" data-name="${esc(name || "")}"
    aria-pressed="${on}" title="${esc(t(on ? "unstar" : "star"))}" aria-label="${esc(t(on ? "unstar" : "star"))}">${on ? "★" : "☆"}</button>`;
}

// ---------- chips ----------
export function chips(group, options, current) {
  return `<div class="chips" role="group">${options.map(([value, label]) =>
    `<button type="button" class="chip" data-chip="${esc(group)}" data-value="${esc(value)}" aria-pressed="${String(value) === String(current)}">${esc(label)}</button>`).join("")}</div>`;
}

// ---------- CSV ----------
export function downloadCsv(filename, header, rows) {
  const cell = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = [header, ...rows].map((r) => r.map(cell).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([`﻿${text}`], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- sortable table ----------
// csvExtra: columns ({ label, csv }) that go in the CSV only.
// columns: [{ label, cls, html(row), sort(row) -> number|string, csv(row), m }]
// When columns carry m, each row becomes a short block on a phone: "lead" and
// "main" share the first line, "name" gets its own, "sub" cells follow with
// their label.
export function dataTable(el, { columns, rows, sortBy = null, desc = true, limit = 50, csvName = null, csvExtra = [] }) {
  let key = sortBy;
  let dir = desc ? -1 : 1;
  let shown = limit;
  const draw = () => {
    const col = columns[key];
    const sorted = col && col.sort ? [...rows].sort((a, b) => {
      const va = col.sort(a);
      const vb = col.sort(b);
      if (va === vb) return 0;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      return (va < vb ? -1 : 1) * dir;
    }) : rows;
    const visible = sorted.slice(0, shown);
    el.innerHTML = rows.length ? `<div class="table-wrap"><table${columns.some((c) => c.m) ? ' class="stack"' : ""}><thead><tr data-by="${esc(t("sortBy"))}">${columns.map((c, i) => {
      const label = esc(c.label);
      if (!c.sort) return `<th class="${c.cls || ""}">${label}</th>`;
      const state = i === key ? (dir < 0 ? "descending" : "ascending") : "none";
      return `<th class="${c.cls || ""}" aria-sort="${state}"><button type="button" data-sort="${i}">${label}${i === key ? (dir < 0 ? " ↓" : " ↑") : ""}</button></th>`;
    }).join("")}</tr></thead><tbody>${visible.map((r) => `<tr>${columns.map((c) => `<td class="${c.cls || ""}"${c.m ? ` data-m="${c.m}" data-label="${esc(c.label)}"` : ""}>${c.html(r)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
      <div class="table-foot">${sorted.length > shown ? `<button type="button" class="link-btn" data-more>${esc(t("showAll", sorted.length))}</button>` : ""}
      ${csvName ? `<button type="button" class="link-btn" data-csv>${esc(t("exportCsv"))}</button>` : ""}</div>` : emptyBox();
    el.querySelectorAll("[data-sort]").forEach((b) => b.addEventListener("click", () => {
      const i = Number(b.dataset.sort);
      dir = i === key ? -dir : -1;
      key = i;
      draw();
    }));
    const more = el.querySelector("[data-more]");
    if (more) more.onclick = () => { shown = Infinity; draw(); };
    const csv = el.querySelector("[data-csv]");
    if (csv) {
      csv.onclick = () => downloadCsv(csvName, [...columns, ...csvExtra].map((c) => c.label),
        sorted.map((r) => [...columns, ...csvExtra].map((c) => (c.csv ? c.csv(r) : c.sort ? c.sort(r) : ""))));
    }
  };
  draw();
  return draw; // redraws with the reader's sorting kept
}

// ---------- matching shares ----------
// The line under a change whose shares turned up with, or came from, another
// holder in the same report. m comes from matchesByEvent in explain.js.
export function matchNote(m, nameOf = (e) => e.holder_name) {
  if (!m) return "";
  const names = (list) => list.map(nameOf).join(` ${t("and")} `);
  if (m.plus.length) return t(m.out ? "ex_to_sum" : "ex_from_sum", names(m.others), names(m.plus));
  return t(`${m.out ? "ex_to" : "ex_from"}${m.others.length > 1 ? "_all" : ""}`, names(m.others));
}
export const matchLine = (note) => (note ? `<div class="ev-match">${esc(note)}</div>` : "");

// ---------- flags ----------
const SEV = { high: 0, notable: 1, info: 2 };
export function flagText(f) {
  return window.FlagText.flagText({ rule: f.rule, ticker: f.ticker, detail: f.detail, title: f.title, holder_name: f.holder_name || "" }, getLang());
}
export function flagList(flags, { showDate = false, limit = 12 } = {}) {
  if (!flags.length) return emptyBox();
  const sorted = [...flags].sort((a, b) => (showDate ? String(b.date).localeCompare(String(a.date)) : 0)
    || SEV[a.severity] - SEV[b.severity] || ((b.detail && b.detail.points) || 0) - ((a.detail && a.detail.points) || 0));
  const item = (f) => `<li>${sevBadge(f.severity)}<div><div>${esc(flagText(f))}</div>
    <div class="meta">${esc(ruleName(f.rule))}${f.ticker ? `, ${stockLink(f.ticker)}` : ""}${f.holder_id ? `, ${whaleLink(f.holder_id, f.holder_name)}` : ""}${showDate ? `, ${esc(fmtDate(f.date))}` : ""}</div></div></li>`;
  const head = sorted.slice(0, limit);
  const rest = sorted.slice(limit);
  return `<ul class="flags">${head.map(item).join("")}</ul>${rest.length ? `<details class="more"><summary>${esc(t("showAll", sorted.length))}</summary><ul class="flags">${rest.map(item).join("")}</ul></details>` : ""}`;
}
