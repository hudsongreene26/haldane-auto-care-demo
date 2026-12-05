// Site configuration: demo mode, module flags, hours and appointment slots.
// One source for the hours: the status line, the Hours section and the footer all read from here.
// Shared by the Astro pages (build time) and the Worker (src/worker/), so keep it plain JS with no imports.

/** Time zone for the open/closed status (southern Minnesota). The live status line assumes the shop runs on
 *  America/Chicago wall-clock time; Intl handles daylight saving. */
export const timeZone = "America/Chicago";

/** Hours (demo). day: 0 = Sunday ... 6 = Saturday. open/close are 24h "HH:MM"; null = closed.
 *  Named export so src/lib/hours.js (also bundled for the browser) imports only this, not the whole config. */
export const hours = [
  { day: 0, label: "Sunday", open: null, close: null },
  { day: 1, label: "Monday", open: "07:30", close: "17:30" },
  { day: 2, label: "Tuesday", open: "07:30", close: "17:30" },
  { day: 3, label: "Wednesday", open: "07:30", close: "17:30" },
  { day: 4, label: "Thursday", open: "07:30", close: "17:30" },
  { day: 5, label: "Friday", open: "07:30", close: "17:30" },
  { day: 6, label: "Saturday", open: null, close: null },
];

/** Shop phone (demo 555 number). Named export so the shared appointment rules (also bundled for the browser) can use it
 *  without carrying the rest of the config. */
export const shopPhone = { display: "(507) 555-0177", href: "tel:+15075550177" };

/** Appointment request settings. Named export for the same reason: src/lib/appointment-rules.js and src/lib/schedule.js
 *  import only this (plus hours and timeZone), never the notifications block. */
export const appointment = {
  /** Concern chips in step 1 (Home hero work-order card 2:69). These ids are the API's `service` values. */
  concerns: [
    { id: "oil-change", label: "Oil change" },
    { id: "brakes", label: "Brakes" },
    { id: "tires", label: "Tires" },
    { id: "check-engine", label: "Check-engine light" },
    { id: "inspection", label: "Inspection" },
    { id: "other", label: "Something else" },
  ],
  /** Time slots in step 3 (24h value, display label). */
  slots: [
    { value: "07:30", label: "7:30 AM" },
    { value: "09:00", label: "9:00 AM" },
    { value: "10:30", label: "10:30 AM" },
    { value: "13:00", label: "1:00 PM" },
    { value: "14:30", label: "2:30 PM" },
    { value: "16:00", label: "4:00 PM" },
  ],
  /** Booking window: this many calendar days starting today (America/Chicago), open weekdays only. */
  windowDays: 14,
  /** How many open weekdays the hero picker shows (after today); always inside the window. */
  pickerDays: 5,
  weekdaysOnly: true,
  /** Field limits (characters, after trimming). Shared by the Worker and the form (src/lib/appointment-rules.js). */
  fieldMax: { name: 80, phone: 32, email: 254, vehicle: 80, note: 500 },
  noteMax: 500,
  /** Demo rows are deleted after this many hours; the privacy note says requests are kept 12 months on a live site. */
  demoExpiryHours: 24,
  liveRetentionMonths: 12,
  /** POST /api/appointment body cap in bytes. */
  maxBodyBytes: 4096,
  /** Per-visitor limits (salted daily IP hash in D1; raw IPs are never stored). perTenMinutes / perDay count only
   *  requests that pass validation (they reach the Turnstile check or the save); allPostsPerTenMinutes counts every
   *  POST, so invalid requests are not free (Prompt 09). */
  rateLimit: { perTenMinutes: 5, perDay: 20, allPostsPerTenMinutes: 60 },
};

/** Cloudflare Turnstile WIDGET site keys (public, not secrets; the secret is the Worker secret TURNSTILE_SECRET_KEY).
 *  siteKey: the real widget "Haldane Auto Care demo", created by the user 2026-11-30 for the hostname
 *  haldane-auto-care.hudsongreene28.workers.dev. A new hostname needs adding to the widget in the Turnstile dashboard.
 *  testSiteKey: Cloudflare's published TEST key that always passes (docs checked 2026-11-29:
 *  https://developers.cloudflare.com/turnstile/troubleshooting/testing/). The form uses it only on local hosts
 *  (localhost, 127.0.0.1), where the QA scripts run with the matching test secret. Named export so the form bundle
 *  carries only this. */
export const turnstile = {
  siteKey: "0x4AAAAAAGah_f854-MGRSGi",
  testSiteKey: "1x00000000000000000000AA",
  localHosts: ["localhost", "127.0.0.1", "[::1]"],
  scriptUrl: "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
};

export const siteConfig = {
  /** "demo": banner shown, nothing sent to a real business, rows auto-expire. "live" is not built yet. */
  mode: "demo",

  modules: {
    /** Appointment request (picker in the hero card plus a details step). Requests a time; the shop confirms. */
    appointment: true,
    /** Searchable FAQ over src/data/faq.json. No AI chat in this build. */
    faq: true,
  },

  notifications: {
    /** The owner notification goes to the Worker variable NOTIFY_TO (the NorthStar test inbox), sent from NOTIFY_FROM.
     *  The user sets both (`npx wrangler secret put NOTIFY_TO`, same for NOTIFY_FROM); never in this repo. Without
     *  them the request still saves and notify_status is "skipped". Demo mode never emails a real business or the
     *  customer. Messages: src/lib/appointment-messages.js. */
    ownerTo: "Worker variable NOTIFY_TO",
  },

  /** Time zone and hours: the named exports below (declared above, so the live status script bundles only them). */
  timeZone,
  hours,

  /** Short forms used by the Hours table and the footer title block (frames 21:114 and 3:147). */
  hoursSummary: {
    weekdays: "Monday to Friday",
    weekdayTimes: "7:30 AM to 5:30 PM",
    footer: "Mon-Fri 7:30 AM - 5:30 PM",
  },

  /** The six service categories (frames: Services 3:39 desktop, 4:155 phone). Ids match src/data/site.js. */
  serviceCategories: ["oil-fluids", "brakes", "tires-alignment", "diagnostics", "inspections", "battery-electrical"],

  /** Appointment request settings: the named export above. */
  appointment,

  limits: {
    /** Kept for older readers; the source of truth is appointment.rateLimit and appointment.fieldMax. */
    rateLimit: appointment.rateLimit,
    text: appointment.fieldMax,
  },
};
