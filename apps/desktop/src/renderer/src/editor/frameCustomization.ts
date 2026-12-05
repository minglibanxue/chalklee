import { THEME_COLOR_OPTIONS } from "../theme/palette";

/** The colour a frame takes when its own cannot be read: the first theme colour's accent. */
const FALLBACK_ACCENT = THEME_COLOR_OPTIONS[0].light.preview[1];

function normalizeFrameColor(value: string) {
  const hex = value.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) return `#${[...hex].map(char => char + char).join("")}`.toLowerCase();
  return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex.toLowerCase()}` : null;
}

export function chalkLeeFrameTint(color: string, white = .84) {
  const hex = normalizeFrameColor(color) ?? FALLBACK_ACCENT;
  return `#${[1, 3, 5].map(start => Math.round(parseInt(hex.slice(start, start + 2), 16) * (1 - white) + 255 * white).toString(16).padStart(2, "0")).join("")}`;
}

/** Bright yellow/orange can stay vivid on the border while plain titles remain readable. */
export function chalkLeeFrameLabelText(color: string, background = "#ffffff") {
  const accent = normalizeFrameColor(color);
  const surface = normalizeFrameColor(background);
  // Keep archived alpha colors intact; their contrast depends on the paper beneath them.
  if (!accent || !surface) return color;
  const target = frameColorContrast("#000000", surface) > frameColorContrast("#ffffff", surface) ? 0 : 255;
  for (let step = 0; step <= 20; step++) {
    const candidate = `#${[1, 3, 5].map(start => Math.round(parseInt(accent.slice(start, start + 2), 16) * (1 - step / 20) + target * step / 20).toString(16).padStart(2, "0")).join("")}`;
    if (frameColorContrast(candidate, surface) >= 4.5) return candidate;
  }
  return target === 0 ? "#000000" : "#ffffff";
}

function frameColorContrast(left: string, right: string) {
  const luminance = (value: string) => [1, 3, 5].reduce((sum, start, index) => {
    const channel = parseInt(value.slice(start, start + 2), 16) / 255;
    const linear = channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    return sum + linear * [.2126, .7152, .0722][index];
  }, 0);
  const [low, high] = [luminance(left), luminance(right)].sort((a, b) => a - b);
  return (high + .05) / (low + .05);
}
