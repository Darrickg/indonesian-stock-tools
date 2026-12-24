# Intipaus

*Intip paus*: peek at the whales. Who owns Indonesia's listed companies, and whose stake changed, every trading day. Built from the daily KSEI/IDX "shareholders above 5%" reports, collected since December 2023 and published on GitHub Pages.

- **Today**: the latest report told as stories (one per stock or per whale), a treemap of where whales moved, housekeeping changes kept apart, and every change in a filterable table with CSV export.
  When the same number of shares leaves one holder and turns up with another in the same report, the story says so (`app/explain.js`).
- **Map**: big holders on one side, the companies they own on the other, one line per holding. Companies that share a holder form groups (conglomerates); replay the map on any report day.
- **Explore**: stakes that grew or shrank, clusters, streaks, new whales, exits, free-float squeeze (whales holding 80%+), custody moves (possible pledges) and a ranking by growing stakes.
- **Stock and whale pages**: concentration against the 15% free-float rule and the 92.5% HSC line, ownership over time, custodian accounts, holdings timeline, activity calendar, co-holders, every name a holder was reported under.
- **Watchlist**: star stocks and whales (kept in your browser).
- **Reader**: drop IDX's daily 5% XLSX or PDF to see its changes before the automatic run has loaded it. The file is parsed in the browser with the pipeline's parser and never uploaded.

## How it works

```text
IDX website ──(home runner)──> fetcher/idx_fetch.py ──> raw-file archive (private GitHub releases)
                                                              │
                                     pipeline/run.js ingest <─┘  (GitHub Actions)
                                              │
                                     Supabase Postgres  <── index.html + app/ (static site, read-only api_* functions)
```

1. **Fetch** (`fetcher/idx_fetch.py`, Python + curl_cffi). Lists the daily 5% XLSX files on IDX's *Data Kepemilikan Saham* page and the older PDFs from the announcement search, and downloads anything not archived yet. idx.co.id is behind Cloudflare and blocks GitHub's servers, so this step runs on a self-hosted runner on a home connection.
2. **Archive** (`pipeline/archive.js`). Every original file is kept untouched, named by the report date read from inside it (`5pct-2026-11-26-00126.xlsx`), with a `manifest.json` per month. Storage sits behind an adapter (`pipeline/lib/storage/`) so it can move from GitHub Releases to B2/R2 by config.
3. **Ingest** (`pipeline/lib/ingest.js`). Report days are processed in date order with the shared parser (`fivepercent-parser.js`). Each file is checked (structure, dates, and whether its "before" numbers match the previous day) before anything is stored. History is stored as intervals, so a holding only gets a new row when it changes. A late or corrected file triggers a rebuild from its date.
4. **Analyse** (`pipeline/lib/analysis.js`). Events (new, exit, buy, sell, account shuffle) and flags: new whale, exit, buying/selling streak, big move, account shuffle, crowd, whale spree.
5. **Show** (`index.html`, `app/`). Static ES-module pages (no build step) that call read-only Postgres functions (`pipeline/migrations/008_api.sql`) through Supabase's REST API, one JSON document per page. d3 is loaded only for the map and treemap.

The daily workflow, stale-data alert and data-quality issues live in the private data repo (`indonesian-stock-data`).

## Local development

```bash
npm install
npm test                      # parser regression + pipeline tests (needs fixture files in documents/)
python3 -m http.server 8000   # http://localhost:8000 (reads the live database)
```

Pipeline commands (settings in `.env`, see `pipeline/run.js`):

```bash
node pipeline/run.js migrate                 # apply database migrations
node pipeline/run.js ingest                  # ingest everything new in the archive
node pipeline/run.js ingest --from 2026-06-01   # rebuild history from a date
node pipeline/run.js status                  # days, rejected files, warnings
node pipeline/run.js audit-holders           # holder names and name links worth a human look
SUPABASE_DB_URL=pglite node pipeline/run.js ingest   # in-memory database, for experiments
```

Holder matching can be corrected by hand in `pipeline/holder-overrides.json` (`same` / `separate` name pairs), followed by a rebuild.

The drag-and-drop reader now lives in the **Reader** tab (`#/reader`) of the main site; `/tracker/` links redirect to the main page.

Disclaimer: data comes from public KSEI/IDX reports, holder names are matched automatically, and errors are possible. Not investment advice.
