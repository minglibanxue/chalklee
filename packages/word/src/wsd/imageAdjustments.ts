import type { Binary } from "./binary";
import { printColor } from "./styles";

interface ImageColors { palette: string[]; theme: string }
export interface ImageAdjustments {
  opacity: number;
  contrast: number;
  brightness: number;
  filter: number;
  options: number;
  tint: number;
}

export function adjustmentCost(attr?: ImageAdjustments) {
  if (!attr) return 0;
  const { filter, tint } = attr;
  const points = filter === 3 || filter === 4 ? 256 : filter === 7 ? 98 : 4;
  return points + (tint ? 256 : 0);
}

/** The holder's opacity belongs to this use of the image, never to the
 * shared picture pool entry. The brush has its own opacity elsewhere. */
function adjustments(opacity: number, contrast: number, brightness: number, filter: number, options: number, tint: number) {
  if (opacity === 255 && contrast === 128 && brightness === 128 && !filter && !tint) return;
  return { opacity, contrast, brightness, filter, options, tint };
}

export function readAdjustments(data: Binary, take: (n: number) => number, opacity = 255) {
  const p = take(8);
  return adjustments(opacity, data.byte(p + 1), data.byte(p + 2), data.byte(p + 3), data.byte(p) & 31, data.int(p + 4));
}

export function legacyAdjustments(packed: number, opacity = 255, filter = 0, contrast = 128) {
  if (!packed) return adjustments(opacity, contrast, 128, filter, 0, 0);
  const slot = packed & 15;
  return adjustments(opacity, packed >>> 16 & 255, packed >>> 8 & 255, filter, packed >>> 4 & 15, slot ? slot | 0xff00 : 0);
}

const grey = '<feColorMatrix values="' + "0.3 0.59 0.11 0 0 ".repeat(3) + '0 0 0 1 0"/>';
const unit = (value: number) => +value.toFixed(5);
function transfer(fn: (channel: number) => string) {
  return "<feComponentTransfer>" + ["R", "G", "B"].map((name, i) => `<feFunc${name} ${fn(i)}/>`).join("") + "</feComponentTransfer>";
}

/** The hue and saturation used for a tint are first quantised on a
 * 240-step scale. The subsequent lightness ramp uses 255 steps. */
