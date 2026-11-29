"use strict";

// GitHub Releases backend: one release per <dataset>-<YYYY-MM> tag on the
// private data repo, files attached as release assets, plus a manifest.json
// asset per release.

const API = "https://api.github.com";
const UPLOADS = "https://uploads.github.com";

class GithubReleasesStorage {
  constructor({ repo, token }) {
    if (!token) {
      throw new Error("GitHub archive needs ARCHIVE_GITHUB_TOKEN or GITHUB_TOKEN");
    }
    this.repo = repo;
    this.token = token;
    this.releases = null; // tag -> release JSON
    this.manifests = new Map(); // tag -> Map(name -> entry)
    this.dirty = new Set();
  }

  async _api(method, url, { body, headers = {}, raw = false, okStatus = [] } = {}) {
    for (let attempt = 0; ; attempt += 1) {
      const resp = await fetch(url.startsWith("http") ? url : `${API}${url}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          ...headers,
        },
        body,
      });
      if (resp.ok || okStatus.includes(resp.status)) {
        if (raw) {
          return resp;
        }
        return resp.status === 204 ? null : resp.json();
      }
      const text = await resp.text();
      if ((resp.status >= 500 || resp.status === 429) && attempt < 4) {
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        continue;
      }
      throw new Error(`GitHub ${method} ${url} -> ${resp.status}: ${text.slice(0, 300)}`);
    }
  }

  async _loadReleases() {
    if (this.releases) {
      return this.releases;
    }
    this.releases = new Map();
    for (let page = 1; ; page += 1) {
      const list = await this._api("GET", `/repos/${this.repo}/releases?per_page=100&page=${page}`);
      for (const rel of list) {
        this.releases.set(rel.tag_name, rel);
      }
      if (list.length < 100) {
        break;
      }
    }
    return this.releases;
  }

  async _assets(release) {
    const assets = [];
    for (let page = 1; ; page += 1) {
      const list = await this._api(
        "GET",
        `/repos/${this.repo}/releases/${release.id}/assets?per_page=100&page=${page}`,
      );
      assets.push(...list);
      if (list.length < 100) {
        break;
      }
    }
    return assets;
  }

  async _download(assetId) {
    const resp = await this._api("GET", `/repos/${this.repo}/releases/assets/${assetId}`, {
      headers: { Accept: "application/octet-stream" },
      raw: true,
    });
    return Buffer.from(await resp.arrayBuffer());
  }

  async _manifest(tag) {
    if (this.manifests.has(tag)) {
      return this.manifests.get(tag);
    }
    const entries = new Map();
    const release = (await this._loadReleases()).get(tag);
    if (release) {
      const asset = (release.assets || []).find((a) => a.name === "manifest.json");
      if (asset) {
        const data = JSON.parse((await this._download(asset.id)).toString("utf8"));
        for (const entry of data.files) {
          entries.set(entry.name, entry);
        }
      }
    }
    this.manifests.set(tag, entries);
    return entries;
  }

  async _ensureRelease(tag) {
    const releases = await this._loadReleases();
    if (!releases.has(tag)) {
      const rel = await this._api("POST", `/repos/${this.repo}/releases`, {
        body: JSON.stringify({
          tag_name: tag,
          name: tag,
          body: `Raw IDX source files for ${tag}. Managed by indonesian-stock-tools pipeline/archive.js; see manifest.json.`,
          target_commitish: "main",
        }),
        headers: { "Content-Type": "application/json" },
      });
      rel.assets = [];
      releases.set(tag, rel);
    }
    return releases.get(tag);
  }

  async _upload(release, name, buffer, contentType) {
    const existing = (release.assets || []).find((a) => a.name === name);
    if (existing) {
      await this._api("DELETE", `/repos/${this.repo}/releases/assets/${existing.id}`);
      release.assets = release.assets.filter((a) => a.id !== existing.id);
    }
    const asset = await this._api(
      "POST",
      `${UPLOADS}/repos/${this.repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`,
      { body: buffer, headers: { "Content-Type": contentType } },
    );
    release.assets = [...(release.assets || []), asset];
    return asset;
  }

  async listEntries() {
    const out = [];
    for (const tag of [...(await this._loadReleases()).keys()].sort()) {
      out.push(...(await this._manifest(tag)).values());
    }
    return out;
  }

  async read(entry) {
    const release = (await this._loadReleases()).get(entry.release);
    let asset = release && (release.assets || []).find((a) => a.name === entry.name);
    if (!asset && release) {
      asset = (await this._assets(release)).find((a) => a.name === entry.name);
    }
    if (!asset) {
      throw new Error(`Archive file not found: ${entry.release}/${entry.name}`);
    }
    return this._download(asset.id);
  }

  async write(entry, buffer) {
    const release = await this._ensureRelease(entry.release);
    const type = entry.format === "pdf" ? "application/pdf" : "application/octet-stream";
    await this._upload(release, entry.name, buffer, type);
    await this.update(entry);
  }

  async update(entry) {
    const manifest = await this._manifest(entry.release);
    manifest.set(entry.name, entry);
    this.dirty.add(entry.release);
  }

  async flush() {
    for (const tag of this.dirty) {
      const release = await this._ensureRelease(tag);
      const files = [...(await this._manifest(tag)).values()].sort((a, b) => a.name.localeCompare(b.name));
      const body = Buffer.from(JSON.stringify({ release: tag, files }, null, 1));
      await this._upload(release, "manifest.json", body, "application/json");
    }
    this.dirty.clear();
  }
}

module.exports = { GithubReleasesStorage };
