// JSON-LD for Home (Prompt 10), built at build time from site.config.js (hours: the same `hours` export the status line,
// the Hours section and the footer read; no second copy). schema.org type AutoRepair (Thing > Organization / Place >
// LocalBusiness > AutomotiveBusiness > AutoRepair), properties checked against schema.org on 2026-11-30.
//
// DEMO ONLY. Haldane Auto Care is fictional. A live client site replaces this with confirmed facts (real name, address,
// url, hours, phone) and never adds ratings, reviews or a price range that the client has not confirmed.
// Deliberately absent: address, url, image, aggregateRating, review, priceRange.
import { hours, shopPhone } from "../../site.config.js";

const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const time = (hhmm) => `${hhmm}:00`; // schema.org Time; its examples use hh:mm:ss

/** Group days with the same open/close into one OpeningHoursSpecification each (closed days are left out). */
export function openingHoursSpecification(list = hours) {
  const groups = new Map();
  for (const d of list) {
    if (!d.open || !d.close) continue;
    const key = `${d.open}-${d.close}`;
    if (!groups.has(key)) groups.set(key, { open: d.open, close: d.close, days: [] });
    groups.get(key).days.push(DAY[d.day]);
  }
  return [...groups.values()].map((g) => ({
    "@type": "OpeningHoursSpecification",
    dayOfWeek: g.days.map((d) => `https://schema.org/${d}`),
    opens: time(g.open),
    closes: time(g.close),
  }));
}

/** E.164-style "+1-507-555-0177" from the tel: href (sample 555 number). */
const telephone = shopPhone.href.replace(/^tel:\+1(\d{3})(\d{3})(\d{4})$/, "+1-$1-$2-$3");

export function homeJsonLd(name) {
  return {
    "@context": "https://schema.org",
    "@type": "AutoRepair",
    name,
    description: `${name} is a fictional auto repair shop, a portfolio demo by NorthStar Digital Solutions. It is not a real business.`,
    telephone,
    openingHoursSpecification: openingHoursSpecification(),
    areaServed: "Southern Minnesota (fictional)",
  };
}
