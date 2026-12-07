const normalize = (text) => text.normalize("NFKC").toLowerCase();

export function matches(entry, { q, kind, tag }) {
  if (kind && entry.kind !== kind) return false;
  if (tag && !entry.tags.includes(tag)) return false;
  const text = normalize(entry.text);
  return normalize(q)
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export function readFilter(search) {
  const params = new URLSearchParams(search);
  return {
    q: params.get("q") ?? "",
    kind: params.get("kind") ?? "",
    tag: params.get("tag") ?? "",
  };
}

export function writeFilter(filter) {
  const params = new URLSearchParams(Object.entries(filter).filter(([, value]) => value));
  return params.size ? `?${params}` : "";
}
