// The appointment request in the hero work-order card (Prompt 07). Plain DOM, no framework, no dependencies.
// Steps: picker (concern, day, time) -> details -> success + demo preview. Every state is markup already in the page
// (WorkOrderCard.astro); this script only shows, hides and fills it, always with textContent (visitor values are never
// parsed as HTML).
//
// Rules and messages come from src/lib/appointment-rules.js and the email texts from src/lib/appointment-messages.js,
// the same modules the Worker uses, so browser and server never disagree.
// Privacy: everything typed stays in this page's memory and the form fields. Nothing goes to the URL, cookies,
// localStorage / sessionStorage or the console. The only network calls are GET /api/availability, POST
// /api/appointment (same origin) and the Turnstile widget, loaded only when the details step first opens.
import { appointment as APPT, shopPhone, turnstile as TURNSTILE } from "../../site.config.js";
import {
  MESSAGES, PICKER_FIELDS, FIELDS, validateAppointment, errorSummary, serviceLabel, slotLabel, formatPhone,
  normalizePhone, rateLimitedIn,
} from "../lib/appointment-rules.js";
import { dayShort, dayLabel, weekdayShort, isoToUtcMs } from "../lib/schedule.js";
import { ownerNotification, customerAcknowledgment } from "../lib/appointment-messages.js";

const DETAIL_FIELDS = FIELDS.filter((f) => !PICKER_FIELDS.includes(f));
const REQUEST_TIMEOUT_MS = 20000;
const TURNSTILE_TIMEOUT_MS = 15000;

