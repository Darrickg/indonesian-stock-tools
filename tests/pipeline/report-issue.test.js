"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { problemLines, unseen, commentBody } = require("../../pipeline/report-issue.js");

const summary = {
  rejected_files: [{ date: "2026-12-01", file: "5pct-2026-12-01-1.xlsx", errors: ["no header", "no rows"] }],
  warnings: [
    { date: "2023-12-11", file: "5pct-2023-12-11-31558757.pdf", warnings: ["file compares against 2023-12-08 but the last ingested day is 2023-12-07 (missing day?)"] },
    { date: "2025-07-11", file: "5pct-2025-07-11-31914449.pdf", warnings: ["whales add up to more than 100% in TOWR"] },
  ],
};

test("problemLines lists rejected files, then warnings", () => {
  const lines = problemLines(summary);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /❌ \*\*2026-12-01\*\* .* rejected: no header; no rows/);
  assert.match(lines[2], /TOWR/);
});

test("unseen drops lines already in the issue body or comments", () => {
  const lines = problemLines(summary);
  const posted = [commentBody([lines[1]], "run-1"), commentBody([lines[2]], "run-2")];
  assert.deepEqual(unseen(lines, posted), [lines[0]]);
});

test("unseen keeps everything when nothing was posted, and nothing on a repeat run", () => {
  const lines = problemLines(summary);
  assert.deepEqual(unseen(lines, [""]), lines);
  assert.deepEqual(unseen(lines, [commentBody(lines, "run-1")]), []);
});

test("a changed warning for the same file counts as new", () => {
  const lines = problemLines(summary);
  const changed = problemLines({ warnings: [{ ...summary.warnings[1], warnings: ["whales add up to more than 100% in TOWR, BREN"] }] });
  assert.deepEqual(unseen(changed, [commentBody(lines, "run-1")]), changed);
});
