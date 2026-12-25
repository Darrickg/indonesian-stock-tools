"use strict";

const test = require("node:test");
const assert = require("node:assert");
const A = require("../../pipeline/lib/analysis");

const pos = (over) => ({
  ticker: "ABCD", holder_id: 1, shares: 1000, change: 0, pct: 10, pct_change: 0,
  accounts: [{ sekuritas: "X", shares: 1000, change: 0 }], ...over,
});

test("eventFor classifies buys, sells, new holders, exits and shuffles", () => {
  assert.strictEqual(A.eventFor(pos({}), { shares: 1000, pct: 10 }), null);

  const buy = A.eventFor(pos({ shares: 1200, change: 200, pct: 12, pct_change: 2 }), { shares: 1000, pct: 10 });
  assert.strictEqual(buy.kind, "buy");
  assert.strictEqual(buy.delta, 200);
  assert.strictEqual(buy.shares_before, 1000);
  assert.strictEqual(buy.pct_before, 10);
  assert.strictEqual(buy.implied_outstanding, 10000);

  const sell = A.eventFor(pos({ shares: 800, change: -200 }), { shares: 1000, pct: 10 });
  assert.strictEqual(sell.kind, "sell");

  const fresh = A.eventFor(pos({ shares: 600, change: 600, pct: 6, pct_change: null }), undefined);
  assert.strictEqual(fresh.kind, "new");
  assert.strictEqual(fresh.shares_before, 0);

  const exit = A.eventFor(pos({ shares: 0, change: -1000, pct: null }), { shares: 1000, pct: 10 });
  assert.strictEqual(exit.kind, "exit");
  assert.strictEqual(exit.pct_after, 0);

  const shuffle = A.eventFor(
    pos({ accounts: [{ sekuritas: "X", shares: 0, change: -500 }, { sekuritas: "Y", shares: 1000, change: 500 }] }),
    { shares: 1000, pct: 10 },
  );
  assert.strictEqual(shuffle.kind, "shuffle");
  assert.strictEqual(shuffle.moved, 500);
});

test("eventFor falls back to history when the file has no change column value", () => {
  const ev = A.eventFor(pos({ shares: 1500, change: null }), { shares: 1000, pct: 10 });
  assert.strictEqual(ev.kind, "buy");
  assert.strictEqual(ev.delta, 500);
});

test("vanishedEvent records an exit with unknown remaining holding", () => {
  const ev = A.vanishedEvent(7, "WXYZ", { shares: 5000, pct: 5.1 });
  assert.strictEqual(ev.kind, "exit");
  assert.strictEqual(ev.delta, null);
  assert.match(ev.note, /left the 5% list/);
});

function flagsFor(events, opts = {}) {
  return A.computeFlags({
    date: opts.date || "2026-11-26",
    prevDay: opts.prevDay === undefined ? "2026-11-25" : opts.prevDay,
    events,
    lastHeld: opts.lastHeld || (() => null),
    streaks: opts.streaks || new Map(),
    window: opts.window || [],
  });
}

const ev = (over) => ({
  ticker: "ABCD", holder_id: 1, holder_name: "PT A", kind: "buy", shares_before: 1000, shares_after: 1100,
  delta: 100, pct_before: 10, pct_after: 11, implied_outstanding: 10000, moved: null, ...over,
});

test("new_whale respects the 90-day lookback", () => {
  const fresh = ev({ kind: "new", shares_before: 0, pct_before: 0, pct_after: 6, delta: 600 });
  assert.ok(flagsFor([fresh]).some((f) => f.rule === "new_whale"));
  assert.ok(!flagsFor([fresh], { lastHeld: () => "2026-10-01" }).some((f) => f.rule === "new_whale"));
  assert.ok(flagsFor([fresh], { lastHeld: () => "2026-01-01" }).some((f) => f.rule === "new_whale"));
});

