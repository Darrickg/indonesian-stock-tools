// Holder kinds that often hold for others, left out of the list next to the map.
export const EXCLUDED = new Set(["nominee", "government", "fund"]);

// Every holder with two or more companies, most companies first, each with its
// tickers from the biggest stake down. This is the list next to the map.
export function holdersWithSeveral(edges, holderInfo, includeAll) {
  const byHolder = new Map();
  for (const e of edges) {
    if (!byHolder.has(e.hid)) byHolder.set(e.hid, []);
    byHolder.get(e.hid).push(e);
  }
  const total = (h) => h.rows.reduce((sum, e) => sum + e.pct, 0);
  return [...byHolder].map(([hid, rows]) => ({ hid, ...holderInfo.get(hid), rows: rows.sort((a, b) => b.pct - a.pct || a.tk.localeCompare(b.tk)) }))
    .filter((h) => h.rows.length > 1 && (includeAll || !EXCLUDED.has(h.kind)))
    .sort((a, b) => b.rows.length - a.rows.length || total(b) - total(a) || a.hid - b.hid);
}
