// Sample reviews (Figma 21:93 / 22:92). Build guard: every entry must carry `sample: true`, so an unlabeled
// review can never ship in demo mode. A live site replaces this file with approved, real reviews only.
import reviews from "./reviews.json";

const unlabeled = reviews.filter((r) => r.sample !== true);
if (unlabeled.length) {
  throw new Error(
    `src/data/reviews.json: every review must have "sample": true (demo rule). Missing on: ${unlabeled.map((r) => r.id ?? "(no id)").join(", ")}.`,
  );
}

export { reviews };

export const reviewsCopy = {
  eyebrow: "REVIEWS (SAMPLES)",
  title: "What customers say",
  note: "SAMPLE REVIEWS FOR ILLUSTRATION. A LIVE SITE SHOWS APPROVED, REAL REVIEWS ONLY.",
};
