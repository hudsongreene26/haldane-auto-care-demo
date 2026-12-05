> **Note for readers:** this is the original developer README from the private working repository, kept for
> reference. `CLAUDE.md` (the working project brief) and paths under `../brief/` (project prompts, Figma exports
> and QA screenshots) are private and not part of this public copy; the design decisions are summarized in
> [`DESIGN.md`](DESIGN.md). Cloudflare resource ids are replaced with placeholders, `npm run check:sync` needs the
> private brief, and the QA scripts write to `../brief/qa` unless `QA_DIR` is set.

# Haldane Auto Care (fictional) - P2 portfolio demo

NorthStar Digital Solutions demo site. Haldane Auto Care is a fictional business; everything runs in demo mode.
Brief: `CLAUDE.md` (a copy of the brief folder's `CLAUDE.md`; `npm run check:sync` confirms they match).
Design: Figma file `2YnwVwYNIhGKWkPGRJ8lsi` (frames approved 2026-11-29).

Stack: Astro (static output, no UI framework, no Tailwind) + one Cloudflare Worker for `/api/*` (Workers with static
assets). Dependencies: `astro`, `wrangler` only.

## Run locally
```
npm install
npm run dev            # Astro dev server, http://localhost:4321 (pages only; no /api)
npm run worker:dev     # astro build, then wrangler dev: site + Worker at http://127.0.0.1:8787
```
For the Worker locally, copy `.dev.vars.example` to `.dev.vars` (git-ignored) and fill it (see "Secrets" below), then
apply the migration to the LOCAL database once: `npx wrangler d1 migrations apply haldane-auto-care-leads --local`.

QA screenshots (Worker running): `npm run qa:capture` writes 390x844 (mobile emulation), 768 and 1440 captures of `/`
and `/scaffold-check/` plus `viewport-metrics-<date>.json` to the brief folder's `qa/` (never this repo). It uses
Chrome DevTools Protocol device-metrics emulation, not a window size, and exits 1 on horizontal overflow.

Hero and stats QA (Worker running): `npm run qa:hero` writes hero + stats captures at 390 / 768 / 1440, JS-off
captures, a keyboard walk, CLS and contrast measured on rendered pixels to `qa/hero-report.md` (and `.json`).

Prompt 04 QA (Worker running): `npm run qa:sections-b` checks FAQ, Hours and service area, CTA band, footer and the live
status line at 390 / 768 / 1440 (heights against Figma, side-by-side images, rendered-pixel contrast, keyboard walk,
fixed-clock status checks with CLS, JS-off captures) and writes `qa/sections-b-report.md`. `npm run test:hours` runs
the `getStatus` unit tests (Node only, no framework; also writes `qa/hours-tests.txt`). `npm run qa:all` runs all of these.

Motion (Prompt 05): the HTML and base CSS are always the final, fully drawn page. An inline script in `BaseLayout.astro`
adds `motion` to `<html>` only when JS runs, `prefers-reduced-motion` is not set and the browser supports clip-path,
IntersectionObserver and `document.getAnimations`; that class switches on the hero draw-in (CSS keyframes in
`Hero.astro`, fill-mode `backwards`), the stat count-up (inline script in `Stats.astro`) and the rail fill (inline
script + CSS in `Process.astro`). After 3 s a `motion-done` class cancels any hero animation still pending. The service
cell corner mark (`Services.astro`, approved by the user 2026-11-30) is a CSS hover/focus-within state. `npm run qa:motion` captures the draw-in at
0.0 / 0.4 / 0.9 / 1.4 / 2.0 s (animations paused and seeked), diffs the final frame against a pre-motion baseline
(`node scripts/qa-motion.mjs --baseline`, taken on the Prompt 04 build), measures layout shift and count-up widths,
checks reduced motion and JS off, the rail and the corner mark, and the work-order radios' accessible names. The other
QA scripts check the final state with reduced motion emulated. Hero frames are captured with a tall viewport, not
`captureBeyondViewport` (headless Chrome dropped the finished-animation hero text in that mode).

Live status line and time zone: the top bar's HTML always says `HOURS · MON-FRI 7:30 AM - 5:30 PM` (correct at any
hour, and what JS-off visitors see). A small script runs `getStatus(new Date())` from `src/lib/hours.js` on load and
every 60 seconds. ASSUMPTION: the shop keeps America/Chicago wall-clock time (`timeZone` in `site.config.js`); the
visitor's own time zone and the server do not matter, and daylight saving is handled by `Intl`. 7:30 AM sharp counts
as open, 5:30 PM sharp as closed. No third-party calls. If the hours change, edit `hours` in `site.config.js` only:
the status line, the Hours section and the footer all read it (the Hours section fails the build if the hours stop
being one Monday-to-Friday block, so the table is never silently wrong).

