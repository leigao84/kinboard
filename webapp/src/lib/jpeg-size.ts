export interface PictureSize {
  width: number;
  height: number;
}

/** The size in a JPEG's header, without decoding it; null when these bytes are not a JPEG. */
export function jpegSize(bytes: Uint8Array): PictureSize | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    // A fill byte before the marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // The start-of-frame markers; C4, C8 and CC in between mean something else.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (bytes[at + 5] << 8) | bytes[at + 6];
      const width = (bytes[at + 7] << 8) | bytes[at + 8];
      return width > 0 && height > 0 ? { width, height } : null;
    }
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}
