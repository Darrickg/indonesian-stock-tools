"use strict";

// Unit tests for the printed-total repairs in buildPositions / buildPayload,
// using small synthetic rows (no fixture files needed).

const test = require("node:test");
const assert = require("node:assert");
const parser = require("../../fivepercent-parser.js");

const row = (owner, sekuritas, shares, change = 0) => ({
  ticker: "ABCD", owner_raw: owner, sekuritas_raw: sekuritas, country_raw: "", emiten_raw: "",
  shares_owned: shares, shares_change: change, pct_owned: null, pct_change: null,
});
const hints = (owner, totals) =>
  new Map([[`ABCD\u0000${parser.normalizeOwnerKey(owner)[1]}`, { pct_owned: 10, pct_change: 0, shares_change: 0, totals }]]);

test("clipped thousands are repaired when the printed total proves them", () => {
  const rows = [row("PT A", "X", 20000000), row("PT A", "Y", 117), row("PT A", "Z", 161000000)];
  const [pos] = parser.buildPositions(rows, hints("PT A", [181117000]));
  assert.strictEqual(pos.shares, 181117000);
  assert.deepStrictEqual(pos.accounts.map((a) => a.shares), [20000000, 117000, 161000000]);
});

test("small values stay as they are when the total does not call for scaling", () => {
  const rows = [row("PT A", "X", 1000000), row("PT A", "Y", 400)];
  const [pos] = parser.buildPositions(rows, hints("PT A", [1000400]));
  assert.strictEqual(pos.shares, 1000400);
});

test("a single account listed twice is deduplicated only when the total equals one copy", () => {
  const dup = [row("PT A", "X", 300000000), row("PT A", "X", 300000000)];
  assert.strictEqual(parser.buildPositions(dup, hints("PT A", [300000000]))[0].shares, 300000000);
  // EDGE / UOB KAY HIAN: two real accounts of equal size; the total is both.
  assert.strictEqual(parser.buildPositions(dup, hints("PT A", [600000000]))[0].shares, 600000000);
  // No printed total: keep both (can't tell).
  assert.strictEqual(parser.buildPositions(dup, new Map())[0].shares, 600000000);
});

test("a repeated set of two or more accounts is deduplicated", () => {
  const rows = [row("PT A", "X", 10), row("PT A", "Y", 20), row("PT. A", "X", 10), row("PT. A", "Y", 20)];
  const [pos] = parser.buildPositions(rows, new Map());
  assert.strictEqual(pos.accounts.length, 2);
  assert.strictEqual(pos.shares, 30);
});

test("rows with no owner yet belong to the next named owner of the ticker", () => {
  const rows = [row("", "X", 5), row("PT A", "Y", 7), row("PT B", "Z", 9)];
  const positions = parser.buildPositions(rows, new Map());
  const a = positions.find((p) => p.owner === "PT A");
  assert.strictEqual(a.shares, 12);
  assert.ok(!positions.some((p) => !p.owner));
});

const split = (parts) => {
  const h = hints("PT A", parts.map((p) => p.total));
  [...h.values()][0].parts = parts;
  return h;
};

test("one holder listed as two entries with their own percentages owns the sum", () => {
  // BFIN, 18 Dec 2026: the report split Trinugraha's 51.12% into two entries.
  const rows = [
    { ...row("PT A", "X", 1102876278), pct_owned: 7.33, pct_change: 0 },
    { ...row("PT A", "Y", 6585249660), pct_owned: 43.79, pct_change: 0 },
  ];
  const parts = [
    { total: 1102876278, pct_owned: 7.33, pct_change: 0 },
    { total: 6585249660, pct_owned: 43.79, pct_change: 0 },
  ];
  const [pos] = parser.buildPositions(rows, split(parts));
  assert.strictEqual(pos.shares, 7688125938);
  assert.strictEqual(pos.pct, 51.12);
  assert.strictEqual(pos.pct_change, 0);
  // The day it was split, one row was still empty and no change was printed.
  const day = [{ ...rows[0], pct_change: null }, { ...row("PT A", "X", 0), pct_owned: 43.79, pct_change: null }, row("PT A", "Y", 6585249660)];
  const [first] = parser.buildPositions(day, split(parts.map((p) => ({ ...p, pct_change: null }))));
  assert.strictEqual(first.pct, 51.12);
  assert.strictEqual(first.pct_change, null);
});

test("percentages are not added up when the entries do not fit together", () => {
  const rows = (a, b) => [
    { ...row("PT A", "X", a), pct_owned: 38.22, pct_change: 0 },
    { ...row("PT A", "Y", b), pct_owned: 38.22, pct_change: 0 },
  ];
  // DOID: two accounts of nearly the same size under one printed total.
  const one = split([{ total: 2924000000, pct_owned: 38.22, pct_change: 0 }]);
  assert.strictEqual(parser.buildPositions(rows(1480565428, 1443434572), one)[0].pct, 38.22);
  // Two totals whose percentages imply different share counts.
  const odd = split([{ total: 1000000, pct_owned: 38.22, pct_change: 0 }, { total: 2000000, pct_owned: 38.22, pct_change: 0 }]);
  assert.strictEqual(parser.buildPositions(rows(1000000, 2000000), odd)[0].pct, 38.22);
});