Restart note: if `wrangler dev` starts answering 404 after a rebuild, stop every `wrangler dev` / `workerd` process
for this folder and start one again (on Windows a stopped terminal can leave them running and holding port 8787).

## Appointment API (Prompt 06)
Server side only; the form is wired in Prompt 07. A request, not live scheduling: the shop confirms by phone or text.
Field rules and messages live in ONE module, `src/lib/appointment-rules.js` (with calendar helpers in
`src/lib/schedule.js`), used by the Worker now and by the form later, so the browser and server never disagree. Messages
are the Figma copy (Modules 5:55, 5:119, 5:230, 5:328, 6:205); states Figma does not draw are marked "(not in Figma)"
in that file. Every API response has `Content-Type: application/json`, `Cache-Control: no-store`,
`X-Robots-Tag: noindex, nofollow` and no CORS headers (same origin only).

### GET /api/availability?from=YYYY-MM-DD
The booking window is the 14 calendar days starting today in America/Chicago, open weekdays only (hours from
`site.config.js`). `from` (optional, default today) shifts the start; it is clamped to today and never goes past the
window. Each day has the six slots (7:30 AM, 9:00 AM, 10:30 AM, 1:00 PM, 2:30 PM, 4:00 PM). A slot is taken when the
demo pattern marks it (demo mode only; fixed and repeatable, at least one Full weekday in every window, see
`src/worker/lib/schedule-store.js`), a live (not expired) request holds it, or it has already started today.
```
200 { ok, mode, timeZone, today, from, to, slots: [{ value: "07:30", label: "7:30 AM" }, ...],
      days: [{ date: "2026-12-01", weekday: "TUE", label: "Tuesday, December 1", full: false,
               taken: ["09:00"], slots: [{ value, label, taken }] }] }
400 { ok: false, error: "invalid_from", message }
```

### POST /api/appointment (JSON, body at most 4 KB)
```
{ service, day, time, name, phone, email?, vehicle, note?, consent: true, turnstileToken, website: "" }
```
- `service`: one of the six concern ids in `site.config.js` (`oil-change`, `brakes`, `tires`, `check-engine`,
  `inspection`, `other`), which are the hero picker's chip values. `day`: `YYYY-MM-DD`, an open weekday in the window.
  `time`: `07:30` | `09:00` | `10:30` | `13:00` | `14:30` | `16:00`.
- `name` 1-80, `vehicle` 1-80, `email` optional (format, max 254), `note` optional (plain text, line breaks kept,
  max 500), `phone` 10 digits after removing spaces, dashes, dots and brackets (a leading 1 is dropped). `consent` must
  be the boolean `true`. Control characters are refused (tab and newline allowed in the note only). Values are stored
  as given after validation; anything showing them later must encode them.
- `website` is the honeypot: if filled, the answer looks like a success (201, same shape) and nothing is saved.
- Order (Prompt 09): visitor key, all-POST cap, same origin, JSON type, size cap, parse, honeypot, validation,
  counted rate limit, Turnstile, slot check, insert. Validation runs before the counted limit and before Turnstile, so
  a request with field errors neither uses one of the visitor's 5 attempts nor spends their Turnstile token.

