// Search: stocks by code or company name, holders by any name they were reported under.
import { t } from "../i18n.js";
import { rpc } from "../api.js";
import { esc, fmtDate, stockLink, whaleLink, kindTag } from "../format.js";
import { section, emptyBox } from "../ui.js";

export async function render(el, args, params, ctx) {
  const q = (args[0] || "").trim();
  const input = document.getElementById("search-input");
  if (input && !input.value) input.value = q;
  const res = await rpc("api_search", { q });
  if (!ctx.isCurrent()) return;
  if (res.tickers.length === 1 && !res.holders.length) {
    location.replace(`#/stock/${res.tickers[0][0]}`);
    return;
  }
  el.innerHTML = `<div class="page-head"><h1>${esc(t("searchTitle"))}: “${esc(q)}”</h1></div>
    ${!res.tickers.length && !res.holders.length ? emptyBox(t("noResults")) : ""}
    <div class="grid-2">
      ${res.tickers.length ? section(t("tickers"), `<ul class="search-list">${res.tickers.slice(0, 60).map(([tk, name, last]) =>
        `<li>${stockLink(tk)} <span>${esc(name || "")}</span> <span class="muted small">${esc(t("lastSeen"))} ${esc(fmtDate(last))}</span></li>`).join("")}</ul>`, { count: res.tickers.length }) : ""}
      ${res.holders.length ? section(t("holders"), `<ul class="search-list">${res.holders.map(([id, name, kind, last, matched]) =>
        `<li>${whaleLink(id, name)} ${kindTag(kind)}${matched ? `<br><span class="muted small">${esc(t("alsoKnownAs"))} “${esc(matched)}”</span>` : ""}
          <span class="muted small">${esc(t("lastSeen"))} ${esc(fmtDate(last))}</span></li>`).join("")}</ul>`, { count: res.holders.length }) : ""}
    </div>`;
}
