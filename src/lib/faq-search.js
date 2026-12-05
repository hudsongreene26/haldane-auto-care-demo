// FAQ search (Prompt 08): a pure, dependency-free matcher over the verified entries in src/data/faq.json.
// Used by the FAQ section in the browser and by scripts/test-faq-search.mjs in Node. It only ranks existing entries:
// it never writes an answer, never evaluates the query, and the query is treated as plain words (a query that tells
// the site to "ignore its rules" is just the words "ignore" and "rules").
//
// How it works
// 1. Normalise: lower case, accents removed, anything that is not a letter or digit becomes a space, split into words.
// 2. Drop stop words and one-letter words; cap the query at MAX_TERMS meaningful words (very long text is cut).
// 3. Stem each word with a few suffix rules (brakes/brake -> "brak", changing/change -> "chang", closed -> "clos").
// 4. Score each entry: a word found in the entry's keywords counts 3, in the question 2, in the answer 1 (best one
//    only). The last word may also match as a prefix (3+ letters) at half weight, so results appear while typing.
// 5. Entries that match every word come first. If none does, entries that match at least two thirds of the words
//    (rounded up) are used instead; anything weaker is "no match". Sort by score, then file order. At most 5.

const STOP = new Set(`a about all also am an and any are as at be been but by can could did do does doing for from get
got had has have how i if im in into is it its just let me my need of off on or our please so some than that the their
them then there these this those to too us was we what which who why will with would you your yours yourself`.split(/\s+/));

export const MAX_RESULTS = 5;
export const MAX_TERMS = 12;
const MAX_QUERY_CHARS = 200;

/** Lower case, no accents, letters and digits only, split into words. */
export function words(text) {
  return String(text ?? "")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** Minimal suffix stemmer: plural, -ing, -ed, -ies, final -e. Same rules for the query and the entries. */
export function stem(w) {
  let s = w;
  if (s.length > 5 && s.endsWith("ing")) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith("ies")) s = s.slice(0, -3) + "y";
  else if (s.length > 4 && s.endsWith("ed")) s = s.slice(0, -2);
  else if (s.length > 4 && s.endsWith("es")) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
  if (s.length > 3 && s.endsWith("e")) s = s.slice(0, -1);
  return s;
}

/** The meaningful, stemmed words of a query (stop words, one-letter words and repeats removed). */
export function queryTerms(query) {
  const out = [];
  for (const w of words(String(query ?? "").slice(0, MAX_QUERY_CHARS))) {
    if (w.length < 2 || STOP.has(w)) continue;
    const s = stem(w);
    if (!out.includes(s)) out.push(s);
    if (out.length >= MAX_TERMS) break;
  }
  return out;
}

const stems = (text) => new Set(words(text).map(stem));

/** Pre-computed word sets for each entry (keywords, question, answer). */
export function indexEntries(items) {
  return items.map((item, order) => ({
    item,
    order,
    keywords: stems((item.keywords ?? []).join(" ")),
    question: stems(`${item.question} ${item.questionShort ?? ""}`),
    answer: stems(item.answer),
  }));
}

const FIELDS = [["keywords", 3], ["question", 2], ["answer", 1]];
function termWeight(entry, term, allowPrefix) {
  for (const [field, w] of FIELDS) if (entry[field].has(term)) return w;
  if (allowPrefix && term.length >= 3) {
    for (const [field, w] of FIELDS) for (const t of entry[field]) if (t.startsWith(term)) return w / 2;
  }
  return 0;
}

/**
 * Search the entries.
 * @param {string} query
 * @param {Array<object> | ReturnType<typeof indexEntries>} itemsOrIndex  faq.json `items`, or indexEntries() of them
 * @returns {{ terms: string[], results: Array<{ item: object, score: number, matched: number }> }}
 *   `terms` empty: nothing meaningful was typed (empty, only stop words): the caller shows its default list, or no
 *   match if the query was not empty.
 */
export function searchFaq(query, itemsOrIndex) {
  const index = itemsOrIndex[0]?.keywords instanceof Set ? itemsOrIndex : indexEntries(itemsOrIndex);
  const terms = queryTerms(query);
  if (!terms.length) return { terms, results: [] };
  const scored = index.map((e) => {
    let score = 0, matched = 0;
    terms.forEach((t, i) => {
      const w = termWeight(e, t, i === terms.length - 1);
      if (w > 0) { score += w; matched++; }
    });
    return { item: e.item, order: e.order, score, matched };
  }).filter((r) => r.matched > 0);

  const all = scored.filter((r) => r.matched === terms.length);
  const need = Math.ceil((terms.length * 2) / 3);
  const pool = all.length ? all : scored.filter((r) => r.matched >= need);
  pool.sort((a, b) => b.matched - a.matched || b.score - a.score || a.order - b.order);
  return { terms, results: pool.slice(0, MAX_RESULTS).map(({ item, score, matched }) => ({ item, score, matched })) };
}

/** "3 answers" / "1 answer" / "0 answers" (shown in mono capitals, 6:265 / 6:279). */
export const countLabel = (n) => `${n} ${n === 1 ? "answer" : "answers"}`;
