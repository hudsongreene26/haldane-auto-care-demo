// Cloudflare Turnstile TEST values for local QA only. Taken from the docs on 2026-11-29, not from memory:
//   https://developers.cloudflare.com/turnstile/troubleshooting/testing/
// They are public test values, not secrets: a test secret accepts only the dummy token below and rejects real tokens;
// production secrets reject the dummy token. They go into throwaway env files outside the repo.
export const TEST_SITEKEY = {
  pass: "1x00000000000000000000AA",          // visible, always passes
  block: "2x00000000000000000000AB",         // visible, always fails
  interactive: "3x00000000000000000000FF",   // visible, forces an interactive challenge
};
export const TEST_SECRET = {
  pass: "1x0000000000000000000000000000000AA",   // always passes
  fail: "2x0000000000000000000000000000000AA",   // always fails
  spent: "3x0000000000000000000000000000000AA",  // "timeout-or-duplicate"
};
export const DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";
