#!/usr/bin/env python3
"""
Fetches the Get Staffed job feed (JobMate XML) and writes a clean
data/jobs.json for the static job board frontend to consume.

Run this whenever jobs need refreshing:
    python3 scripts/fetch_jobs.py

The feed does not send CORS headers, so the browser can't fetch it
directly -- this script must be re-run (e.g. on a schedule) to keep
data/jobs.json up to date.
"""
import json
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime
from html import unescape
from pathlib import Path

FEED_URL = "https://jobmate.co.uk/resources/DiversityJobGroupGetStaffed.xml"
ROOT_DIR = Path(__file__).resolve().parent.parent
OUTPUT_PATH = ROOT_DIR / "data" / "jobs.json"

# --- HTML sanitising -------------------------------------------------
# The feed content is authored by third-party employers, so we strip
# it down to a small safe allowlist rather than trusting it outright.
ALLOWED_TAGS = {
    "p", "b", "strong", "i", "em", "u", "ul", "ol", "li", "br",
    "h1", "h2", "h3", "h4", "blockquote", "span", "a",
}
TAG_RE = re.compile(r"<(/?)([a-zA-Z0-9]+)([^>]*)>")
ATTR_RE = re.compile(r'([a-zA-Z0-9-]+)\s*=\s*"([^"]*)"')


def sanitize_html(raw: str) -> str:
    if not raw:
        return ""

    def repl(match):
        closing, tag, attrs = match.groups()
        tag = tag.lower()
        if tag not in ALLOWED_TAGS:
            return ""
        if closing:
            return f"</{tag}>"
        if tag == "a":
            href = ""
            for name, value in ATTR_RE.findall(attrs):
                if name.lower() == "href" and value.lower().startswith(("http://", "https://", "mailto:")):
                    href = value
            if href:
                return f'<a href="{href}" target="_blank" rel="noopener noreferrer">'
            return "<a>"
        return f"<{tag}>"

    # Drop script/style blocks entirely (incl. their content) first.
    cleaned = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", "", raw)
    cleaned = TAG_RE.sub(repl, cleaned)
    return cleaned.strip()


def strip_tags(raw: str) -> str:
    text = re.sub(r"(?s)<[^>]+>", " ", raw or "")
    text = unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def make_excerpt(raw: str, length: int = 160) -> str:
    text = strip_tags(raw)
    if len(text) <= length:
        return text
    return text[:length].rsplit(" ", 1)[0] + "…"


def slugify(*parts: str) -> str:
    text = "-".join(parts).lower()
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    return text


def parse_expiry(raw: str):
    raw = (raw or "").strip()
    if not raw:
        return None
    try:
        return datetime.strptime(raw, "%d/%m/%Y").date()
    except ValueError:
        return None


def field(job_el, name: str) -> str:
    el = job_el.find(name)
    return (el.text or "").strip() if el is not None and el.text else ""


def main():
    print(f"Fetching {FEED_URL} ...")
    req = urllib.request.Request(FEED_URL, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        xml_bytes = resp.read()

    root = ET.fromstring(xml_bytes)
    job_els = root.findall("./jobs/job")
    print(f"Found {len(job_els)} jobs in feed")

    today = datetime.now().date()
    jobs = []
    seen_ids = set()

    for job_el in job_els:
        external_id = field(job_el, "externalid")
        if not external_id or external_id in seen_ids:
            continue
        seen_ids.add(external_id)

        expiry = parse_expiry(field(job_el, "expirydate"))
        if expiry and expiry < today:
            continue  # hide expired listings

        title = field(job_el, "jobtitle")
        description_raw = field(job_el, "jobdescription")

        jobs.append({
            "id": slugify(external_id, title),
            "externalId": external_id,
            "title": title,
            "employer": field(job_el, "contactname"),
            "tenure": field(job_el, "jobtenure"),
            "jobType": field(job_el, "jobtype"),
            "category": field(job_el, "jobcategory"),
            "city": field(job_el, "locationcity"),
            "county": field(job_el, "locationcounty"),
            "postcode": field(job_el, "locationpostcode"),
            "salary": field(job_el, "salary_desc"),
            "expiryDate": expiry.isoformat() if expiry else None,
            "excerpt": make_excerpt(description_raw),
            "descriptionHtml": sanitize_html(description_raw),
            "applyUrl": field(job_el, "applyUrl"),
        })

    # Soonest-closing first, undated jobs last.
    jobs.sort(key=lambda j: j["expiryDate"] or "9999-99-99")

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "generatedAt": datetime.utcnow().isoformat() + "Z",
        "count": len(jobs),
        "jobs": jobs,
    }
    OUTPUT_PATH.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {len(jobs)} live jobs to {OUTPUT_PATH}")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # pragma: no cover
        print(f"Error: {exc}", file=sys.stderr)
        sys.exit(1)
