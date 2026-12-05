// Field rules and messages for the appointment request. ONE module for the Worker (POST /api/appointment) and the form
// in the browser (Prompt 07), so the two never disagree. Dependency free: imports only config named exports and the
// calendar helpers in ./schedule.js.
//
// Copy: where Figma has the words they are used verbatim (Modules page):
//   picker errors 5:55, slot unavailable 5:119, details errors 5:230, server error 5:328, success 6:205.
// Messages marked (not in Figma) are written in the same voice for states the frames do not draw.
import { appointment as APPT, shopPhone } from "../../site.config.js";
import { dayProblem, dayLabel, dayShort, weekdayLong, isIsoDate } from "./schedule.js";

const PHONE = shopPhone.display;
const MAX = APPT.fieldMax;

export const SERVICE_IDS = APPT.concerns.map((c) => c.id);
export const SLOT_VALUES = APPT.slots.map((s) => s.value);
export const serviceLabel = (id) => APPT.concerns.find((c) => c.id === id)?.label ?? "";
export const slotLabel = (value) => APPT.slots.find((s) => s.value === value)?.label ?? "";

/** Field order: the order errors are listed in and the form's focus order. */
export const FIELDS = ["service", "day", "time", "name", "phone", "email", "vehicle", "note", "consent"];
export const PICKER_FIELDS = ["service", "day", "time"];

/** How a field is named inside the error summary ("2 things need fixing: phone number and consent."). */
export const FIELD_NAMES = {
  service: "what the car needs", day: "day", time: "time", name: "name", phone: "phone number",
  email: "email", vehicle: "vehicle", note: "note", consent: "consent",
};

export const MESSAGES = {
  // Picker (5:55)
  pickerSummary: "Pick what the car needs, a day and a time to continue.",
  service: "Pick one.",
  day: "Pick a day.",
  time: "Pick a time.",
  takenHint: "Struck-through times are taken.",                                          // 5:119
  dayNotOffered: "Pick one of the open days shown.",                                     // (not in Figma) past, weekend, outside 14 days
  // Details (5:230)
  phone: "Enter a 10-digit phone number so we can confirm.",
  consent: "Please agree so we can contact you about this request.",
  name: "Enter your name.",                                                              // (not in Figma)
  nameLong: `Keep the name to ${MAX.name} characters or fewer.`,                         // (not in Figma)
  email: "Enter an email like name@example.com, or leave it empty.",                     // (not in Figma)
  vehicle: "Enter the year, make and model.",                                            // (not in Figma; field hint is "Year, make and model.")
  vehicleLong: `Keep the vehicle to ${MAX.vehicle} characters or fewer.`,                // (not in Figma)
  noteLong: `Keep the note to ${MAX.note} characters or fewer.`,                         // (not in Figma; counter reads "0 of 500")
  badChars: "Remove the unusual characters from this field.",                            // (not in Figma) control characters
  // Whole-request states
  serverError: `We could not send this just now. Your answers are saved here. Try again, or call ${PHONE} and we will take it by phone.`, // 5:328
  received: "Request received. A person will confirm by phone or text, usually within one business day.",                              // 6:205
  spamCheckFailed: `The spam check did not go through. Try it again, or call ${PHONE}.`,                                                  // (not in Figma)
  rateLimited: `Too many requests from this connection. Wait a few minutes and try again, or call ${PHONE}.`,                            // (not in Figma)
  spamCheckPending: "Wait for the spam check below to finish, then send again.",                                // (not in Figma)
  scheduleUnavailable: `We could not check the schedule just now. You can still send a request, or call ${PHONE}.`, // (not in Figma)
  slotTaken: (time, iso) => `${slotLabel(time)} on ${weekdayLong(iso)} was just taken. Pick another time, or call ${PHONE}.`,           // (not in Figma; 5:119 shows the full-day case)
};

/** 429 message with the wait from Retry-After (not in Figma): "Try again in about 7 minutes, or call ..." */
export function rateLimitedIn(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return MESSAGES.rateLimited;
  const minutes = Math.max(1, Math.ceil(s / 60));
  const wait = minutes >= 90 ? `about ${Math.round(minutes / 60)} hours` : `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
  return `Too many requests from this connection. Try again in ${wait}, or call ${PHONE}.`;
}

/**
 * Slot-unavailable line for a full day (5:119): "Thursday is fully booked. Try Wednesday or Friday, or call (507)
 * 555-0177 for a same-day spot." `neighbours` are the nearest open, not-full days before and after (ISO, may be null).
 */
export function fullDayMessage(iso, { before = null, after = null } = {}) {
  const alt = [before, after].filter(Boolean).map(weekdayLong);
  const tryText = alt.length ? `Try ${alt.join(" or ")}, or call` : "Call";
  return `${weekdayLong(iso)} is fully booked. ${tryText} ${PHONE} for a same-day spot.`;
}

/** "2 things need fixing: phone number and consent." / "1 thing needs fixing: name." (5:230 pattern) */
export function errorSummary(errors) {
  const keys = FIELDS.filter((f) => errors[f]);
  if (!keys.length) return "";
  if (keys.every((k) => PICKER_FIELDS.includes(k)) && keys.length === PICKER_FIELDS.length) return MESSAGES.pickerSummary;
  const names = keys.map((k) => FIELD_NAMES[k]);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${keys.length} ${keys.length === 1 ? "thing needs" : "things need"} fixing: ${list}.`;
}

