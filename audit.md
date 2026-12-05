# Repository Audit & Comment-Removal Report

**Date:** 2026-12-05  
**Repository:** `tu-shooting-scoreboard` (`https://shooting.lnynano.com/`)

---

## 1. Executive Summary

- **Files audited:** 51 project files (10 HTML, 12 JS, 3 CSS, 11 SQL migrations, 11 test files, 2 GitHub Actions workflows, 2 Markdown docs).
- **Typos & Errors:** Zero runtime errors, zero broken local assets, zero missing or duplicate HTML element IDs, zero exposed secrets/keys. Updated `README.md` to list `guide.html` and `slides.html` (and previously fixed `slides.html` keyboard shortcut guards & Grid Overview thumbnails).
- **Comments stripped:** **427 comments removed** cleanly across **48 source files** using language-aware tokenizers (preserving all strings, URLs, regexes, and SQL literals).
- **Verification:** All JS/HTML syntax checks and all automated test suites pass after cleanup.

---

## 2. Typo, Link & Error Audit

| Check | Scope | Result |
| :--- | :--- | :--- |
| **JavaScript syntax (`node --check`)** | All 12 `js/*.js` + 11 `tests/*.test.js` | **PASS** — 0 syntax errors |
| **Inline HTML `<script>` syntax (`vm.Script`)** | `index.html`, `board.html`, `results.html`, `print.html`, `certificate.html`, `qr.html`, `slides.html` | **PASS** — 0 syntax errors |
| **DOM element ID cross-reference** | All `$("#id")` / `getElementById` calls vs HTML/dynamic IDs across all pages + `js/staff.js` | **PASS** — 0 missing IDs, 0 duplicate IDs |
| **Local asset & link integrity** | All relative `src` / `href` references across all `.html` files | **PASS** — 0 missing files, 0 root-absolute paths, 0 `github.io` links |
| **Thai / English spelling & UI labels** | All `.html`, `js/*.js`, `README.md`, `MANUAL.md` | **PASS** — 0 typos in user-facing Thai/English text; updated `README.md` pages table & local URL list to include `guide.html` and `slides.html` |
| **Secrets & Security** | Full repo + git history + live Supabase RLS | **PASS** — No `.env`, no `service_role` / `sb_secret_` keys; only public publishable key in `js/config.js`; all 24 live anonymous security checks pass |

---

## 3. Comment Removal Summary

**Total comments removed:** **427** across **48 files** (plus blank-line normalization in `staff.html`).

### By Category

| Category | Files Cleaned | Comments Removed |
| :--- | :--- | ---: |
| **HTML (`*.html`, `img/og-source.html`)** | `board.html` (6), `certificate.html` (1), `guide.html` (2), `index.html` (4), `print.html` (1), `qr.html` (3), `results.html` (2), `slides.html` (18), `img/og-source.html` (1) | 38 |
| **JavaScript (`js/*.js`)** | `athlete-events.js` (4), `config.js` (1), `finals.js` (20), `i18n.js` (2), `patch.js` (7), `qr.js` (6), `render.js` (18), `scoring.js` (20), `staff.js` (51), `supabase.js` (8), `theme.js` (1), `xlsx.js` (10) | 148 |
| **CSS (`css/*.css`)** | `certificate.css` (2), `print.css` (4), `style.css` (25) | 31 |
| **Tests (`tests/*.test.js`)** | `anon-security` (9), `athlete-events` (9), `domain` (3), `finals` (20), `import` (13), `pages` (3), `patch` (19), `render` (23), `scoring` (17), `watch` (12), `xlsx` (12) | 140 |
| **SQL Migrations (`supabase/migrations/*.sql`)** | `001` (13), `002` (2), `003` (1), `004` (6), `005` (4), `006` (2), `007` (2), `008` (11), `009` (3), `010` (3), `011` (16) | 63 |
| **GitHub Workflows (`.github/workflows/*.yml`)** | `keepalive.yml` (6), `test.yml` (1) | 7 |

### Intentionally Preserved Files (Not Stripped)

- **`js/vendor/supabase.js` & `js/vendor/qrcode.js`** — Vendored third-party MIT-licensed libraries; license and copyright headers must be retained.
- **`prototype/issf-scorer.html`** — Archived reference prototype used by `tests/scoring.test.js`, which slices on the exact comment marker `/* ---------- persistence` to run its 9,690 parity comparisons.

---

## 4. Post-Cleanup Verification

Every check was re-run after all edits and comment removal:

- `node --check` on all 23 JS files (`js/*.js`, `tests/*.test.js`) — **PASS**
- `vm.Script` syntax check on all 7 inline HTML scripts — **PASS**
- `tests/scoring.test.js` — **PASS** (9,690 prototype parity checks + DNS/DNF/DSQ, penalties, strict full-team, countback, Open `O`)
- `tests/finals.test.js` — **PASS**
- `tests/import.test.js` — **PASS**
- `tests/xlsx.test.js` — **PASS**
- `tests/render.test.js` — **PASS** (66 hostile-text XSS checks + new UI elements)
- `tests/patch.test.js` — **PASS**
- `tests/athlete-events.test.js` — **PASS**
- `tests/watch.test.js` — **PASS**
- `tests/pages.test.js` — **PASS**
- `tests/domain.test.js` — **PASS**
- `tests/anon-security.test.js` — **PASS** (24/24 live Supabase API checks)
