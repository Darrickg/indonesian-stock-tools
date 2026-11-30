"use strict";

// Integration test: real fixture files -> local archive -> ingest into an
// in-memory Postgres (PGlite). Skipped when the fixtures are not present.

const test = require("node:test");
const assert = require("node:assert");
const { connect } = require("../../pipeline/lib/db");
const { ingest } = require("../../pipeline/lib/ingest");
const { LocalStorage } = require("../../pipeline/lib/storage/local");
const { buildFixtureArchive, fixtureFiles } = require("../helpers/fixture-archive");

const NOV = fixtureFiles((f) => /peng-2026-11-2\d-/.test(f));
const skip = NOV.length < 5 ? "November 2026 fixtures not available" : false;
const quiet = () => {};

async function snapshot(db) {
  const q = async (sql) => (await db.query(sql)).rows;
  return {
    days: await q("select report_date, holders, positions, events, flags from report_days order by 1"),
    positions: await q(`select h.holder_key, p.ticker, p.valid_from, p.valid_to, p.shares, p.pct
      from positions p join holders h on h.id = p.holder_id order by 1, 2, 3`),
    events: await q(`select e.report_date, e.ticker, h.holder_key, e.kind, e.delta
      from events e join holders h on h.id = e.holder_id order by 1, 2, 3`),
    flags: await q(`select f.report_date, f.rule, f.ticker, f.title from flags f order by 1, 2, 3, 4`),
  };
}

test("ingests November fixtures, is idempotent, and rebuilds when an earlier day arrives late", { skip, timeout: 300000 }, async () => {
  // Full run with all five days.
  const all = await buildFixtureArchive(NOV);
  const dbAll = await connect("pglite");
  const summary = await ingest({ db: dbAll, storage: all.storage, log: quiet });
  assert.strictEqual(summary.days, 5);
  assert.strictEqual(summary.rejected, 0);
  const expected = await snapshot(dbAll);
  assert.deepStrictEqual(expected.days.map((d) => d.report_date),
    ["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]);

  // Clipped-thousands values must come through as real share counts.
  const kdtn = (await dbAll.query(`select e.delta from events e join holders h on h.id = e.holder_id
    where e.report_date = '2026-11-20' and e.ticker = 'KDTN' and h.display_name = 'PT PUTRASAKTI MANDIRI'`)).rows;
  assert.deepStrictEqual(kdtn, [{ delta: 551600 }]);
  const yule = (await dbAll.query(`select e.delta from events e join holders h on h.id = e.holder_id
    where e.report_date = '2026-11-24' and e.ticker = 'YULE' and h.display_name = 'PT GEMA BUANA INDONESIA'`)).rows;
  assert.deepStrictEqual(yule, [{ delta: 110900 }]);

  // Consecutive days: the file's own "before" numbers match our history.
  const checks = (await dbAll.query(`select report_date, checks from source_files order by report_date`)).rows;
  for (const row of checks.slice(1)) {
    assert.ok(row.checks.continuity, `continuity checked on ${row.report_date}`);
    assert.ok(row.checks.continuity.rate < 0.05, `continuity ${row.checks.continuity.rate} on ${row.report_date}`);
  }

  // The digest summarizes the latest day in both languages.
  const { buildDigest } = require("../../pipeline/lib/digest");
  const digestId = await buildDigest(dbAll, { lang: "id" });
  assert.strictEqual(digestId.date, "2026-11-26");
  assert.match(digestId.text, /Intipaus — 26 November 2026/);
  assert.match(digestId.text, /#\/day\/2026-11-26/);
  const digestEn = await buildDigest(dbAll, { lang: "en", date: "2026-11-24" });
  assert.match(digestEn.text, /Intipaus — 24 November 2026/);

  // Re-running changes nothing.
  const again = await ingest({ db: dbAll, storage: all.storage, log: quiet });
  assert.strictEqual(again.days, 0);
  assert.deepStrictEqual(await snapshot(dbAll), expected);
  await dbAll.close();

  // Late arrival: ingest 23-26 first, then add the 20th; history is rebuilt
  // and ends up identical to the full run.
  const partial = await buildFixtureArchive(NOV.filter((f) => !f.includes("2026-11-20")));
  const db = await connect("pglite");
  const first = await ingest({ db, storage: partial.storage, log: quiet });
  assert.strictEqual(first.days, 4);
  const late = await buildFixtureArchive(NOV.filter((f) => f.includes("2026-11-20")), partial.dir);
  const storage = new LocalStorage(late.dir);
  const second = await ingest({ db, storage, log: quiet });
  assert.strictEqual(second.days, 5);
  const rebuilt = await snapshot(db);
  assert.deepStrictEqual(rebuilt.days.map((d) => d.report_date), expected.days.map((d) => d.report_date));
  assert.deepStrictEqual(rebuilt.events, expected.events);
  assert.deepStrictEqual(rebuilt.positions, expected.positions);
  assert.deepStrictEqual(rebuilt.flags, expected.flags);
  await db.close();
});

test("a run that fails partway (here a rebuild) leaves the database as it was", { skip, timeout: 300000 }, async () => {
  const { storage } = await buildFixtureArchive(NOV.slice(0, 4));
  const db = await connect("pglite");
  assert.strictEqual((await ingest({ db, storage, log: quiet })).days, 4);
  const before = await snapshot(db);
  const sources = (await db.query("select id, status, checks from source_files order by id")).rows;
  // The archive drops the connection on the second file of the rebuild.
  const failing = Object.create(storage);
  let reads = 0;
  failing.read = async (x) => {
    reads += 1;
    if (reads === 2) {
      throw new Error("socket hang up");
    }
    return storage.read(x);
  };
  await assert.rejects(ingest({ db, storage: failing, log: quiet, from: "2026-11-20" }), /socket hang up/);
  assert.deepStrictEqual(await snapshot(db), before);
  assert.deepStrictEqual((await db.query("select id, status, checks from source_files order by id")).rows, sources);
  await db.close();
});

test("a file that is not a 5% report is rejected, not ingested", { skip, timeout: 120000 }, async () => {
  const { storage, dir } = await buildFixtureArchive(NOV.slice(0, 1));
  const bogus = { release: "5pct-2026-12", name: "5pct-2026-12-01-99999.xlsx", dataset: "5pct", sha256: "f".repeat(64),
    size: 5, format: "xlsx", source_urls: ["fixture://bogus"], report_date: "2026-12-01" };
  const local = new LocalStorage(dir);
  await local.write(bogus, Buffer.from("not a spreadsheet"));
  await local.flush();
  const db = await connect("pglite");
  const summary = await ingest({ db, storage: new LocalStorage(dir), log: quiet });
  assert.strictEqual(summary.days, 1);
  assert.strictEqual(summary.rejected, 1);
  const row = (await db.query("select status, error from source_files where asset_name = $1", [bogus.name])).rows[0];
  assert.strictEqual(row.status, "rejected");
  assert.ok(row.error);
  await db.close();
});
