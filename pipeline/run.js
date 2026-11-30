#!/usr/bin/env node
"use strict";

// Pipeline entry point.
//   node pipeline/run.js migrate
//   node pipeline/run.js ingest [--from YYYY-MM-DD] [--max-days N] [--summary-file FILE]
//   node pipeline/run.js digest [--date YYYY-MM-DD] [--lang id|en] [--telegram]
//   node pipeline/run.js status
//   node pipeline/run.js audit-holders     names and links worth a human look
//
// Env: SUPABASE_DB_URL (or "pglite" for an in-memory database), plus the
// archive settings read by pipeline/lib/storage (ARCHIVE_BACKEND, ...).

const { loadEnv } = require("./lib/env");
const { connect } = require("./lib/db");
const { migrate } = require("./lib/migrate");
const { ingest } = require("./lib/ingest");
const { createStorage } = require("./lib/storage");

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function status(db) {
  const q = async (sql) => (await db.query(sql)).rows;
  const [days] = await q("select count(*) as n, min(report_date) as first, max(report_date) as last from report_days");
  const files = await q("select status, count(*) as n from source_files group by 1 order by 1");
  const rejected = await q(
    "select report_date, asset_name, error from source_files where status = 'rejected' order by report_date desc limit 20",
  );
  const warnings = await q(
    `select report_date, asset_name, checks->'warnings' as warnings from source_files
     where status = 'ingested' and jsonb_array_length(coalesce(checks->'warnings', '[]'::jsonb)) > 0
     order by report_date desc limit 20`,
  );
  // Report days whose file compares against a day we don't have (IDX never
  // listed it, or it was rejected).
  const gaps = await q(
    `select r.prev_date as missing, r.report_date as noticed_on from report_days r
     where r.prev_date is not null and not exists (select 1 from report_days p where p.report_date = r.prev_date)
     and r.report_date > (select min(report_date) from report_days) order by 1`,
  );
  return { days, files, rejected, gaps, warnings };
}

// Holder identity review: unreadable display names, continuity links whose
// name shares no word with the holder (renames or mistakes; add mistakes to
// pipeline/holder-overrides.json "separate"), and links refused for lack of
// evidence on recent days.
async function auditHolders(db) {
  const { isReadableName, namesOverlap } = require("./lib/holders");
  const holders = (await db.query("select id, display_name, kind, last_seen from holders")).rows;
  const unreadable = holders.filter((h) => !isReadableName(h.display_name))
    .map((h) => ({ id: h.id, name: h.display_name, last_seen: h.last_seen }));
  const links = (await db.query(
    `select a.alias_key, a.linked_on, a.detail, h.id, h.display_name from holder_aliases a join holders h on h.id = a.holder_id
     where a.reason = 'continuity' and a.detail->>'shares' is not null order by a.linked_on`,
  )).rows;
  const unrelatedLinks = links.filter((l) => !namesOverlap(l.alias_key, l.display_name))
    .map((l) => ({ name: l.alias_key, holder: l.display_name, holder_id: l.id, ticker: l.detail.ticker, shares: l.detail.shares, linked_on: l.linked_on }));
  const refused = (await db.query(
    `select report_date, checks->'unlinked_names' as names from source_files
     where status = 'ingested' and jsonb_array_length(coalesce(checks->'unlinked_names', '[]'::jsonb)) > 0
     order by report_date desc limit 30`,
  )).rows.flatMap((r) => r.names.map((n) => ({ date: r.report_date, ...n })));
  return { holders: holders.length, unreadable, unrelated_links: unrelatedLinks, refused_links: refused };
}

async function main() {
  loadEnv();
  const cmd = process.argv[2];
  const db = await connect();
  try {
    if (cmd === "migrate") {
      await migrate(db, console.log);
    } else if (cmd === "ingest") {
      const summary = await ingest({
        db,
        storage: createStorage(),
        from: arg("--from") || null,
        maxDays: arg("--max-days") ? Number(arg("--max-days")) : Infinity,
      });
      console.log(JSON.stringify(summary));
      if (arg("--summary-file")) {
        require("fs").writeFileSync(arg("--summary-file"), JSON.stringify(summary, null, 1));
      }
      if (process.env.GITHUB_STEP_SUMMARY) {
        const fs = require("fs");
        const lines = [`### Ingest`, `- days ingested: ${summary.days}`, `- events: ${summary.events}`,
          `- flags: ${summary.flags}`, `- rejected files: ${summary.rejected}`];
        for (const w of summary.warnings) {
          lines.push(`- ⚠️ ${w.date} ${w.file}: ${w.warnings.join("; ")}`);
        }
        fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
      }
    } else if (cmd === "digest") {
      // Print (and optionally post) the digest for the latest or a given day.
      // Only posts when the day is recent, so backfills never spam the channel.
      const { buildDigest, postTelegram } = require("./lib/digest");
      const digest = await buildDigest(db, { date: arg("--date") || null, lang: arg("--lang") || "id" });
      if (!digest) {
        console.log("no report days yet");
      } else {
        console.log(digest.text);
        const ageDays = (Date.now() - Date.parse(`${digest.date}T00:00:00Z`)) / 86400000;
        if (process.argv.includes("--telegram")) {
          const token = process.env.TELEGRAM_BOT_TOKEN;
          const chatId = process.env.TELEGRAM_CHAT_ID;
          if (!token || !chatId) {
            console.log("TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not set; not posting");
          } else if (ageDays > 4 && !arg("--date")) {
            console.log(`latest day ${digest.date} is ${Math.floor(ageDays)} days old; not posting`);
          } else {
            await postTelegram(digest.text, { token, chatId });
            console.log("posted to Telegram");
          }
        }
      }
    } else if (cmd === "audit-holders") {
      console.log(JSON.stringify(await auditHolders(db), null, 1));
    } else if (cmd === "status") {
      console.log(JSON.stringify(await status(db), null, 1));
    } else {
      console.error("usage: run.js migrate | ingest [--from DATE] [--max-days N] | digest [--date D] [--lang L] [--telegram] | status | audit-holders");
      process.exitCode = 2;
    }
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err.stack || err);
  process.exitCode = 1;
});
