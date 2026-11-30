"use strict";

const fs = require("fs");
const path = require("path");

class LocalStorage {
  constructor(dir) {
    this.dir = dir;
    this.staged = new Map(); // release -> Map(name -> entry)
  }

  _manifestPath(release) {
    return path.join(this.dir, release, "manifest.json");
  }

  _loadManifest(release) {
    if (this.staged.has(release)) {
      return this.staged.get(release);
    }
    const file = this._manifestPath(release);
    const entries = new Map();
    if (fs.existsSync(file)) {
      for (const entry of JSON.parse(fs.readFileSync(file, "utf8")).files) {
        entries.set(entry.name, entry);
      }
    }
    return entries;
  }

  async listEntries() {
    if (!fs.existsSync(this.dir)) {
      return [];
    }
    const out = [];
    for (const release of fs.readdirSync(this.dir).sort()) {
      if (fs.existsSync(this._manifestPath(release))) {
        out.push(...this._loadManifest(release).values());
      }
    }
    return out;
  }

  async read(entry) {
    return fs.readFileSync(path.join(this.dir, entry.release, entry.name));
  }

  async write(entry, buffer) {
    fs.mkdirSync(path.join(this.dir, entry.release), { recursive: true });
    fs.writeFileSync(path.join(this.dir, entry.release, entry.name), buffer);
    await this.update(entry);
  }

  async update(entry) {
    const manifest = this._loadManifest(entry.release);
    manifest.set(entry.name, entry);
    this.staged.set(entry.release, manifest);
  }

  async flush() {
    for (const [release, manifest] of this.staged) {
      const files = [...manifest.values()].sort((a, b) => a.name.localeCompare(b.name));
      fs.mkdirSync(path.join(this.dir, release), { recursive: true });
      fs.writeFileSync(this._manifestPath(release), JSON.stringify({ release, files }, null, 1));
    }
    this.staged.clear();
  }
}

module.exports = { LocalStorage };
