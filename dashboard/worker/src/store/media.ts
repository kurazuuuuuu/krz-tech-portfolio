import { AppError, conflict, fieldError } from "@krz/observability";
import { nowIso, sha256Hex } from "../util";

export interface MediaRow {
  id: string;
  r2_key: string;
  filename: string;
  content_type: string;
  bytes: number;
  width: number | null;
  height: number | null;
  sha256: string;
  created_at: string;
  created_by: string;
}

export interface MediaMeta {
  id: string;
  filename: string;
  content_type: string;
  bytes: number;
  width: number | null;
  height: number | null;
  sha256: string;
  created_at: string;
  created_by: string;
  url: string;
}

export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;

interface Detected {
  ext: string;
  contentType: string;
  width: number | null;
  height: number | null;
}

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32be = (b: Uint8Array, i: number) =>
  ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

function startsWith(b: Uint8Array, sig: number[], offset = 0) {
  return sig.every((value, index) => b[offset + index] === value);
}

function ascii(b: Uint8Array, start: number, length: number) {
  return String.fromCharCode(...b.slice(start, start + length));
}

function pngSize(b: Uint8Array) {
  return { width: u32be(b, 16), height: u32be(b, 20) };
}

function jpegSize(b: Uint8Array) {
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = b[i + 1];
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const length = u16be(b, i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: u16be(b, i + 5), width: u16be(b, i + 7) };
    }
    if (length < 2) break;
    i += 2 + length;
  }
  return { width: null, height: null };
}

