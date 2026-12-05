// Picker days: the next N open weekdays AFTER today, in the shop's time zone.
// One function for both the build (placeholder HTML) and the browser (the inline script in WorkOrderCard runs
// fillDays.toString(), so the dates are never stale). Keep it self-contained: no imports, no outer variables.

/**
 * @param {{ openDays: number[], timeZone: string, count: number }} opts openDays: 0 = Sunday ... 6 = Saturday
 * @param {Date} [now]
 * @returns {{ iso: string, weekday: string, date: string, label: string, month: string }[]}
 */
export function nextOpenDays(opts, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: opts.timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  // Midnight UTC of "today" in the shop's zone; we only do calendar arithmetic on it.
  const day = new Date(Date.UTC(get("year"), get("month") - 1, get("day")));
  const fmt = (o) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o });
  const out = [];
  for (let i = 0; out.length < opts.count && i < 60; i++) {
    day.setUTCDate(day.getUTCDate() + 1);
    if (!opts.openDays.includes(day.getUTCDay())) continue;
    out.push({
      iso: day.toISOString().slice(0, 10),
      weekday: fmt({ weekday: "short" }).format(day).toUpperCase(),
      date: String(day.getUTCDate()),
      label: fmt({ weekday: "long", month: "long", day: "numeric" }).format(day),
      month: fmt({ month: "long" }).format(day),
    });
  }
  return out;
}

/** "November / December" or "December" (2:108). */
export const monthLabel = (days) => [...new Set(days.map((d) => d.month))].join(" / ");

/**
 * Browser: fill the day cells inside `root` ([data-wo-days]) and the month label ([data-wo-month]).
 * Serialized with toString() into an inline script, so it repeats the two helpers above.
 */
export function fillDays(opts) {
  var root = document.querySelector("[data-wo-days]");
  if (!root) return;
  var parts = new Intl.DateTimeFormat("en-US", {
    timeZone: opts.timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  var get = function (t) { return Number(parts.find(function (p) { return p.type === t; }).value); };
  var day = new Date(Date.UTC(get("year"), get("month") - 1, get("day")));
  var fmt = function (o) { return new Intl.DateTimeFormat("en-US", Object.assign({ timeZone: "UTC" }, o)); };
  var cells = root.querySelectorAll("[data-day-cell]");
  var months = [];
  var n = 0;
  for (var i = 0; n < cells.length && i < 60; i++) {
    day.setUTCDate(day.getUTCDate() + 1);
    if (opts.openDays.indexOf(day.getUTCDay()) === -1) continue;
    var cell = cells[n++];
    cell.querySelector("input").value = day.toISOString().slice(0, 10);
    cell.querySelector("[data-day-weekday]").textContent = fmt({ weekday: "short" }).format(day).toUpperCase();
    cell.querySelector("[data-day-date]").textContent = String(day.getUTCDate());
    cell.querySelector("[data-day-label]").textContent = fmt({ weekday: "long", month: "long", day: "numeric" }).format(day);
    var m = fmt({ month: "long" }).format(day);
    if (months.indexOf(m) === -1) months.push(m);
  }
  var label = document.querySelector("[data-wo-month]");
  if (label) label.textContent = months.join(" / ");
}
