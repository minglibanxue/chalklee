import { inflateSync } from "node:zlib";

/**
 * How a question's figure looks, so a figure cropped again from another printing of a
 * paper is known as the same figure and a different drawing is not. PNG and baseline JPEG
 * are read: converted papers keep their figures in one or the other, and other pictures
 * match by their bytes.
 */

export interface FigureLightness { width: number; height: number; light: Uint8Array }

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_PIXELS = 25_000_000;
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Each pixel's lightness (0–255) over white paper, or null for a PNG this does not read (interlaced, damaged or very large). */
export function pngLightness(data: Uint8Array): FigureLightness | null {
  if (data.length < 33 || SIGNATURE.some((byte, index) => data[index] !== byte)) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let width = 0, height = 0, depth = 0, color = 0, interlace = 0;
  let palette: Uint8Array | null = null, transparency: Uint8Array | null = null;
  const parts: Uint8Array[] = [];
  for (let offset = 8; offset + 12 <= data.length;) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...data.subarray(offset + 4, offset + 8));
    const body = data.subarray(offset + 8, offset + 8 + length);
    if (body.length !== length) return null;
    if (type === "IHDR" && length >= 13) {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      [depth, color] = [body[8], body[9]];
      interlace = body[12];
    } else if (type === "PLTE") palette = body;
    else if (type === "tRNS") transparency = body;
    else if (type === "IDAT") parts.push(body);
    else if (type === "IEND") break;
    offset += 12 + length;
  }
  const channels = CHANNELS[color];
  if (!channels || !width || !height || interlace || width * height > MAX_PIXELS || !parts.length) return null;
  if (!(depth === 8 || (depth === 16 && color !== 3) || (depth < 8 && [1, 2, 4].includes(depth) && (color === 0 || color === 3)))) return null;
  if (color === 3 && !palette) return null;
  let raw: Uint8Array;
  try { raw = inflateSync(Buffer.concat(parts)); } catch { return null; }
  const bits = channels * depth, stride = Math.ceil(width * bits / 8), step = Math.max(1, bits >> 3);
  if (raw.length < (stride + 1) * height) return null;

  const sample = (row: Uint8Array, index: number) => depth === 16 ? row[index * 2] : row[index];
  const packed = (row: Uint8Array, x: number) => (row[(x * depth) >> 3] >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
  const light = new Uint8Array(width * height);
  let previous = new Uint8Array(stride), row = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1), filter = raw[start];
    for (let x = 0; x < stride; x++) {
      const left = x >= step ? row[x - step] : 0, up = previous[x], corner = x >= step ? previous[x - step] : 0;
      let value = raw[start + 1 + x];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const estimate = left + up - corner, toLeft = Math.abs(estimate - left), toUp = Math.abs(estimate - up), toCorner = Math.abs(estimate - corner);
        value += toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
      } else if (filter !== 0) return null;
      row[x] = value & 255;
    }
    for (let x = 0; x < width; x++) {
      let red: number, green: number, blue: number, alpha = 255;
      if (color === 3) {
        const index = depth < 8 ? packed(row, x) : row[x];
        [red, green, blue] = [palette![index * 3] ?? 0, palette![index * 3 + 1] ?? 0, palette![index * 3 + 2] ?? 0];
        alpha = transparency?.[index] ?? 255;
      } else if (color === 0) {
        red = green = blue = depth < 8 ? Math.round(packed(row, x) * 255 / ((1 << depth) - 1)) : sample(row, x);
      } else {
        const base = x * channels;
        red = sample(row, base);
        [green, blue] = color === 4 ? [red, red] : [sample(row, base + 1), sample(row, base + 2)];
        if (color === 4) alpha = sample(row, base + 1);
        if (color === 6) alpha = sample(row, base + 3);
      }
      const lightness = (299 * red + 587 * green + 114 * blue) / 1000;
      light[y * width + x] = Math.round(255 - (255 - lightness) * alpha / 255);
    }
    [previous, row] = [row, previous];
  }
  return { width, height, light };
}

/** Where each of a block's 64 coefficients, stored in zigzag order, sits in the 8 × 8 block. */
const ZIGZAG = Uint8Array.from([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63
]);
/** cos((2x + 1)uπ / 16), with the scale of the u = 0 term, for the inverse DCT. */
const IDCT = Float64Array.from({ length: 64 }, (_, index) => {
  const x = index >> 3, u = index & 7;
  return (u === 0 ? Math.SQRT1_2 : 1) * Math.cos((2 * x + 1) * u * Math.PI / 16) / 2;
});

