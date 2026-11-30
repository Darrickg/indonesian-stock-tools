#!/usr/bin/env node
"use strict";

// Open (or comment on) a "data-quality" issue in the current repo when an
// ingest run rejected files or raised warnings. Uses the gh CLI (GH_TOKEN).
//   node pipeline/report-issue.js summary.json RUN_URL

const { execFileSync } = require("child_process");
const fs = require("fs");

const [file, runUrl] = process.argv.slice(2);
const repo = process.env.GITHUB_REPOSITORY;
const summary = JSON.parse(fs.readFileSync(file, "utf8"));
const problems = [];
for (const r of summary.rejected_files || []) {
  problems.push(`- ❌ **${r.date}** \`${r.file}\` rejected: ${r.errors.join("; ")}`);
}
for (const w of summary.warnings || []) {
  problems.push(`- ⚠️ **${w.date}** \`${w.file}\`: ${w.warnings.join("; ")}`);
}
if (!problems.length) {
  console.log("no data problems to report");
  process.exit(0);
}

const gh = (args) => execFileSync("gh", ["-R", repo, ...args], { encoding: "utf8" });
const body = [`Ingest run ${runUrl} reported:`, "", ...problems.slice(0, 60),
  problems.length > 60 ? `\n…and ${problems.length - 60} more.` : "",
  "", "Rejected files are retried automatically after the parser changes."].join("\n");

try {
  gh(["label", "create", "data-quality", "--color", "fbca04", "--description", "Files rejected or warnings during ingest"]);
} catch (_) {
  // label exists
}
const open = JSON.parse(gh(["issue", "list", "--label", "data-quality", "--state", "open", "--json", "number"]));
if (open.length) {
  gh(["issue", "comment", String(open[0].number), "--body", body]);
  console.log(`commented on issue #${open[0].number}`);
} else {
  gh(["issue", "create", "--label", "data-quality", "--title", "Data quality: files rejected or flagged during ingest", "--body", body]);
  console.log("opened data-quality issue");
}
