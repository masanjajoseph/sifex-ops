import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { chmod, mkdir, open, rename, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { SIGNATURE_STANDARD } from "./signature-standard";

export const ALLOWED_FOLDERS = [
  "signatures",
  "seals",
  "avatars",
  "images",
  "documents",
  "videos",
] as const;

export type StorageFolder = (typeof ALLOWED_FOLDERS)[number];

const FOLDER_SET = new Set<string>(ALLOWED_FOLDERS);

const UUID_FILE_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{2,5}$/i;

const LOCAL_URL_RE =
  /^\/api\/files\/([a-z]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{2,5})(?:\?[^\s]*)?$/i;

export const EXT_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  mp4: "video/mp4",
  webm: "video/webm",
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  txt: "text/plain",
};

const INLINE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "mp4", "webm"]);

export const MAX_UPLOAD_BYTES = 110 * 1024 * 1024;

export function isStorageFolder(value: string): value is StorageFolder {
  return FOLDER_SET.has(value);
}

export function storageRoot(): string {
  const configured = process.env.SIFEX_STORAGE_DIR?.trim();
  const root = path.resolve(
    configured ||
      (process.env.NODE_ENV === "production"
        ? "/var/lib/sifex/uploads"
        : path.join(os.tmpdir(), "sifex-uploads")),
  );
  if (root === path.parse(root).root) {
    throw new Error("Invalid SIFEX_STORAGE_DIR: refusing filesystem root");
  }
  return root;
}

export function folderForKind(kind: string): StorageFolder | null {
  switch (kind) {
    case "signature":
      return "signatures";
    case "seal":
      return "seals";
    case "avatar":
      return "avatars";
    case "image":
      return "images";
    case "document":
      return "documents";
    case "video":
      return "videos";
    default:
      return null;
  }
}

export function maxBytesForFolder(folder: StorageFolder): number {
  switch (folder) {
    // Raw phone photos can be large; sharp re-encodes and bounds them to small PNGs.
    case "signatures":
    case "seals":
      return 10 * 1024 * 1024;
    case "avatars":
      return 10 * 1024 * 1024;
    case "images":
      return 15 * 1024 * 1024;
    case "documents":
      return 20 * 1024 * 1024;
    case "videos":
      return 100 * 1024 * 1024;
  }
}

export function isLocalFileRef(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = LOCAL_URL_RE.exec(value);
  if (!match) return false;
  const [folder] = match[1].split("/");
  return FOLDER_SET.has(folder.toLowerCase());
}

/** Validate a relative storage key ("<folder>/<uuid>.<ext>") and return an absolute path inside STORAGE_ROOT. */
export function resolveStorageKey(key: string): {
  fullPath: string;
  ext: string;
  folder: StorageFolder;
} | null {
  if (typeof key !== "string" || key.includes("\0") || key.includes("\\") || key.includes("..")) {
    return null;
  }
  const parts = key.split("/");
  if (parts.length !== 2) return null;
  const [folderRaw, fileName] = parts;
  const folder = folderRaw.toLowerCase();
  if (!isStorageFolder(folder) || !UUID_FILE_RE.test(fileName)) return null;
  const ext = fileName.split(".").pop()!.toLowerCase();
  if (!(ext in EXT_MIME)) return null;

  const root = storageRoot();
  const folderDir = path.resolve(root, folder);
  const fullPath = path.resolve(folderDir, fileName);
  if (!fullPath.startsWith(folderDir + path.sep)) return null;
  return { fullPath, ext, folder };
}

function getSigningSecret(): string {
  const secret = process.env.SIFEX_JWT_SECRET || process.env.AUTH_SECRET || "";
  if (Buffer.byteLength(secret) < 32) {
    throw new Error("File URL signing secret is not configured");
  }
  return secret;
}

function computeSignature(key: string, expires: string): string {
  return createHmac("sha256", getSigningSecret()).update(`${key}|${expires}`).digest("hex");
}

/** Convert a stored clean reference (/api/files/...) into a time-limited HMAC-signed URL. */
export function signLocalFileUrl<T extends string | null | undefined>(
  ref: T,
  ttlSeconds = 86_400,
): T {
  if (typeof ref !== "string") return ref;
  const match = LOCAL_URL_RE.exec(ref);
  if (!match) return ref;
  const key = match[1].toLowerCase();
  const [folder] = key.split("/");
  if (!FOLDER_SET.has(folder)) return ref;
  const expires = String(Math.floor(Date.now() / 1000) + Math.max(60, ttlSeconds));
  const sig = computeSignature(key, expires);
  return `/api/files/${key}?expires=${expires}&sig=${sig}` as T;
}

