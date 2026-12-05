// Home copy for the Hero and Stats (Prompt 02; text exactly as given there, which matches desktop frames 2:3 and 3:16).
// The phone frames 4:19 / 4:130 use a few shorter variants; one set of copy serves every width (see the prompt report).
import { site } from "./site.js";

export const hero = {
  eyebrow: "HALDANE AUTO CARE · SOUTHERN MINNESOTA · DEMO SITE",
  /** One H1 on the page; each part sits on its own line on desktop (2:56). */
  headline: ["Honest repairs.", "Booked in a minute."],
  subcopy:
    "Tell us what your car needs, pick a time that works, and we confirm by phone or text. No account, no deposit.",
  dimensions: { left: "WHEELBASE 430 MM", right: "SAMPLE DRAWING · NOT TO SCALE" },
};

export const workOrder = {
  header: { left: "WORK ORDER Nº 0001 · NEW REQUEST", right: "ABOUT 1 MINUTE · DEMO MODE" },
  steps: { concern: "1 WHAT DOES IT NEED?", day: "2 PICK A DAY", time: "3 PICK A TIME" },
  /** Home frames 2:69 / 4:77 say "Request this appointment"; the module frames (5:55, 5:119, loading) that show the
   *  working picker say "Continue to your details", which is what the button does now (Prompt 07). */
  submit: "Continue to your details",
  finePrint: "No payment. A person confirms by phone or text. Demo mode: nothing is actually booked.",
  noJs: { text: "To book, call", phone: site.phone },
  /** <noscript> line (Prompt 07). */
  noScript: "Online requests need JavaScript. Call us instead:",
  /** Picker states (loading 6:894, slot unavailable 5:119). */
  loadingDays: "Checking the schedule...",
  loadingTimes: "Loading open times...",
  fullDay: (weekdayShort, date) => `${weekdayShort} ${date} is full`,
  /** Details step (5:179). */
  details: {
    header: { left: "WORK ORDER Nº 0001 · YOUR DETAILS", right: "STEP 4 OF 4" },
    change: "CHANGE",
    changeLabel: "Change what the car needs, the day or the time",
    fields: {
      name: { label: "Name", placeholder: "Alex Johnson", hint: "As you want us to say it on the phone." },
      phone: { label: "Phone", placeholder: "(507) 555-0114", hint: "We call or text to confirm." },
      email: { label: "Email", placeholder: "alex@example.com", hint: "Only used for a confirmation copy." },
      vehicle: { label: "Vehicle", placeholder: "2016 Honda Civic", hint: "Year, make and model." },
      note: { label: "Anything we should know?", placeholder: "Noise when braking, started last week" },
      consent: "I agree that Haldane Auto Care may contact me about this request.",
    },
    privacy: { text: "We store your name, phone, email, vehicle and note to handle this request. Kept 12 months, then deleted.", link: "Privacy notice (demo link)", href: "/privacy/" },
    spamCheck: "Spam check",
    back: "Back",
    send: "Send request",
    sending: "Sending...",
    retry: "Try again",
  },
  /** Success (6:205). */
  success: {
    header: (ref) => `WORK ORDER Nº ${ref} · RECEIVED`,
    meta: "DEMO MODE",
    rows: { service: "SERVICE", day: "DAY", time: "TIME", vehicle: "VEHICLE", callBack: "WE WILL CALL" },
    nextTitle: "WHAT HAPPENS NEXT",
    next: [
      "We read your request and check the schedule.",
      "A person calls or texts to confirm the time.",
      "Bring the car; we call before any extra work.",
    ],
    /** 6:233 says "nothing was sent"; the owner notification now goes to the NorthStar test inbox, so this says no
     *  real business was contacted instead (the honest version of the frame's line). */
    demoNote: "Demo mode: nothing was sent to a real business. The two emails below show what the owner and customer would receive.",
    home: "Back to home",
    another: "Request another time",
  },
  /** Demo preview panel (6:241). Label from Prompt 07; the frame's longer label was
   *  "WHAT THE OWNER AND THE CUSTOMER WOULD RECEIVE · DEMO PREVIEW ONLY". */
  preview: {
    label: "WHAT WOULD BE SENT. DEMO ONLY.",
    owner: { title: "OWNER NOTIFICATION", to: "To: NorthStar demo inbox (never a real shop)" },
    customer: { title: "CUSTOMER ACKNOWLEDGMENT", to: (email) => email ? `To: ${email} (demo: shown here only, never sent)` : "To: no email given (demo: shown here only, never sent)" },
    footnote: "In live mode the owner email goes to the shop and the customer email is sent from the shop domain. Requests in demo mode are deleted after 24 hours.",
  },
};

/** Sample figures. Final values are in the HTML; counting up comes with the motion prompt. */
export const stats = {
  items: [
    { value: "1", unit: "MIN", label: "to request a time" },
    { value: "6", unit: "SERVICES", label: "from oil to inspections" },
    { value: "0", unit: "$", label: "deposit to book" },
    { value: "24", unit: "HRS", label: "max wait for a reply" },
  ],
  disclosure: "DEMO FIGURES FOR ILLUSTRATION. HALDANE AUTO CARE IS A FICTIONAL BUSINESS.",
};

/** Services heading (3:40 / 4:156). The six services themselves live in site.js. */
export const servicesCopy = { eyebrow: "SERVICES", title: "What we work on" };

/** How it works (3:76 / 4:183). Copy from Prompt 03 (matches desktop; the phone frame shortens steps 02 and 03). */
export const process = {
  eyebrow: "HOW IT WORKS",
  title: "Four steps, no surprises",
  steps: [
    { number: "01", title: "Request", text: "Tell us what the car needs and pick a day and time." },
    { number: "02", title: "We confirm", text: "A person calls or texts to confirm and ask any questions." },
    { number: "03", title: "Drop off", text: "We write the order, check the car and call before any extra work." },
    { number: "04", title: "Pick up", text: "You get the invoice and a plain list of what we did." },
  ],
};

/** About (21:52 / 22:52). Sample story; a live site uses the owner's own words. */
export const about = {
  eyebrow: "THE SHOP",
  title: "A small shop that shows its work.",
  lead: "We are a three-bay independent shop. We write the work order before we touch the car, call before any extra work, and hand back a plain list of what we did.",
  note: "Sample story text for the demo. A live site uses the owner’s own words, real photos and real credentials here.",
  specs: [
    { key: "BAYS", value: "3 (sample)" },
    { key: "ESTIMATES", value: "Written, before any work starts" },
    { key: "EXTRA WORK", value: "We call and get a yes first" },
    { key: "CREDENTIALS", value: "Sample slot. A live site lists the shop’s real ones." },
  ],
  photo: {
    alt: "Empty service bay with a two-post lift and a wall of tools; a stand-in image",
    caption: "SAMPLE IMAGE (AI-GENERATED STAND-IN, NOT THE SHOP)",
  },
  floorPlan: {
    label: "Sample floor plan, not to scale: three service bays side by side across the top, office and waiting area below bays 1 and 2, parts room below bay 3; the building is about 40 feet wide (sample).",
    sheet: "FLOOR PLAN · SHEET 2",
    disclaimer: "SAMPLE DRAWING, NOT TO SCALE",
    dimension: "ABOUT 40 FT (SAMPLE)",
  },
};
