/**
 * Makes a scanned or photographed picture clear without changing what it shows: larger for print, the paper white,
 * the strokes dark, grays and colors kept. No model is asked, so nothing can be redrawn wrong.
 */

/** How many dots per inch a clarified picture has where it is printed. */
const PRINT_DPI = 300;
/** Past this a picture only gets larger, not clearer. */
const MOST_SCALE = 3;
const LONGEST_SIDE = 3000;
/** Below this share of plain paper a picture is taken for a photo, whose middle tones are its content. */
const LEAST_PAPER = 0.35;
/** Against the paper, what is at most this light may turn black. */
const DARKEST_GRAY = 0.2;
/** How much of the blur of an edge is taken back. */
const SHARPEN = 0.8;

export interface ClarifyPixels { data: Uint8ClampedArray; width: number; height: number }

/** How many times as large a picture `width` px across, shown `widthPt` wide, is made before it is clarified. */
export function clarifyScale(width: number, height: number, widthPt: number): number {
  const wanted = widthPt / 72 * PRINT_DPI / Math.max(1, width);
  return Math.max(1, Math.min(MOST_SCALE, wanted, LONGEST_SIDE / Math.max(1, width, height)));
}

const percentile = (histogram: Uint32Array, total: number, share: number) => {
  const wanted = total * share;
  let seen = 0;
  for (let value = 0; value < histogram.length; value++) {
    seen += histogram[value];
    if (seen >= wanted) return value;
  }
  return histogram.length - 1;
};

/** Blurs `values` in place with two box passes each way, about a Gaussian `radius` px wide. */
function blur(values: Float32Array, width: number, height: number, radius: number) {
  const line = new Float32Array(Math.max(width, height));
  const pass = (count: number, length: number, at: (i: number, k: number) => number) => {
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < length; k++) line[k] = values[at(i, k)];
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += line[Math.min(length - 1, Math.max(0, k))];
      for (let k = 0; k < length; k++) {
        values[at(i, k)] = sum / (2 * radius + 1);
        sum += line[Math.min(length - 1, k + radius + 1)] - line[Math.max(0, k - radius)];
      }
    }
  };
  for (let round = 0; round < 2; round++) {
    pass(height, width, (y, x) => y * width + x);
    pass(width, height, (x, y) => y * width + x);
  }
}

/**
 * Clarifies the pixels in place, `scale` times as large as the picture was. A picture on paper gets white paper and dark
 * strokes, its grays and colors as they were against the paper, and edges made sharp again; a photo only has its tones
 * spread. Says which it was taken for.
 */
export function clarifyPixels({ data, width, height }: ClarifyPixels, scale = 1): "paper" | "photo" {
  const count = width * height, light = new Float32Array(count), tones = new Uint32Array(256);
  for (let i = 0, p = 0; i < count; i++, p += 4) {
    // What is see-through shows the white page behind it.
    const alpha = data[p + 3] / 255;
    for (let c = 0; c < 3; c++) data[p + c] = data[p + c] * alpha + 255 * (1 - alpha);
    data[p + 3] = 255;
    light[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    tones[Math.round(light[i])]++;
  }
  // One paper level for the whole picture: a level for each place would take a large light fill for paper and whiten it.
  const paper = Math.max(64, percentile(tones, count, 0.97)), levels = new Uint32Array(1251);
  let plain = 0;
  for (let i = 0, p = 0; i < count; i++, p += 4) {
    const value = Math.min(1.25, light[i] / paper), chroma = Math.max(data[p], data[p + 1], data[p + 2]) - Math.min(data[p], data[p + 1], data[p + 2]);
    levels[Math.round(value * 1000)]++;
    if (value >= 0.92 && chroma < 40) plain++;
  }
  if (plain < count * LEAST_PAPER) {
    const low = percentile(tones, count, 0.005), high = Math.max(low + 1, percentile(tones, count, 0.995));
    for (let p = 0; p < data.length; p += 4) for (let c = 0; c < 3; c++) data[p + c] = (data[p + c] - low) / (high - low) * 255;
    return "photo";
  }
  // The paper is the commonest bright level; only what is as light as its noise turns white, so light fills stay.
  let peak = 800;
  for (let level = 800; level < levels.length; level++) if (levels[level] > levels[peak]) peak = level;
  let spread = 0, near = 0;
  for (let level = peak; level < Math.min(levels.length, peak + 250); level++) { spread += levels[level] * ((level - peak) / 1000) ** 2; near += levels[level]; }
  const white = Math.min(0.97, Math.max(0.86, peak / 1000 - 3 * Math.sqrt(spread / Math.max(1, near))));
  // Faint ink turns black, but no darker than ink is: a gray fill as the darkest part of a picture stays gray.
  const black = Math.min(DARKEST_GRAY, percentile(levels, count, 0.005) / 1000);
  const shown = new Float32Array(count);
  for (let i = 0, p = 0; i < count; i++, p += 4) {
    for (let c = 0; c < 3; c++) data[p + c] = (data[p + c] / paper - black) / (white - black) * 255;
    shown[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  // Made larger, an edge spreads over several pixels; taking back some of the blur makes it sharp. Even areas stay as they are.
  const blurred = Float32Array.from(shown);
  blur(blurred, width, height, Math.max(1, Math.round(scale * 0.8)));
  for (let i = 0, p = 0; i < count; i++, p += 4) {
    const sharper = SHARPEN * (shown[i] - blurred[i]);
    for (let c = 0; c < 3; c++) data[p + c] += sharper;
  }
  return "paper";
}

/** Written into a clarified PNG, so it is not clarified again and sharpened over and over. */
const CLARIFIED = "ChalkLee clarified";
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The PNG with a note after its header that it was clarified. */
export function markClarified(png: Uint8Array): Uint8Array {
  const text = new TextEncoder().encode(`Comment\0${CLARIFIED}`), chunk = new Uint8Array(12 + text.length), view = new DataView(chunk.buffer);
  view.setUint32(0, text.length);
  chunk.set(new TextEncoder().encode("tEXt"), 4);
  chunk.set(text, 8);
  view.setUint32(8 + text.length, crc32(chunk.subarray(4, 8 + text.length)));
  // The signature (8 bytes) and the header chunk (25 bytes) come first.
  return new Uint8Array([...png.subarray(0, 33), ...chunk, ...png.subarray(33)]);
}

/** Whether the picture was clarified already. */
export function isClarified(bytes: Uint8Array): boolean {
  return new TextDecoder("latin1").decode(bytes.subarray(0, 200)).includes(CLARIFIED);
}
