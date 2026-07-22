# Get Staffed Job Board

A simple, modern, mobile-first job board. Candidates search and browse live
vacancies; every listing links out to Get Staffed's own application system
via its **Apply now** button — this site doesn't handle applications itself.

## How it works

- `data/jobs.json` is the data the site reads. It's a static file, generated
  from the live feed at `https://jobmate.co.uk/resources/DiversityJobGroupGetStaffed.xml`.
- `index.html` / `css/styles.css` / `js/app.js` are a plain HTML/CSS/JS site —
  no build step, no framework, no dependencies to install.
- Job detail pages are shareable links, e.g. `/#/job/25359182-some-role-title`.

## Refreshing job listings

The feed doesn't send CORS headers, so the browser can't fetch it directly —
`data/jobs.json` has to be regenerated from a machine (not from inside the
visitor's browser). Run:

```
python3 scripts/fetch_jobs.py
```

This re-downloads the feed, drops any job past its closing date, and
overwrites `data/jobs.json`. Re-run it whenever you want the board to
reflect the latest vacancies — e.g. on a schedule (a daily cron job, GitHub
Action, or similar) once this is deployed. It has no dependencies beyond
Python 3's standard library.

## Running locally

```
python3 -m http.server 4173
```

Then open `http://localhost:4173`.

## Deploying

Because it's a fully static site, it can be hosted anywhere that serves flat
files — Netlify, Vercel, GitHub Pages, S3, or a folder on the existing
get-staffed.com web server. Just make sure whatever schedule refreshes
`data/jobs.json` also re-deploys/re-syncs that one file.

## Brand

Colours and type follow the Get Staffed brand guidelines (Deep Purple
`#450875` primary, Turquoise `#2bd1bf` as a sparing accent, Lato typeface).
