#!/usr/bin/env node
"use strict";

// Open (or comment on) a "data-quality" issue in the current repo when an
// ingest run rejected files or raised warnings. Uses the gh CLI (GH_TOKEN).
//   node pipeline/report-issue.js summary.json RUN_URL
//
// Each problem is posted once. A rebuild re-ingests old days and raises the
// same warnings again (known missing days, glitched files); lines already in
// the open issue are skipped, so a comment only appears when something new
// turns up. Every warning stays stored in the database (`run.js status`).

const { execFileSync } = require("child_process");
const fs = require("fs");

function problemLines(summary) {
  const lines = [];
  for (const r of summary.rejected_files || []) {
    lines.push(`- ❌ **${r.date}** \`${r.file}\` rejected: ${r.errors.join("; ")}`);
  }
  for (const w of summary.warnings || []) {
    lines.push(`- ⚠️ **${w.date}** \`${w.file}\`: ${w.warnings.join("; ")}`);
  }
  return lines;
}

// Lines not already posted in the issue (its body plus every comment).
function unseen(lines, posted) {
  const seen = new Set(posted.join("\n").split("\n").map((l) => l.trim()));
  return lines.filter((l) => !seen.has(l.trim()));
}

function commentBody(lines, runUrl) {
  return [`Ingest run ${runUrl} reported:`, "", ...lines.slice(0, 60),
    lines.length > 60 ? `\n…and ${lines.length - 60} more.` : "",
    "", "Rejected files are retried automatically after the parser changes."].join("\n");
}

function main() {
  const [file, runUrl] = process.argv.slice(2);
  const repo = process.env.GITHUB_REPOSITORY;
  const summary = JSON.parse(fs.readFileSync(file, "utf8"));
  const all = problemLines(summary);
  if (!all.length) {
    console.log("no data problems to report");
    return;
  }

  const gh = (args) => execFileSync("gh", ["-R", repo, ...args], { encoding: "utf8" });
  try {
    gh(["label", "create", "data-quality", "--color", "fbca04", "--description", "Files rejected or warnings during ingest"]);
  } catch (_) {
    // label exists
  }
  const open = JSON.parse(gh(["issue", "list", "--label", "data-quality", "--state", "open", "--json", "number"]));
  if (!open.length) {
    gh(["issue", "create", "--label", "data-quality", "--title", "Data quality: files rejected or flagged during ingest", "--body", commentBody(all, runUrl)]);
    console.log("opened data-quality issue");
    return;
  }

  const number = String(open[0].number);
  const issue = JSON.parse(gh(["issue", "view", number, "--json", "body,comments"]));
  const fresh = unseen(all, [issue.body || "", ...(issue.comments || []).map((c) => c.body || "")]);
  if (!fresh.length) {
    console.log(`all ${all.length} problems already posted on issue #${number}; not commenting`);
    return;
  }
  gh(["issue", "comment", number, "--body", commentBody(fresh, runUrl)]);
  console.log(`commented on issue #${number} with ${fresh.length} new of ${all.length} problems`);
}

if (require.main === module) {
  main();
}

module.exports = { problemLines, unseen, commentBody };
