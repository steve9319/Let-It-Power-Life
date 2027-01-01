const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export type ValidatedPhoto = {
  bytes: Buffer;
  contentType: "image/jpeg" | "image/png" | "image/webp";
  extension: "jpg" | "png" | "webp";
};

function sniffImage(bytes: Buffer): ValidatedPhoto["contentType"] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export async function validatePhotoFile(
  file: File | null
): Promise<{ ok: true; photo: ValidatedPhoto | null } | { ok: false; error: string }> {
  if (!file || file.size === 0) return { ok: true, photo: null };
  if (file.size > MAX_PHOTO_BYTES) {
    return { ok: false, error: "Photo must be 5 MB or smaller." };
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length > MAX_PHOTO_BYTES) {
    return { ok: false, error: "Photo must be 5 MB or smaller." };
  }
  const contentType = sniffImage(bytes);
  if (!contentType) {
    return { ok: false, error: "Photo must be a JPEG, PNG, or WebP image." };
  }
  const extension = contentType === "image/jpeg" ? "jpg" : contentType === "image/png" ? "png" : "webp";
  return { ok: true, photo: { bytes, contentType, extension } };
}

export function sanitizePhotoUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}
