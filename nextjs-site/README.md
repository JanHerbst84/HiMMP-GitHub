# HiMMP Next.js Site

This is the Next.js/TypeScript source of the live HiMMP website. The static
export built from here is what https://himmp.net serves.

The root HTML/PHP site one level up is the archived legacy site: a frozen
reference that the build still reads for head metadata, JSON-LD and shared
assets, and that the parity gates compare against. It is not deployed
anywhere. See `../README.md` for the split between live and archived paths.

Deployment assumptions and non-deployment decisions are tracked in
`../docs/nextjs-migration-deployment-decisions.md`.

## Commands

```bash
npm run inventory
npm run build
npm run typecheck
npm run parity
npm run parity:content
npm run parity:text
npm run parity:links
npm run parity:sitemap
npm run parity:visual
npm run test:e2e
npm run test:hardening
npm run preflight:deploy
```

`npm run build` syncs CSS, JavaScript, images, figures, favicon, `robots.txt`,
`sitemap.xml`, and `llms.txt` into `public/`. It does not copy audio by default;
use `npm run sync:public:audio` only after confirming the deployment target can
host the MP3 payload.

Use `npm run build:audio` for the staging or production artifact. The deployment
preflight requires all source MP3s, so a lightweight `npm run build` artifact
cannot pass `npm run preflight:deploy` or be promoted accidentally.
Run the audio build and preflight when checking a production artifact:

```bash
npm run build:audio
npm run preflight:deploy
```

`npm run parity:visual` compares representative legacy and Next-export
screenshots with ImageMagick and writes artifacts to `.migration/visual-parity/`.
It hides the fixed header during main-content captures because the current source
site has known case-sensitive logo-reference defects that are documented in the
migration audit.

`npm run sync:public` copies the legacy `sitemap.xml` and then patches the
generated copy so it covers every generated legacy route. `npm run parity:sitemap`
checks the exported sitemap after `npm run build`.

## CI and required checks

GitHub Actions runs on pull requests and on pushes to `main`, using Node
24.24.0 and a clean `npm ci` install. The proposed required checks are:

- **Static export and browser QA** builds the production static export with the
  45 MP3s tracked in Git. It runs the deployment preflight locally on the
  runner, all five export parity gates, contrast, JSON-LD, inline-style checks,
  the production dependency audit, and the full Playwright suite with
  Playwright-managed Chromium.
- **Vendor, visual ledger, and PHP hardening** checks the vendored tools
  offline, validates the review ledger against the PR base or previous
  `main` commit, and runs the sitemap, audit-equivalence, and PHP hardening
  regression tests. The PHP tests use temporary state and require no secrets.

The [CI audit ledger](../docs/reviews/2026-12-22-ci/visual-ledger.md) explains the
advisory token-coverage and standalone site-audit findings. The Playwright
layout regression checks and standalone audit tool errors remain blocking.
The workflow has read-only repository permissions.
Deployments are manual. Dependabot checks npm and GitHub Actions weekly
and groups minor and patch updates by ecosystem.

## Shared website harness

The local harness uses [site-harness.json](site-harness.json). Follow the
[shared website-change procedure](https://github.com/JanHerbst84/design-tools/blob/8102db2cedeb10be436385d8f746bc28e117a81a/playbooks/website-change.md)
and run the checks from `nextjs-site/`.

```bash
npm run inventory
npm run typecheck
npm run test:e2e
python3 tools/vendor/vendor_sync.py check --offline
python3 tools/vendor/site_freshness.py site-harness.json --repo ..
python3 tools/vendor/visual_review_ledger.py site-harness.json --repo .. --base origin/main
```

Run the ledger validator before pushing a UI change. It compares the branch and
working tree with the merge base of `origin/main` and requires a changed,
valid review ledger for paths covered by the harness.

The browser suite audits all 27 public pages at six viewport widths. Its axe
checks also scan every page at 1280 and 390 px in both stored themes, and
at 1280 px with the system theme on a dark OS. The
axe checks fail on violations, on rules that abort, on colours axe cannot
read and on the faint text axe files as
incomplete (single characters, or text in its background colour). They print the other incomplete counts for manual follow-up. A
low-contrast probe on every page confirms that the contrast rule runs there.
The tests use the lightweight export and a contact-token fixture. For the standalone audit
and screenshot packet, build with audio and start the loopback server in one
terminal. Stop the server when finished:

```bash
npm run build:audio
php -S 127.0.0.1:4173 -t out scripts/serve-site-harness.php
```

```bash
mkdir -p .migration/harness-review
python3 tools/vendor/site_audit.py site-harness.json --json > .migration/harness-review/audit.json
python3 -c 'import json; print(json.dumps([entry["path"] for entry in json.load(open("site-harness.json"))["routes"]]))' > .migration/harness-review/routes.json
python3 tools/vendor/site_review_shots.py site-harness.json --changed .migration/harness-review/routes.json --out .migration/harness-review/packet
```

Use the explicit route list above for header, footer, layout and asset
changes. The vendored `--base-ref` selector adds routes only for paths
covered by `route_map`. A packet can otherwise contain only the template
representatives, even for a change that affects several chapters.

The copied blind-review prompt refers to upstream design-tools materials.
The version in the vendor lock has the workflow in
`playbooks/website-change.md` and describes the two calibration cases in
`docs/reviews/2026-12-22-website-harness/opus-5-6-review.md`.
Use the original screenshots for calibration if available.

The standalone audit reports existing text measure and spacing findings with
exit code 1. Playwright fails if their counts or maxima grow above the
[layout baseline](tests/e2e/site-harness-layout-baseline.json) for that page and
width. The local PHP router serves the contact page's token read. The existing browser
tests supply their own responses for form submissions. The live export
contains accordion and disclosure controls. The findings figures link to
the original images, so there is currently no rendered modal dialog to
register. The project totals are historical counts, and the video dates
are publication dates. Add a freshness item when the site displays a
periodically refreshed snapshot.

## Migration Rules

- Preserve current public `.html` URLs in the first migration.
- Preserve prose, references, metadata, JSON-LD, media paths, and audio behavior.
- Keep large MP3 files as static URL assets or move them to object storage
  deliberately; never import them into React modules.
- Keep the PHP contact workflow co-hosted unless it is explicitly reimplemented
  for the chosen deployment target.