interface HuffmanTable { counts: Uint8Array; symbols: Uint8Array }
interface JpegFrame { width: number; height: number; components: Array<{ id: number; h: number; v: number; table: number }> }

/**
 * Each pixel's lightness (0–255) of a baseline JPEG: its luma, which is the lightness a PNG's colours give.
 * Null for a JPEG this does not read (progressive, arithmetic-coded, CMYK, damaged or very large).
 */
export function jpegLightness(data: Uint8Array): FigureLightness | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  const quantization: Uint16Array[] = [], dcTables: HuffmanTable[] = [], acTables: HuffmanTable[] = [];
  let frame: JpegFrame | undefined, restartInterval = 0, rgb = false;
  for (let at = 2; at + 4 <= data.length;) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1];
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
    const start = at + 4, end = at + 2 + ((data[at + 2] << 8) | data[at + 3]);
    if (end < start || end > data.length) return null;
    if (marker === 0xdb) {
      for (let index = start; index < end;) {
        const wide = data[index] >> 4, id = data[index] & 15, table = new Uint16Array(64);
        for (let k = 0; k < 64; k++) table[k] = wide ? (data[index + 1 + k * 2] << 8) | data[index + 2 + k * 2] : data[index + 1 + k];
        quantization[id] = table;
        index += 1 + (wide ? 128 : 64);
      }
    } else if (marker === 0xc4) {
      for (let index = start; index < end;) {
        const kind = data[index] >> 4, id = data[index] & 15, counts = data.slice(index + 1, index + 17);
        const total = counts.reduce((sum, count) => sum + count, 0);
        (kind ? acTables : dcTables)[id] = { counts, symbols: data.slice(index + 17, index + 17 + total) };
        index += 17 + total;
      }
    } else if (marker === 0xc0 || marker === 0xc1) {
      if (data[start] !== 8) return null;
      const height = (data[start + 1] << 8) | data[start + 2], width = (data[start + 3] << 8) | data[start + 4], count = data[start + 5];
      if (!width || !height || width * height > MAX_PIXELS || (count !== 1 && count !== 3)) return null;
      frame = { width, height, components: Array.from({ length: count }, (_, index) => {
        const at = start + 6 + index * 3;
        return { id: data[at], h: data[at + 1] >> 4, v: data[at + 1] & 15, table: data[at + 2] };
      }) };
      if (frame.components.some(component => component.h < 1 || component.h > 4 || component.v < 1 || component.v > 4)) return null;
      // Components named R, G and B hold colours, not luma.
      if (count === 3 && frame.components.map(component => component.id).join() === "82,71,66") rgb = true;
    } else if ((marker >= 0xc2 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return null;
    else if (marker === 0xdd) restartInterval = (data[start] << 8) | data[start + 1];
    else if (marker === 0xee && end - start >= 12 && String.fromCharCode(...data.subarray(start, start + 5)) === "Adobe") rgb = data[start + 11] === 0;
    else if (marker === 0xda) return frame && !(rgb && frame.components.length === 3) ? jpegScan(data, start, end, frame, quantization, dcTables, acTables, restartInterval) : null;
    else if (marker === 0xd9) return null;
    at = end;
  }
  return null;
}

