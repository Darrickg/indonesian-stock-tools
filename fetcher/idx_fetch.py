"""Download IDX ownership source files that are not in the archive yet.

Sources
  * Data Kepemilikan Saham page (server-rendered table, ~6 months): daily 5%
    XLSX files plus monthly 1% / investor-type / investor-classification files.
  * Announcement search "pemegang saham di atas 5%": older 5% PDFs
    (Dec 2023 -> Jun 2026), one or more attachments per announcement.

idx.co.id sits behind Cloudflare, which lets through only some curl_cffi
browser profiles (and only from a residential IP, the self-hosted runner on
Darrick's machine), so every request goes through a session that falls back
across profiles. The profiles are pinned versions, not curl_cffi's moving
`safari`/`chrome` aliases: in Dec 2026 the aliases moved to Safari 26+, which
Cloudflare challenges, while Chrome 150+ and Safari 15.5-18.4 still passed.
Override the list with IDX_PROFILES="chrome152,safari184" when that changes.

usage:
  idx_fetch.py list   --out sources.json [--search-pages N]
  idx_fetch.py fetch  --known known.json --out DIR [--max-files N] [--search-pages N]

`known.json` is a JSON list of source URLs already archived (from
`node pipeline/archive.js known`). Downloaded files go to DIR with a sidecar
`<file>.meta.json` describing where they came from.
"""
import argparse
import hashlib
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from urllib.parse import unquote, urlparse

from curl_cffi import requests

BASE = "https://www.idx.co.id"
PAGE = f"{BASE}/id/perusahaan-tercatat/data-kepemilikan-saham/"
SEARCH = f"{BASE}/primary/NewsAnnouncement/GetAllAnnouncement"
SEARCH_KEYWORDS = "pemegang saham di atas 5%"
KSEI_5PCT_TITLE = re.compile(r"^pemegang saham di atas 5% \(ksei\)", re.I)
DEFAULT_PROFILES = ["safari184", "chrome151", "safari180", "chrome152", "safari184_ios", "firefox153"]


def pick_profiles():
    """Wanted profiles that this curl_cffi version knows, in order."""
    from curl_cffi.requests import BrowserType

    known = {b.value for b in BrowserType}
    wanted = [p.strip() for p in os.environ.get("IDX_PROFILES", "").split(",") if p.strip()] or DEFAULT_PROFILES
    missing = [p for p in wanted if p not in known]
    if missing:
        print(f"curl_cffi has no profile {', '.join(missing)}; skipping", file=sys.stderr, flush=True)
    return [p for p in wanted if p in known]


PROFILES = pick_profiles()
REQUEST_PAUSE = 2.5
# Rows of the page's server-rendered table. Nuxt minifies repeated values into
# variables, so Description/ListingDate are not always quoted strings.
TABLE_ROW = re.compile(r'\{([^{}]*?)Prospectus:"([^"]+)"([^{}]*?)\}')
QUOTED_FIELD = r'{}:"([^"]*)"'

DATASET_BY_SUFFIX = [
    ("lima-persen", "5pct"),
    ("satu-persen", "1pct"),
    ("klasifikasi", "investor-class"),
    ("tipe", "investor-type"),
]


class Blocked(Exception):
    """Cloudflare challenged every profile."""


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def is_challenge(resp):
    if resp.status_code in (403, 503):
        return True
    head = resp.text[:2000] if "html" in (resp.headers.get("content-type") or "") else ""
    return "Just a moment" in head or "Attention Required" in head


class IdxSession:
    """requests session that warms up on the data page and falls back across profiles."""

    def __init__(self):
        self.profile_index = 0
        self.session = None
        self.last_request = 0.0

    def _open(self):
        while self.profile_index < len(PROFILES):
            profile = PROFILES[self.profile_index]
            session = requests.Session(impersonate=profile)
            try:
                resp = session.get(PAGE, timeout=45)
            except Exception as exc:  # network error: try next profile
                log(f"[{profile}] warm-up error: {exc}")
                self.profile_index += 1
                continue
            self.last_request = time.time()
            if not is_challenge(resp):
                log(f"[{profile}] warm-up ok")
                self.session = session
                self.page_html = resp.text
                return
            log(f"[{profile}] challenged on warm-up")
            self.profile_index += 1
        raise Blocked("Cloudflare challenged every browser profile")

    def get(self, url, **kwargs):
        if self.session is None:
            self._open()
        for _ in range(len(PROFILES)):
            wait = REQUEST_PAUSE - (time.time() - self.last_request)
            if wait > 0:
                time.sleep(wait)
            headers = {"Referer": PAGE, **kwargs.pop("headers", {})}
            resp = self.session.get(url, headers=headers, timeout=90, **kwargs)
            self.last_request = time.time()
            if not is_challenge(resp):
                return resp
            log(f"[{PROFILES[self.profile_index]}] challenged on {url}; switching profile")
            self.profile_index += 1
            self.session = None
            self._open()
        raise Blocked(f"challenged on {url}")


def dataset_for(url):
    name = os.path.basename(urlparse(url).path).lower()
    for suffix, dataset in DATASET_BY_SUFFIX:
        if suffix in name:
            return dataset
    return None


