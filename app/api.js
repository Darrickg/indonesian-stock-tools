// Supabase RPC client: one JSON document per call, cached per page load.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const cache = new Map();

export function rpc(name, params = {}) {
  const key = `${name}:${JSON.stringify(params)}`;
  if (!cache.has(key)) {
    const p = fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(params),
    }).then(async (r) => {
      if (!r.ok) throw new Error(`${name}: ${r.status} ${await r.text()}`);
      return r.json();
    });
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return cache.get(key);
}

// Report days as objects, newest last.
export async function meta() {
  const m = await rpc("api_meta");
  if (!m.daysParsed) {
    m.daysParsed = m.days.map(([date, events, flags, balance, format, positions]) => ({ date, events, flags, balance, format, positions }));
    m.dates = m.daysParsed.map((d) => d.date);
  }
  return m;
}
