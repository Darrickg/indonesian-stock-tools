# Indonesian Stock Tools

Tools for analysing Indonesian stocks, published on GitHub Pages.

- **5% file reader** (`index.html`): drop an IDX/KSEI "holders above 5%" PDF or XLSX and see the ownership changes, grouped by ticker and owner. Parsing happens in the browser; files never leave your machine.
- **Whale tracker** (`tracker/`): the same reports collected every trading day since December 2023, so you can see history: new 5% holders, exits, buying and selling streaks, several whales moving in one stock, and one whale moving across many stocks. Pages per ticker and per holder.

## How the whale tracker works

```text
IDX website ──(home runner)──> fetcher/idx_fetch.py ──> raw-file archive (private GitHub releases)
                                                              │
                                     pipeline/run.js ingest <─┘  (GitHub Actions)
                                              │
                                     Supabase Postgres  <── tracker/ (static pages, read-only key)
```

1. **Fetch** (`fetcher/idx_fetch.py`, Python + curl_cffi). Lists the daily 5% XLSX files on IDX's *Data Kepemilikan Saham* page and the older PDFs from the announcement search, and downloads anything not archived yet. idx.co.id is behind Cloudflare and blocks GitHub's servers, so this step runs on a self-hosted runner on a home connection.
2. **Archive** (`pipeline/archive.js`). Every original file is kept untouched, named by the report date read from inside it (`5pct-2026-11-26-00126.xlsx`), with a `manifest.json` per month. Storage sits behind an adapter (`pipeline/lib/storage/`) so it can move from GitHub Releases to B2/R2 by config.
3. **Ingest** (`pipeline/lib/ingest.js`). Report days are processed in date order with the same parser the browser uses. Each file is checked (structure, dates, and whether its "before" numbers match the previous day) before anything is stored. History is stored as intervals, so a holding only gets a new row when it changes. A late or corrected file triggers a rebuild from its date.
4. **Analyse** (`pipeline/lib/analysis.js`). Events (new, exit, buy, sell, account shuffle) and flags: new whale, exit, buying/selling streak, big move, account shuffle, crowd, whale spree.
5. **Show** (`tracker/`). Static pages that read the results through Supabase's REST API with a read-only key.

The daily workflow, stale-data alert and data-quality issues live in the private data repo (`indonesian-stock-data`).

## Local development

```bash
npm install
npm test                      # parser regression + pipeline tests (needs fixture files in documents/)
python3 -m http.server 8000   # http://localhost:8000 and http://localhost:8000/tracker/
```

Pipeline commands (settings in `.env`, see `pipeline/run.js`):

```bash
node pipeline/run.js migrate                 # apply database migrations
node pipeline/run.js ingest                  # ingest everything new in the archive
node pipeline/run.js ingest --from 2026-06-01   # rebuild history from a date
node pipeline/run.js status                  # days, rejected files, warnings
SUPABASE_DB_URL=pglite node pipeline/run.js ingest   # in-memory database, for experiments
```

Disclaimer: data comes from public KSEI/IDX reports, holder names are matched automatically, and errors are possible. Not investment advice.
