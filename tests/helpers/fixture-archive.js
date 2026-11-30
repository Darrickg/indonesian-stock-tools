"use strict";

// Build a local archive (ARCHIVE_BACKEND=local layout) from the 5% fixture
// files in documents/, the same way the real pipeline archives downloads.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { LocalStorage } = require("../../pipeline/lib/storage/local");
const { describe } = require("../../pipeline/archive.js");

const DOCUMENTS = process.env.FIXTURES_DIR || path.join(__dirname, "..", "..", "documents");

function fixtureFiles(filter = () => true) {
  if (!fs.existsSync(DOCUMENTS)) {
    return [];
  }
  return fs
    .readdirSync(DOCUMENTS)
    .filter((f) => /\.(pdf|xlsx)$/i.test(f) && (/lima-persen/.test(f) || /^fivepercent/.test(f)))
    .filter(filter)
    .sort();
}

async function buildFixtureArchive(files, dir = fs.mkdtempSync(path.join(os.tmpdir(), "ist-archive-"))) {
  const storage = new LocalStorage(dir);
  for (const file of files) {
    const buffer = fs.readFileSync(path.join(DOCUMENTS, file));
    const entry = await describe(
      { dataset: "5pct", url: `fixture://${file}`, original_filename: file, published_at: null },
      buffer,
    );
    await storage.write(entry, buffer);
  }
  await storage.flush();
  return { dir, storage };
}

module.exports = { DOCUMENTS, buildFixtureArchive, fixtureFiles };
