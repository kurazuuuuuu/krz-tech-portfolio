import { encodePath, escapeHtml, isRemote } from "./html.js";
import { SHARE_IMAGE } from "./shareImage.js";

export const SITE_NAME = "Krz-Tech Artifacts";
export const ORIGIN = "https://artifacts.krz-tech.net";
export const INDEX_SHARE_IMAGE = "_og.png";

export const pathOf = (entry) => `/${encodePath(entry.slug)}/`;

export const markdownPath = (entry) => `${entry.slug}.md`;

export const modifiedDate = (entry) => entry.updated ?? entry.date;

export function shareImagePath(entry) {
  if (entry.thumbnail?.url) return null;
  return `_og/${entry.slug}.${entry.thumbnail ? "jpg" : "png"}`;
}

function shareImage(entry) {
  const path = shareImagePath(entry);
  return path
    ? { url: `${ORIGIN}/${encodePath(path)}`, ...SHARE_IMAGE }
    : { url: entry.thumbnail.url };
}

function imageTags({ url, width, height }, alt) {
  return [
    ["og:image", url],
    ...(width
      ? [
          ["og:image:width", String(width)],
          ["og:image:height", String(height)],
        ]
      : []),
    ["og:image:alt", alt],
  ];
}

function socialTags({ type, title, description, path, image }) {
  return [
    ["og:site_name", SITE_NAME],
    ["og:locale", "ja_JP"],
    ["og:type", type],
    ["og:title", title],
    ["og:description", description],
    ["og:url", ORIGIN + path],
    ...imageTags(image, title),
    ["twitter:card", "summary_large_image"],
  ].filter(([, content]) => content);
}

export const indexSocialTags = (title, description) =>
  socialTags({
    type: "website",
    title,
    description,
    path: "/",
    image: { url: `${ORIGIN}/${INDEX_SHARE_IMAGE}`, ...SHARE_IMAGE },
  });

export const entrySocialTags = (entry) => [
  ...socialTags({
    type: "article",
    title: entry.title,
    description: entry.excerpt,
    path: pathOf(entry),
    image: shareImage(entry),
  }),
  ["article:published_time", `${entry.date}T00:00:00+09:00`],
  ...(entry.updated ? [["article:modified_time", `${entry.updated}T00:00:00+09:00`]] : []),
];

export function structuredData(entry) {
  const person = { "@type": "Person", name: "くらず", url: "https://krz-tech.net/" };
  const url = ORIGIN + pathOf(entry);
  const data = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: entry.title,
    description: entry.excerpt || undefined,
    datePublished: `${entry.date}T00:00:00+09:00`,
    dateModified: `${modifiedDate(entry)}T00:00:00+09:00`,
    author:
      entry.author === "ai" ? { "@type": "Organization", name: SITE_NAME, url: ORIGIN } : person,
    publisher: person,
    image: shareImage(entry).url,
    url,
    mainEntityOfPage: url,
    inLanguage: "ja",
  };
  return `<script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>`;
}

export function missingSocialTags(entry) {
  const written = new Set(entry.metaNames);
  const hasUsableImage = Boolean(entry.image) && isRemote(entry.image);
  return entrySocialTags(entry).filter(([name]) =>
    name.startsWith("og:image") ? !hasUsableImage : !written.has(name),
  );
}

export const renderSocialTags = (tags) =>
  tags
    .map(([name, content]) => {
      const attribute = name.startsWith("twitter:") ? "name" : "property";
      return `<meta ${attribute}="${name}" content="${escapeHtml(content)}" />`;
    })
    .join("");