| Status | `error` | When |
|---|---|---|
| 201 | (none) `{ ok: true, reference, summary, confirmByText, mode }` | saved; `reference` like `HAC-4F7K2M` (crypto random, no look-alike characters, unique) |
| 400 | `invalid` + `errors: { field: message }` + `message` | every failing field at once; `message` is the summary line ("2 things need fixing: phone number and consent.") |
| 400 | `bad_json` | body is not a JSON object |
| 403 | `spam_check_failed` | Turnstile token missing or rejected |
| 403 | `forbidden_origin` | a browser request from another origin |
| 409 | `slot_unavailable` + `availability` (that day, fresh) | slot taken (demo, held by a request, or already started); full days get the 5:119 wording |
| 413 | `too_large` | body over 4 KB |
| 415 | `unsupported_media_type` | not `application/json` |
| 429 | `rate_limited` + `Retry-After` | more than 5 counted requests in 10 minutes or 20 in a day from one visitor, or more than 60 POSTs of any kind in 10 minutes |
| 500 | `server_error` (message offers (507) 555-0177) | anything unexpected, missing secrets, siteverify down |
| 405 / 404 | `method_not_allowed` (with `Allow`) / `not_found` | other methods / paths |

Storage: D1 `haldane-auto-care-leads`, tables `appointments` and `rate_events` (`migrations/0001_appointments.sql`;
`0002_rate_event_kind.sql` adds `rate_events.kind`, so the user applies BOTH migrations with `--remote` before deploying).
The insert only succeeds if no live request holds the slot (one `INSERT ... SELECT ... WHERE NOT EXISTS`), so two
requests for the same slot cannot both win. Demo rows expire 24 hours after creation (live: 12 months). Every read
ignores expired rows; the hourly Cron Trigger (`17 * * * *`, `scheduled()` in `src/worker/index.js`) deletes them and
rate-limit rows older than 24 hours. It runs only once deployed; locally call
`curl "http://127.0.0.1:8787/cdn-cgi/local/scheduled?cron=17+*+*+*+*"`.

Rate limit: the Workers Rate Limiting binding only supports 10 or 60 second periods, so the count is kept in D1, keyed
by SHA-256 of (`IP_HASH_SALT`, shop date, IP): a daily salt, never the raw IP. Two tiers (Prompt 09,
`src/worker/lib/rate-limit.js`, limits in `site.config.js` `appointment.rateLimit`):
- Counted (`kind = 'counted'`): 5 per 10 minutes and 20 per day. Only requests that pass validation count, that is the
  ones that reach the Turnstile check or the save (and honeypot hits, which are answered like a save). Five requests
  with typos followed by a correct one succeed.
- Every POST (`kind = 'any'`): 60 per 10 minutes, checked first, whatever the request holds (invalid, malformed,
  cross-origin), so bots cannot hammer validation for free.
Refused requests are not recorded, so waiting out `Retry-After` always works. Both tiers answer the same 429 body. Logs: one JSON line per request with
status, an error code, the reference and timing only (`src/worker/lib/log.js`).

Owner notification (Prompt 07, `src/worker/lib/notify.js`): after the row is saved the Worker sends ONE plain-text
email through the Cloudflare Email Service binding `EMAIL` (`send_email` in `wrangler.jsonc`) to `NOTIFY_TO` (the
NorthStar test inbox), from `NOTIFY_FROM`. Never to an address typed into the form; no customer email in demo mode.
It runs in `ctx.waitUntil`, so the response never waits for it; `notify_status` becomes `sent`, `failed` (send threw;
the request still answers 201 and the row stays) or `skipped` (no `NOTIFY_TO`, `NOTIFY_FROM` or binding). The log line
is `{"evt":"notify","ref":"HAC-...","notify":"failed","code":"E_..."}` only. Subject:
`[DEMO] New appointment request HAC-XXXXXX: <service>, <day short>, <time>`. The owner and customer texts live in one
module, `src/lib/appointment-messages.js`, also used by the page's demo preview. Prompt 09 wording: the owner email
ends with `Call or email the customer to confirm.` (then the demo note); the customer text adds `This is not a confirmed
booking yet.` after the confirm sentence. Not "Reply to this email": the demo sender does not take replies. `wrangler dev` only simulates the
binding (it prints the message and writes the body to `.wrangler/tmp/email/`, git-ignored; `qa:form` deletes its
copies). Deployed, sending needs a sender domain onboarded to Email Service.
429 responses now say the wait: "Try again in about N minutes" (`rateLimitedIn`, from Retry-After); contract unchanged.

