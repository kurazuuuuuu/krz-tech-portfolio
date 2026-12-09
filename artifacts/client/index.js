import { matches, readFilter, writeFilter } from "./filter.js";

const form = document.querySelector(".filters");
const input = form.elements.q;
const pills = [...form.querySelectorAll("[data-filter]")];
const status = document.querySelector(".status");
const list = document.querySelector(".cards");
function searchableText(card) {
  const copy = card.cloneNode(true);
  copy.querySelector(".author")?.remove();
  return copy.textContent;
}

const entries = [...list.children].map((element) => ({
  element,
  slug: element.dataset.slug,
  order: Number(element.dataset.order),
  kind: element.dataset.kind,
  author: element.dataset.author,
  tags: JSON.parse(element.dataset.tags),
  text: searchableText(element),
  visible: true,
}));
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

for (const [index, { element }] of entries.entries()) {
  element.style.setProperty("--card-name", `card-${index}`);
}

// サーバーはピン留めを上にした並びで出す。絞り込み中はピン留めを無視して新しい順に戻す。
const pinnedOrder = entries.map(({ element }) => element);
const dateOrder = entries.toSorted((a, b) => a.order - b.order).map(({ element }) => element);
let filtering = false;

const filter = readFilter(location.search);
let searchIndex;
let currentTransition;

function showVisibleCards() {
  for (const entry of entries) entry.element.hidden = !entry.visible;
  const order = filtering ? dateOrder : pinnedOrder;
  if (order.some((element, index) => list.children[index] !== element)) list.append(...order);
  list.classList.toggle("is-filtered", filtering);
}

function animateCards() {
  if (!document.startViewTransition || reducedMotion.matches) {
    showVisibleCards();
    return;
  }
  const root = document.documentElement;
  root.classList.add("is-filtering");
  const transition = document.startViewTransition(showVisibleCards);
  currentTransition = transition;
  const reset = () => {
    if (currentTransition === transition) root.classList.remove("is-filtering");
  };
  transition.ready.catch(() => {});
  transition.finished.then(reset, reset);
}

function apply({ animate = true } = {}) {
  let count = 0;
  const query = writeFilter(filter);
  let changed = Boolean(query) !== filtering;
  filtering = Boolean(query);
  for (const entry of entries) {
    const visible = matches(entry, filter);
    changed ||= visible !== entry.visible;
    entry.visible = visible;
    if (visible) count++;
  }
  if (changed && animate) animateCards();
  else if (changed) showVisibleCards();
  for (const pill of pills) {
    pill.setAttribute("aria-pressed", String(filter[pill.dataset.filter] === pill.dataset.value));
  }
  status.textContent = query ? (count ? `${count}件` : "見つかりませんでした") : "";
  history.replaceState(history.state, "", location.pathname + query + location.hash);
}

async function loadSearchIndex() {
  const response = await fetch(list.dataset.search);
  if (!response.ok) throw new Error(`search index: ${response.status}`);
  const texts = await response.json();
  for (const entry of entries) entry.text += ` ${texts[entry.slug] ?? ""}`;
  if (filter.q) apply();
}

function ensureSearchIndex() {
  searchIndex ??= loadSearchIndex().catch((error) => {
    searchIndex = undefined;
    console.error(error);
  });
}

input.value = filter.q;
input.addEventListener("focus", ensureSearchIndex);
function search() {
  filter.q = input.value.trim();
  ensureSearchIndex();
  apply();
}

input.addEventListener("input", (event) => {
  if (!event.isComposing) search();
});
input.addEventListener("compositionend", search);
form.addEventListener("submit", (event) => event.preventDefault());
for (const pill of pills) {
  pill.addEventListener("click", () => {
    const { filter: key, value } = pill.dataset;
    filter[key] = filter[key] === value ? "" : value;
    apply();
  });
}

if (filter.q) ensureSearchIndex();
apply({ animate: false });
