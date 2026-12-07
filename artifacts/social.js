import { encodePath, escapeHtml } from "./html.js";
import { SHARE_IMAGE } from "./shareImage.js";

export const SITE_NAME = "Krz-Tech Artifacts";
export const ORIGIN = "https://artifacts.krz-tech.net";
export const INDEX_SHARE_IMAGE = "_og.png";

export const pathOf = (entry) => `/${encodePath(entry.slug)}/`;

export function shareImagePath(entry) {
  if (entry.thumbnail?.url) return null;
  return `_og/${entry.slug}.${entry.thumbnail ? "jpg" : "png"}`;
}

function shareImageUrl(entry) {
  const path = shareImagePath(entry);
  return path ? `${ORIGIN}/${encodePath(path)}` : entry.thumbnail.url;
}

function imageTags(url, alt) {
  const isGenerated = url.startsWith(`${ORIGIN}/`);
  return [
    ["og:image", url],
    ...(isGenerated
      ? [
          ["og:image:width", String(SHARE_IMAGE.width)],
          ["og:image:height", String(SHARE_IMAGE.height)],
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
    image: `${ORIGIN}/${INDEX_SHARE_IMAGE}`,
  });

export const entrySocialTags = (entry) => [
  ...socialTags({
    type: "article",
    title: entry.title,
    description: entry.excerpt,
    path: pathOf(entry),
    image: shareImageUrl(entry),
  }),
  ["article:published_time", `${entry.date}T00:00:00+09:00`],
];

export function missingSocialTags(entry) {
  const written = new Set(entry.metaNames);
  return entrySocialTags(entry).filter(
    ([name]) => !written.has(name) && !(name.startsWith("og:image") && written.has("og:image")),
  );
}

export const renderSocialTags = (tags) =>
  tags
    .map(([name, content]) => {
      const attribute = name.startsWith("twitter:") ? "name" : "property";
      return `<meta ${attribute}="${name}" content="${escapeHtml(content)}" />`;
    })
    .join("");
