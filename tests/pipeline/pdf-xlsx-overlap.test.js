"use strict";

// Benchmark: the 3 June 2026 report exists as both PDF and XLSX. The XLSX is
// exact, so it measures how well the PDF parser reconstructs every holding
// (used for the Dec 2023 – May 2026 PDF-only history). Raise the bar as the
// PDF parser improves.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { extractPayload } = require("../../fivepercent.js");
const parser = require("../../fivepercent-parser.js");
const { DOCUMENTS } = require("../helpers/fixture-archive");

const XLSX = path.join(DOCUMENTS, "peng-2026-06-03-00003-lima-persen.xlsx");
const PDF = path.join(DOCUMENTS, "ksei-5pct-2026-06-03.pdf");
const skip = fs.existsSync(XLSX) && fs.existsSync(PDF) ? false : "overlap fixtures not available";

test("PDF and XLSX of the same day agree on most ticker totals", { skip, timeout: 120000 }, async () => {
  const x = await extractPayload(XLSX);
  const p = await extractPayload(PDF);
  assert.strictEqual(x.reportDate, "2026-06-03");
  assert.strictEqual(p.reportDate, "2026-06-03");
  const totals = (r) => {
    const m = new Map();
    for (const pos of parser.buildPositions(r.rows, r.groupHints)) {
      m.set(pos.ticker, (m.get(pos.ticker) || 0) + pos.shares);
    }
    return m;
  };
  const tx = totals(x);
  const tp = totals(p);
  let equal = 0;
  for (const [ticker, shares] of tx) {
    if (tp.get(ticker) === shares) {
      equal += 1;
    }
  }
  const rate = equal / tx.size;
  console.log(`# PDF/XLSX ticker totals equal: ${equal}/${tx.size} (${(rate * 100).toFixed(1)}%)`);
  // 94.2% at the start of 2026-11-29; 99.4% after total-based attribution and repairs.
  assert.ok(rate >= 0.99, `only ${(rate * 100).toFixed(1)}% of tickers agree`);

  // Holder level: same ticker + owner and the same share count.
  const byHolder = (r) => new Map(parser.buildPositions(r.rows, r.groupHints).map((h) => [`${h.ticker}|${h.owner_key}`, h.shares]));
  const hx = byHolder(x);
  const hp = byHolder(p);
  let same = 0;
  for (const [key, shares] of hx) {
    if (hp.get(key) === shares) {
      same += 1;
    }
  }
  const holderRate = same / hx.size;
  console.log(`# PDF/XLSX holders equal: ${same}/${hx.size} (${(holderRate * 100).toFixed(1)}%)`);
  // 92.2% before block assignment by printed totals (2026-11-29), 98.2% after
  // adding clipped-value and single-duplicate repairs against the same totals.
  assert.ok(holderRate >= 0.98, `only ${(holderRate * 100).toFixed(1)}% of holders agree`);
});
