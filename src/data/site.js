// Business facts (all invented, labeled demo) from CLAUDE.md, and the six services from the Figma frames.
// Copy is taken verbatim from the frames: desktop 2:2 (Services 3:39), phone 4:18 (Services 4:155).
import { siteConfig, shopPhone } from "../../site.config.js";

export const site = {
  name: "Haldane Auto Care",
  /** Wordmark split used by the nav logo (2:42): "HALDANE" over the mono "AUTO CARE". */
  wordmark: { main: "HALDANE", sub: "AUTO CARE" },
  area: "Southern Minnesota (fictional)",
  phone: shopPhone,
  address: "Sample address. A live site shows the real one.",
  demoBanner: "Demo mode: nothing is sent to a real business.",
  footerDisclosure: "Demo site created by NorthStar Digital Solutions. Haldane Auto Care is a fictional business.",

  nav: [
    { label: "Services", href: "/#services" },
    { label: "How it works", href: "/#how-it-works" },
    { label: "FAQ", href: "/#faq" },
    /** Brief: the nav "Contact" link anchors to the Hours section. */
    { label: "Contact", href: "/#hours" },
  ],
  primaryCta: { label: "Book appointment", href: "/#book" },
  /** Phone sticky call bar (4:253). */
  callBar: { book: "Book a time", call: "Call now" },

  hours: siteConfig.hours,
  hoursSummary: siteConfig.hoursSummary,
};

/**
 * Services (frames define these six; they supersede the earlier list in the brief's Facts table).
 * `description` is the desktop copy, `descriptionShort` the phone copy where the frames differ.
 * `estimate` is a SAMPLE figure and always shows with "(SAMPLE)". Icons are read from Figma in a later prompt.
 */
export const services = [
  {
    id: "oil-fluids",
    number: "01",
    title: "Oil and fluids",
    description: "Oil changes, filters, coolant and brake fluid checks.",
    descriptionShort: "Oil changes, filters, coolant and brake fluid checks.",
    estimate: "EST. 30 MIN (SAMPLE)",
    figmaIcon: "23:62",
  },
  {
    id: "brakes",
    number: "02",
    title: "Brakes",
    description: "Pads, rotors, noises and soft pedals looked at the same day.",
    descriptionShort: "Pads, rotors, noises and soft pedals looked at the same day.",
    estimate: "EST. 1-2 HR (SAMPLE)",
    figmaIcon: "23:70",
  },
  {
    id: "tires-alignment",
    number: "03",
    title: "Tires and alignment",
    description: "Rotation, repair, mounting and balance, alignment checks.",
    descriptionShort: "Rotation, repair, mounting, balance and alignment checks.",
    estimate: "EST. 45 MIN (SAMPLE)",
    figmaIcon: "23:84",
  },
  {
    id: "diagnostics",
    number: "04",
    title: "Check-engine diagnostics",
    description: "Code reading plus a plain-English explanation of what it means.",
    descriptionShort: "Code reading plus a plain-English explanation.",
    estimate: "EST. 1 HR (SAMPLE)",
    figmaIcon: "23:94",
  },
  {
    id: "inspections",
    number: "05",
    title: "Inspections",
    description: "Pre-trip and pre-purchase inspections with a written list.",
    descriptionShort: "Pre-trip and pre-purchase inspections with a written list.",
    estimate: "EST. 1 HR (SAMPLE)",
    figmaIcon: "23:101",
  },
  {
    id: "battery-electrical",
    number: "06",
    title: "Battery and electrical",
    description: "Testing, replacement, charging and starting problems.",
    descriptionShort: "Testing, replacement and starting problems.",
    estimate: "EST. 30 MIN (SAMPLE)",
    figmaIcon: "23:110",
  },
];

// Guard: the service list must match the categories in site.config.js.
const ids = services.map((s) => s.id).join();
if (ids !== siteConfig.serviceCategories.join()) {
  throw new Error(`src/data/site.js services (${ids}) do not match site.config.js serviceCategories.`);
}
