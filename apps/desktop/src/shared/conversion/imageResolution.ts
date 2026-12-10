/** A screen's pixel, the size a picture that records no finer resolution is taken to have: 0.75 pt. */
const SCREEN_PPI = 96;

/** The resolution a PNG (pHYs) or JPEG (JFIF) file records for its pixels, in pixels per inch; undefined when it records none. */
export function imageResolution(bytes: Uint8Array): number | undefined {
  const at32 = (at: number) => (bytes[at] << 24 | bytes[at + 1] << 16 | bytes[at + 2] << 8 | bytes[at + 3]) >>> 0;
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    for (let at = 8; at + 12 <= bytes.length;) {
      const length = at32(at), type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
      if (type === "pHYs") return length >= 9 && at + 17 <= bytes.length && bytes[at + 16] === 1 && at32(at + 8) > 0 ? at32(at + 8) * .0254 : undefined;
      // The resolution comes before the pixels.
      if (type === "IDAT" || type === "IEND") return undefined;
      at += 12 + length;
    }
    return undefined;
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    for (let at = 2; at + 18 <= bytes.length && bytes[at] === 0xff;) {
      const marker = bytes[at + 1], length = bytes[at + 2] << 8 | bytes[at + 3];
      if (marker === 0xe0 && length >= 16 && String.fromCharCode(...bytes.subarray(at + 4, at + 8)) === "JFIF" && bytes[at + 8] === 0) {
        const unit = bytes[at + 11], density = bytes[at + 12] << 8 | bytes[at + 13];
        return !density ? undefined : unit === 1 ? density : unit === 2 ? density * 2.54 : undefined;
      }
      if (marker === 0xda) return undefined;
      at += 2 + length;
    }
  }
  return undefined;
}

/**
 * The size on paper of a pixel of a picture that names no size of its own: as on screen, 0.75 pt, unless the file records
 * a finer resolution, as a screenshot taken on a high-resolution screen does (144 pixels per inch on a Mac), which would
 * otherwise come out twice as large as it was seen.
 */
export function imagePointsPerPixel(bytes: Uint8Array): number {
  const resolution = imageResolution(bytes);
  return resolution && resolution > SCREEN_PPI && resolution <= 1200 ? 72 / resolution : 72 / SCREEN_PPI;
}
