import { openCompound } from "../compound";
import { bitmap } from "../docImages";
import { emfSvg } from "../emf";
import { wmfTextSvg } from "../wmf";
import type { WordAsset } from "../model";
import { Binary } from "./binary";
import { legacyAdjustments, readAdjustments } from "./imageAdjustments";

type Take = (count: number) => number;

/** A media link is a counted archive string, not a document resource.
 * Consume it without resolving a file path or making a network request. */
export function mediaEnd(data: Binary, take: Take) {
  take(data.int(8) >= 0x01080216 ? 4 : 1);
  let length = data.byte(take(1)), unit = 1;
  if (length === 255) {
    length = data.word(take(2));
    if (length === 65534) {
      unit = 2;
      length = data.byte(take(1));
      if (length === 255) length = data.word(take(2));
    }
    if (length === 65535) length = data.int(take(4));
  }
  take(length * unit);
}

export function picturePlacement(data: Binary, take: Take) {
  const opacity = data.byte(take(1));
  if (data.int(8) < 0x0106080c) {
    const fields = data.byte(take(1));
    if (fields & 1) take(4);
    if (fields & 2) take(4);
    const packed = fields & 4 ? data.int(take(4)) : 0;
    return { key: data.word(take(2)), adjustments: legacyAdjustments(packed, opacity) };
  }
  return { key: data.word(take(2)), adjustments: readAdjustments(data, take, opacity) };
}

// MS-OLEDS 2.3.4. Only render the passive presentation in a compound
// file. The original object, application and source paths stay unopened.
function presentation(stream: Uint8Array): WordAsset | undefined {
  const data = new Binary(stream);
  if (data.int(0) !== -1) return;
  const type = data.int(4), device = data.int(8);
  if (device < 4) return;
  const sizeAt = 12 + (device === 4 ? 0 : device) + 24;
  const body = data.bytes(sizeAt + 4, data.int(sizeAt));
  if (type === 8) return bitmap(body);
  const bytes = type === 14 ? emfSvg(body) : type === 3 ? wmfTextSvg(body) : undefined;
  if (bytes) return { mime: "image/svg+xml", bytes };
}

export function embeddedPicture(data: Binary, take: Take) {
  // Version, object flags, aspect, item type, index, storage and two sizes.
  if (data.int(take(18)) !== 0x100) throw new RangeError();
  const length = data.int(take(4));
  const start = take(length);
  take(16);
  if (length > 16 * 1024 * 1024) return;
  try {
    const streams = openCompound(data.bytes(start, length));
    for (const name of [...streams.keys()].filter(n => /^\x02OlePres\d{3}$/i.test(n)).sort().slice(0, 8)) {
      try {
        const image = presentation(streams.get(name)!());
        if (image) return image;
      } catch { /* An object can have more than one presentation. */ }
    }
  } catch { /* The storage boundary was valid, but no picture is available. */ }
}

/** Geometric fallback for a media control without a cached poster. */
export function mediaSymbol(x: number, y: number, width: number, height: number, kind: "camera" | "video" | "audio") {
  const size = Math.min(Math.abs(width), Math.abs(height)) / 100;
  const shape = kind === "audio" ? '<circle r="48" stroke="currentColor" fill="none" stroke-width="2"/><path d="M-28-9H-16L0-23V23L-16 9H-28Z"/><path d="M9-13Q22 0 9 13M17-21Q38 0 17 21" fill="none" stroke="currentColor" stroke-width="4"/>'
    : kind === "camera" ? '<path fill-rule="evenodd" d="M-30-17H-13L-9-24H9L13-17H30V20H-30ZM-11 1a11 11 0 1 0 22 0a11 11 0 1 0-22 0"/>'
    : '<path d="M-16-23L22 0L-16 23Z"/>';
  return `<g transform="translate(${x + width / 2} ${y + height / 2}) scale(${size})" color="#555" fill="currentColor">${shape}</g>`;
}
