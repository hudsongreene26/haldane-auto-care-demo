// Site mode from the Worker env (wrangler.jsonc vars.SITE_MODE). Anything but "live" is treated as demo.
export const modeOf = (env) => (env?.SITE_MODE === "live" ? "live" : "demo");
