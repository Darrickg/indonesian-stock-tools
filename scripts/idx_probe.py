"""Probe whether this machine can read IDX's 5% file list and download a file.

Tries several curl_cffi browser-impersonation profiles in order. For each:
load the Data Kepemilikan Saham page, read the server-rendered file table,
then download the newest 5% XLSX. Prints which profiles work and the file's
SHA-256. Exits non-zero if no profile works.

Temporary: will be replaced by the real fetcher in the pipeline.
"""
import hashlib
import re
import sys
import time

from curl_cffi import requests

PAGE = "https://www.idx.co.id/id/perusahaan-tercatat/data-kepemilikan-saham/"
PROFILES = ["safari", "safari_ios", "chrome", "firefox", "edge"]
ROW = re.compile(r'\{Description:"([^"]+)",Prospectus:"([^"]+)",ListingDate:"([^"]+)"\}')


def title(text):
    start = text.find("<title>")
    return text[start + 7 : text.find("</title>", start)].strip() if start >= 0 else text[:60]


def try_profile(profile):
    session = requests.Session(impersonate=profile)
    page = session.get(PAGE, timeout=30)
    if page.status_code != 200:
        return f"page HTTP {page.status_code} {title(page.text)!r}"
    rows = [
        (desc, url.replace("\\u002F", "/"), date)
        for desc, url, date in ROW.findall(page.text)
        if "lima-persen" in url
    ]
    if not rows:
        return "page HTTP 200 but no 5% rows found (page format changed?)"
    desc, url, _ = max(rows, key=lambda r: r[2])
    time.sleep(2)
    resp = session.get(url, headers={"Referer": PAGE}, timeout=60)
    ctype = resp.headers.get("content-type", "")
    if resp.status_code != 200 or "spreadsheet" not in ctype:
        return f"{len(rows)} rows; file HTTP {resp.status_code} {ctype} {title(resp.text)!r}"
    digest = hashlib.sha256(resp.content).hexdigest()
    return f"OK {len(rows)} rows; newest {desc!r} {len(resp.content)}B sha256={digest}"


def main():
    ok = False
    for profile in PROFILES:
        try:
            result = try_profile(profile)
        except Exception as exc:  # report and keep trying other profiles
            result = f"error: {exc}"
        print(f"[{profile}] {result}", flush=True)
        ok = ok or result.startswith("OK")
        time.sleep(3)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