/** Decodes the first scan, which must hold the luma; its blocks are turned back into pixels, the colour ones only read past. */
function jpegScan(data: Uint8Array, start: number, end: number, frame: JpegFrame, quantization: Uint16Array[],
  dcTables: HuffmanTable[], acTables: HuffmanTable[], restartInterval: number): FigureLightness | null {
  const { width, height } = frame, hMax = Math.max(...frame.components.map(component => component.h)), vMax = Math.max(...frame.components.map(component => component.v));
  const luma = frame.components[0];
  const parts = Array.from({ length: data[start] }, (_, index) => {
    const id = data[start + 1 + index * 2], tables = data[start + 2 + index * 2];
    const component = frame.components.find(item => item.id === id);
    return component && { component, dc: dcTables[tables >> 4], ac: acTables[tables & 15], quantization: quantization[component.table], previous: 0 };
  });
  if (!parts.length || parts.some(part => !part?.dc || !part.ac || !part.quantization) || parts[0]!.component !== luma) return null;
  const scan = parts as NonNullable<typeof parts[number]>[];
  const mcuColumns = Math.ceil(width / (8 * hMax)), mcuRows = Math.ceil(height / (8 * vMax));
  // One component alone in a scan is not interleaved: its blocks run over its own size.
  const single = scan.length === 1;
  const lumaColumns = single ? Math.ceil(Math.ceil(width * luma.h / hMax) / 8) : mcuColumns * luma.h;
  const lumaRows = single ? Math.ceil(Math.ceil(height * luma.v / vMax) / 8) : mcuRows * luma.v;
  const stride = lumaColumns * 8, plane = new Uint8Array(stride * lumaRows * 8);

  let position = end, bits = 0, bitCount = 0;
  const bit = () => {
    if (!bitCount) {
      let byte = 0;
      // A marker inside the data means it was cut short; what is missing reads as zeros.
      if (position < data.length && !(data[position] === 0xff && data[position + 1] !== 0)) {
        byte = data[position];
        position += byte === 0xff ? 2 : 1;
      }
      bits = byte; bitCount = 8;
    }
    return (bits >> --bitCount) & 1;
  };
  const receive = (length: number) => {
    let value = 0;
    for (let index = 0; index < length; index++) value = (value << 1) | bit();
    return value < 1 << (length - 1) ? value - (1 << length) + 1 : value;
  };
  const decode = (table: HuffmanTable) => {
    let code = 0, first = 0, offset = 0;
    for (let length = 0; length < 16; length++) {
      code |= bit();
      const count = table.counts[length];
      if (code - first < count) return table.symbols[offset + code - first];
      offset += count; first = (first + count) << 1; code <<= 1;
    }
    return -1;
  };
  const coefficients = new Float64Array(64), rows = new Float64Array(64);
  /** Reads one block; for the luma, writes its pixels at block column `column`, row `row`. */
  const block = (part: typeof scan[number], column: number, row: number) => {
    const size = decode(part.dc);
    if (size < 0 || size > 11) return false;
    part.previous += size ? receive(size) : 0;
    const keep = part.component === luma;
    if (keep) { coefficients.fill(0); coefficients[0] = part.previous * part.quantization[0]; }
    for (let k = 1; k < 64;) {
      const symbol = decode(part.ac);
      if (symbol < 0) return false;
      const run = symbol >> 4, length = symbol & 15;
      if (!length) {
        if (run !== 15) break;
        k += 16;
        continue;
      }
      k += run;
      if (k > 63) return false;
      const value = receive(length);
      if (keep) coefficients[ZIGZAG[k]] = value * part.quantization[k];
      k++;
    }
    if (!keep || column >= lumaColumns || row >= lumaRows) return true;
    for (let v = 0; v < 8; v++) for (let x = 0; x < 8; x++) {
      let sum = 0;
      for (let u = 0; u < 8; u++) sum += IDCT[x * 8 + u] * coefficients[v * 8 + u];
      rows[v * 8 + x] = sum;
    }
    for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) {
      let sum = 0;
      for (let v = 0; v < 8; v++) sum += IDCT[y * 8 + v] * rows[v * 8 + x];
      plane[(row * 8 + y) * stride + column * 8 + x] = Math.max(0, Math.min(255, Math.round(sum + 128)));
    }
    return true;
  };
  const restart = () => {
    bitCount = 0;
    while (position + 1 < data.length && data[position] === 0xff && data[position + 1] === 0xff) position++;
    if (data[position] !== 0xff || data[position + 1] < 0xd0 || data[position + 1] > 0xd7) return false;
    position += 2;
    for (const part of scan) part.previous = 0;
    return true;
  };

  const units = single ? lumaColumns * lumaRows : mcuColumns * mcuRows;
  for (let unit = 0; unit < units; unit++) {
    if (restartInterval && unit && unit % restartInterval === 0 && !restart()) return null;
    if (single) {
      if (!block(scan[0], unit % lumaColumns, Math.floor(unit / lumaColumns))) return null;
      continue;
    }
    const mcuColumn = unit % mcuColumns, mcuRow = Math.floor(unit / mcuColumns);
    for (const part of scan) for (let v = 0; v < part.component.v; v++) for (let h = 0; h < part.component.h; h++) {
      if (!block(part, mcuColumn * part.component.h + h, mcuRow * part.component.v + v)) return null;
    }
  }
  const light = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const source = Math.floor(y * luma.v / vMax) * stride;
    for (let x = 0; x < width; x++) light[y * width + x] = plane[source + Math.floor(x * luma.h / hMax)];
  }
  return { width, height, light };
}

