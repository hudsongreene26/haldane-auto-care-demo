# Haldane Auto Care — portfolio demo site

> **Haldane Auto Care is a fictional business.** This is a portfolio demo by NorthStar Digital Solutions. The phone
> numbers are 555 placeholders, the reviews are labeled samples, the one photo is an AI-generated stand-in
> captioned as such, and the service icons are AI-generated too. The live site runs in demo mode: appointment requests are deleted
> automatically after 24 hours, and no email is sent.

**Live demo:** https://haldane-auto-care.hudsongreene28.workers.dev

A one-page site for an independent auto repair shop, built around booking an appointment request.

## What it shows

- **Blueprint hero:** a schematic car drawing that draws itself in on load, with a "work order" picker where you
  choose the service you need. The final, fully drawn page is the HTML, so it works with JavaScript off or with
  reduced motion.
- **Appointment requests:**
  - `GET /api/availability` serves a 14-day window of weekday time slots in the shop's time zone (America/Chicago).
  - `POST /api/appointment` validates the request and saves it to D1.
  - The browser and the Worker share one rules module, so their validation never disagrees.
  - It's a request, not live booking: the shop confirms by phone.
- **Spam and abuse protection:**
  - Cloudflare Turnstile, a honeypot field and a same-origin check.
  - A rate limit of 5 requests per 10 minutes and 20 per day per visitor, counted by salted IP hash (raw IPs are never
    stored).
  - Validation runs before the rate limit, so a typo doesn't use up one of the visitor's attempts.
- **Live open/closed status line:** computed in the shop's time zone and updated every minute. Hours come from one
  config value shared by the status line, the hours table and the footer.
- **Searchable FAQ, services, process, stats, about and sample reviews sections.**
- **SEO and hardening:** structured data, a Content Security Policy, security headers, a custom 404 page, and
  `noindex` on every page (it's a demo).

## Tech stack

- [Astro](https://astro.build) (static output, no UI framework) and plain CSS with design tokens exported from Figma
- Cloudflare Workers with static assets, D1 (SQLite), Cron Triggers (hourly cleanup) and Turnstile
- Self-hosted fonts (Manrope, IBM Plex Mono; SIL OFL). No analytics, trackers or third-party fonts. Only two runtime
  dependencies: `astro` and `wrangler`.
- Automated QA in Node scripts with headless Chrome (DevTools Protocol): screenshots at 390, 768 and 1440 px, motion
  frames, CLS, contrast measured on rendered pixels, keyboard walks, API and form tests, SEO checks, and unit tests for
  the hours logic.

## How it was built

The site was designed in Figma first. Each frame was approved before any code was written. The code was built with
AI-assisted development using Claude Code, working from a written project brief (kept private) and a
series of scoped prompts, with QA scripts checking each step. I directed the design, reviewed and approved each stage,
and deployed the site (see [`DEPLOY-NOTES.md`](DEPLOY-NOTES.md)).

The design decisions, including color roles and contrast rules, type, motion, and the quality-gate scores each design
passed, are written up in [`docs/DESIGN.md`](docs/DESIGN.md).

## About this repository

This is a **public copy** of a private working repository, published so the code can be reviewed. To keep it safe to
share:

- It contains only committed source code. Its history starts fresh, so earlier commits are not included.
- Secrets were never committed. They are set as Cloudflare Worker secrets. [`.dev.vars.example`](.dev.vars.example)
  lists their names with empty values.
- The Turnstile site key in `site.config.js` is a public value by design. The secret key that pairs with it is not in
  this repository.
- The Cloudflare D1 database id is replaced with a placeholder, and local machine paths are replaced with `../brief/`.
- The working project brief, project prompts, Figma exports and QA screenshots live in a private folder and are
  not included. The design decisions from the brief are in [`docs/DESIGN.md`](docs/DESIGN.md).

## Run it locally

Requires Node 22+.

```
npm install
npm run dev                 # pages only: http://localhost:4321
```

To run the site and the Worker together (local D1 simulation, nothing remote):

```
copy .dev.vars.example .dev.vars        # then fill in values (local runs use Cloudflare's test keys)
npx wrangler d1 migrations apply haldane-auto-care-leads --local
npm run worker:dev          # http://127.0.0.1:8787
```

The full developer notes (API contract, every QA script, the motion and time-zone details) are in
[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).

## License

No license is granted. The code is shared for viewing as part of a portfolio. The photo and service icons are
AI-generated, the drawings are original, and the fonts are under the SIL Open Font License (see `public/fonts/`).
