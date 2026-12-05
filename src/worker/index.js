// Worker entry. Wrangler runs this first for /api/* only (assets.run_worker_first in wrangler.jsonc);
// every other request is served straight from the static assets (dist/) with public/_headers applied.
// scheduled(): hourly Cron Trigger (wrangler.jsonc triggers.crons) deletes expired appointment requests and
// rate-limit rows older than 24 hours. Test locally: GET /cdn-cgi/local/scheduled while `wrangler dev` runs.
import { handleAppointment } from "./routes/appointment.js";
import { handleAvailability } from "./routes/availability.js";
import { methodNotAllowed, notFound, withNoIndex } from "./lib/respond.js";
import { cleanupExpired } from "./lib/schedule-store.js";
import { logEvent } from "./lib/log.js";

const routes = {
  "/api/appointment": { POST: handleAppointment },
  "/api/availability": { GET: handleAvailability, HEAD: handleAvailability },
};

export default {
  /** @param {Request} request @param {object} env @param {ExecutionContext} ctx */
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/api" || path.startsWith("/api/")) {
      const route = routes[path];
      if (!route) return notFound();
      const handler = route[request.method];
      if (!handler) return methodNotAllowed(Object.keys(route));
      return handler(request, env, ctx);
    }

    // Safety net: if the Worker is ever invoked for a non-API path, hand it to static assets and keep noindex.
    return withNoIndex(await env.ASSETS.fetch(request));
  },

  /** @param {ScheduledController} controller @param {object} env @param {ExecutionContext} ctx */
  async scheduled(controller, env, ctx) {
    const now = controller.scheduledTime ?? Date.now();
    ctx.waitUntil(cleanupExpired(env, now).then(
      (r) => logEvent("cleanup", { status: 200, ...r }),
      () => logEvent("cleanup", { status: 500, code: "cleanup_failed" }, { warn: true }),
    ));
  },
};
