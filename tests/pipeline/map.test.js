"use strict";

// The list next to the map: holders with two or more companies.

const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "..", "app", "holder-list.js")));
const holders = new Map([[1, { name: "A", kind: "company" }], [2, { name: "B", kind: "person" }], [3, { name: "C", kind: "nominee" }], [4, { name: "D", kind: "company" }]]);
const edge = (hid, tk, pct) => ({ hid, tk, pct });
const edges = [
  edge(1, "AAAA", 10), edge(1, "BBBB", 40),
  edge(2, "AAAA", 5), edge(2, "BBBB", 6), edge(2, "CCCC", 7),
  edge(3, "AAAA", 9), edge(3, "CCCC", 9),
  edge(4, "CCCC", 60),
];

test("lists holders with several companies, most companies first, biggest stakes first", async () => {
  const { holdersWithSeveral } = await load();
  const list = holdersWithSeveral(edges, holders, false);
  assert.deepStrictEqual(list.map((h) => h.name), ["B", "A"]);
  assert.deepStrictEqual(list[1].rows.map((e) => e.tk), ["BBBB", "AAAA"]);
});

test("nominees, government and funds are listed only when asked for", async () => {
  const { holdersWithSeveral } = await load();
  assert.deepStrictEqual(holdersWithSeveral(edges, holders, true).map((h) => h.name), ["B", "A", "C"]);
});