/** @param {HTMLElement | null} root  [data-appt] */
export function initWorkOrder(root) {
  if (!root) return;
  const form = /** @type {HTMLFormElement} */ (root.querySelector("form[data-work-order]"));
  const $ = (sel, el = form) => el.querySelector(sel);
  const $$ = (sel, el = form) => [...el.querySelectorAll(sel)];
  const copy = JSON.parse($("[data-wo-copy]")?.textContent || "{}");

  const els = {
    steps: { picker: $('[data-step="picker"]'), details: $('[data-step="details"]'), success: $('[data-step="success"]') },
    heads: $$("[data-head]"),
    alerts: { error: $('[data-alert="error"]'), info: $('[data-alert="info"]') },
    live: $("[data-live]"),
    groups: { service: $('[data-group="service"]'), day: $('[data-group="day"]'), time: $('[data-group="time"]') },
    msgs: { service: $('[data-msg="service"]'), day: $('[data-msg="day"]'), time: $('[data-msg="time"]') },
    dayCells: $$("[data-day-cell]"),
    summary: $("[data-summary]"),
    send: $("[data-send]"),
    turnstileBox: $("[data-turnstile]"),
    preview: root.querySelector("[data-preview]"),
  };
  const radios = (name) => $$(`input[name="${name}"]`);
  const checked = (name) => $(`input[name="${name}"]:checked`)?.value ?? "";
  const input = (name) => $(`[name="${name}"]`);

  const state = {
    step: "picker",
    days: new Map(),          // ISO date -> availability day from the API
    loading: false,
    scheduleFailed: false,
    pickerTried: false,       // show picker errors live once Continue was pressed with gaps
    detailsTried: false,      // validate fields on blur once Send was pressed with errors
    sending: false,
    token: "",
    widgetId: null,
    turnstile: null,          // Promise for the Turnstile API (loaded once)
    turnstileFailed: false,
  };

  // ---------- helpers ----------
  const motionOK = () => matchMedia("(prefers-reduced-motion: no-preference)").matches;
  function announce(text) {
    // Clear first so the same message is announced again.
    els.live.textContent = "";
    setTimeout(() => { els.live.textContent = text; }, 50);
  }
  /** Put text into an alert; the shop number becomes a click-to-call link (5:328). */
  function setAlert(kind, text) {
    for (const [k, el] of Object.entries(els.alerts)) {
      if (k !== kind || !text) { el.hidden = true; continue; }
      const out = $("[data-alert-text]", el);
      out.replaceChildren();
      const at = text.indexOf(shopPhone.display);
      if (at === -1) out.textContent = text;
      else {
        const a = document.createElement("a");
        a.href = shopPhone.href;
        a.textContent = shopPhone.display;
        out.append(text.slice(0, at), a, text.slice(at + shopPhone.display.length));
      }
      el.hidden = false;
    }
  }
  const clearAlerts = () => setAlert(null, "");

  function showStep(step, { focus } = {}) {
    state.step = step;
    form.dataset.state = step;
    for (const [name, el] of Object.entries(els.steps)) {
      const on = name === step;
      if (on && el.hidden) {
        el.hidden = false;
        if (motionOK()) { el.classList.remove("is-entering"); void el.offsetWidth; el.classList.add("is-entering"); }
      } else if (!on) el.hidden = true;
    }
    for (const h of els.heads) h.hidden = h.dataset.head !== step;
    if (focus) focus.focus({ preventScroll: false });
  }

  // ---------- picker: availability ----------
  const monthName = (iso) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long" }).format(isoToUtcMs(iso));
  function monthLine() {
    const isos = els.dayCells.filter((c) => !c.hidden).map((c) => c.querySelector("input").value);
    return [...new Set(isos.map(monthName))].join(" / ");
  }

  function setLoading(on) {
    state.loading = on;
    form.classList.toggle("is-loading", on);
    for (const r of [...radios("day"), ...radios("time")]) {
      if (on) { r.dataset.wasDisabled = r.disabled ? "1" : ""; r.disabled = true; }
    }
    if (!on) { applyDayCells(); updateTimes(); }
    renderPickerMessages();
  }

  function applyDayCells() {
    for (const cell of els.dayCells) {
      const radio = cell.querySelector("input");
      const day = state.days.get(radio.value);
      const full = Boolean(day?.full);
      cell.classList.toggle("day--full", full);
      radio.disabled = full;
      const label = cell.querySelector("[data-day-label]");
      const base = day?.label ?? label.textContent.replace(/ \(full\)$/, "");
      label.textContent = full ? `${base} (full)` : base;
    }
  }

  /** Days from the API: the next open weekdays after today (as many cells as the card has). */
  function fillDaysFrom(apiDays, today) {
    const upcoming = apiDays.filter((d) => d.date > today).slice(0, els.dayCells.length);
    els.dayCells.forEach((cell, i) => {
      const day = upcoming[i];
      cell.hidden = !day;
      if (!day) return;
      const radio = cell.querySelector("input");
      if (radio.value !== day.date) radio.checked = false;
      radio.value = day.date;
      cell.querySelector("[data-day-weekday]").textContent = day.weekday ?? weekdayShort(day.date);
      cell.querySelector("[data-day-date]").textContent = String(Number(day.date.slice(8)));
      cell.querySelector("[data-day-label]").textContent = day.label;
    });
  }

  async function loadAvailability() {
    setLoading(true);
    try {
      const res = await fetch("/api/availability", { headers: { Accept: "application/json" }, cache: "no-store" });
      const body = await res.json();
      if (!res.ok || !body?.ok || !Array.isArray(body.days)) throw new Error("availability");
      state.days = new Map(body.days.map((d) => [d.date, d]));
      state.scheduleFailed = false;
      fillDaysFrom(body.days, body.today);
    } catch {
      state.scheduleFailed = true;   // the visitor can still send; the server checks the slot
    }
    setLoading(false);
  }

  /** Strike through taken times for the chosen day; a chosen time that is taken is cleared. */
  function updateTimes() {
    if (state.loading) return;
    const day = state.days.get(checked("day"));
    for (const r of radios("time")) {
      const taken = Boolean(day && (day.full || day.taken?.includes(r.value)));
      const chip = r.closest(".chip");
      chip.classList.toggle("chip--unavailable", taken);
      r.disabled = taken;
      if (taken && r.checked) r.checked = false;
      let sr = chip.querySelector("[data-taken]");
      if (taken && !sr) {
        sr = document.createElement("span");
        sr.className = "visually-hidden";
        sr.dataset.taken = "";
        sr.textContent = " (taken)";
        chip.querySelector(".chip__face").append(sr);
      } else if (!taken && sr) sr.remove();
    }
  }

  // ---------- picker: validation and messages ----------
  function pickerErrors() {
    const errors = {};
    const service = checked("service");
    if (!service) errors.service = MESSAGES.service;
    const day = checked("day");
    const dayInfo = state.days.get(day);
    if (!day) errors.day = MESSAGES.day;
    else if (dayInfo?.full) errors.day = MESSAGES.dayNotOffered;
    else {
      const v = validateAppointment({ day }, Date.now());
      if (v.errors?.day && v.errors.day !== MESSAGES.day) errors.day = v.errors.day;
    }
    if (!checked("time")) errors.time = MESSAGES.time;
    return errors;
  }

  let pickerErrorState = {};
  function renderPickerMessages() {
    const e = pickerErrorState;
    for (const g of PICKER_FIELDS) {
      const invalid = Boolean(e[g]);
      els.groups[g].classList.toggle("is-invalid", invalid);
      for (const r of radios(g)) {
        if (invalid) { r.setAttribute("aria-invalid", "true"); r.setAttribute("aria-describedby", els.msgs[g].id); }
        else { r.removeAttribute("aria-invalid"); r.removeAttribute("aria-describedby"); }
      }
    }
    // Concern: only an error line.
    els.msgs.service.textContent = e.service ?? "";
    els.msgs.service.hidden = !e.service;
    // Day: error > loading > full-day note > month.
    const day = checked("day");
    const dayInfo = state.days.get(day);
    const fullNote = dayInfo?.full ? copy.fullDay.replace("{weekday}", dayInfo.weekday).replace("{date}", String(Number(day.slice(8)))) : "";
    els.msgs.day.textContent = e.day ? (e.day === MESSAGES.dayNotOffered && fullNote ? fullNote : e.day)
      : state.loading ? copy.loadingDays
      : fullNote || monthLine();
    // Time: error > loading > schedule problem > taken hint > empty (the line keeps its height).
    const anyTaken = radios("time").some((r) => r.disabled);
    els.msgs.time.textContent = e.time ? e.time
      : state.loading ? copy.loadingTimes
      : state.scheduleFailed ? MESSAGES.scheduleUnavailable
      : anyTaken ? MESSAGES.takenHint : "";
  }

  function showPickerErrors(errors, { focus = true } = {}) {
    pickerErrorState = errors;
    renderPickerMessages();
    const summary = errorSummary(errors);
    setAlert("error", summary);
    if (summary) announce(summary);
    if (focus) {
      const first = PICKER_FIELDS.find((g) => errors[g]);
      const target = radios(first).find((r) => r.checked && !r.disabled) ?? radios(first).find((r) => !r.disabled);
      target?.focus();
    }
  }

  form.addEventListener("change", (ev) => {
    const t = ev.target;
    if (!(t instanceof HTMLInputElement)) return;
    if (t.name === "day") updateTimes();
    if (PICKER_FIELDS.includes(t.name)) {
      if (state.pickerTried) {
        const errors = pickerErrors();
        pickerErrorState = errors;
        const summary = errorSummary(errors);
        setAlert(summary ? "error" : null, summary);
      } else if (els.alerts.info && !els.alerts.info.hidden && t.name !== "service") {
        // The slot-unavailable note (5:119) stays until a new day or time is picked.
        setAlert(null, "");
      }
      renderPickerMessages();
    }
    if (t.name === "consent" && state.detailsTried) validateDetails({ only: "consent" });
  });

  function goToDetails() {
    state.pickerTried = true;
    const errors = pickerErrors();
    if (Object.keys(errors).length) return showPickerErrors(errors);
    pickerErrorState = {};
    clearAlerts();
    const service = checked("service"), day = checked("day"), time = checked("time");
    els.summary.textContent = `${serviceLabel(service)}  ·  ${dayShort(day)}  ·  ${slotLabel(time)}`;
    showStep("details", { focus: input("name") });
    loadTurnstile();
  }

  function backToPicker({ focusGroup = "service" } = {}) {
    showStep("picker");
    renderPickerMessages();
    const target = radios(focusGroup).find((r) => r.checked && !r.disabled) ?? radios(focusGroup).find((r) => !r.disabled);
    target?.focus();
  }

  // ---------- details ----------
  const fieldWrap = (f) => $(`[data-field="appt-${f}"]`);
  const fieldControl = (f) => input(f);
  function setFieldError(f, message) {
    const wrap = fieldWrap(f);
    if (!wrap) return;
    const ctrl = fieldControl(f);
    const err = $("[data-field-error]", wrap);
    const cls = wrap.classList.contains("check") ? "check--error" : wrap.classList.contains("textarea") ? "textarea--error" : "field--error";
    wrap.classList.toggle(cls, Boolean(message));
    err.textContent = message ?? "";
    err.hidden = !message;
    // Error line while there is an error; otherwise the hint. The note's hint is its live counter: always kept.
    const hintId = document.getElementById(`appt-${f}-hint`) ? `appt-${f}-hint` : "";
    const describedBy = [message ? err.id : "", (!message || f === "note") ? hintId : ""].filter(Boolean).join(" ");
    if (describedBy) ctrl.setAttribute("aria-describedby", describedBy); else ctrl.removeAttribute("aria-describedby");
    if (message) ctrl.setAttribute("aria-invalid", "true"); else ctrl.removeAttribute("aria-invalid");
  }

  function collect() {
    return {
      service: checked("service"),
      day: checked("day"),
      time: checked("time"),
      name: input("name").value,
      phone: input("phone").value,
      email: input("email").value,
      vehicle: input("vehicle").value,
      note: input("note").value,
      consent: input("consent").checked,
      website: input("website").value,
    };
  }

  let detailErrorState = {};
  /** Validate with the shared rules; `only` updates a single field (blur after a first error). */
  function validateDetails({ only } = {}) {
    const result = validateAppointment(collect(), Date.now());
    const errors = result.ok ? {} : result.errors;
    if (only) {
      detailErrorState = { ...detailErrorState };
      if (errors[only]) detailErrorState[only] = errors[only]; else delete detailErrorState[only];
      setFieldError(only, detailErrorState[only]);
      const summary = errorSummary(detailErrorState);
      setAlert(summary ? "error" : null, summary);
    }
    return result;
  }

  function showDetailErrors(errors, summary) {
    detailErrorState = Object.fromEntries(DETAIL_FIELDS.filter((f) => errors[f]).map((f) => [f, errors[f]]));
    for (const f of DETAIL_FIELDS) setFieldError(f, detailErrorState[f]);
    const text = summary || errorSummary(detailErrorState);
    setAlert("error", text);
    announce(text);
    const first = DETAIL_FIELDS.find((f) => detailErrorState[f]);
    fieldControl(first)?.focus();
  }

  for (const f of DETAIL_FIELDS) {
    const ctrl = fieldControl(f);
    if (!ctrl || ctrl.type === "checkbox") continue;
    ctrl.addEventListener("blur", () => { if (state.detailsTried) validateDetails({ only: f }); });
  }

  // ---------- Turnstile (loaded when the details step first opens) ----------
  function loadTurnstile() {
    if (state.turnstile) return state.turnstile;
    state.turnstile = new Promise((resolve, reject) => {
      if (window.turnstile) return resolve(window.turnstile);
      const s = document.createElement("script");
      s.src = TURNSTILE.scriptUrl;
      s.async = true;
      const timer = setTimeout(() => reject(new Error("turnstile_timeout")), TURNSTILE_TIMEOUT_MS);
      s.onload = () => { clearTimeout(timer); window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile_missing")); };
      s.onerror = () => { clearTimeout(timer); reject(new Error("turnstile_load")); };
      document.head.append(s);
    });
    state.turnstile.then((ts) => {
      state.widgetId = ts.render(els.turnstileBox, {
        sitekey: TURNSTILE.localHosts.includes(location.hostname) ? TURNSTILE.testSiteKey : TURNSTILE.siteKey,
        action: "appointment",
        theme: "light",                 // the card is always light; the widget would otherwise follow the OS theme
        callback: (token) => { state.token = token; },
        "expired-callback": () => { state.token = ""; },
        "timeout-callback": () => { state.token = ""; },
        "error-callback": () => { state.token = ""; },
      });
    }, () => {
      state.turnstileFailed = true;
      if (state.step === "details") { setAlert("error", MESSAGES.serverError); announce(MESSAGES.serverError); }
    });
    return state.turnstile;
  }
  function resetTurnstile() {
    state.token = "";
    try { if (state.widgetId !== null) window.turnstile?.reset(state.widgetId); } catch {}
  }
  function removeTurnstile() {
    state.token = "";
    try { if (state.widgetId !== null) window.turnstile?.remove(state.widgetId); } catch {}
    state.widgetId = null;
    state.turnstile = null;
  }

  // ---------- submit ----------
  function setSending(on) {
    state.sending = on;
    els.send.classList.toggle("is-sending", on);
    if (on) els.send.setAttribute("aria-disabled", "true"); else els.send.removeAttribute("aria-disabled");
    els.send.textContent = on ? copy.sending : els.send.dataset.label ?? copy.send;
    form.setAttribute("aria-busy", on ? "true" : "false");
  }
  const setSendLabel = (label) => { els.send.dataset.label = label; if (!state.sending) els.send.textContent = label; };

  function serverError() {
    setSendLabel(copy.retry);
    setAlert("error", MESSAGES.serverError);
    announce(MESSAGES.serverError);
    els.alerts.error.focus();
  }

  async function send() {
    if (state.sending) return;           // double click / double Enter: one request only
    state.detailsTried = true;
    const result = validateDetails();
    if (!result.ok) {
      const pickerBad = PICKER_FIELDS.filter((f) => result.errors[f]);
      if (pickerBad.length) {           // e.g. midnight passed and the day left the window
        backToPicker({ focusGroup: pickerBad[0] });
        return showPickerErrors(Object.fromEntries(pickerBad.map((f) => [f, result.errors[f]])));
      }
      return showDetailErrors(result.errors);
    }
    for (const f of DETAIL_FIELDS) setFieldError(f, "");
    detailErrorState = {};
    if (state.turnstileFailed) return serverError();
    const token = state.token || (state.widgetId !== null ? window.turnstile?.getResponse(state.widgetId) : "") || "";
    if (!token) { setAlert("error", MESSAGES.spamCheckPending); announce(MESSAGES.spamCheckPending); return; }

    setSending(true);
    clearAlerts();
    const body = { ...collect(), turnstileToken: token };
    let res = null, json = null;
    try {
      res = await fetch("/api/appointment", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
        credentials: "same-origin",
        signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(REQUEST_TIMEOUT_MS) : undefined,
      });
      json = await res.json().catch(() => null);
    } catch {
      res = null;
    }
    setSending(false);

    if (res?.status === 201 && json?.ok) {
      state.detailsTried = false;
      removeTurnstile();
      return showSuccess(json, result.data);
    }
    resetTurnstile();                    // tokens are single use
    const status = res?.status ?? 0;
    if (status === 400 && json?.error === "invalid" && json.errors) {
      const pickerBad = PICKER_FIELDS.filter((f) => json.errors[f]);
      if (pickerBad.length) {
        backToPicker({ focusGroup: pickerBad[0] });
        return showPickerErrors(Object.fromEntries(pickerBad.map((f) => [f, json.errors[f]])));
      }
      return showDetailErrors(json.errors, json.message);
    }
    if (status === 409 && json?.error === "slot_unavailable") return slotUnavailable(json);
    if (status === 403 && json?.error === "spam_check_failed") {
      setAlert("error", MESSAGES.spamCheckFailed);
      announce(MESSAGES.spamCheckFailed);
      return els.alerts.error.focus();
    }
    if (status === 429) {
      const text = rateLimitedIn(Number(res.headers.get("Retry-After")));
      setAlert("error", text);
      announce(text);
      return els.alerts.error.focus();
    }
    return serverError();
  }

  /** 409: back to the picker with that day's fresh availability and the 5:119 message; the details stay filled. */
  function slotUnavailable(json) {
    const day = json.availability;
    if (day?.date) state.days.set(day.date, day);
    applyDayCells();
    updateTimes();                       // clears the chosen time if it is now taken
    pickerErrorState = {};
    showStep("picker");
    setAlert("info", json.message || MESSAGES.takenHint);
    renderPickerMessages();
    announce(json.message || MESSAGES.takenHint);
    els.alerts.info.focus();
  }

  function showSuccess(json, data) {
    const summary = json.summary ?? {};
    $("[data-ref]").textContent = json.reference;
    $("[data-success-text]").textContent = json.confirmByText || MESSAGES.received;
    const out = {
      service: summary.serviceLabel || serviceLabel(data.service),
      day: summary.dayLabel || dayLabel(data.day),
      time: summary.timeLabel || slotLabel(data.time),
      vehicle: summary.vehicle || data.vehicle,
      callBack: summary.callBack || formatPhone(normalizePhone(data.phone) ?? data.phone),
    };
    for (const [k, v] of Object.entries(out)) $(`[data-out="${k}"]`).textContent = v;
    renderPreview(json.reference, data);
    clearAlerts();
    showStep("success", { focus: $('[data-alert="success"]') });
    announce(`${json.confirmByText || MESSAGES.received} Work order ${json.reference}.`);
  }

  // ---------- demo preview (6:241): the same strings as the owner email ----------
  function renderPreview(reference, data) {
    const pv = els.preview;
    if (!pv) return;
    const owner = ownerNotification({ reference, data, mode: "demo" });
    const customer = customerAcknowledgment({ reference, data });
    const lines = (el, list) => el.replaceChildren(...list.filter((l) => l !== "").map((l) => {
      const p = document.createElement("p");
      p.textContent = l;
      return p;
    }));
    $('[data-mail="owner-subject"]', pv).textContent = owner.subject;
    lines($('[data-mail="owner-body"]', pv), owner.lines);
    $('[data-mail="customer-to"]', pv).textContent = data.email ? copy.customerTo.replace("{email}", data.email) : copy.customerToNone;
    $('[data-mail="customer-subject"]', pv).textContent = customer.subject;
    lines($('[data-mail="customer-body"]', pv), customer.lines);
    pv.hidden = false;
  }

  // ---------- wiring ----------
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (state.step === "picker") goToDetails();
    else if (state.step === "details") send();
  });
  $("[data-back]").addEventListener("click", () => backToPicker());
  $("[data-change]").addEventListener("click", () => backToPicker());
  $("[data-another]").addEventListener("click", () => {
    for (const r of [...radios("day"), ...radios("time")]) r.checked = false;
    if (els.preview) els.preview.hidden = true;
    state.pickerTried = false;
    pickerErrorState = {};
    setSendLabel(copy.send);
    backToPicker();
    loadAvailability();
  });

  loadAvailability();
}
