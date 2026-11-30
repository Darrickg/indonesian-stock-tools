// Watchlist: starred stocks and whales, kept in this browser only.
const KEY = "idx_watch";

function read() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}");
    return { stocks: Array.isArray(v.stocks) ? v.stocks : [], whales: Array.isArray(v.whales) ? v.whales : [] };
  } catch (_) {
    return { stocks: [], whales: [] };
  }
}
function write(v) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (_) { /* storage blocked: stars last for this visit */ }
  memory = v;
}
let memory = read();

export const watchlist = () => memory;
export const isStarred = (type, id) => (type === "stock" ? memory.stocks.includes(id) : memory.whales.some((w) => String(w.id) === String(id)));
export function toggleStar(type, id, name) {
  const v = { stocks: [...memory.stocks], whales: [...memory.whales] };
  if (type === "stock") {
    v.stocks = v.stocks.includes(id) ? v.stocks.filter((s) => s !== id) : [...v.stocks, id];
  } else {
    v.whales = v.whales.some((w) => String(w.id) === String(id)) ? v.whales.filter((w) => String(w.id) !== String(id)) : [...v.whales, { id: Number(id), name }];
  }
  write(v);
  return isStarred(type, id);
}