export function verifyLocalFileSignature(
  key: string,
  expiresRaw: string | null,
  sigRaw: string | null,
): boolean {
  if (!expiresRaw || !sigRaw) return false;
  if (!/^\d{10}$/.test(expiresRaw) || !/^[0-9a-f]{64}$/i.test(sigRaw)) return false;
  const expires = Number(expiresRaw);
  const now = Math.floor(Date.now() / 1000);
  if (expires < now || expires > now + 31 * 86_400) return false;
  try {
    const expected = Buffer.from(computeSignature(key, expiresRaw), "hex");
    const actual = Buffer.from(sigRaw.toLowerCase(), "hex");
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/** Recursively sign any /api/files/... string values inside JSON-serialisable data. */
export function signLocalFileRefsDeep<T>(data: T, ttlSeconds = 86_400): T {
  if (typeof data === "string") return signLocalFileUrl(data, ttlSeconds) as T;
  if (Array.isArray(data)) {
    return data.map((item) => signLocalFileRefsDeep(item, ttlSeconds)) as T;
  }
  if (data && typeof data === "object" && (data instanceof Object)) {
    const proto = Object.getPrototypeOf(data);
    if (proto === Object.prototype || proto === null) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
        out[k] = signLocalFileRefsDeep(v, ttlSeconds);
      }
      return out as T;
    }
  }
  return data;
}

async function writeAtomic(folder: StorageFolder, buffer: Buffer, ext: string) {
  const root = storageRoot();
  const folderDir = path.join(root, folder);
  await mkdir(folderDir, { recursive: true, mode: 0o700 });
  await mkdir(root, { recursive: true, mode: 0o700 }).catch(() => undefined);
  await chmod(folderDir, 0o700).catch(() => undefined);

  const fileName = `${randomUUID()}.${ext}`;
  const dest = path.join(folderDir, fileName);
  const tmp = path.join(folderDir, `.tmp-${randomUUID()}`);
  const handle = await open(tmp, "wx", 0o600);
  try {
    await handle.writeFile(buffer);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(tmp, dest);
    await chmod(dest, 0o600).catch(() => undefined);
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
  const key = `${folder}/${fileName}`;
  return {
    key,
    fileName,
    url: `/api/files/${key}`,
    size: buffer.byteLength,
  };
}

export async function saveBuffer(folder: StorageFolder, buffer: Buffer, ext: string) {
  const normalizedExt = ext.toLowerCase().replace(/^\./, "");
  if (!isStorageFolder(folder) || !(normalizedExt in EXT_MIME)) {
    throw new FileValidationError("Unsupported file type");
  }
  return writeAtomic(folder, buffer, normalizedExt);
}

export function contentTypeForExt(ext: string): string {
  return EXT_MIME[ext.toLowerCase()] || "application/octet-stream";
}

export function contentDispositionForExt(ext: string, fileName: string): string {
  const disposition = INLINE_EXTENSIONS.has(ext.toLowerCase()) ? "inline" : "attachment";
  const safeName = fileName.replace(/[^A-Za-z0-9._-]/g, "_");
  return `${disposition}; filename="${safeName}"`;
}

/** Open a stored file safely (no symlink following) after key validation. */
export async function openLocalFile(key: string) {
  const resolved = resolveStorageKey(key);
  if (!resolved) return null;
  try {
    const fh = await open(resolved.fullPath, constants.O_RDONLY | constants.O_NOFOLLOW);
    const st = await fh.stat();
    if (!st.isFile()) {
      await fh.close();
      return null;
    }
    return { handle: fh, size: st.size, ext: resolved.ext, fileName: path.basename(resolved.fullPath) };
  } catch {
    return null;
  }
}

export type ImageKind = "signature" | "seal" | "avatar" | "image";

export class FileValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileValidationError";
  }
}

/** Decode, verify format by magic bytes (sharp metadata), strip metadata, bound pixels/dimensions and re-encode. */
export async function sanitizeImage(
  input: Buffer,
  kind: ImageKind,
): Promise<{ buffer: Buffer; ext: string; mime: string }> {
  try {
    return await sanitizeImageInner(input, kind);
  } catch (err) {
    if (err instanceof FileValidationError) throw err;
    throw new FileValidationError("Invalid or corrupted image file");
  }
}

