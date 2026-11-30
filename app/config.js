// Public Supabase settings. The publishable key only allows the read-only
// access granted in pipeline/migrations (RLS select policies and the api_*
// functions); it is safe to ship to browsers.
export const SUPABASE_URL = "https://lyqfqkidpzcvfimvoksi.supabase.co";
export const SUPABASE_KEY = "sb_publishable_kZYWYyQuMx_hSwtkCzF6tw_dnsmLAxF";
// d3 is only loaded by the pages that need layouts (map, treemap).
export const D3_URL = "https://cdn.jsdelivr.net/npm/d3@7.9.0/+esm";
