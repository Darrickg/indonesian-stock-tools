// Hash route helpers shared by the router and pages (#/page/arg?key=value).
export function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  return { parts, params: new URLSearchParams(query) };
}

// Update query parameters of the current route without a new history entry
// or a re-render.
export function setParams(updates) {
  const { parts, params } = parseHash();
  for (const [k, v] of Object.entries(updates)) {
    if (v === null || v === undefined || v === "") params.delete(k);
    else params.set(k, v);
  }
  const q = params.toString();
  history.replaceState(null, "", `#/${parts.map(encodeURIComponent).join("/")}${q ? `?${q}` : ""}`);
}
