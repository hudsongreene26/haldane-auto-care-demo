// The owner notification and the customer acknowledgment for an appointment request, as plain text.
// ONE module for the Worker (the owner email it sends, src/worker/lib/notify.js) and the page (the demo preview panel,
// Figma 6:241), so what the preview shows is exactly what would be sent. Reused later by Prompt 09 and live mode.
// Input is the VALIDATED request (src/lib/appointment-rules.js validateAppointment().data) plus the reference.
// Output is plain text: anything showing it in HTML must escape it (the page uses textContent only).
import { shopPhone, appointment as APPT } from "../../site.config.js";
import { serviceLabel, slotLabel, formatPhone } from "./appointment-rules.js";
import { dayLabel, dayShort } from "./schedule.js";

/** Shared wording (Prompt 09). The owner email and the page preview both read these, so they stay identical. */
export const OWNER_ACTION = "Call or email the customer to confirm.";
export const NOT_CONFIRMED_YET = "This is not a confirmed booking yet.";

/** "Alex Johnson" -> "Alex" (first word; the whole name if it has no spaces). */
export const firstName = (name) => String(name ?? "").trim().split(/\s+/)[0] ?? "";

/**
 * Owner notification. Demo: goes only to the NorthStar test inbox (Worker variable NOTIFY_TO), never to anyone typed
 * into the form.
 * @param {{ reference: string, data: { service: string, day: string, time: string, name: string, phone: string,
 *   email: string | null, vehicle: string, note: string | null }, mode?: "demo" | "live" }} input
 * @returns {{ subject: string, text: string, lines: string[] }}
 */
export function ownerNotification({ reference, data, mode = "demo" }) {
  const service = serviceLabel(data.service);
  const time = slotLabel(data.time);
  const subject = `${mode === "demo" ? "[DEMO] " : ""}New appointment request ${reference}: ${service}, ${dayShort(data.day)}, ${time}`;
  const lines = [
    `Work order: ${reference}`,
    `Service: ${service}`,
    `Day and time: ${dayLabel(data.day)}, ${time}`,
    `Name: ${data.name}`,
    `Phone: ${formatPhone(data.phone)}`,
    `Email: ${data.email || "not given"}`,
    `Vehicle: ${data.vehicle}`,
    `Note: ${data.note || "none"}`,
  ];
  // Prompt 09: the action line comes last, before the demo note. Not the frame's "Reply to this email": the demo
  // sender does not take replies.
  const footer = [OWNER_ACTION, ...(mode === "demo" ? [`Demo mode: this request will be deleted in ${APPT.demoExpiryHours} hours.`] : [])];
  const all = [...lines, "", ...footer];
  return { subject, lines: all, text: all.join("\n") };
}

/**
 * Customer acknowledgment. Demo mode never sends it: the page only shows it in the preview panel.
 * @param {{ reference: string, data: object }} input
 * @returns {{ subject: string, text: string, lines: string[] }}
 */
export function customerAcknowledgment({ reference, data }) {
  const subject = `We got your request (${reference})`;
  const body = `Thanks, ${firstName(data.name)}. We received your request for ${serviceLabel(data.service)} on ` +
    `${dayLabel(data.day)}, ${slotLabel(data.time)}. A person will confirm by phone or text, usually within one ` +
    `business day. ${NOT_CONFIRMED_YET} If you need us sooner, call ${shopPhone.display}.`;
  return { subject, lines: [body], text: body };
}
