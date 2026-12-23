/**
 * Taking a picture's white background away, so a tinted box or a watermark shows through it, and putting it back.
 * Pixels are RGBA, alpha last and not multiplied in. Laid on white again, a cleared picture looks as it did.
 */

/** What is behind a picture's drawing: white (or the light grey of a scan), nothing, or no plain background at all. */
export type PictureBackground = "white" | "clear" | null;

const LIGHT = 200, TINT = 40, CLEAR = 16;
/** Channels no further apart than this are taken as grey: the colour noise a JPEG leaves on black lines. */
const GREY = 12;
/** A picture inked over more of its area than this is a photo, which keeps its own whites. */
const PHOTO = .6;

/** The lightest channel value still drawn along the edges, or what else the edges are. */
function edges(pixels: ArrayLike<number>, width: number, height: number): { background: PictureBackground; white: number } {
  const ring = Math.max(1, Math.round(Math.min(width, height) * .02)), tones = new Uint32Array(256);
  let total = 0, light = 0, clear = 0;
  for (let y = 0; y < height; y++) {
    const whole = y < ring || y >= height - ring;
    for (let x = 0; x < width; x++) {
      if (!whole && x === ring && width - ring > x) x = width - ring;
      const at = (y * width + x) * 4;
      total++;
      if (pixels[at + 3] < CLEAR) { clear++; continue; }
      const low = Math.min(pixels[at], pixels[at + 1], pixels[at + 2]), high = Math.max(pixels[at], pixels[at + 1], pixels[at + 2]);
      if (low >= LIGHT && high - low <= TINT) { light++; tones[low]++; }
    }
  }
  if (clear > total * .5) return { background: "clear", white: 255 };
  if (light < total * .6) return { background: null, white: 255 };
  let paper = 255;
  for (let tone = 255; tone >= LIGHT; tone--) if (tones[tone] > tones[paper]) paper = tone;
  // Scans and JPEGs are not evenly white: all but the darkest few of the background's own tones go with it.
  const from = Math.max(LIGHT, paper - 24);
  let near = 0, seen = 0, white = from;
  for (let tone = from; tone < 256; tone++) near += tones[tone];
  for (let tone = from; tone < 256; tone++) { seen += tones[tone]; if (seen > near * .02) { white = tone; break; } }
  return { background: "white", white: Math.min(white, paper - 1, 252) };
}

export function pictureBackground(pixels: ArrayLike<number>, width: number, height: number): PictureBackground {
  return width > 0 && height > 0 ? edges(pixels, width, height).background : null;
}

/**
 * The picture without its white, or null when it has no white background. White becomes clear and lighter tones partly
 * so, as ink on paper, which leaves no pale fringe around lines. A photo keeps its body and only loses the white
 * around it.
 */
export function clearPictureBackground(pixels: ArrayLike<number>, width: number, height: number): Uint8ClampedArray<ArrayBuffer> | null {
  if (width <= 0 || height <= 0) return null;
  const { background, white } = edges(pixels, width, height);
  if (background !== "white") return null;
  const count = width * height, out = new Uint8ClampedArray(count * 4);
  let inked = 0;
  for (let at = 0; at < count * 4; at += 4) if (pixels[at + 3] >= CLEAR && Math.min(pixels[at], pixels[at + 1], pixels[at + 2]) < white - 16) inked++;
  const around = inked > count * PHOTO ? whiteAround(pixels, width, height, white) : null;
  for (let index = 0, at = 0; index < count; index++, at += 4) {
    const red = pixels[at], green = pixels[at + 1], blue = pixels[at + 2], own = pixels[at + 3];
    if (!own) continue;
    if (around && !around[index]) { out[at] = red; out[at + 1] = green; out[at + 2] = blue; out[at + 3] = own; continue; }
    const low = Math.min(red, green, blue), grey = Math.max(red, green, blue) - low <= GREY;
    const tone = grey ? Math.round((red * 2 + green * 5 + blue) / 8) : low;
    if (tone >= white) continue;
    const alpha = Math.ceil((white - tone) * 255 / white), kept = white * (1 - alpha / 255);
    if (!grey) { out[at] = (red - kept) * 255 / alpha; out[at + 1] = (green - kept) * 255 / alpha; out[at + 2] = (blue - kept) * 255 / alpha; }
    out[at + 3] = alpha * own / 255;
  }
  return out;
}

/** The white reached from the edges, and the pixels next to it, where the photo's outline blends into the white. */
function whiteAround(pixels: ArrayLike<number>, width: number, height: number, white: number): Uint8Array {
  const around = new Uint8Array(width * height), queue = new Int32Array(width * height);
  let head = 0, tail = 0;
  const reach = (index: number) => {
    if (around[index]) return;
    around[index] = 1;
    if (Math.min(pixels[index * 4], pixels[index * 4 + 1], pixels[index * 4 + 2]) >= white || pixels[index * 4 + 3] < CLEAR) queue[tail++] = index;
  };
  for (let x = 0; x < width; x++) { reach(x); reach((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { reach(y * width); reach(y * width + width - 1); }
  while (head < tail) {
    const index = queue[head++], x = index % width;
    if (x > 0) reach(index - 1);
    if (x < width - 1) reach(index + 1);
    if (index >= width) reach(index - width);
    if (index < (height - 1) * width) reach(index + width);
  }
  return around;
}

/** The picture laid on white, or null when nothing shows through it. */
export function whitenPictureBackground(pixels: ArrayLike<number>, width: number, height: number): Uint8ClampedArray<ArrayBuffer> | null {
  const out = new Uint8ClampedArray(width * height * 4);
  let through = false;
  for (let at = 0; at < out.length; at += 4) {
    const alpha = pixels[at + 3] / 255;
    if (alpha < 1) through = true;
    for (let channel = at; channel < at + 3; channel++) out[channel] = pixels[channel] * alpha + 255 * (1 - alpha);
    out[at + 3] = 255;
  }
  return through ? out : null;
}
