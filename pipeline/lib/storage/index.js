"use strict";

// Raw-file archive. Every backend stores files in "releases" (one per dataset
// and month, e.g. 5pct-2026-11) and keeps a manifest.json per release:
//   { release, files: [ entry ] }
// entry = { name, release, dataset, sha256, size, format, report_date,
//           prev_date, source_urls[], source_title, announcement_no,
//           published_at, original_filename, fetched_at, archived_at, note }
//
// Interface (all async):
//   listEntries()                 -> entry[] across all releases
//   read(entry)                   -> Buffer
//   write(entry, buffer)          -> stores the file and stages its manifest entry
//   update(entry)                 -> stages a changed manifest entry (e.g. new source URL)
//   flush()                       -> writes staged manifests
//
// Backends: "github" (GitHub Releases on the private data repo) and "local"
// (a directory; tests and offline work). Pick with ARCHIVE_BACKEND.

function releaseFor(dataset, date) {
  return `${dataset}-${String(date).slice(0, 7)}`;
}

function createStorage(env = process.env) {
  const backend = env.ARCHIVE_BACKEND || "github";
  if (backend === "local") {
    const { LocalStorage } = require("./local");
    return new LocalStorage(env.ARCHIVE_DIR || "archive");
  }
  if (backend === "github") {
    const { GithubReleasesStorage } = require("./github");
    return new GithubReleasesStorage({
      repo: env.ARCHIVE_GITHUB_REPO || "Darrickg/indonesian-stock-data",
      token: env.ARCHIVE_GITHUB_TOKEN || env.GITHUB_TOKEN || env.GH_TOKEN,
    });
  }
  throw new Error(`Unknown ARCHIVE_BACKEND ${backend}`);
}

module.exports = { createStorage, releaseFor };
