import type { ChalkLeeBoxStyle } from "@chalklee/format";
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

/** The room a frame that sets none keeps beside and under its words, as the paper's styles draw it. */
export const CHALKLEE_BOX_SIDE_ROOM_PT = 14;
export const CHALKLEE_BOX_END_ROOM_PT = 10;
const HEAD_ROOM_PT = 12;

/** What 间距 sets of a frame; null takes a distance back to the paper's. */
export type ChalkLeeFrameRoom = { sidePt?: number; endPt?: number; spaceBeforePt?: number | null; spaceAfterPt?: number | null; textFlush?: boolean };

/** A frame with its room set. What it keeps above the words for a title inside it stays on top of the room given. */
export function chalkLeeFrameWithRoom(style: ChalkLeeBoxStyle, room: ChalkLeeFrameRoom): ChalkLeeBoxStyle {
  const { textFlush, spaceBeforePt, spaceAfterPt, ...rest } = style;
  const { top, right, bottom, left } = style.paddingPt ?? { top: HEAD_ROOM_PT, right: CHALKLEE_BOX_SIDE_ROOM_PT, bottom: CHALKLEE_BOX_END_ROOM_PT, left: CHALKLEE_BOX_SIDE_ROOM_PT };
  const end = room.endPt ?? bottom, before = room.spaceBeforePt === undefined ? spaceBeforePt : room.spaceBeforePt, after = room.spaceAfterPt === undefined ? spaceAfterPt : room.spaceAfterPt;
  return {
    ...rest,
    ...room.sidePt !== undefined || room.endPt !== undefined ? { paddingPt: { top: room.endPt === undefined ? top : end + Math.max(0, top - bottom), right: room.sidePt ?? right, bottom: end, left: room.sidePt ?? left } } : {},
    ...before != null ? { spaceBeforePt: before } : {}, ...after != null ? { spaceAfterPt: after } : {}, ...(room.textFlush ?? textFlush) ? { textFlush: true as const } : {}
  };
}
