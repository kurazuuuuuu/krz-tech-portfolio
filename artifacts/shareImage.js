import sharp from "sharp";
import { AUTHOR_LABELS } from "./author.js";
import { CROWN_ROWS, crownDots } from "./crown.js";
import { loadTypesetter } from "./typeset.js";

export const SHARE_IMAGE = { width: 1200, height: 630 };

const COLORS = {
  ink: "#16241b",
  primary: "#4fcf72",
  primaryDeep: "#1f8f45",
  primaryText: "#1a7a3b",
  neon: "#8cff7a",
  mint: "#dff3ea",
  background: "#f3fbf6",
  surface: "#ffffff",
};
const TITLE_STEPS = [
  { size: 68, maxLines: 2 },
  { size: 60, maxLines: 2 },
  { size: 52, maxLines: 3 },
];
const DOT_RADIUS = 0.45;
const CAP_ROWS = 7;
const EXTENSION_PITCH = 7;

const CARD = { x: 64, y: 206, width: 1060, height: 374, padding: 48 };
const THEMES = {
  light: {
    background: COLORS.surface,
    title: COLORS.ink,
    extension: COLORS.primaryDeep,
    date: COLORS.primaryText,
  },
  dark: {
    background: COLORS.ink,
    title: COLORS.surface,
    extension: COLORS.neon,
    date: COLORS.mint,
  },
};

const { width: WIDTH, height: HEIGHT } = SHARE_IMAGE;

function dotGroup(dots, { x, y, pitch, fill, opacity = 1 }) {
  const circles = dots.map(
    ({ column, row }) =>
      `<circle cx="${(x + column * pitch).toFixed(1)}" cy="${(y + row * pitch).toFixed(1)}" r="${(DOT_RADIUS * pitch).toFixed(2)}"/>`,
  );
  return `<g fill="${fill}" opacity="${opacity}">${circles.join("")}</g>`;
}

function logo(typesetter, { x, y, pitch }) {
  const baseline = y + (CROWN_ROWS + 1 + CAP_ROWS) * pitch;
  return (
    dotGroup(crownDots(), { x, y, pitch, fill: COLORS.ink, opacity: 0.6 }) +
    dotGroup(typesetter.dots("ARTIFACTS"), { x, y: baseline, pitch, fill: COLORS.ink })
  );
}