## FAQ search (Prompt 08)
The FAQ section (`src/components/sections/Faq.astro`) gets a search field when JavaScript runs (the field is
`display:none` until `<html>` has the `js` class, set in `<head>`, so JS-off visitors see exactly the Prompt 04 list and
no dead control). Answers come ONLY from `src/data/faq.json`; anything not found shows the no-match box (frame 6:279)
with "Call (507) 555-0177" and "Request an appointment" (`#book`). Queries are never sent, stored, logged or shown back.

How matching works (`src/lib/faq-search.js`, a pure function, also run from Node by `npm run test:faq`):
1. Lower case, accents removed, punctuation becomes spaces, split into words; stop words and one-letter words dropped;
   at most 12 words and 200 characters.
2. Light stemming (brakes/brake, changing/change, closed/close, hours/hour).
3. Each word scores 3 in an entry's `keywords`, 2 in its `question`, 1 in its `answer`; the last word also matches as a
   prefix (3+ letters, half weight) so results show while typing.
4. Entries matching every word win; otherwise entries matching at least two thirds of the words (rounded up); otherwise
   no match. Sorted by words matched, then score, then file order; at most 5 shown, the first one open.

Add an entry: append an object to `items` in `src/data/faq.json` with `id`, `question`, `answer` (verified facts only;
demo answers end with "(Demo answer.)"), `keywords` (the words visitors use, including synonyms) and `source`. Set
`featured: true` only to replace one of the four default questions (the build expects exactly four). Then run
`npm run test:faq` and add a query for it to `scripts/test-faq-search.mjs`.

