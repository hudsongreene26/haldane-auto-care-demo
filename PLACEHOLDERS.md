# Placeholders and stand-ins (Haldane Auto Care, P2 demo)

Everything here is fictional or a stand-in. Each item needs a real value (or stays labeled) before any non-demo use.

## Values to fill in
| Placeholder | Where | Who provides | Notes |
|---|---|---|---|
| `NOTIFY_TO`, `NOTIFY_FROM` | Worker secrets (`.dev.vars` locally) | the user (NorthStar test inbox; a sender on a domain onboarded to Cloudflare Email Service) | Owner notification only (`src/worker/lib/notify.js`). Never in the repo. Missing: `notify_status` "skipped", the request still succeeds. Deployed without an onboarded sender domain: "failed", the request still succeeds. |
| Turnstile site key | `site.config.js` `turnstile.siteKey` | done 2026-11-30: real widget key for `haldane-auto-care.hudsongreene28.workers.dev` | Public value, not a secret. Local hosts keep Cloudflare's test key (`turnstile.testSiteKey`) so the QA scripts run with the test secret. Another hostname must be added to the widget in the Turnstile dashboard. |
| D1 `database_id` `00000000-0000-0000-0000-000000000000` | `wrangler.jsonc` | the user runs `npx wrangler d1 create haldane-auto-care-leads` | Local `wrangler dev` works without it (local storage). |
| `TURNSTILE_SECRET_KEY` | secret binding (`.dev.vars` locally) | the user | Used by `POST /api/appointment` (`src/worker/lib/turnstile.js`). Never in the repo. Missing: POST answers 500. Local tests use Cloudflare's public TEST secrets in a throwaway env file. The widget's site key: see the Turnstile row. |
| `IP_HASH_SALT` | secret binding | the user | Rate limiter key = SHA-256(salt, shop date, IP); raw IPs are never stored. Missing: POST answers 500 (fails closed). |
| Customer acknowledgment email | `src/lib/appointment-messages.js` (text only) | live mode, later | Demo mode never sends it; the page shows it in the preview panel. |
| Privacy page `/privacy/` | `src/pages/privacy.astro` | a person must review it | Marked "DRAFT. A person must review this before any real use." |
| D1 remote migrations | `migrations/0001_appointments.sql`, `0002_rate_event_kind.sql` (Prompt 09) | the user, before deploying: `npx wrangler d1 migrations apply haldane-auto-care-leads --remote` | Applied locally only (by `npm run qa:api` in a throwaway state). |
| Cleanup cron `17 * * * *` | `wrangler.jsonc` `triggers` | runs once the user deploys | Deletes expired requests and old rate-limit rows. Not deployed. |
| Demo availability pattern | `src/worker/lib/schedule-store.js` `demoTaken` | stays in demo mode | Fixed fake "taken" slots and Full days so the picker has something to show. Not used when `SITE_MODE` is `live`. |
| Email sending binding `EMAIL` | `wrangler.jsonc` `send_email` | the user onboards a sender domain to Cloudflare Email Service | Enabled (Prompt 07). Locally simulated by Wrangler; nothing is sent. |
| Address | `src/data/site.js` | demo copy | "Sample address. A live site shows the real one." |
| Phone (507) 555-0177 | `src/data/site.js` | demo (555 number) | |
| Hours | `site.config.js` | demo | Status line, Hours section and footer all read from here. |
| Live status line (top bar) | `src/lib/hours.js` + `StatusLine.astro` | nothing to fill in | Not a placeholder: computed in the browser from the hours above in America/Chicago (see README). JS off shows the static weekly hours. |

## Sample content that must stay labeled
- Service time estimates: "EST. ... (SAMPLE)".
- Stats: "DEMO FIGURES FOR ILLUSTRATION. HALDANE AUTO CARE IS A FICTIONAL BUSINESS." (src/data/home.js).
- Reviews: every item in `src/data/reviews.json` must have `sample: true`; `src/data/reviews.js` fails the build otherwise. Attribution stays "CUSTOMER NAME · VEHICLE (SAMPLE)".
- About: story paragraph, spec values (BAYS 3 (sample), CREDENTIALS sample slot) in `src/data/home.js`.
- FAQ answers: `src/data/faq.json`, each with a `source`; brake answers say "(Demo answer.)".
- Hours section: "Sample address. A live site shows the real one." and "SAMPLE HOURS AND AREA FOR ILLUSTRATION." (Prompt 04).

## Built and approved, Figma frame still to draw
- Service cell corner mark (Prompt 05, `Services.astro`): 16px orange corner tick on the cell's top-right corner on hover
  and focus-within. APPROVED by the user 2026-11-30. Open item (the user's): draw its frame in Figma.

## Imagery (from the brief's imagery table)
| File | Source | Terms | Role |
|---|---|---|---|
| `src/assets/car-schematic.svg` (copied from `design/exports/car-schematic.svg`, inlined by `CarSchematic.astro`) | our own linework, drawn in Figma/SVG for this demo | ours, no third-party terms | hero schematic; labeled "SAMPLE DRAWING, NOT TO SCALE" |
| `src/assets/about-shop-bay.jpg` (copied unchanged from `design/exports/images/about-shop-bay.jpg`; Figma node 23:52, shown at 23:314 desktop and 23:318 phone) | Figma AI `generate_image`, model gemini-3.1-flash-lite-image, 2026-11-29, about 6 credits; output is Customer Content under Figma AI terms (no originality guarantee; never presented as the real shop); third-party model terms not reviewed (open item H) | AI stand-in, navy duotone empty service bay, no people, no text | About section photo; caption "SAMPLE IMAGE (AI-GENERATED STAND-IN, NOT THE SHOP)" stays visible in every mode. Placed in `About.astro` (Prompt 03) via Astro `<Picture>`: WebP 350/648/700/1152w plus JPEG fallback, lazy. Replace with a real photo (or confirm the AI terms) before the public portfolio page. |
| Six service icons `src/assets/icons/<service-id>.svg` (Figma 23:62/23:181 oil, 23:70/23:190 brakes, 23:84/23:205 tires, 23:94/23:216 diagnostics, 23:101/23:224 inspections, 23:110/23:234 battery) | Figma AI `generate_vector_illustration`, 2026-11-29; vector pieces read with `get_design_context` on 3:39 and composed into one 48 x 48 SVG each (Prompt 03) | same terms note as above (AI-generated stand-ins) | Services cells, inline and decorative (`aria-hidden`), strokes `currentColor` coloured navy. Replace, or confirm the AI terms, before the public portfolio page. |
| About floor plan (Figma 21:73 / 22:73), inline SVG + HTML labels in `About.astro` (Prompt 03) | our own linework | ours | Labeled "SAMPLE DRAWING, NOT TO SCALE" and "ABOUT 40 FT (SAMPLE)". |
| Service-area drawing (Figma 21:138 desktop, 22:137 phone), inline SVG rings + HTML labels in `Hours.astro` (Prompt 04) | our own linework | ours | Labeled "SAMPLE AREA, NOT TO SCALE" and "SOUTHERN MINNESOTA (FICTIONAL)"; no real town named. |

## Fonts
Manrope (400, 600, 700, 800) and IBM Plex Mono (400, 500), latin subsets from @fontsource 5.3.0, SIL Open Font License 1.1
(`public/fonts/OFL-*.txt`). Self-hosted; no third-party font requests.
