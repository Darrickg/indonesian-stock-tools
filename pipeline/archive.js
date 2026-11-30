#!/usr/bin/env node
"use strict";

// Raw-file archive CLI.
//   node pipeline/archive.js known --out known.json   source URLs already archived
//   node pipeline/archive.js upload DIR               archive files fetched into DIR
//
// Files in DIR come from fetcher/idx_fetch.py: <file> + <file>.meta.json.
// Uploads are deduplicated by SHA-256 (IDX often re-uploads the same file
// under several URLs). 5% files are named by the report date read from the
// file itself, not the publish date.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { loadEnv } = require("./lib/env");
const { createStorage, releaseFor } = require("./lib/storage");
const { extractBuffer } = require("../fivepercent.js");

function formatOf(name) {
  return name.toLowerCase().endsWith(".pdf") ? "pdf" : "xlsx";
}

function sequenceOf(meta) {
  const file = meta.original_filename || path.basename(meta.url || "");
  const xlsxSeq = /-(\d{5})-[a-z-]+\.xlsx$/i.exec(file);
  if (xlsxSeq) {
    return xlsxSeq[1];
  }
  const annId = /_(\d{6,})_lamp\d*\.pdf$/i.exec(file) || /_(\d{6,})\.pdf$/i.exec(file);
  if (annId) {
    return annId[1];
  }
  return crypto.createHash("sha1").update(meta.url || file).digest("hex").slice(0, 8);
}

// Month a monthly dataset file covers, e.g. peng-2026-10-00029-satu-persen.xlsx
// or the older peng-04-00013-satu-persen.xlsx (year taken from the listing date).
function monthlyPeriod(meta) {
  const file = meta.original_filename || "";
  const full = /peng-(\d{4})-(\d{2})-\d{5}/i.exec(file);
  if (full) {
    return `${full[1]}-${full[2]}`;
  }
  const short = /peng-(\d{2})-\d{5}/i.exec(file);
  const listed = (meta.published_at || meta.fetched_at || "").slice(0, 7);
  if (short && listed) {
    let year = Number(listed.slice(0, 4));
    if (Number(short[1]) > Number(listed.slice(5, 7))) {
      year -= 1;
    }
    return `${year}-${short[1]}`;
  }
  return listed || "unknown";
}

async function describe(meta, buffer) {
  const format = formatOf(meta.original_filename || meta.url);
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const base = {
    dataset: meta.dataset,
    sha256,
    size: buffer.length,
    format,
    source_urls: [meta.url],
    source_title: meta.title || null,
    announcement_no: meta.announcement_no || null,
    published_at: meta.published_at || null,
    original_filename: meta.original_filename || null,
    fetched_at: meta.fetched_at || null,
    archived_at: new Date().toISOString(),
    report_date: null,
    prev_date: null,
    note: null,
  };
  const seq = sequenceOf(meta);

  if (meta.dataset === "5pct") {
    try {
      const parsed = await extractBuffer(buffer, format);
      base.report_date = parsed.reportDate;
      base.prev_date = parsed.prevDate;
    } catch (err) {
      base.note = `parse failed at archive time: ${String(err.message || err).slice(0, 200)}`;
    }
    const date = base.report_date || (meta.published_at || "").slice(0, 10) || "unknown";
    return {
      ...base,
      release: releaseFor("5pct", date),
      name: `5pct-${date}${base.report_date ? "" : "-unparsed"}-${seq}.${format}`,
    };
  }

  const period = monthlyPeriod(meta);
  return { ...base, report_date: null, release: releaseFor(meta.dataset, period), name: `${meta.dataset}-${period}-${seq}.${format}` };
}

async function cmdKnown(storage, out) {
  const urls = new Set();
  for (const entry of await storage.listEntries()) {
    for (const url of entry.source_urls || []) {
      urls.add(url);
    }
  }
  fs.writeFileSync(out, JSON.stringify([...urls].sort(), null, 1));
  console.log(`${urls.size} archived source URLs -> ${out}`);
}

async function cmdUpload(storage, dir) {
  const entries = await storage.listEntries();
  const bySha = new Map(entries.map((e) => [e.sha256, e]));
  const names = new Set(entries.map((e) => `${e.release}/${e.name}`));
  const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => !f.endsWith(".meta.json") && fs.existsSync(path.join(dir, `${f}.meta.json`)))
    : [];
  let added = 0;
  let aliased = 0;

  for (const file of files.sort()) {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, `${file}.meta.json`), "utf8"));
    const buffer = fs.readFileSync(path.join(dir, file));
    const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
    const existing = bySha.get(sha256);
    if (existing) {
      if (!existing.source_urls.includes(meta.url)) {
        existing.source_urls.push(meta.url);
        await storage.update(existing);
        aliased += 1;
      }
      continue;
    }
    const entry = await describe(meta, buffer);
    if (names.has(`${entry.release}/${entry.name}`)) {
      entry.name = entry.name.replace(/(\.\w+)$/, `-${sha256.slice(0, 8)}$1`);
    }
    await storage.write(entry, buffer);
    bySha.set(sha256, entry);
    names.add(`${entry.release}/${entry.name}`);
    added += 1;
    console.log(`archived ${entry.release}/${entry.name}${entry.note ? ` (${entry.note})` : ""}`);
    // Save manifests as we go so an interrupted upload isn't re-downloaded.
    if (added % 25 === 0) {
      await storage.flush();
    }
  }
  await storage.flush();
  console.log(JSON.stringify({ files: files.length, added, duplicate_urls: aliased }));
}

async function main() {
  loadEnv();
  const [cmd, ...rest] = process.argv.slice(2);
  const storage = createStorage();
  if (cmd === "known") {
    const outIdx = rest.indexOf("--out");
    await cmdKnown(storage, outIdx >= 0 ? rest[outIdx + 1] : "known.json");
  } else if (cmd === "upload" && rest[0]) {
    await cmdUpload(storage, rest[0]);
  } else {
    console.error("usage: archive.js known --out FILE | upload DIR");
    process.exitCode = 2;
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.stack || err);
    process.exitCode = 1;
  });
}

module.exports = { describe, monthlyPeriod, sequenceOf };