## Appointment form (Prompt 07)
`src/components/sections/WorkOrderCard.astro` (markup for every state, hidden until used) + `src/scripts/work-order.js`
(behaviour, no framework). Picker -> details -> success + demo preview, using the shared rules and messages. On load it
fetches `/api/availability` (loading state, Full days, struck-through taken times). The Turnstile widget script loads
only when the details step first opens (site key `turnstile.siteKey` in `site.config.js`: the real widget key; on
localhost / 127.0.0.1 the form uses Cloudflare's public TEST key `turnstile.testSiteKey` instead, for the QA scripts). Typed values stay in the page: nothing in the URL,
cookies, storage or console. The privacy note links to `/privacy/` (demo draft, `src/pages/privacy.astro`).

### Secrets (the user sets them; never in the repo or in chat)
- `TURNSTILE_SECRET_KEY`: the Turnstile widget's secret (`npx wrangler secret put TURNSTILE_SECRET_KEY`).
- `IP_HASH_SALT`: a long random string for the rate limiter (`npx wrangler secret put IP_HASH_SALT`). Without it POST
  answers 500 (fails closed rather than counting raw IPs).
- `NOTIFY_TO` (the NorthStar test inbox) and `NOTIFY_FROM` (a sender on a domain onboarded to Email Service):
  `npx wrangler secret put NOTIFY_TO` / `NOTIFY_FROM`. Without them requests still save; `notify_status` is `skipped`.
Locally put the same names in `.dev.vars`. For local tests Cloudflare publishes test secrets that accept only the dummy
token `XXXX.DUMMY.TOKEN.XXXX` (`scripts/lib/turnstile-test.mjs`).

### Tests
`npm run qa:api` (after `npm run build`; it does not need the 8787 server): fixed-clock checks in Node (window, past
slots, demo pattern, both rate limits, cleanup), then its own `wrangler dev --local` on port 8790 with a throwaway state
folder and env file outside the repo, the local migration, every request case, expiry and cleanup, and a log check.
Writes `qa/api-report.md`, `qa/api-report.json` and `qa/api-wrangler-log.txt`. Part of `npm run qa:all`.

`npm run qa:form` (after `npm run build`): owner notification in Node with a mocked binding (sent / failed / skipped),
then its own `wrangler dev --local` on port 8792 (throwaway state and env outside the repo, simulated email) and a
Chrome walk at 390 and 1440 through every form state with side-by-side Figma images, layout shift, a real collision
(409), a real rate limit (429), a forced 500, Turnstile blocked, double click, back/forward, keyboard walk, accessible
names, rendered-pixel contrast, JS off, Turnstile lazy loading and a personal-data search. Writes `qa/form-report.md`.
`npm run qa:polish` (Prompt 09, after `npm run build`): its own `wrangler dev --local` on port 8796, then the 404 page
(status 404 for unknown paths, JSON 404 for `/api/*`), favicon files and head tags, the responsive audit (390, 768,
1024, 1440, 1920 and landscape 844 x 390: overflow, clipped or overlapping text, line lengths, card, status line,
footer and service-area drawing) and the keyboard focus and hover audit at 1440 and 390 (ring contrast against the
painted surface, nothing under the call bar, order). Writes `qa/polish-report.md`, `responsive-*.png`, `notfound-*.png`.
`npm run test:faq` runs the 20-question matcher test in Node (`qa/faq-search-tests.txt`). `npm run qa:faq` (after
`npm run build`) serves `dist/` itself and checks the FAQ search in Chrome at 390 and 1440 (`qa/faq-report.md`).
The page-based QA scripts accept `BASE_URL` (default `http://127.0.0.1:8787`).

Nothing was deployed and no remote Cloudflare resources were created. Before deploying, the user creates the D1
database, pastes its id into `wrangler.jsonc`, runs the migration with `--remote` and sets both secrets.

## SEO, headers and Content Security Policy (Prompt 10)
- **Metadata** (`src/layouts/BaseLayout.astro`): unique title and description per page, `lang="en"`, viewport,
  theme-color, favicon links, `robots noindex, nofollow`, Open Graph and Twitter text tags (no image, no canonical, no
  sitemap). `public/robots.txt` allows all (a Disallow would hide the `noindex` from crawlers).
- **Structured data** (`src/lib/structured-data.js`, rendered on Home only): one JSON-LD `AutoRepair` block built from
  `site.config.js` (hours, phone). Demo facts only; a live client site replaces it with confirmed facts.
- **Headers** (`public/_headers` for static responses; `src/worker/lib/respond.js` for `/api/*`, which `_headers` does
  not reach): X-Robots-Tag, nosniff, Referrer-Policy, Permissions-Policy (camera, microphone, geolocation, payment),
  X-Frame-Options DENY. Cache: HTML `public, max-age=0, must-revalidate`; `/_astro/*` a year, immutable; fonts and icons
  a week (unhashed names); API `no-store`. Matching `_headers` rules combine and join repeated values, so narrower rules
  detach `Cache-Control` first (`! Cache-Control`).
- **CSP**: `npm run build` = `astro build` + `scripts/csp.mjs`, which hashes every inline script, `<style>` and
  `style=""` attribute in `dist/` and writes the policy into `dist/_headers` (no `'unsafe-inline'` for the site;
  Turnstile allowed in script-src and frame-src; `frame-ancestors 'none'`). `CSP_MODE=report-only npm run build` emits
  `Content-Security-Policy-Report-Only` for local testing. The developer page `/scaffold-check/` has its own rule with
  inline styles allowed. Any new inline script is picked up automatically at the next build; inline event handlers fail
  the build. QA browsers bypass CSP (`scripts/lib/cdp.mjs`) because they inject helper styles, except `qa:seo`.
- **QA**: `npm run qa:seo` (own Worker on port 8798): headers on `/`, `/privacy/`, a hashed asset, the 404 and the API;
  metadata table; structure audit (one H1, heading order, landmarks, skip link, alt text, accessible names, link text,
  aria); JSON-LD checks; every flow under the enforced CSP with the console watched (`QA_EXPECT_CSP=report-only` for a
  report-only build). Part of `qa:all`. `node scripts/capture-evidence.mjs` writes the Gate 2 captures (server on 8787).
- Lighthouse: `npx lighthouse@13.6.0 http://127.0.0.1:8787/` (mobile) and `--preset=desktop`; reports in the brief
  folder's `qa/`. Deploy steps for the user: `DEPLOY-NOTES.md`.

## 404 and favicon (Prompt 09)
Unknown paths get `src/pages/404.astro` (header, footer, heading, one sentence, Home and phone links, `noindex`) with
status 404, served by Workers static assets: `assets.not_found_handling: "404-page"` in `wrangler.jsonc` (docs checked
2026-11-30: the nearest `404.html` is served with a 404 status). `/api/*` runs the Worker first, which keeps answering
JSON `{"ok":false,"error":"not_found"}`. Favicon: `public/favicon.svg` (our own linework: orange square, navy crosshair
and hub ring from the hero drawing) and `public/apple-touch-icon.png` (180 x 180, rendered from the SVG with
`npm run make:touch-icon`); `theme-color` is the navy `#12294A`.

## Structure
```
site.config.js            mode "demo", module flags, hours + timeZone (named exports), concerns, time slots,
                          Turnstile site key (test key by default)
wrangler.jsonc            assets (dist, Worker first for /api/* only), D1 (placeholder id), hourly cron, no R2, send_email EMAIL
public/_headers           noindex + security headers for static responses
public/favicon.svg, apple-touch-icon.png  favicon (our own drawing)
public/fonts/             Manrope 400/600/700/800, IBM Plex Mono 400/500 (WOFF2, OFL)
migrations/               0001_appointments.sql (appointments, rate_events), 0002_rate_event_kind.sql (Prompt 09)
scripts/                  capture-qa.mjs, qa-hero.mjs, qa-sections.mjs, qa-sections-b.mjs, qa-motion.mjs,
                          qa-api.mjs, qa-form.mjs, qa-faq.mjs, qa-polish.mjs, make-touch-icon.mjs, test-faq-search.mjs, qa-all.mjs, test-hours.mjs, check-brief-sync.mjs, lib/cdp.mjs, lib/pixels.mjs,
                          lib/d1-shim.mjs, lib/turnstile-test.mjs (public Turnstile TEST values)
src/assets/               car-schematic.svg (inlined), about-shop-bay.jpg (not placed yet)
src/data/                 site.js (facts, nav, six services), home.js (hero, work order, stats copy), faq.json
src/lib/                  contrast.js (WCAG pairs), hours.js (getStatus: live open/closed line), days.js (picker days),
                          schedule.js (booking window, shop clock), appointment-rules.js (fields + messages, shared),
                          appointment-messages.js (owner email + customer acknowledgment texts, shared),
                          faq-search.js (FAQ matcher, pure)
src/scripts/              work-order.js (the appointment form in the browser), faq.js (FAQ search in the browser)
src/styles/               tokens.css (Figma variables), global.css (fonts, base, helpers)
src/layouts/BaseLayout    noindex meta, fonts, skip link, header, footer, call bar
src/components/           Button, Chip, DayCell, Field, Textarea, Checkbox, Alert, SectionHeading, DemoBanner,
                          StatusLine, CarSchematic, Logo, Header, Footer, StickyCallBar
src/components/sections/  Hero, WorkOrderCard, Stats, Services, Process, About, Reviews, Faq, Hours, CtaBand
                          (all built; the appointment form works since Prompt 07, FAQ search since Prompt 08)
src/pages/                index (every Home section, in the approved frames' order), privacy (demo draft),
                          scaffold-check, 404
src/worker/               index.js (router + scheduled cleanup), routes/appointment.js, routes/availability.js,
                          lib/respond.js, schedule-store.js (availability, D1, reference), rate-limit.js,
                          turnstile.js, notify.js (owner notification), log.js, mode.js
```

## Rules
- No deploy commands from Claude Code. The user deploys, creates D1 and sets secrets (`PLACEHOLDERS.md`).
- No secrets in files. No analytics or trackers. No third-party runtime requests.
- `noindex` on every page (meta) and every response (`_headers` for static, `respond.js` for the Worker).
- Orange is a fill with ink text, or text on navy only. Steel is text on navy only.
