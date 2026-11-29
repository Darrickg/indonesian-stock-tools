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
  assert.ok(rate >= 0.94, `only ${(rate * 100).toFixed(1)}% of tickers agree`);
});
