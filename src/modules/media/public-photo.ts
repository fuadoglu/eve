import "server-only";

import sharp from "sharp";
import { MediaValidationError } from "./media-validation.ts";

export const PUBLIC_PHOTO_MAX_PIXELS = 24_000_000;

export async function sanitizePublicPhoto(bytes: Uint8Array, maxSizeBytes: number): Promise<Uint8Array> {
  let result: Buffer;
  try {
    const image = sharp(bytes, { failOn: "warning", limitInputPixels: PUBLIC_PHOTO_MAX_PIXELS, animated: true });
    result = await image.autoOrient().toBuffer();
  } catch {
    throw new MediaValidationError("invalid_container");
  }
  if (result.byteLength > maxSizeBytes) throw new MediaValidationError("size_limit");
  return result;
}
