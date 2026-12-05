# Deploy notes: Haldane Auto Care (P2, fictional demo)

For the user. Claude Code has not deployed anything and has not created any remote resource. Run these yourself, in
order, from the repo folder `C:\dev\northstar\p2-haldane-auto-care\site` in PowerShell. Never paste a token, secret or
password into a chat; `wrangler secret put` asks for each value in the terminal.

Docs checked 2026-11-30: D1 commands (developers.cloudflare.com/d1/wrangler-commands/), static assets and `_headers`
(developers.cloudflare.com/workers/static-assets/headers/), Turnstile CSP
(developers.cloudflare.com/turnstile/reference/content-security-policy/), Email Service
(developers.cloudflare.com/email-service/).

## 0. Sign in
```powershell
npx wrangler login
```

## 1. Create the D1 database and paste its id
```powershell
npx wrangler d1 create haldane-auto-care-leads
```
Copy the `database_id` it prints into `wrangler.jsonc` (`d1_databases[0].database_id`, now the placeholder
`00000000-0000-0000-0000-000000000000`).

## 2. Run the migrations on the remote database
```powershell
npx wrangler d1 migrations apply haldane-auto-care-leads --remote
```
It asks you to confirm and applies `0001_appointments.sql` and `0002_rate_event_kind.sql`. A failed migration rolls
back.

## 3. Turnstile (spam check)
In the Cloudflare dashboard, Turnstile, add a widget for the hostname you will deploy to (for example
`haldane-auto-care.<your-subdomain>.workers.dev`). Then:
- paste the **site key** (public) into `site.config.js`: `turnstile.siteKey` (now Cloudflare's test key
  `1x00000000000000000000AA`, which a real secret rejects);
- keep the **secret key** for step 4.

## 4. Secrets
```powershell
npx wrangler secret put TURNSTILE_SECRET_KEY
```
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
```powershell
npx wrangler secret put IP_HASH_SALT
```
Paste the random string from the middle command as `IP_HASH_SALT`. Without it, `POST /api/appointment` answers 500
on purpose (it never falls back to raw IPs).

## 5. Owner notification variables (Email Service)
```powershell
npx wrangler secret put NOTIFY_TO
```
```powershell
npx wrangler secret put NOTIFY_FROM
```
- `NOTIFY_TO`: the NorthStar test inbox (demo mode never emails a real business or the customer).
- `NOTIFY_FROM`: a sender address on a domain onboarded to Cloudflare Email Service. Otherwise every send fails with
  `E_SENDER_DOMAIN_NOT_AVAILABLE`; the request still saves and `notify_status` is `failed`.
- Current requirements (docs, 2026-11-30): Email **Sending is in beta**. It is available on Workers Free and Paid;
  on **Free** it only sends to **verified destination addresses**, so verify the test inbox (or use Workers Paid to send
  to any recipient). Onboarding the sender domain is done in the dashboard (Email Service); I did not read the
  onboarding page itself: https://developers.cloudflare.com/email-service/get-started/send-emails/
- They are stored as secrets (not plain `vars`) so no address ends up in the repo; the Worker reads them the same way.

## 6. Project name
`wrangler.jsonc` has `"name": "haldane-auto-care"`, which gives `haldane-auto-care.<your-subdomain>.workers.dev`.
Change it before the first deploy if you want another name (the Turnstile hostname in step 3 must match).

## 7. Build and deploy
```powershell
npm run build
```
```powershell
npx wrangler deploy
```
Always build first: `npm run build` runs `astro build` and then `scripts/csp.mjs`, which writes the enforced
Content-Security-Policy (hashes of the inline scripts and styles) into `dist/_headers`. Do not set `CSP_MODE` for a
deploy (that switches to report-only). The hourly cleanup cron (`17 * * * *`) is deployed with the Worker.

## 8. Check after deploying
Replace `<url>` with the deployed address.

Headers (expect `X-Robots-Tag: noindex, nofollow`, `Content-Security-Policy`, `X-Frame-Options: DENY`,
`Permissions-Policy`, `Referrer-Policy`, `X-Content-Type-Options`, and the Cache-Control values below):
```powershell
curl.exe -sI https://<url>/
```
```powershell
curl.exe -sI https://<url>/privacy/
```
```powershell
curl.exe -sI https://<url>/no-such-page
```
```powershell
curl.exe -sI https://<url>/api/availability
```
- `/` and `/privacy/`: 200, `Cache-Control: public, max-age=0, must-revalidate`.
- `/no-such-page`: 404 with the 404 page and the same headers.
- `/api/availability`: 200 JSON, `Cache-Control: no-store`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`.
- Any `/_astro/...` file (take one from the page source): `Cache-Control: public, max-age=31536000, immutable`.

One real submission, with the real Turnstile widget, in a normal browser (DevTools console open: expect no CSP
errors). Then check the row and the email status:
```powershell
npx wrangler d1 execute haldane-auto-care-leads --remote --command "SELECT reference, service, day, time, notify_status, created_at, expires_at FROM appointments ORDER BY id DESC LIMIT 1"
```
`notify_status` should be `sent` and the email should arrive in the test inbox. The row disappears after 24 hours
(cron cleanup).

Lighthouse on the live URL (mobile and desktop; SEO loses the `is-crawlable` audit because of `noindex`, which is
expected):
```powershell
npx lighthouse https://<url>/ --output=html --output-path=./lighthouse-live-mobile.html
```
```powershell
npx lighthouse https://<url>/ --preset=desktop --output=html --output-path=./lighthouse-live-desktop.html
```
Finally, one phone screenshot (a real phone, Safari if possible) and one desktop screenshot of the live Home page for
the evidence pack, plus a quick pass in Firefox and Safari (not checked locally).

## Done 2026-11-30 (first deploy)
Live at https://haldane-auto-care.hudsongreene28.workers.dev. D1 created and migrated, `IP_HASH_SALT` and
`TURNSTILE_SECRET_KEY` set, real Turnstile site key in `site.config.js`, email not set up yet (`notify_status`
`skipped`). First saved request: `HAC-PWW36G` (demo row, deleted after 24 hours).

## If a submission fails
Watch the live log while you submit: `npx wrangler tail haldane-auto-care`. Each request logs one line; a Turnstile
failure includes Cloudflare's code as `cf`:
- `invalid-input-secret` (answered 500): the stored secret is wrong. Re-run `npx wrangler secret put TURNSTILE_SECRET_KEY`
  with the widget's **Secret Key** (not the Site Key).
- `invalid-input-response` (answered 403): the token does not belong to this widget. Usually a page left open from
  before a deploy that changed the site key: reload and try again.
- `timeout-or-duplicate` (403): the token expired (5 minutes) or was used twice: reload and try again.
- `rate_limited` (429): 5 counted requests per 10 minutes, 20 per day, per connection. Wait for the time shown.
