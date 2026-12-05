// Owner notification (Prompt 07). After a request is saved, the Worker sends ONE plain-text email to the NorthStar test
// inbox. Never to anyone typed into the form: the only recipient is the Worker variable NOTIFY_TO, which the user sets
// (not in the repo). No customer email is sent in demo mode (the page only previews it).
//
// Delivery: Cloudflare Email Service, Workers `send_email` binding `EMAIL` (wrangler.jsonc). Docs checked 2026-11-29:
//   https://developers.cloudflare.com/email-service/api/send-emails/workers-api/
//   https://developers.cloudflare.com/email-service/configuration/send-bindings/
//   - env.EMAIL.send({ to, from, subject, text }) -> Promise<{ messageId }>; failures throw an Error with a string
//     `code` (E_SENDER_DOMAIN_NOT_AVAILABLE, E_RECIPIENT_NOT_ALLOWED, E_RATE_LIMIT_EXCEEDED, ...), bad arguments a
//     TypeError.
//   - `from` must be on a domain onboarded to Email Service (Worker variable NOTIFY_FROM, set by the user).
//   - `wrangler dev` simulates the binding: nothing is sent, the message is logged and saved to a local file.
//
// notify_status on the row: "sent" | "failed" | "skipped" (no NOTIFY_TO, NOTIFY_FROM or binding).
// The send runs after the response through ctx.waitUntil, so it never delays the visitor. A failure never fails the
// request, never reaches the visitor and never removes the row. Logs: the reference and an error code only.
import { ownerNotification } from "../../lib/appointment-messages.js";
import { logEvent } from "./log.js";

const setStatus = (env, id, status) =>
  env.DB.prepare("UPDATE appointments SET notify_status = ?1 WHERE id = ?2").bind(status, id).run();

/** Error code safe to log: Email Service codes look like E_SOMETHING; anything else becomes a generic code. */
const errorCode = (err) => (typeof err?.code === "string" && /^E_[A-Z_]{1,36}$/.test(err.code) ? err.code
  : err instanceof TypeError ? "send_type_error" : "send_failed");

/**
 * @param {object} env  DB, EMAIL (send_email binding), NOTIFY_TO, NOTIFY_FROM
 * @param {{ id: number, reference: string }} row  the saved request
 * @param {"demo" | "live"} mode
 * @param {object} data  the validated request (appointment-rules validateAppointment().data)
 * @param {{ waitUntil?: (p: Promise<unknown>) => void }} [ctx]
 * @returns {Promise<"queued" | "skipped" | "unchanged">} what the request handler logs; the final status is logged by
 *   the "notify" event once the send settles.
 */
export async function notificationHook(env, row, mode, data, ctx) {
  const to = typeof env.NOTIFY_TO === "string" ? env.NOTIFY_TO.trim() : "";
  const from = typeof env.NOTIFY_FROM === "string" ? env.NOTIFY_FROM.trim() : "";
  if (!to || !from || typeof env.EMAIL?.send !== "function") {
    try { await setStatus(env, row.id, "skipped"); } catch { return "unchanged"; }
    logEvent("notify", { ref: row.reference, notify: "skipped", code: !to ? "no_notify_to" : !from ? "no_notify_from" : "no_binding" });
    return "skipped";
  }

  const job = (async () => {
    let status = "sent";
    let code;
    try {
      const message = ownerNotification({ reference: row.reference, data, mode });
      await env.EMAIL.send({ to, from, subject: message.subject, text: message.text });
    } catch (err) {
      status = "failed";
      code = errorCode(err);
    }
    try { await setStatus(env, row.id, status); } catch { code = code ?? "status_update_failed"; }
    logEvent("notify", { ref: row.reference, notify: status, code }, { warn: status === "failed" });
  })();

  if (typeof ctx?.waitUntil === "function") ctx.waitUntil(job);
  else await job;   // no execution context (tests): finish before returning
  return "queued";
}
