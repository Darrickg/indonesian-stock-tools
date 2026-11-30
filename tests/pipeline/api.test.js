"use strict";

// The read-only api_* functions (migration 008) against a PGlite database
// filled from the November 2026 fixtures.

const test = require("node:test");
const assert = require("node:assert");
const { connect } = require("../../pipeline/lib/db");
const { ingest } = require("../../pipeline/lib/ingest");
const { buildFixtureArchive, fixtureFiles } = require("../helpers/fixture-archive");

const NOV = fixtureFiles((f) => /peng-2026-11-2\d-/.test(f));
const skip = NOV.length < 5 ? "November 2026 fixtures not available" : false;

test("api functions return complete JSON documents", { skip, timeout: 300000 }, async () => {
  const { storage } = await buildFixtureArchive(NOV);
  const db = await connect("pglite");
  await ingest({ db, storage, log: () => {} });
  const call = async (sql, params = []) => (await db.query(`select ${sql} as j`, params)).rows[0].j;

  const meta = await call("api_meta()");
  assert.strictEqual(meta.latest, "2026-11-26");
  assert.strictEqual(meta.days.length, 5);
  assert.ok(Object.keys(meta.tickers).length > 800);

  const day = await call("api_day()");
  assert.strictEqual(day.day.report_date, "2026-11-26");
  assert.strictEqual(day.day.prev_day, "2026-11-25");
  assert.strictEqual(day.day.next_day, null);
  assert.ok(day.events.length > 0);
  const changed = new Set(day.events.map((e) => e.ticker));
  const sides = new Set(day.composition.filter((c) => changed.has(c[1])).map((c) => c[0]));
  assert.deepStrictEqual([...sides].sort(), ["after", "before"]);
  const earlier = await call("api_day($1::date)", ["2026-11-24"]);
  assert.strictEqual(earlier.day.next_day, "2026-11-25");

  // More than PostgREST's 1000-row cap, in one document.
  const holdings = await call("api_holdings()");
  const open = Number((await db.query("select count(*) as n from positions where valid_to is null")).rows[0].n);
  assert.ok(open > 1000);
  assert.strictEqual(holdings.edges.length, open);
  const holderIds = new Set(holdings.holders.map((h) => h[0]));
  assert.ok(holdings.edges.every((e) => holderIds.has(e[1])));

  const stock = await call("api_stock('kdtn')");
  assert.strictEqual(stock.ticker.ticker, "KDTN");
  assert.ok(stock.positions.length > 0 && stock.events.length > 0);
  assert.ok(stock.positions.every((p) => stock.holders[p[0]]));
  assert.ok(stock.accounts.every((a) => ["bank", "broker", "pledge", "other"].includes(a[5])));

  const hid = stock.positions[0][0];
  const whale = await call("api_whale($1::bigint)", [hid]);
  assert.strictEqual(Number(whale.holder.id), Number(hid));
  assert.ok(whale.names.length > 0 && whale.positions.length > 0);

  const moves = await call("api_moves(5)");
  assert.strictEqual(moves.since, "2026-11-20");
  assert.ok(moves.rows.length > 0);
  const tick = await call("api_tickers(5)");
  assert.ok(tick.rows.length > 800);
  assert.ok(tick.rows.some((r) => r[7] !== null && r[7] >= 0 && r[7] <= 100));

  assert.ok(Array.isArray(await call("api_custody(5)")));
  assert.ok((await call("api_flags(5)")).length > 0);
  const watch = await call("api_watch($1::text[], $2::bigint[], 5)", [["KDTN"], []]);
  assert.ok(watch.every((e) => e.ticker === "KDTN") && watch.length > 0);

  const search = await call("api_search('kdtn')");
  assert.strictEqual(search.tickers[0][0], "KDTN");
  const byName = await call("api_search('putrasakti')");
  assert.ok(byName.holders.some((h) => /PUTRASAKTI/.test(h[1])));
  // Typed % and _ are literal characters, not wildcards.
  const wild = await call("api_search('%%')");
  assert.strictEqual(wild.tickers.length + wild.holders.length, 0);
  // api_tickers covers the same n reports as api_moves.
  assert.strictEqual(tick.since, moves.since);
  await db.close();
});
