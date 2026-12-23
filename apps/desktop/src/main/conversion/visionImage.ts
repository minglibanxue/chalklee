import { nativeImage } from "electron";

/**
 * A picture as a model should be shown it: laid on white where it is transparent. A model that drops transparency
 * would otherwise see black lines on black. One that cannot be read here goes as it is.
 */
export function pictureOnWhite(dataUrl: string): string {
  if (!dataUrl.startsWith("data:image/png;base64,")) return dataUrl;
  const start = dataUrl.indexOf(",") + 1, kind = Buffer.from(dataUrl.slice(start, start + 36), "base64")[25];
  // Greyscale and plain colour have no transparency; a palette, or either with an alpha channel, may.
  if (kind !== 3 && kind !== 4 && kind !== 6) return dataUrl;
  try {
    const image = nativeImage.createFromDataURL(dataUrl), pixels = image.toBitmap();
    let through = false;
    // The colours come with their alpha multiplied in.
    for (let at = 0; at < pixels.length; at += 4) {
      const white = 255 - pixels[at + 3];
      if (!white) continue;
      through = true;
      pixels[at] += white; pixels[at + 1] += white; pixels[at + 2] += white; pixels[at + 3] = 255;
    }
    return through ? nativeImage.createFromBitmap(pixels, image.getSize()).toDataURL() : dataUrl;
  } catch { return dataUrl; }
}

/** Adapt only the model input. The original bytes used for cropping, caches
 * and ChalkLee assets remain unchanged, including tiny rules and glyphs. */
export function importVisionImage(dataUrl: string) {
  // The size is in the first bytes: a whole page is not decoded just to read it.
  const start = dataUrl.indexOf(",") + 1, bytes = Buffer.from(dataUrl.slice(start, start + 32), "base64");
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    if (width > 0 && height > 0 && Math.max(width, height) < 480) {
      const scale = Math.min(4, 480 / Math.max(width, height));
      dataUrl = nativeImage.createFromDataURL(dataUrl).resize({ width: Math.max(11, Math.round(width * scale)), height: Math.max(11, Math.round(height * scale)), quality: "best" }).toDataURL();
    }
  }
  return { type: "image" as const, data: dataUrl.split(",")[1], mimeType: /^data:(image\/[\w+.-]+);/.exec(dataUrl)?.[1] ?? "image/png" };
}