function colorize(color: string, mode: number, reversed: boolean) {
  const n = Number.parseInt(color.slice(1), 16);
  const r = n >>> 16, g = n >>> 8 & 255, b = n & 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), range = max - min;
  const h = !range ? 0 : max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range;
  const hue = Math.trunc((h < 0 ? h + 6 : h) * 40) / 255;
  const saturation = range ? Math.trunc(240 * range / Math.min(max + min, 510 - max - min)) / 255 : 0;
  const start = Math.trunc(191 * (30 * r + 59 * g + 11 * b) / 25500);
  return (greyValue: number, channel: number, adjust: (n: number) => number) => {
    let light = start + Math.trunc(greyValue * 64 / 255);
    if (mode === 1 || mode === 2) {
      light = (mode === 1) !== reversed ? Math.trunc(greyValue * .4) : greyValue + Math.trunc((255 - greyValue) * .6);
    }
    const l = adjust(light) / 255;
    const a = saturation * Math.min(l, 1 - l);
    const k = (12 * hue + [0, 8, 4][channel]) % 12;
    return Math.trunc(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
}

/** Increase HSL lightness by half without changing the hue or saturation.
 * For a fixed input lightness the mapping of each channel is affine.
 * Generate both coefficients at the breakpoints of the lightness range. */
function lighten() {
  const channels = ["1 0 0", "0 1 0", "0 0 1"].map((mask, index) =>
    `<feColorMatrix in="SourceGraphic" values="${(mask + " 0 0 ").repeat(3)}0 0 0 0 1" result="c${index}"/>`);
  const extremes = ["darken", "lighten"].map(mode =>
    `<feBlend in="c0" in2="c1" mode="${mode}"/><feBlend in2="c2" mode="${mode}" result="${mode}"/>`);
  const slopes = [], offsets = [];
  for (let i = 0; i <= 48; i++) {
    const light = i / 48, lifted = Math.min(1, light * 1.5);
    const scale = i <= 16 ? 1.5 : i >= 32 ? 0 : (1 - lifted) / Math.min(light, 1 - light);
    slopes.push(unit(scale / 1.5));
    offsets.push(unit(lifted - light * scale));
  }
  const curve = (name: string, values: number[]) =>
    `<feComponentTransfer in="light" result="${name}">` +
    ["R", "G", "B"].map(t => `<feFunc${t} type="table" tableValues="${values.join(" ")}"/>`).join("") + "</feComponentTransfer>";
  return channels.join("") + extremes.join("")
    + '<feComposite in="lighten" in2="darken" operator="arithmetic" k2=".5" k3=".5" result="light"/>'
    + curve("factor", slopes) + curve("addition", offsets)
    + '<feColorMatrix in="SourceGraphic" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 0 1"/>'
    + '<feComposite in2="factor" operator="arithmetic" k1="1.5"/>'
    + '<feComposite in2="addition" operator="arithmetic" k2="1" k3="1"/>'
    + '<feComposite in2="SourceAlpha" operator="in"/>';
}

/** The two relief modes use opposite diagonals. Filter in source-pixel
 * units, preserving the alpha of the original image. */
function spatialFilter(index: number, pixels?: number[]) {
  const [x, y] = pixels?.every(n => n >= 1 && n <= 100000) ? pixels : [256, 256];
  if (index === 6) {
    // Approximate the random 5×5 neighbourhood with a repeatable field.
    return `<feTurbulence type="fractalNoise" baseFrequency="${x * .71} ${y * .71}" seed="1" result="noise"/>`
      + `<feDisplacementMap in="SourceGraphic" in2="noise" scale="${4 / Math.max(x, y)}" xChannelSelector="R" yChannelSelector="G"/>`;
  }
  const kernel = (index === 4 ? "-1 0 0 0 1 0 0 0 0" : "1 0 0 0 -1 0 0 0 0");
  const bias = 162 / 255;
  const matrix = `<feConvolveMatrix in="SourceGraphic" order="3" kernelUnitLength="${1 / x} ${1 / y}" kernelMatrix="${kernel}" preserveAlpha="true"`;
  const lowerBound = Array.from({ length: 256 }, (_, i) => unit(Math.max(67, i) / 255)).join(" ");
  return matrix + ` divisor="1" bias="${bias}" result="light"/>`
    + matrix + ` divisor="-1" bias="-${bias}" result="dark"/>`
    + '<feBlend in="light" in2="dark" mode="lighten"/>'
    + transfer(() => `type="table" tableValues="${lowerBound}"`);
}

export function adjustedPicture(image: string, attr: ImageAdjustments | undefined, styles: ImageColors, id: string, pixels?: number[]) {
  if (!attr) return image;
  const { opacity, options, filter, tint } = attr;
  let effects = "";
  let c = attr.contrast, b = attr.brightness;
  if (c > 128) c = 128 + Math.trunc((c - 128) ** 2 / 50);
  const reversed = !!(options & 3) && !!(options & 8);
  if (reversed) b = 255 - b;
  const tone = (value: number) => c === 128 && b === 128 ? value :
    Math.min(255, Math.max(0, b + Math.trunc((value + b - 255) * c / 128)));

  if (filter === 1) effects += grey;
  if (filter === 2) effects += transfer(() => 'type="linear" slope="-1" intercept="1"');
  const spatial = filter === 3 || filter === 4 || filter === 6;
  if (spatial) effects += spatialFilter(filter, pixels);
  if (filter === 5) {
    // The threshold is applied after adjusting contrast and brightness.
    const cutoff = c === 0 ? (b > 160 ? -1 : 1) : ((160 - b) * 128 / c + 255 - b) / 255;
    effects += grey + transfer(() => `type="linear" slope="255" intercept="${unit(-cutoff * 255)}"`);
    b = c = 128;
  }
  if (filter === 7) effects += lighten();
  if (tint) {
    const ink = tint >>> 24 || tint & 0xff00 ? tint : tint | 0xff00;
    const apply = colorize(printColor(ink, styles), options & 3, reversed);
    effects += grey + transfer(channel => {
      const table = Array.from({ length: 256 }, (_, i) => unit(apply(i, channel, tone) / 255));
      return `type="table" tableValues="${table.join(" ")}"`;
    });
  } else if (b !== 128 || c !== 128) {
    const slope = c / 128, intercept = (b - (255 - b) * slope) / 255;
    effects += transfer(() => `type="linear" slope="${slope}" intercept="${unit(intercept)}"`);
  }
  if (!effects && opacity === 255) return image;
  const alpha = opacity === 255 ? "" : ` opacity="${unit(opacity / 255)}"`;
  const units = spatial ? ' primitiveUnits="objectBoundingBox"' : "";
  const def = effects ? `<filter id="${id}"${units} x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">${effects}</filter>` : "";
  const ref = effects ? ` filter="url(#${id})"` : "";
  return `${def}<g${ref}${alpha}>${image}</g>`;
}
