export const AUTHOR_LABELS = { ai: "@AI", human: "@Human" };

const LABELED_CATEGORIES = ["md", "html"];

export function parseAuthor(value) {
  const author = String(value ?? "")
    .trim()
    .toLowerCase();
  return Object.hasOwn(AUTHOR_LABELS, author) ? author : null;
}

export function requireAuthors(entries) {
  const unlabeled = entries.filter(
    (entry) => LABELED_CATEGORIES.includes(entry.category) && !entry.draft && !entry.author,
  );
  if (!unlabeled.length) return;
  const names = unlabeled.map(({ date, slug, category }) => `${date}-${slug} (${category})`);
  throw new Error(
    `artifacts: 書き手を ai か human で指定してください（Markdown は先頭に author: ai、HTML は <meta name="artifacts-author" content="ai">）: ${names.join(", ")}`,
  );
}
