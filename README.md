# TU Shooting Scoreboard

Live ISSF shooting scoreboard for **Thammasat University Shooting Club** — static HTML/JS on GitHub Pages backed by Supabase. Zero build step, zero runtime CDN dependencies.

- **Live site:** https://shooting.lnynano.com/
- **User manuals:** [MANUAL.md](MANUAL.md) · [1-page printable guide](https://shooting.lnynano.com/guide.html) (`guide.html`) · [10-slide walkthrough](https://shooting.lnynano.com/slides.html) (`slides.html`)

---

## Highlights

- **ISSF Qualification & Team Scoring:** 10m Air Pistol/Rifle (60/40/30), 50m Rifle 3P, 25m Pistol; Women (`W`), Men (`M`), and Open (`O`); `DNS`/`DNF`/`DSQ` statuses, rule penalties, Top-8 `Q` cutline, full-team default with optional partial teams, and ISSF tie-break countback.
- **ISSF Finals & Server-Synced Timer:** Start from Top 8 or pick 2–8 athletes, optional random start draw, automatic eliminations and shoot-offs, and server-clock countdown timer synced to the projector.
- **Multi-Scorer & Offline-Resilient:** Concurrent staff edit safely via field/shot-level RPC patches (`patch_athlete`, `patch_final`), with automatic `localStorage` queueing and retry on reconnect, competition lock, and full change history with Undo / Restore.
- **Match-Day Outputs:** Auto-paginating projector board, award podium mode, printable A4 result sheets, A4 medal certificates, real `.xlsx` Excel export, Google Sheets TSV copy, and QR poster.
- **Bilingual & Accessible:** Thai / English toggle and Light / Dark mode on every page, plus an on-screen touch keypad for tablets and phones.

---

## Pages

| Page | Audience | Purpose & URL Parameters |
| --- | --- | --- |
| `index.html` | Spectators | Live qualification & finals leaderboard, search & relay filter, athlete shot-detail card. Supports `?c=<comp_id>`, `?q=<text>`, `?relay=<n>`. |
| `board.html` | Range projector | Full-screen display with auto-pagination, auto-cycling tabs, Finals timer, and Podium mode. Supports `?c=<comp_id>`, `?rows=12`, `?every=15`; `Space` pause, `←`/`→` navigate. |
| `results.html` | Spectators | Searchable archive of past competitions with athlete counts and last-score timestamps. |
| `staff.html` | Staff (login) | Create/manage competitions, lock official results, paste from Excel, score per-series or per-shot, run Finals, view/undo history, and export. |
| `print.html` | Everyone | Black-and-white A4 landscape result sheets with signature lines and `.xlsx` download. Supports `?c=<comp_id>&print=1`. |
| `certificate.html` | Staff | Printable A4 landscape certificates (one per individual/team medalist) with editable date and signer. |
| `qr.html` | Staff | Printable QR code poster linking spectators to the live scoreboard (`?c=<comp_id>`). |
| `guide.html` | Everyone | Bilingual 1-page printable A4 quick-reference sheet. |
| `slides.html` | Everyone | Bilingual 10-slide step-by-step user manual (supports 16:9 PDF print). |

---

## Project Structure

| Path | Role |
| --- | --- |
| `js/config.js` | Supabase project URL and publishable (`anon`) key. Security is enforced by Postgres RLS. |
| `js/supabase.js` | Supabase client wrapper, Realtime watcher with 30s fallback polling, and server clock sync (`syncClock`). |
| `js/scoring.js` | Pure scoring engine (no DOM): shot/series/penalty parsing, ranking, ISSF countback, teams, Excel paste import, TSV export. |
| `js/finals.js` | Pure Finals engine (no DOM): elimination schedule, shoot-offs, random draw, timer presets, medal resolution. |
| `js/render.js` | Shared HTML renderers for leaderboards, tabs, athlete detail cards, podium, certificates, and relay dropdowns. |
| `js/patch.js`, `js/athlete-events.js` | Optimistic patch queue/overlay (`localStorage` persistence) and Realtime row event applicator. |
| `js/staff.js` | Staff portal UI: auth, debounced/queued saving, on-screen keypad, Finals panel, Excel import, history undo/restore. |
| `js/xlsx.js`, `js/qr.js` | Dependency-free `.xlsx` generator and QR poster helper. |
| `js/i18n.js`, `js/theme.js` | Thai/English language switcher and light/dark theme toggle. |
| `js/vendor/` | Vendored `supabase-js` 2.49.4 and `qrcode.js` (MIT) so pages work even if public CDNs are blocked at the range. |
| `css/` | `style.css` (main + dark theme + keypad), `print.css` (A4 sheets), `certificate.css` (A4 certificates). |
| `supabase/migrations/` | Ordered SQL schema & RPC migrations `001_init.sql` through `012_audit_fixes.sql`. |
| `templates/` | `athlete-import-template.xlsx` for roster paste import. |
| `tests/` | Automated Node.js test suites (11 offline + 1 live API security test). |

---

## Local Development & Tests

Serve the repository root with any static server:

```bash
npx serve .
```

Run the test suites with Node.js (v20+):

```bash
node tests/scoring.test.js          # Scoring, ranking, tie-breaks, teams vs prototype (~9,700 checks)
node tests/finals.test.js           # Finals eliminations, shoot-offs, pistol/rifle modes, start list
node tests/patch.test.js            # Patch queue, overlay, requeue, concurrent two-scorer merges
node tests/staff.test.js            # Staff save queue, partial flush, comp switch, mode reset, finals, logout
node tests/watch.test.js            # Stale refresh ordering, invalid ?c= IDs, server clock sync
node tests/athlete-events.test.js   # Realtime insert/update/delete event handling
node tests/render.test.js           # HTML escaping (XSS), podium, certificates, pagination, relay dropdowns
node tests/import.test.js           # Excel/Sheets paste parser and duplicate detection
node tests/xlsx.test.js             # .xlsx ZIP structure, CRCs, formula-injection escaping
node tests/pages.test.js            # Script load order across HTML pages
node tests/domain.test.js           # CNAME matches Open Graph share tags
node tests/anon-security.test.js    # Live Supabase check: anon can read results only (SKIP_NETWORK_TESTS=1 to skip)
```

GitHub Actions runs the test suite and `node --check` on every push and pull request to `main` (`.github/workflows/test.yml`).

---

## Supabase Setup & Staff Management

### 1. Apply migrations
Run `supabase/migrations/001_init.sql` through `012_audit_fixes.sql` in order via the Supabase SQL Editor, CLI, or MCP:
- `001`–`003`: core `competitions`, `athletes`, `staff` tables, RLS, Realtime, single active competition RPC.
- `004`–`005`: concurrent `patch_athlete` RPC and trigger-written `athlete_log` audit history.
- `006`–`010`: current relay highlight, podium switch, Finals columns + `patch_final`, Finals audit log, Finals timer.
- `011`: Open (`O`) category, `DNS`/`DNF`/`DSQ` statuses, penalties, competition lock guard, partial-team toggle, `server_time` and `start_final_timer` RPCs.
- `012`: atomic `start_final` RPC and `competition_summaries` aggregation RPC for `results.html`.

### 2. Auth & Keepalive
- Disable public sign-ups in **Dashboard → Authentication → Sign In / Providers** (`Allow new users to sign up` = off).
- `.github/workflows/keepalive.yml` queries 1 row daily to prevent Supabase free-tier inactivity pausing. GitHub disables scheduled workflows after 60 days without commits—re-enable it if notified and check the project before match day.

### 3. Add or remove staff
1. Create a user in **Dashboard → Authentication → Users → Add user** (tick **Auto Confirm User**).
2. Grant staff access in the SQL Editor:

```sql
insert into public.staff (user_id)
select id from auth.users where email = 'staff@example.com';
```

To revoke access:

```sql
delete from public.staff where user_id = '<USER_UUID>';
```

---

## Deployment (GitHub Pages)

1. Push to `main`.
2. In **Settings → Pages**, set **Source** to `Deploy from a branch` (`main` / `/ (root)`). The root `CNAME` file configures `shooting.lnynano.com`.
3. Point a DNS `CNAME` record for `shooting` to `<org-or-user>.github.io` and enable **Enforce HTTPS**.
4. Only use the Supabase **publishable (`anon`) key** in `js/config.js` — never put `service_role` or secret keys in frontend code.
5. If you change the custom domain, update `CNAME` and the `og:url` / `og:image` / `twitter:image` tags in `index.html`, `board.html`, and `results.html` together (`node tests/domain.test.js` verifies this).

---

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| Page shows **OFFLINE** | Check range Wi-Fi; pages reconnect automatically and poll every 30s. |
| "No active competition" | Open `staff.html`, select the match, and click **Set as displayed**. |
| Staff login shows "Not allowed" | Add the user's UUID to `public.staff` (see **Add or remove staff**). |
| Edits fail to save | Edits stay queued in `localStorage` and retry when online, or click **Retry**. Also check whether the competition is locked or Supabase is paused. |
| One university split into two teams | Matching ignores case and extra spaces (`TU` = `tu`), but punctuation or spacing differences (`T U` vs `TU`) stay separate — spell team names consistently. |
| Forgot staff password | Send a password reset from **Supabase Dashboard → Authentication → Users**. |