test("streaks flag at 3, 5, 10 consecutive reports and need consecutive days", () => {
  const streaks = new Map();
  const days = ["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"];
  const counts = days.map((date, i) =>
    flagsFor([ev({ delta: 10, pct_before: 10, pct_after: 10.01 })], { date, prevDay: i ? days[i - 1] : null, streaks })
      .filter((f) => f.rule === "buy_streak").length);
  assert.deepStrictEqual(counts, [0, 0, 1, 0, 1]);
  assert.strictEqual(streaks.get("1|ABCD").length, 5);

  // A gap (prevDay not the streak's last day) restarts the streak.
  flagsFor([ev({})], { date: "2026-12-01", prevDay: "2026-11-30", streaks });
  assert.strictEqual(streaks.get("1|ABCD").length, 1);
  assert.ok(A.isStreakMilestone(15) && !A.isStreakMilestone(4) && !A.isStreakMilestone(12));
});

test("big_move and shuffle thresholds", () => {
  assert.ok(flagsFor([ev({ pct_before: 10, pct_after: 11.5, delta: 150 })]).some((f) => f.rule === "big_move" && f.severity === "notable"));
  assert.ok(flagsFor([ev({ pct_before: 10, pct_after: 16, delta: 600 })]).some((f) => f.rule === "big_move" && f.severity === "high"));
  assert.ok(!flagsFor([ev({ pct_before: 10, pct_after: 10.2, delta: 20 })]).some((f) => f.rule === "big_move"));
  const sh = ev({ kind: "shuffle", delta: 0, moved: 100, pct_before: 10, pct_after: 10 });
  assert.ok(flagsFor([sh]).some((f) => f.rule === "shuffle"));
  assert.ok(!flagsFor([{ ...sh, moved: 10 }]).some((f) => f.rule === "shuffle"));
});

test("crowd needs 3 holders moving the same way, spree needs 3 tickers", () => {
  const window = [ev({ holder_id: 2, holder_name: "B" }), ev({ holder_id: 3, holder_name: "C" })];
  assert.ok(flagsFor([ev({})], { window }).some((f) => f.rule === "crowd_buy" && f.ticker === "ABCD"));
  assert.ok(!flagsFor([ev({})], { window: window.slice(0, 1) }).some((f) => f.rule === "crowd_buy"));

  const spreeWindow = [ev({ ticker: "EFGH" }), ev({ ticker: "IJKL", kind: "sell", delta: -5, pct_after: 9.95 })];
  assert.ok(flagsFor([ev({})], { window: spreeWindow }).some((f) => f.rule === "spree" && f.holder_id === 1));
});

test("share jumps with an unchanged % are corporate actions, not trades", () => {
  const evs = A.markCorporateActions([
    ev({ ticker: "RDTX", shares_before: 46472700, shares_after: 929454000, delta: 882981300, pct_before: 18.77, pct_after: 18.77 }),
    ev({ ticker: "ABCD", shares_before: 1000, shares_after: 1600, delta: 600, pct_before: 10, pct_after: 16 }),
  ]);
  assert.strictEqual(evs[0].kind, "adjust");
  assert.match(evs[0].note, /x20\.00/);
  assert.strictEqual(evs[1].kind, "buy");
  // Adjust events never become big moves or streaks.
  assert.ok(!flagsFor([evs[0]]).some((f) => f.rule === "big_move" || f.rule.endsWith("_streak")));
});

test("fixPercentages recomputes a % that disagrees with shares / outstanding", () => {
  const { fixPercentages } = require("../../pipeline/lib/analysis");
  // MDKA-like: outstanding ~24.46bn; a 1.85bn stake reported as 40.47%.
  const positions = [
    { ticker: "MDKA", holder_id: 1, shares: 1849197014, pct: 40.47, pct_change: 0 },
    { ticker: "MDKA", holder_id: 2, shares: 4643990976, pct: 18.99, pct_change: 0 },
    { ticker: "MDKA", holder_id: 3, shares: 1552000000, pct: 6.35, pct_change: 0 },
  ];
  const open = new Map([["2|MDKA", { shares: 4643990976, pct: 18.99 }], ["3|MDKA", { shares: 1552000000, pct: 6.35 }]]);
  const fixed = fixPercentages(positions, open);
  assert.strictEqual(fixed.length, 1);
  assert.ok(Math.abs(positions[0].pct - 7.56) < 0.02, positions[0].pct);
  assert.strictEqual(positions[0].pct_change, null);
  // Consistent figures and lone holders are left alone.
  const ok = [{ ticker: "ABCD", holder_id: 1, shares: 100, pct: 10, pct_change: 1 }];
  assert.strictEqual(fixPercentages(ok, new Map()).length, 0);
  assert.strictEqual(ok[0].pct, 10);
});

