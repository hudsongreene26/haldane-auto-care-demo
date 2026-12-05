// Open/closed status for the top bar, from the hours in site.config.js, evaluated in the shop's time zone
// (America/Chicago; Intl handles daylight saving). Pure: same input, same output, no side effects. Runs at build
// time, in the browser (StatusLine's script) and in `npm run test:hours`.
// Imports only the `hours` and `timeZone` named exports, so the browser bundle never carries the rest of the config.
import { hours as HOURS, timeZone as TIME_ZONE } from "../../site.config.js";

const DAY_SHORT = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

/** "17:30" -> "5:30 PM" */
export const fmt12 = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};

const toMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };

/** Wall-clock weekday (0 = Sunday) and minutes since midnight for `date` in `timeZone`. */
export function zonedParts(date, timeZone = TIME_ZONE) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return { day: DAY_SHORT.indexOf(get("weekday").toUpperCase()), minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** Server-rendered line (also the JS-off line): the weekly hours, never wrong at any time of day. */
export const STATIC_STATUS = "HOURS · MON-FRI 7:30 AM - 5:30 PM";

/**
 * @param {Date} now
 * @param {{ hours?: typeof HOURS, timeZone?: string }} [cfg] defaults to site.config.js (tests may pass others)
 * @returns {{ state: "open" | "closed", text: string }}
 *   open                         "OPEN NOW · CLOSES 5:30 PM TODAY"
 *   before opening, open day     "CLOSED · OPENS 7:30 AM TODAY"
 *   after closing, next day open "CLOSED · OPENS 7:30 AM TOMORROW"   (Mon to Thu)
 *   otherwise                    "CLOSED · OPENS MON 7:30 AM"        (after Friday's close, Saturday, Sunday)
 * Opening time counts as open (7:30 sharp); closing time counts as closed (5:30 PM sharp).
 */
export function getStatus(now, { hours = HOURS, timeZone = TIME_ZONE } = {}) {
  const { day, minutes } = zonedParts(now, timeZone);
  const today = hours.find((h) => h.day === day);
  if (today?.open && minutes >= toMin(today.open) && minutes < toMin(today.close)) {
    return { state: "open", text: `OPEN NOW · CLOSES ${fmt12(today.close)} TODAY` };
  }
  for (let i = 0; i < 8; i++) {
    const h = hours.find((x) => x.day === (day + i) % 7);
    if (!h?.open || (i === 0 && minutes >= toMin(h.open))) continue;
    const at = fmt12(h.open);
    if (i === 0) return { state: "closed", text: `CLOSED · OPENS ${at} TODAY` };
    // "TOMORROW" only after a working day (Mon to Thu); from a closed day or over the weekend, name the day.
    if (i === 1 && today?.open) return { state: "closed", text: `CLOSED · OPENS ${at} TOMORROW` };
    return { state: "closed", text: `CLOSED · OPENS ${DAY_SHORT[h.day]} ${at}` };
  }
  return { state: "closed", text: "CLOSED" };
}