def list_page_sources(idx):
    """Files listed on the Data Kepemilikan Saham page."""
    if idx.session is None:
        idx._open()
    sources = []
    for before, url, after in TABLE_ROW.findall(idx.page_html):
        fields = before + after
        desc = re.search(QUOTED_FIELD.format("Description"), fields)
        listing = re.search(QUOTED_FIELD.format("ListingDate"), fields)
        desc = desc.group(1) if desc else ""
        listing = listing.group(1) if listing else ""
        url = url.replace("\\u002F", "/")
        dataset = dataset_for(url)
        if not dataset:
            continue
        sources.append({
            "dataset": dataset,
            "url": url,
            "title": desc,
            "published_at": listing or None,
            "original_filename": unquote(os.path.basename(urlparse(url).path)),
            "origin": "data-page",
        })
    if not sources:
        raise RuntimeError("Data page loaded but no file rows were found (page format changed?)")
    return sources


def list_search_sources(idx, known, max_pages=None, full=False):
    """Older 5% PDFs from the announcement search. Stops after a page with nothing new."""
    sources = []
    page = 1
    while True:
        resp = idx.get(SEARCH, params={
            "keywords": SEARCH_KEYWORDS, "pageNumber": page, "pageSize": 50, "lang": "id",
        }, headers={"Accept": "application/json"})
        data = resp.json()
        items = data.get("Items") or []
        new_on_page = 0
        for item in items:
            title = (item.get("Title") or "").strip()
            if not KSEI_5PCT_TITLE.match(title):
                continue
            try:
                attachments = json.loads(item.get("PdfPath") or "[]")
            except ValueError:
                attachments = []
            for att in attachments:
                url = att.get("FullSavePath")
                # IsAttachment "1" = the *_lamp1.pdf data table; "0" = the
                # exchange's ~4 KB cover letter, which carries no data.
                if not url or att.get("IsAttachment") != "1":
                    continue
                if url not in known:
                    new_on_page += 1
                sources.append({
                    "dataset": "5pct",
                    "url": url,
                    "title": title,
                    "announcement_no": item.get("AnnouncementNo"),
                    "published_at": item.get("PublishDate"),
                    "original_filename": att.get("OriginalFilename"),
                    "is_attachment": att.get("IsAttachment") == "1",
                    "origin": "announcement-search",
                })
        page_count = data.get("PageCount") or 1
        log(f"search page {page}/{page_count}: {len(items)} items, {new_on_page} new files")
        if page >= page_count or (max_pages and page >= max_pages) or (new_on_page == 0 and known and not full):
            break
        page += 1
    return sources


def dedupe(sources):
    seen, out = set(), []
    for src in sources:
        if src["url"] not in seen:
            seen.add(src["url"])
            out.append(src)
    return out


def safe_name(src):
    base = re.sub(r"[^A-Za-z0-9._-]+", "_", src.get("original_filename") or os.path.basename(src["url"]))
    return f"{hashlib.sha1(src['url'].encode()).hexdigest()[:10]}_{base}"[:150]


def cmd_list(args):
    idx = IdxSession()
    sources = dedupe(list_page_sources(idx) + list_search_sources(idx, set(), args.search_pages))
    with open(args.out, "w") as fh:
        json.dump(sources, fh, indent=1, ensure_ascii=False)
    log(f"listed {len(sources)} source files -> {args.out}")


def cmd_fetch(args):
    known = set(json.load(open(args.known))) if args.known and os.path.exists(args.known) else set()
    os.makedirs(args.out, exist_ok=True)
    idx = IdxSession()
    sources = dedupe(list_page_sources(idx) + list_search_sources(idx, known, args.search_pages, args.full_search))
    todo = [s for s in sources if s["url"] not in known]
    # newest first so a capped run always brings the latest data
    todo.sort(key=lambda s: s.get("published_at") or "", reverse=True)
    log(f"{len(sources)} sources listed, {len(todo)} not archived yet")
    if args.max_files is not None:
        todo = todo[: args.max_files]

    downloaded = failed = 0
    for src in todo:
        try:
            resp = idx.get(src["url"])
        except Blocked:
            raise
        except Exception as exc:
            log(f"error downloading {src['url']}: {exc}")
            failed += 1
            continue
        ctype = resp.headers.get("content-type") or ""
        if resp.status_code != 200 or "html" in ctype or len(resp.content) < 1000:
            log(f"bad response for {src['url']}: HTTP {resp.status_code} {ctype} {len(resp.content)}B")
            failed += 1
            continue
        name = safe_name(src)
        with open(os.path.join(args.out, name), "wb") as fh:
            fh.write(resp.content)
        meta = {**src, "content_type": ctype, "size": len(resp.content),
                "sha256": hashlib.sha256(resp.content).hexdigest(),
                "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        with open(os.path.join(args.out, name + ".meta.json"), "w") as fh:
            json.dump(meta, fh, indent=1, ensure_ascii=False)
        downloaded += 1
        log(f"downloaded {name} ({len(resp.content)}B)")

    summary = {"listed": len(sources), "missing": len(todo), "downloaded": downloaded, "failed": failed}
    print(json.dumps(summary))
    if failed and not downloaded:
        sys.exit(1)


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_list = sub.add_parser("list")
    p_list.add_argument("--out", required=True)
    p_list.add_argument("--search-pages", type=int)
    p_fetch = sub.add_parser("fetch")
    p_fetch.add_argument("--known")
    p_fetch.add_argument("--out", required=True)
    p_fetch.add_argument("--max-files", type=int)
    p_fetch.add_argument("--search-pages", type=int)
    p_fetch.add_argument("--full-search", action="store_true",
                         help="page through every search result even when a page has nothing new")
    args = parser.parse_args()
    try:
        cmd_list(args) if args.cmd == "list" else cmd_fetch(args)
    except Blocked as exc:
        log(f"BLOCKED: {exc}")
        sys.exit(3)


if __name__ == "__main__":
    main()