test("fixPercentages leaves a reverse split alone and needs two distinct holders to agree", () => {
  const { fixPercentages } = require("../../pipeline/lib/analysis");
  // 1:2 reverse split: shares halve, % unchanged; yesterday's estimates are 2x.
  const split = [
    { ticker: "ABCD", holder_id: 1, shares: 100, pct: 40, pct_change: 0 },
    { ticker: "ABCD", holder_id: 2, shares: 50, pct: 20, pct_change: 0 },
    { ticker: "ABCD", holder_id: 3, shares: 25, pct: 10, pct_change: 0 },
  ];
  const open = new Map([["1|ABCD", { shares: 200, pct: 40 }], ["2|ABCD", { shares: 100, pct: 20 }], ["3|ABCD", { shares: 50, pct: 10 }]]);
  assert.strictEqual(fixPercentages(split, open).length, 0);
  assert.deepStrictEqual(split.map((p) => p.pct), [40, 20, 10]);

  // Two whales: B's wrong % on both days is one holder, not two agreeing ones.
  const two = [
    { ticker: "WXYZ", holder_id: 1, shares: 100, pct: 10, pct_change: 0 },
    { ticker: "WXYZ", holder_id: 2, shares: 300, pct: 60, pct_change: 0 },
  ];
  const twoOpen = new Map([["1|WXYZ", { shares: 100, pct: 10 }], ["2|WXYZ", { shares: 300, pct: 60 }]]);
  assert.strictEqual(fixPercentages(two, twoOpen).length, 0);
  assert.strictEqual(two[0].pct, 10);

  // Two whales, one glitched today (BPFI: Batavia given another row's 40.47%):
  // the other whale today and this one yesterday agree, so it is corrected.
  const glitch = [
    { ticker: "BPFI", holder_id: 1, shares: 2259723668, pct: 84.51, pct_change: 0 },
    { ticker: "BPFI", holder_id: 2, shares: 325618044, pct: 40.47, pct_change: 0 },
  ];
  const glitchOpen = new Map([["1|BPFI", { shares: 2259723668, pct: 84.51 }], ["2|BPFI", { shares: 325618044, pct: 12.18 }]]);
  const fixed = fixPercentages(glitch, glitchOpen);
  assert.strictEqual(fixed.length, 1);
  assert.ok(Math.abs(glitch[1].pct - 12.18) < 0.02, glitch[1].pct);
  assert.strictEqual(glitch[0].pct, 84.51);
});

test("stored titles say what the report shows, never that somebody bought or sold", () => {
  const streaks = new Map([["1|ABCD", { dir: "sell", length: 2, total: -200, start: "2026-11-24", last: "2026-11-25" }]]);
  const drop = ev({ kind: "sell", delta: -300, shares_after: 700, pct_before: 10, pct_after: 7 });
  const flags = [
    ...flagsFor([drop], { streaks }),
    ...flagsFor([ev({ kind: "exit", delta: -1000, shares_after: 0, pct_after: null })]),
    ...flagsFor([1, 2, 3].map((id) => ev({ holder_id: id, kind: "sell", delta: -5, pct_after: 9.95 }))),
  ];
  const titles = Object.fromEntries(flags.map((f) => [f.rule, f.title]));
  assert.strictEqual(titles.big_move, "PT A's stake in ABCD went down by 3.00 percentage points in one report");
  assert.strictEqual(titles.exit, "PT A has no ABCD shares left");
  assert.strictEqual(titles.crowd_sell, "3 whales had fewer ABCD shares at least once in 5 reports");
  assert.ok(flags.every((f) => f.title && !/bought|sold|buying|selling|undefined|NaN/.test(f.title)));
});
