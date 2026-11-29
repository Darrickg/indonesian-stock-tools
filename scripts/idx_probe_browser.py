"""Probe IDX access with a real headless browser (solves Cloudflare JS challenges).

usage: idx_probe_browser.py camoufox|chromium

Opens the Data Kepemilikan Saham page, waits for the Cloudflare challenge to
clear, reads the server-rendered file table, then downloads the newest 5% XLSX
using the browser's cookies. Exits non-zero on failure.

Temporary: will be folded into the real fetcher.
"""
import hashlib
import re
import sys
import time

PAGE = "https://www.idx.co.id/id/perusahaan-tercatat/data-kepemilikan-saham/"
ROW = re.compile(r'\{Description:"([^"]+)",Prospectus:"([^"]+)",ListingDate:"([^"]+)"\}')


def run(page, context):
    page.goto(PAGE, wait_until="domcontentloaded", timeout=60000)
    deadline = time.time() + 45
    while "Just a moment" in page.title() and time.time() < deadline:
        time.sleep(2)
    title = page.title()
    html = page.content()
    rows = [
        (d, u.replace("\\u002F", "/"), t)
        for d, u, t in ROW.findall(html)
        if "lima-persen" in u
    ]
    if not rows:
        return f"FAIL title={title!r}, no 5% rows ({len(html)}B html)"
    desc, url, _ = max(rows, key=lambda r: r[2])
    time.sleep(2)
    resp = context.request.get(url, headers={"Referer": PAGE}, timeout=60000)
    body = resp.body()
    ctype = resp.headers.get("content-type", "")
    if resp.status != 200 or "spreadsheet" not in ctype:
        return f"FAIL {len(rows)} rows; file HTTP {resp.status} {ctype}"
    return f"OK {len(rows)} rows; newest {desc!r} {len(body)}B sha256={hashlib.sha256(body).hexdigest()}"


def main():
    engine = sys.argv[1]
    if engine == "camoufox":
        from camoufox.sync_api import Camoufox

        with Camoufox(headless=True) as browser:
            context = browser.new_context()
            result = run(context.new_page(), context)
    else:
        from playwright.sync_api import sync_playwright

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(locale="id-ID")
            result = run(context.new_page(), context)
            browser.close()
    print(f"[{engine}] {result}", flush=True)
    sys.exit(0 if result.startswith("OK") else 1)


if __name__ == "__main__":
    main()
