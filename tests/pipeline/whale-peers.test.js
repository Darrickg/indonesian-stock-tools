"use strict";

// api_whale_peers (migration 010) on a few hand-made rows, so it also runs
// without the private fixtures.
const test = require("node:test");
const assert = require("node:assert");
const { connect } = require("../../pipeline/lib/db");
const { migrate } = require("../../pipeline/lib/migrate");

test("api_whale_peers returns the changes needed to match a holder's shares", { timeout: 120000 }, async () => {
  const db = await connect("pglite");
  await migrate(db);
  const ids = [];
  for (const name of ["A", "B", "C"]) {
    ids.push(Number((await db.query("insert into holders (holder_key, display_name) values ($1, $1) returning id", [name])).rows[0].id));
  }
  const [a, b, c] = ids;
  const add = (date, ticker, id, kind, delta) => db.query(
    `insert into events (report_date, ticker, holder_id, kind, shares_after, delta, implied_outstanding)
     values ($1, $2, $3, $4, 1000, $5, 1000000)`, [date, ticker, id, kind, delta]);
  await add("2026-12-10", "AAAA", a, "sell", -5000);
  await add("2026-12-10", "AAAA", b, "buy", 5000);
  await add("2026-12-10", "AAAA", c, "shuffle", 0);
  await add("2026-12-11", "AAAA", a, "sell", -100); // only another drop beside it
  await add("2026-12-11", "AAAA", b, "sell", -100);
  await add("2026-12-10", "BBBB", b, "buy", 7000); // a stock A has nothing to do with
  await add("2026-12-10", "BBBB", c, "sell", -7000);
  await add("2026-12-14", "AAAA", a, "exit", null); // no share count to compare
  await add("2026-12-14", "AAAA", b, "buy", 900);

  const peers = async (id) => (await db.query("select api_whale_peers($1::bigint) as j", [id])).rows[0].j;
  assert.deepStrictEqual(await peers(a), [
    { date: "2026-12-10", ticker: "AAAA", holder_id: a, holder_name: "A", kind: "sell", delta: -5000, outstanding: 1000000 },
    { date: "2026-12-10", ticker: "AAAA", holder_id: b, holder_name: "B", kind: "buy", delta: 5000, outstanding: 1000000 },
  ]);
  assert.strictEqual((await peers(b)).length, 4);
  assert.deepStrictEqual(await peers(999999), []);
  await db.close();
});
