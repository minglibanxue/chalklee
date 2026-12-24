/**
 * Pictures on the dark chalkboard. A figure drawn in dark lines on white paper is shown as chalk lines on the board
 * itself, so what the teacher adds in chalk can be seen on it. Photographs and shaded pictures stay as they are.
 */

/** Chalk white, as the board's own text. */
const CHALK = [236, 238, 237] as const;
/** What counts as paper, after the paper has been made white. */
const PAPER = 0.92;
/** Paper darker than this is a photograph's background, not paper. */
const DARKEST_PAPER = 170;
/** How much of a picture is paper when it is a line drawing. */
const MOSTLY_PAPER = 0.6;
/** An illustration has color nearly everywhere; as chalk it would be a photographic negative. */
const COLOR = 0.16, MOST_COLORED = 0.3;
/** Fainter than this is the grain of a scan. */
const GRAIN = 0.07;
const MOVING = /<animate|<set[\s>]|animation|@keyframes/i;
const LONGEST_BITMAP = 2400, LONGEST_DRAWING = 2000;

/** How bright the paper of a picture is, 0–255: nearly the brightest there is of it. */
function paperOf(data: Uint8ClampedArray): number {
  const counts = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) counts[Math.min(data[i], data[i + 1], data[i + 2])]++;
  let left = data.length / 4 * 0.15;
  for (let level = 255; level > 0; level--) if ((left -= counts[level]) <= 0) return level;
  return 0;
}

/** Whether opaque pixels show dark lines on white paper. */
export function isLineDrawing(data: Uint8ClampedArray): boolean {
  const paper = paperOf(data);
  if (paper < DARKEST_PAPER) return false;
  let white = 0, colored = 0;
  const count = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    const least = Math.min(data[i], data[i + 1], data[i + 2]);
    if (least / paper >= PAPER) white++;
    if ((Math.max(data[i], data[i + 1], data[i + 2]) - least) / paper > COLOR) colored++;
  }
  return white / count >= MOSTLY_PAPER && colored / count <= MOST_COLORED;
}

/** Turns opaque pixels of a line drawing into chalk on nothing: paper is left out, black becomes white, colors keep their hue. */
export function toChalk(data: Uint8ClampedArray): void {
  const paper = Math.max(1, paperOf(data));
  for (let i = 0; i < data.length; i += 4) {
    const r = Math.min(1, data[i] / paper), g = Math.min(1, data[i + 1] / paper), b = Math.min(1, data[i + 2] / paper);
    const ink = 1 - Math.min(r, g, b), most = Math.max(r, g, b);
    if (ink <= GRAIN) { data[i + 3] = 0; continue; }
    // The ink itself, without the paper that shows through it.
    const colored = (most - 1 + ink) / ink, hue = most - 1 + ink || 1;
    const channel = (value: number, chalk: number) => Math.round(chalk * (1 - colored) + (0.5 + 0.5 * (value - 1 + ink) / hue) * 255 * colored);
    data[i] = channel(r, CHALK[0]);
    data[i + 1] = channel(g, CHALK[1]);
    data[i + 2] = channel(b, CHALK[2]);
    data[i + 3] = Math.round(255 * Math.min(1, (ink - GRAIN) / (1 - GRAIN)));
  }
}

const made = new WeakMap<HTMLImageElement, { src: string; chalk: HTMLCanvasElement | null }>();

/** A loaded picture as chalk lines, or null when it is no line drawing and keeps its light background. */
export function chalkPicture(image: HTMLImageElement): HTMLCanvasElement | null {
  if (!image.complete || !image.naturalWidth) return null;
  const known = made.get(image);
  if (known?.src === image.src) return known.chalk;
  let chalk: HTMLCanvasElement | null = null;
  try {
    const vector = image.src.startsWith("data:image/svg+xml");
    if (vector && MOVING.test(decodeURIComponent(image.src))) throw new Error("A moving drawing goes on moving.");
    const { naturalWidth: width, naturalHeight: height } = image, longest = Math.max(width, height);
    // A vector drawing is as sharp as it is drawn here, and boards are enlarged.
    const scale = vector ? LONGEST_DRAWING / longest : Math.min(1, LONGEST_BITMAP / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    if (isLineDrawing(pixels.data)) {
      toChalk(pixels.data);
      context.putImageData(pixels, 0, 0);
      chalk = canvas;
    }
  } catch { /* A picture that cannot be read keeps its light background. */ }
  made.set(image, { src: image.src, chalk });
  return chalk;
}
