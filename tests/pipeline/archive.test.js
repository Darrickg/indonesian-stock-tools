"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { monthlyPeriod, sequenceOf } = require("../../pipeline/archive.js");
const { LocalStorage } = require("../../pipeline/lib/storage/local");
const { releaseFor } = require("../../pipeline/lib/storage");

test("archive names come from IDX file names", () => {
  assert.strictEqual(sequenceOf({ original_filename: "peng-2026-11-26-00126-lima-persen.xlsx" }), "00126");
  assert.strictEqual(
    sequenceOf({ original_filename: "20241108_Semua Emiten Saham_Pengumuman Bursa_31755700_lamp1.pdf" }),
    "31755700",
  );
  assert.strictEqual(monthlyPeriod({ original_filename: "peng-2026-10-00029-satu-persen.xlsx" }), "2026-10");
  // Older monthly names have no year: take it from the listing date, rolling back over new year.
  assert.strictEqual(monthlyPeriod({ original_filename: "peng-04-00013-satu-persen.xlsx", published_at: "2026-05-04T10:00:00" }), "2026-04");
  assert.strictEqual(monthlyPeriod({ original_filename: "peng-12-00013-satu-persen.xlsx", published_at: "2027-01-05T10:00:00" }), "2026-12");
  assert.strictEqual(releaseFor("5pct", "2026-11-26"), "5pct-2026-11");
});

test("local storage round-trips files and manifests", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ist-storage-"));
  const storage = new LocalStorage(dir);
  const entry = { release: "5pct-2026-11", name: "5pct-2026-11-26-00126.xlsx", sha256: "abc", source_urls: ["u1"] };
  await storage.write(entry, Buffer.from("hello"));
  await storage.flush();

  const fresh = new LocalStorage(dir);
  const entries = await fresh.listEntries();
  assert.strictEqual(entries.length, 1);
  assert.strictEqual((await fresh.read(entries[0])).toString(), "hello");

  entries[0].source_urls.push("u2");
  await fresh.update(entries[0]);
  await fresh.flush();
  assert.deepStrictEqual((await new LocalStorage(dir).listEntries())[0].source_urls, ["u1", "u2"]);
});