// Control characters: C0 (except tab and newline, allowed in the note only), DEL, C1, and the Unicode line/paragraph
// separators and bidi overrides that could disguise text when it is shown later.
// U+2028, U+2029 (line/paragraph separators), U+202A to U+202E and U+2066 to U+2069 (bidi controls), from code points.
const HIDDEN = String.fromCharCode(0x2028, 0x2029) + String.fromCharCode(0x202a) + "-" + String.fromCharCode(0x202e) +
  String.fromCharCode(0x2066) + "-" + String.fromCharCode(0x2069);
const CTRL_ANY = new RegExp("[\x00-\x1f\x7f-\x9f" + HIDDEN + "]");
const CTRL_NOTE = new RegExp("[\x00-\x08\x0b-\x1f\x7f-\x9f" + HIDDEN + "]");
const PHONE_CHARS = /^[0-9 ()+.\-]*$/;
const EMAIL = /^[^\s@"<>(),;:\\[\]]+@[^\s@"<>(),;:\\[\]]+\.[A-Za-z]{2,}$/;

const str = (v) => (typeof v === "string" ? v : v == null ? "" : null);   // null = wrong type

/** "(507) 555-0114" -> "5075550114"; a leading US country code 1 is dropped. Returns null if it is not 10 digits. */
export function normalizePhone(raw) {
  if (typeof raw !== "string" || !PHONE_CHARS.test(raw)) return null;
  let d = raw.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  return /^\d{10}$/.test(d) ? d : null;
}
/** "5075550114" -> "(507) 555-0114" */
export const formatPhone = (d) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;

/**
 * Validate every field at once. `now` (ms) decides today's window, so the browser and the server use the same rule.
 * Does NOT check whether the slot is taken (the server does that against availability and stored requests).
 * @param {Record<string, unknown>} input
 * @param {number} [now]
 * @returns {{ ok: true, data: object } | { ok: false, errors: Record<string, string> }}
 */
export function validateAppointment(input, now = Date.now()) {
  const errors = {};
  const src = input && typeof input === "object" ? input : {};
  const text = (key) => { const s = str(src[key]); return s === null ? null : s.trim(); };

  const service = text("service");
  if (!service || !SERVICE_IDS.includes(service)) errors.service = MESSAGES.service;

  const day = text("day");
  if (!day) errors.day = MESSAGES.day;
  else if (!isIsoDate(day) || dayProblem(day, now)) errors.day = MESSAGES.dayNotOffered;

  const time = text("time");
  if (!time || !SLOT_VALUES.includes(time)) errors.time = MESSAGES.time;

  const name = text("name");
  if (!name) errors.name = MESSAGES.name;
  else if (CTRL_ANY.test(name)) errors.name = MESSAGES.badChars;
  else if (name.length > MAX.name) errors.name = MESSAGES.nameLong;

  const phoneRaw = text("phone");
  const phone = phoneRaw && phoneRaw.length <= MAX.phone ? normalizePhone(phoneRaw) : null;
  if (!phone) errors.phone = MESSAGES.phone;

  const emailRaw = text("email");
  let email = null;
  if (emailRaw === null) errors.email = MESSAGES.email;
  else if (emailRaw !== "") {
    if (emailRaw.length > MAX.email || CTRL_ANY.test(emailRaw) || !EMAIL.test(emailRaw)) errors.email = MESSAGES.email;
    else email = emailRaw;
  }

  const vehicle = text("vehicle");
  if (!vehicle) errors.vehicle = MESSAGES.vehicle;
  else if (CTRL_ANY.test(vehicle)) errors.vehicle = MESSAGES.badChars;
  else if (vehicle.length > MAX.vehicle) errors.vehicle = MESSAGES.vehicleLong;

  // Note: plain text, line breaks kept (CRLF -> LF), tabs allowed, other control characters refused.
  const noteRaw = str(src.note);
  let note = null;
  if (noteRaw === null) errors.note = MESSAGES.badChars;
  else {
    const n = noteRaw.replace(/\r\n?/g, "\n").trim();
    if (CTRL_NOTE.test(n)) errors.note = MESSAGES.badChars;
    else if (n.length > MAX.note) errors.note = MESSAGES.noteLong;
    else note = n || null;
  }

  if (src.consent !== true) errors.consent = MESSAGES.consent;

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, data: { service, day, time, name, phone, email, vehicle, note } };
}

/** The summary shown on success (6:205) and returned by the API. */
export function requestSummary(data) {
  return {
    service: data.service,
    serviceLabel: serviceLabel(data.service),
    day: data.day,
    dayLabel: dayLabel(data.day),
    dayShort: dayShort(data.day),
    time: data.time,
    timeLabel: slotLabel(data.time),
    vehicle: data.vehicle,
    callBack: formatPhone(data.phone),
  };
}