function canvas(slope, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
<defs><pattern id="dots" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="13" cy="13" r="3" fill="${COLORS.primary}" opacity=".22"/></pattern></defs>
<rect width="100%" height="100%" fill="${COLORS.background}"/><rect width="100%" height="100%" fill="url(#dots)"/>
<polygon points="0,0 ${WIDTH},0 ${WIDTH},${slope.right} 0,${slope.left}" fill="${COLORS.primary}"/>
${body}</svg>`;
}

function authorPill(typesetter, author, { x, baseline, color }) {
  if (!author) return "";
  const label = AUTHOR_LABELS[author];
  const size = 30;
  const padding = 20;
  const width = typesetter.measure(label, size) + padding * 2;
  return `<rect x="${x}" y="${baseline - 38}" width="${width}" height="48" rx="24" fill="none" stroke="${color}" stroke-width="4"/>
${typesetter.textPath(label, { x: x + padding, y: baseline - 3, size, fill: color })}`;
}

const toPng = (svg) => sharp(Buffer.from(svg)).png({ palette: true }).toBuffer();

const typesetters = new Map();

function getTypesetter(root) {
  if (!typesetters.has(root)) typesetters.set(root, loadTypesetter(root));
  return typesetters.get(root);
}

export async function renderIndexShareImage(root) {
  const typesetter = await getTypesetter(root);
  const label = typesetter.textPath("なんでも置き場", {
    x: 90,
    y: 470,
    size: 48,
    fill: COLORS.ink,
  });
  return toPng(
    canvas({ left: 600, right: 430 }, logo(typesetter, { x: 90, y: 92, pitch: 16 }) + label),
  );
}

function titlePaths(typesetter, { title, slug }, { x, y, width, steps, fill }) {
  const { size, lines } = typesetter.fit(
    typesetter.supported(title) || typesetter.supported(slug) || "Artifacts",
    { steps, width },
  );
  const lineHeight = size * 1.28;
  return lines
    .map((line, index) =>
      typesetter.textPath(line, { x, y: y + size * 0.88 + index * lineHeight, size, fill }),
    )
    .join("");
}

function entryMeta(
  typesetter,
  { date, extension, author },
  theme,
  { left, right, bottom, dateSize },
) {
  const extensionLabel = `.${extension.slice(0, 12)}`;
  const extensionWidth = typesetter.dotsWidth(extensionLabel) * EXTENSION_PITCH;
  const dateText = date.replaceAll("-", ".");
  return `${dotGroup(typesetter.dots(extensionLabel), { x: left, y: bottom, pitch: EXTENSION_PITCH, fill: theme.extension })}
${authorPill(typesetter, author, { x: left + extensionWidth + 24, baseline: bottom, color: theme.title })}
${typesetter.textPath(dateText, { x: right - typesetter.measure(dateText, dateSize), y: bottom, size: dateSize, fill: theme.date })}`;
}

function card({ x, y, width, height }, theme) {
  const frame = `x="${x}" y="${y}" width="${width}" height="${height}" rx="30"`;
  return `<rect ${frame} fill="${COLORS.primary}" stroke="${COLORS.primary}" stroke-width="5" transform="translate(14 14)"/>
<rect ${frame} fill="${theme.background}" stroke="${COLORS.ink}" stroke-width="5"/>`;
}

const themeOf = (entry) => (entry.category === "html" ? THEMES.dark : THEMES.light);

export async function renderEntryShareImage(root, entry) {
  const typesetter = await getTypesetter(root);
  const theme = themeOf(entry);
  const left = CARD.x + CARD.padding;
  const right = CARD.x + CARD.width - CARD.padding;
  const bottom = CARD.y + CARD.height - CARD.padding;
  return toPng(
    canvas(
      { left: 500, right: 330 },
      `${logo(typesetter, { x: CARD.x, y: 44, pitch: 7.4 })}
${card(CARD, theme)}
${titlePaths(typesetter, entry, { x: left, y: CARD.y + CARD.padding, width: right - left, steps: TITLE_STEPS, fill: theme.title })}
${entryMeta(typesetter, entry, theme, { left, right, bottom, dateSize: 36 })}`,
    ),
  );
}

const PHOTO_CARD = { x: 64, y: 380, width: 1060, height: 200, padding: 40 };
const PHOTO_TITLE_STEPS = [
  { size: 52, maxLines: 1 },
  { size: 44, maxLines: 1 },
  { size: 38, maxLines: 2 },
];
const PHOTO_BADGE = { x: 40, y: 36, width: 300, height: 126 };

function photoOverlay(typesetter, entry) {
  const theme = themeOf(entry);
  const { x, y, width, height, padding } = PHOTO_CARD;
  const badge = PHOTO_BADGE;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
<rect width="100%" height="100%" fill="none" stroke="${COLORS.primary}" stroke-width="24"/>
<rect x="${badge.x}" y="${badge.y}" width="${badge.width}" height="${badge.height}" rx="24" fill="${COLORS.surface}" stroke="${COLORS.ink}" stroke-width="5"/>
${logo(typesetter, { x: badge.x + 24, y: badge.y + 20, pitch: 4.6 })}
${card(PHOTO_CARD, theme)}
${titlePaths(typesetter, entry, { x: x + padding, y: y + 30, width: width - padding * 2, steps: PHOTO_TITLE_STEPS, fill: theme.title })}
${entryMeta(typesetter, entry, theme, { left: x + padding, right: x + width - padding, bottom: y + height - 30, dateSize: 30 })}
</svg>`;
}

export async function renderPhotoShareImage(root, path, entry) {
  const typesetter = await getTypesetter(root);
  const photo = await sharp(path)
    .autoOrient()
    .resize(WIDTH, HEIGHT, { fit: "cover" })
    .flatten({ background: COLORS.surface })
    .toBuffer();
  return sharp(photo)
    .composite([{ input: Buffer.from(photoOverlay(typesetter, entry)) }])
    .jpeg({ quality: 82 })
    .toBuffer();
}