function webpSize(b: Uint8Array) {
  const chunk = ascii(b, 12, 4);
  if (chunk === "VP8X") {
    const width = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
    const height = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
    return { width, height };
  }
  if (chunk === "VP8 ") {
    return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return { width: null, height: null };
}

export function detectImage(bytes: Uint8Array): Detected | null {
  if (bytes.length >= 24 && startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { ext: "png", contentType: "image/png", ...pngSize(bytes) };
  }
  if (bytes.length >= 4 && startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return { ext: "jpg", contentType: "image/jpeg", ...jpegSize(bytes) };
  }
  if (bytes.length >= 10 && (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a")) {
    return {
      ext: "gif",
      contentType: "image/gif",
      width: u16le(bytes, 6),
      height: u16le(bytes, 8),
    };
  }
  if (bytes.length >= 16 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") {
    return { ext: "webp", contentType: "image/webp", ...webpSize(bytes) };
  }
  if (
    bytes.length >= 12 &&
    ascii(bytes, 4, 4) === "ftyp" &&
    ["avif", "avis"].includes(ascii(bytes, 8, 4))
  ) {
    return { ext: "avif", contentType: "image/avif", width: null, height: null };
  }
  return null;
}

export function decodeBase64Input(data: string): Uint8Array {
  const comma = data.indexOf(",");
  const base64 = data.startsWith("data:") && comma >= 0 ? data.slice(comma + 1) : data;
  let binary: string;
  try {
    binary = atob(base64.replace(/\s+/g, ""));
  } catch {
    throw fieldError("data", "invalid_format", "画像データを base64 として読めませんでした。");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export interface ValidatedMedia {
  bytes: Uint8Array;
  filename: string;
  contentType: string;
  ext: string;
  width: number | null;
  height: number | null;
  sha256: string;
}

export async function validateMedia(input: {
  filename: string;
  content_type?: string;
  data: string;
}): Promise<ValidatedMedia> {
  const filename = (input.filename ?? "").normalize("NFC");
  if (
    !filename ||
    filename.length > 200 ||
    /[/\\\u0000-\u001f\u007f]/.test(filename) ||
    filename.startsWith(".")
  ) {
    fieldError("filename", "invalid_format", "ファイル名は拡張子を含む安全な名前にしてください。");
  }
  const bytes = decodeBase64Input(input.data ?? "");
  if (bytes.length === 0) fieldError("data", "too_small", "空のファイルはアップロードできません。");
  if (bytes.length > MAX_MEDIA_BYTES) {
    throw new AppError(
      "payload_too_large",
      "画像は 5 MB 以下に縮小してからアップロードしてください。",
    );
  }
  const head = new TextDecoder().decode(bytes.slice(0, 512)).trimStart();
  if (/^<(\?xml|svg)\b/i.test(head) || head.toLowerCase().includes("<svg")) {
    throw new AppError(
      "unsupported_media_type",
      "SVG はセキュリティ上の理由でアップロードできません。PNG や WebP を使ってください。",
    );
  }
  const detected = detectImage(bytes);
  if (!detected) {
    throw new AppError(
      "unsupported_media_type",
      "PNG・JPEG・GIF・WebP・AVIF の画像だけアップロードできます。",
    );
  }
  if (input.content_type && input.content_type !== detected.contentType) {
    fieldError("content_type", "invalid_value", "Content-Type が画像の中身と一致しません。");
  }
  if (detected.width !== null && (detected.width <= 0 || detected.width > 12000)) {
    fieldError("data", "too_big", "画像の幅が大きすぎます。12000px 以下にしてください。");
  }
  if (detected.height !== null && (detected.height <= 0 || detected.height > 12000)) {
    fieldError("data", "too_big", "画像の高さが大きすぎます。12000px 以下にしてください。");
  }
  const sha256 = await sha256Hex(bytes);
  return {
    bytes,
    filename,
    contentType: detected.contentType,
    ext: detected.ext,
    width: detected.width,
    height: detected.height,
    sha256,
  };
}

function toMeta(row: MediaRow): MediaMeta {
  return {
    id: row.id,
    filename: row.filename,
    content_type: row.content_type,
    bytes: row.bytes,
    width: row.width,
    height: row.height,
    sha256: row.sha256,
    created_at: row.created_at,
    created_by: row.created_by,
    url: `/api/v1/media/${row.id}/content`,
  };
}

export async function uploadMedia(
  db: D1Database,
  bucket: R2Bucket,
  input: { filename: string; content_type?: string; data: string },
  actor: string,
): Promise<MediaMeta> {
  const validated = await validateMedia(input);
  const r2Key = `${validated.sha256}.${validated.ext}`;
  const existing = await db
    .prepare("SELECT * FROM media WHERE r2_key = ? AND filename = ?")
    .bind(r2Key, validated.filename)
    .first<MediaRow>();
  if (existing) return toMeta(existing);
  const id = crypto.randomUUID();
  const now = nowIso();
  await bucket.put(r2Key, validated.bytes, {
    httpMetadata: { contentType: validated.contentType },
  });
  await db
    .prepare(
      `INSERT INTO media (id, r2_key, filename, content_type, bytes, width, height, sha256, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      r2Key,
      validated.filename,
      validated.contentType,
      validated.bytes.length,
      validated.width,
      validated.height,
      validated.sha256,
      now,
      actor,
    )
    .run();
  const row = await db.prepare("SELECT * FROM media WHERE id = ?").bind(id).first<MediaRow>();
  return toMeta(row!);
}

export async function listMedia(db: D1Database): Promise<MediaMeta[]> {
  const rows = await db.prepare("SELECT * FROM media ORDER BY created_at DESC").all<MediaRow>();
  return rows.results.map(toMeta);
}

export async function getMedia(db: D1Database, id: string): Promise<MediaRow> {
  const row = await db.prepare("SELECT * FROM media WHERE id = ?").bind(id).first<MediaRow>();
  if (!row) throw new AppError("not_found", "指定されたメディアが見つかりません。");
  return row;
}

export async function deleteMedia(db: D1Database, bucket: R2Bucket, id: string): Promise<void> {
  const row = await getMedia(db, id);
  const referenced = await db
    .prepare(
      `SELECT 1 AS ok FROM revision_media rm
       WHERE rm.media_id = ? AND rm.revision_id IN (SELECT revision_id FROM publish_events WHERE revision_id IS NOT NULL)
       LIMIT 1`,
    )
    .bind(id)
    .first();
  if (referenced) {
    throw conflict("このメディアは公開履歴から参照されているため削除できません。");
  }
  await db.prepare("DELETE FROM media WHERE id = ?").bind(id).run();
  const remaining = await db
    .prepare("SELECT 1 AS ok FROM media WHERE r2_key = ? LIMIT 1")
    .bind(row.r2_key)
    .first();
  if (!remaining) await bucket.delete(row.r2_key);
}

export async function readMediaObject(bucket: R2Bucket, row: MediaRow): Promise<R2ObjectBody> {
  const object = await bucket.get(row.r2_key);
  if (!object)
    throw new AppError(
      "dependency_unavailable",
      "メディアの保存先からファイルを取得できませんでした。",
    );
  return object;
}
