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