async function sanitizeImageInner(
  input: Buffer,
  kind: ImageKind,
): Promise<{ buffer: Buffer; ext: string; mime: string }> {
  if (!Buffer.isBuffer(input) || input.byteLength === 0) {
    throw new FileValidationError("Empty image file");
  }
  const head = input.subarray(0, 64).toString("utf8").trimStart().toLowerCase();
  if (head.startsWith("<")) {
    throw new FileValidationError("SVG or markup images are not allowed");
  }
  if (input.byteLength > 15 * 1024 * 1024) {
    throw new FileValidationError("Image exceeds maximum upload size");
  }

  const pipeline = sharp(input, {
    limitInputPixels: 40_000_000,
    failOn: "error",
    animated: false,
  });
  const metadata = await pipeline.metadata();
  const format = metadata.format || "";
  if (!["png", "jpeg", "webp"].includes(format)) {
    throw new FileValidationError("Only PNG, JPEG or WebP images are allowed");
  }
  if (!metadata.width || !metadata.height) {
    throw new FileValidationError("Invalid image dimensions");
  }

  if (kind === "signature") {
    // Always standardise to the signing slot size (5:2), preserving transparency.
    const fit = {
      fit: "contain" as const,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    };
    let out = await pipeline
      .rotate()
      .resize(SIGNATURE_STANDARD.width, SIGNATURE_STANDARD.height, fit)
      .png({ compressionLevel: 9 })
      .toBuffer();
    if (out.byteLength > 2 * 1024 * 1024) {
      out = await sharp(input, { limitInputPixels: 40_000_000, failOn: "error", animated: false })
        .rotate()
        .resize(SIGNATURE_STANDARD.width, SIGNATURE_STANDARD.height, fit)
        .png({ compressionLevel: 9, palette: true, quality: 85 })
        .toBuffer();
    }
    if (out.byteLength > 2 * 1024 * 1024) throw new FileValidationError("Signature image is too large after compression");
    return { buffer: out, ext: "png", mime: "image/png" };
  }

  if (kind === "seal") {
    let out = await pipeline
      .rotate()
      .resize(440, 440, { fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer();
    if (out.byteLength > 1024 * 1024) {
      out = await sharp(input, { limitInputPixels: 40_000_000, failOn: "error", animated: false })
        .rotate()
        .resize(440, 440, { fit: "inside", withoutEnlargement: true })
        .png({ compressionLevel: 9, palette: true, quality: 80 })
        .toBuffer();
    }
    if (out.byteLength > 1024 * 1024) throw new FileValidationError("Stamp image exceeds 1MB limit");
    return { buffer: out, ext: "png", mime: "image/png" };
  }

  if (kind === "avatar") {
    const out = await pipeline
      .rotate()
      .resize(512, 512, { fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer();
    if (out.byteLength > 5 * 1024 * 1024) throw new FileValidationError("Avatar image is too large");
    return { buffer: out, ext: "png", mime: "image/png" };
  }

  // General images: keep png/jpeg/webp format, strip EXIF/metadata, bound dimensions.
  let out: Buffer;
  let ext: string;
  let mime: string;
  if (format === "jpeg") {
    out = await pipeline.rotate().resize(4096, 4096, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
    ext = "jpg";
    mime = "image/jpeg";
  } else if (format === "webp") {
    out = await pipeline.rotate().resize(4096, 4096, { fit: "inside", withoutEnlargement: true }).webp({ quality: 88 }).toBuffer();
    ext = "webp";
    mime = "image/webp";
  } else {
    out = await pipeline.rotate().resize(4096, 4096, { fit: "inside", withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer();
    ext = "png";
    mime = "image/png";
  }
  if (out.byteLength > 10 * 1024 * 1024) throw new FileValidationError("Image exceeds 10MB limit after processing");
  return { buffer: out, ext, mime };
}

/** Decode a legacy data:image/... URL from a stale browser tab and store it safely on disk. */
export async function saveLegacyDataUrl(
  dataUrl: string,
  kind: ImageKind,
  folder: StorageFolder,
) {
  const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) throw new FileValidationError("Only base64 PNG, JPEG or WebP data URLs are supported");
  const b64 = match[2].replace(/\s+/g, "");
  if (b64.length > 7 * 1024 * 1024) throw new FileValidationError("Image data exceeds size limit");
  const raw = Buffer.from(b64, "base64");
  const clean = await sanitizeImage(raw, kind);
  return saveBuffer(folder, clean.buffer, clean.ext);
}

const DOC_EXTENSIONS = new Set(["pdf", "doc", "docx", "xls", "xlsx", "csv", "txt"]);
const OLE2_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

export function validateDocument(
  buffer: Buffer,
  originalName: string,
): { ext: string; mime: string } {
  if (!buffer.byteLength || buffer.byteLength > 20 * 1024 * 1024) {
    throw new FileValidationError("Document must be between 1 byte and 20MB");
  }
  const ext = path.extname(originalName || "").slice(1).toLowerCase();
  if (!DOC_EXTENSIONS.has(ext)) {
    throw new FileValidationError("Only PDF, DOC, DOCX, XLS, XLSX, CSV or TXT documents are allowed");
  }

  if (ext === "pdf") {
    if (buffer.subarray(0, 5).toString("ascii") !== "%PDF-" || !buffer.subarray(Math.max(0, buffer.byteLength - 4096)).includes("%%EOF")) {
      throw new FileValidationError("Invalid PDF file");
    }
  } else if (ext === "doc" || ext === "xls") {
    if (!buffer.subarray(0, 8).equals(OLE2_MAGIC)) {
      throw new FileValidationError("Invalid legacy Office file");
    }
  } else if (ext === "docx" || ext === "xlsx") {
    if (!buffer.subarray(0, 4).equals(ZIP_MAGIC) || !buffer.includes("[Content_Types].xml")) {
      throw new FileValidationError("Invalid Office document archive");
    }
    if (ext === "docx" && !buffer.includes("word/")) throw new FileValidationError("Not a Word document");
    if (ext === "xlsx" && !buffer.includes("xl/")) throw new FileValidationError("Not an Excel workbook");
  } else {
    // Text / CSV: no binary NUL bytes, must not be HTML/XML/SVG markup.
    if (buffer.includes(0)) throw new FileValidationError("Binary content is not allowed in text files");
    const text = buffer.subarray(0, Math.min(buffer.byteLength, 64 * 1024)).toString("utf8").trimStart().toLowerCase();
    if (text.startsWith("<") || text.includes("<script") || text.includes("<?xml")) {
      throw new FileValidationError("Markup content is not allowed in text documents");
    }
  }

  return { ext, mime: EXT_MIME[ext] };
}

export function validateVideo(
  buffer: Buffer,
  originalName: string,
): { ext: string; mime: string } {
  if (!buffer.byteLength || buffer.byteLength > 100 * 1024 * 1024) {
    throw new FileValidationError("Video must be between 1 byte and 100MB");
  }
  const ext = path.extname(originalName || "").slice(1).toLowerCase();
  if (ext === "mp4") {
    if (buffer.length < 12 || buffer.subarray(4, 8).toString("ascii") !== "ftyp") {
      throw new FileValidationError("Invalid MP4 video file");
    }
    return { ext, mime: EXT_MIME.mp4 };
  }
  if (ext === "webm") {
    if (buffer.length < 4 || buffer[0] !== 0x1a || buffer[1] !== 0x45 || buffer[2] !== 0xdf || buffer[3] !== 0xa3) {
      throw new FileValidationError("Invalid WebM video file");
    }
    return { ext, mime: EXT_MIME.webm };
  }
  throw new FileValidationError("Only MP4 or WebM videos are allowed");
}

export async function storeUpload(
  folder: StorageFolder,
  buffer: Buffer,
  originalName: string,
) {
  if (buffer.byteLength === 0) throw new FileValidationError("Uploaded file is empty");
  if (buffer.byteLength > maxBytesForFolder(folder)) {
    throw new FileValidationError(`File exceeds maximum size for ${folder}`);
  }

  switch (folder) {
    case "signatures": {
      const clean = await sanitizeImage(buffer, "signature");
      const saved = await saveBuffer(folder, clean.buffer, clean.ext);
      return { ...saved, name: originalName || saved.fileName, type: clean.mime };
    }
    case "seals": {
      const clean = await sanitizeImage(buffer, "seal");
      const saved = await saveBuffer(folder, clean.buffer, clean.ext);
      return { ...saved, name: originalName || saved.fileName, type: clean.mime };
    }
    case "avatars": {
      const clean = await sanitizeImage(buffer, "avatar");
      const saved = await saveBuffer(folder, clean.buffer, clean.ext);
      return { ...saved, name: originalName || saved.fileName, type: clean.mime };
    }
    case "images": {
      const clean = await sanitizeImage(buffer, "image");
      const saved = await saveBuffer(folder, clean.buffer, clean.ext);
      return { ...saved, name: originalName || saved.fileName, type: clean.mime };
    }
    case "documents": {
      const checked = validateDocument(buffer, originalName);
      const saved = await saveBuffer(folder, buffer, checked.ext);
      return { ...saved, name: originalName || saved.fileName, type: checked.mime };
    }
    case "videos": {
      const checked = validateVideo(buffer, originalName);
      const saved = await saveBuffer(folder, buffer, checked.ext);
      return { ...saved, name: originalName || saved.fileName, type: checked.mime };
    }
  }
}

export function normalizeFolderInput(raw: unknown): StorageFolder | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^\/+|\/+$/g, "").toLowerCase();
  return isStorageFolder(cleaned) ? cleaned : null;
}