const INK = 224;
const COLUMNS = 9, ROWS = 8;
/** Neighbouring cells this close in lightness count as level, so faint rendering noise does not flip bits. */
const LEVEL = 3;

/**
 * The figure's ink, its white margin trimmed, reduced to 9 × 8 cells: each bit says whether a cell is
 * lighter than the next one along its row. Printed as 16 hex digits and the ink's width-to-height ratio.
 */
export function figurePrint({ width, height, light }: FigureLightness): string {
  let top = height, left = width, bottom = -1, right = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (light[y * width + x] >= INK) continue;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
    if (x < left) left = x;
    if (x > right) right = x;
  }
  if (bottom < 0) return "blank";
  const inkWidth = right - left + 1, inkHeight = bottom - top + 1;
  const edge = (start: number, size: number, cells: number, index: number) => start + Math.floor(index * size / cells);
  const cells: number[] = [];
  for (let row = 0; row < ROWS; row++) {
    const y0 = edge(top, inkHeight, ROWS, row), y1 = Math.max(y0 + 1, edge(top, inkHeight, ROWS, row + 1));
    for (let column = 0; column < COLUMNS; column++) {
      const x0 = edge(left, inkWidth, COLUMNS, column), x1 = Math.max(x0 + 1, edge(left, inkWidth, COLUMNS, column + 1));
      let sum = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += light[y * width + x];
      cells.push(sum / ((y1 - y0) * (x1 - x0)));
    }
  }
  let hex = "";
  for (let row = 0; row < ROWS; row++) {
    let byte = 0;
    for (let column = 0; column < COLUMNS - 1; column++) {
      const here = cells[row * COLUMNS + column], next = cells[row * COLUMNS + column + 1];
      byte = (byte << 1) | (here - next > LEVEL ? 1 : 0);
    }
    hex += byte.toString(16).padStart(2, "0");
  }
  return `${hex}/${(inkWidth / inkHeight).toFixed(3)}`;
}

/** Bits that may differ between two croppings of one figure, out of 64. */
const MAX_DISTANCE = 8;
/** How far apart the ink's proportions may be, as a log ratio (about 12%). */
const MAX_SHAPE = 0.12;

/** A match at Hamming distance at most eight must share one of nine disjoint
 * bands. Neighbouring log-shape buckets also overlap, so neither prefilter
 * excludes a match accepted by sameFigurePrint. */
export function figurePrintCandidateKeys(print: string): string[] {
  if (print === "blank") return ["visual:blank"];
  const match = /^([\da-f]{16})\/(\d+(?:\.\d+)?)$/i.exec(print);
  if (!match) return [];
  const bits = BigInt(`0x${match[1]}`), ratio = Number(match[2]);
  const shape = Math.floor(Math.log(ratio) / MAX_SHAPE);
  const shapes = ratio === 0 ? ["zero"] : [shape - 1, shape, shape + 1];
  const keys: string[] = [];
  for (let index = 0; index <= MAX_DISTANCE; index++) {
    const band = Number((bits >> BigInt(index * 7)) & (index === MAX_DISTANCE ? 255n : 127n));
    for (const bucket of shapes) keys.push(`visual:${index}:${band}:${bucket}`);
  }
  return keys;
}

export function sameFigurePrint(left: string, right: string): boolean {
  if (left === "blank" || right === "blank") return left === right;
  const [leftBits, leftShape] = left.split("/"), [rightBits, rightShape] = right.split("/");
  if (Math.abs(Math.log(Number(leftShape) / Number(rightShape))) > MAX_SHAPE) return false;
  let distance = 0;
  for (let index = 0; index < leftBits.length; index += 2) {
    let differing = parseInt(leftBits.slice(index, index + 2), 16) ^ parseInt(rightBits.slice(index, index + 2), 16);
    for (; differing; differing &= differing - 1) distance++;
  }
  return distance <= MAX_DISTANCE;
}

/** The print of a picture asset, or null when it is not a PNG or JPEG this can read. */
export function pictureFigurePrint(mediaType: string, data: Uint8Array | undefined): string | null {
  if (!data) return null;
  const image = mediaType === "image/png" ? pngLightness(data) : mediaType === "image/jpeg" ? jpegLightness(data) : null;
  return image ? figurePrint(image) : null;
}
