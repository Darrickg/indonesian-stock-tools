"use strict";

// app/explain.js: which changes match up, and which holder is the company itself.
const test = require("node:test");
const assert = require("node:assert");

const load = () => import("../../app/explain.js");
const ev = (id, delta, kind = delta > 0 ? "buy" : "sell") => ({ holder_id: id, delta, kind });
const shape = (list) => list.map((m) => ({ from: m.from.map((e) => e.holder_id), to: m.to.map((e) => e.holder_id), shares: m.shares }));

test("the same number of shares leaving one holder and arriving at another is matched", async () => {
  const { matchTransfers } = await load();
  assert.deepStrictEqual(shape(matchTransfers([ev(1, -1854768028), ev(2, 1854768028), ev(3, 500)])),
    [{ from: [1], to: [2], shares: 1854768028 }]);
});

test("one holder against several is matched only when the total is exact", async () => {
  const { matchTransfers } = await load();
  assert.deepStrictEqual(shape(matchTransfers([ev(1, -300), ev(2, 100), ev(3, 200, "new")])), [{ from: [1], to: [2, 3], shares: 300 }]);
  assert.deepStrictEqual(matchTransfers([ev(1, -301), ev(2, 100), ev(3, 200)]), []);
});

test("unclear cases are not matched", async () => {
  const { matchTransfers } = await load();
  assert.deepStrictEqual(matchTransfers([ev(1, -100), ev(2, -100), ev(3, 100)]), []);
  assert.deepStrictEqual(matchTransfers([ev(1, null, "exit"), ev(2, 100, "new")]), []);
  assert.deepStrictEqual(matchTransfers([ev(1, -100, "adjust"), ev(2, 100)]), []);
});

test("matches are looked up per change across stocks and reports", async () => {
  const { matchesByEvent } = await load();
  const at = (date, ticker, e) => ({ ...e, date, ticker });
  const a = at("2026-12-10", "AAAA", ev(1, -500));
  const b = at("2026-12-10", "AAAA", ev(2, 500));
  // The same count in another stock or another report is no match.
  const other = [at("2026-12-10", "BBBB", ev(3, 500)), at("2026-12-11", "AAAA", ev(4, 500))];
  const found = matchesByEvent([a, ...other, b]);
  assert.strictEqual(found.size, 2);
  assert.deepStrictEqual(found.get(a), { out: true, others: [b], plus: [] });
  assert.deepStrictEqual(found.get(b), { out: false, others: [a], plus: [] });

  // Two holders whose shares only agree with the third when added up.
  const [c, d, e] = [ev(5, -300), ev(6, -200), ev(7, 500)];
  const sum = matchesByEvent([c, d, e]);
  assert.deepStrictEqual(sum.get(c), { out: true, others: [e], plus: [d] });
  assert.deepStrictEqual(sum.get(e), { out: false, others: [c, d], plus: [] });
});

test("a listed company holding its own shares is recognised by its full name only", async () => {
  const { isOwnCompany } = await load();
  assert.ok(isOwnCompany("PT INDO TAMBANGRAYA MEGAH TBK", "INDO TAMBANGRAYA MEGAH Tbk, PT"));
  assert.ok(!isOwnCompany("PT MNC SEKURITAS", "MNC ASIA HOLDING Tbk, PT"));
  assert.ok(!isOwnCompany("PT Tbk", ""));
});

test("a match below 0.1% of the company is left out", async () => {
  const { matchTransfers } = await load();
  const small = (id, delta) => ({ ...ev(id, delta), implied_outstanding: 1e9 });
  assert.deepStrictEqual(matchTransfers([small(1, -100), small(2, 100)]), []);
  assert.strictEqual(matchTransfers([small(1, -1e6), small(2, 1e6)]).length, 1);
});

test("big move text follows the percentage when the share count went the other way", () => {
  const { flagText } = require("../../app/flag-text.js");
  const flag = { rule: "big_move", ticker: "BIPP", holder_name: "X", detail: { delta: 8400000, pct_before: 61.62, pct_after: 56.17, points: 5.45 } };
  assert.match(flagText(flag, "en"), /went down by 5\.45 percentage points/);
  assert.match(flagText(flag, "id"), /turun 5\.45 poin persen/);
});
