// FAQ search in the browser (Prompt 08). Plain DOM, no dependencies.
// The query is only ever passed to the pure matcher (src/lib/faq-search.js) and never shown back, evaluated,
// inserted as markup, sent anywhere, stored or logged. Results are clones of a <template> filled with textContent.
import faq from "../data/faq.json";
import { searchFaq, indexEntries, countLabel } from "../lib/faq-search.js";

/** @param {HTMLElement | null} root  section[data-faq] */
export function initFaq(root) {
  if (!root) return;
  const $ = (sel) => root.querySelector(sel);
  const input = /** @type {HTMLInputElement} */ ($("[data-faq-input]"));
  const clear = $("[data-faq-clear]");
  const list = $("[data-faq-list]");
  const count = $("[data-faq-count]");
  const featured = $("[data-faq-default]");
  const results = $("[data-faq-results]");
  const none = $("[data-faq-none]");
  const template = /** @type {HTMLTemplateElement} */ ($("[data-faq-template]"));
  if (!input || !template) return;
  const index = indexEntries(faq.items);

  // Keep the list at least as tall as the featured list, so fewer results never pull the next section up.
  function reserve() {
    if (!featured.hidden) {
      list.style.minHeight = "";
      list.style.minHeight = `${Math.ceil(list.getBoundingClientRect().height)}px`;
    }
  }

  function item(entry, open) {
    const node = /** @type {HTMLDetailsElement} */ (template.content.firstElementChild.cloneNode(true));
    node.querySelector("[data-q]").textContent = entry.question;
    node.querySelector("[data-q-short]").textContent = entry.questionShort ?? "";
    node.querySelector("[data-a]").textContent = entry.answer;
    node.open = open;
    return node;
  }

  let last = null;
  function update() {
    const query = input.value;
    clear.hidden = query === "";
    if (!query.trim()) {
      if (last === "") return;
      last = "";
      featured.hidden = false;
      results.hidden = true;
      none.hidden = true;
      results.replaceChildren();
      count.textContent = "";
      return;
    }
    const { results: found } = searchFaq(query, index);
    const key = found.map((r) => r.item.id).join(",") || "none";
    if (key === last) return;           // same answers: leave the list (and anything the visitor opened) alone
    last = key;
    featured.hidden = true;
    results.replaceChildren(...found.map((r, i) => item(r.item, i === 0)));
    results.hidden = found.length === 0;
    none.hidden = found.length !== 0;
    count.textContent = countLabel(found.length);
  }

  function reset() {
    input.value = "";
    update();
    input.focus();
  }

  input.addEventListener("input", update);
  input.addEventListener("search", update);          // some browsers' own clear action
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && input.value !== "") { e.preventDefault(); reset(); }
  });
  clear.addEventListener("click", reset);

  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => reserve()) : null;
  document.fonts?.ready.then(() => { reserve(); ro?.observe(featured); });
  update();                                          // a value restored by the browser (back / forward)
}
