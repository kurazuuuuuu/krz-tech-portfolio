import { readFile } from "node:fs/promises";
import { join } from "node:path";
import opentype from "opentype.js";

const FONT_FILES = {
  text: "zen-maru-gothic/files/zen-maru-gothic-japanese-700-normal.woff",
  doto: "doto/files/doto-latin-900-normal.woff",
};
const NO_LINE_START =
  /^[、。，．・：；！？!?,.:;)\]}）」』】〉》”’ーぁぃぅぇぉっゃゅょァィゥェォッャュョ々〜～…%]/u;
const NO_LINE_END = /[([{（「『【〈《“‘]$/u;
const ELLIPSIS = "…";
const DOTO_GRID = 10;

async function loadFont(root, file) {
  const bytes = await readFile(join(root, "node_modules/@fontsource", file));
  return opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

const PATH_POINTS = { M: [""], L: [""], Q: ["1", ""], C: ["1", "2", ""], Z: [] };

const pathData = ({ commands }) =>
  commands
    .map((command) => {
      const points = PATH_POINTS[command.type].map(
        (suffix) => `${command[`x${suffix}`].toFixed(2)} ${command[`y${suffix}`].toFixed(2)}`,
      );
      return command.type + points.join(" ");
    })
    .join("");

function contoursOf({ commands }) {
  const contours = [];
  for (const { type, x, y } of commands) {
    if (type === "M") contours.push([]);
    if (type !== "Z") contours.at(-1).push({ x, y });
  }
  return contours;
}

const segmenter = new Intl.Segmenter("ja", { granularity: "word" });

function splitWords(text) {
  const words = [];
  for (const { segment } of segmenter.segment(text)) {
    const previous = words.at(-1);
    if (previous && (NO_LINE_START.test(segment) || NO_LINE_END.test(previous))) {
      words[words.length - 1] += segment;
    } else {
      words.push(segment);
    }
  }
  return words;
}

export async function loadTypesetter(root) {
  const text = await loadFont(root, FONT_FILES.text);
  const doto = await loadFont(root, FONT_FILES.doto);

  const supported = (value) =>
    [...value.normalize("NFC").replace(/\s+/g, " ")]
      .filter((char) => text.charToGlyphIndex(char) > 0)
      .join("")
      .trim();

  const advance = (char) => text.charToGlyph(char).advanceWidth / text.unitsPerEm;
  const measure = (value, size) =>
    [...value].reduce((width, char) => width + advance(char), 0) * size;

  function wrap(value, size, width) {
    const lines = [""];
    const append = (part) => {
      const line = lines.at(-1) + part;
      if (lines.at(-1) === "" || measure(line.trimEnd(), size) <= width) {
        lines[lines.length - 1] = line;
      } else {
        lines.push(part.trimStart());
      }
    };
    for (const word of splitWords(value)) {
      if (measure(word, size) <= width) append(word);
      else for (const char of word) append(char);
    }
    return lines.map((line) => line.trim());
  }

  function fit(value, { sizes, width, maxLines }) {
    for (const size of sizes) {
      const lines = wrap(value, size, width);
      if (lines.length <= maxLines) return { size, lines };
    }
    const size = sizes.at(-1);
    const lines = wrap(value, size, width).slice(0, maxLines);
    let last = [...lines.at(-1)];
    while (last.length && measure(last.join("") + ELLIPSIS, size) > width) last = last.slice(0, -1);
    return { size, lines: [...lines.slice(0, -1), last.join("") + ELLIPSIS] };
  }

  function textPath(value, { x, y, size, fill }) {
    let cursor = x;
    const paths = [...value].map((char) => {
      const path = pathData(text.charToGlyph(char).getPath(cursor, y, size));
      cursor += advance(char) * size;
      return path;
    });
    return `<path d="${paths.join("")}" fill="${fill}"/>`;
  }

  function dots(value) {
    let offset = 0;
    const centers = [];
    for (const char of value) {
      if (doto.charToGlyphIndex(char) === 0) continue;
      const glyph = doto.charToGlyph(char);
      for (const contour of contoursOf(glyph.getPath(0, 0, DOTO_GRID))) {
        const middle = (axis) => {
          const values = contour.map((point) => point[axis]);
          return (Math.min(...values) + Math.max(...values)) / 2;
        };
        centers.push({ column: offset + middle("x"), row: middle("y") });
      }
      offset += (glyph.advanceWidth / doto.unitsPerEm) * DOTO_GRID;
    }
    return centers;
  }

  return { supported, measure, fit, textPath, dots };
}
