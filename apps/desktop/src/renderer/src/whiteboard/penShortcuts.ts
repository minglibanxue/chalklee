import type { WhiteboardBackground } from "../../../shared/whiteboard/types";
import { resolveReadableInkColor, WHITEBOARD_CHALK_SWATCHES, WHITEBOARD_HIGHLIGHTER_SWATCHES, WHITEBOARD_PEN_SWATCHES, WHITEBOARD_SURFACES } from "./palette";

/** Pens share line widths and per-slot dashed settings, while keeping a separate palette for the dark board. */
export interface PenShortcuts {
  ink: string[];
  chalk: string[];
  highlighter: string[];
  penWidths: number[];
  penDashed: boolean[];
  highlighterWidths: number[];
}

export const defaultPenShortcuts: PenShortcuts = {
  ink: WHITEBOARD_PEN_SWATCHES.slice(0, 5).map(s => s.color),
  chalk: WHITEBOARD_CHALK_SWATCHES.slice(0, 5).map(s => s.color),
  highlighter: WHITEBOARD_HIGHLIGHTER_SWATCHES.map(s => s.color),
  penWidths: [2, 3, 7],
  penDashed: [false, false, false],
  highlighterWidths: [12, 18, 30]
};

export const maxWidth = { penWidths: 20, highlighterWidths: 60 };

export function shortcutKeys(highlighter: boolean, background: WhiteboardBackground) {
  return {
    colors: highlighter ? "highlighter" : background === "chalkboard" ? "chalk" : "ink",
    widths: highlighter ? "highlighterWidths" : "penWidths"
  } as const;
}

const MATCHING_HUE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  [WHITEBOARD_PEN_SWATCHES[0].color, WHITEBOARD_CHALK_SWATCHES[0].color], // 深墨 <-> 粉笔白
  [WHITEBOARD_PEN_SWATCHES[1].color, WHITEBOARD_CHALK_SWATCHES[2].color], // 批注红
  [WHITEBOARD_PEN_SWATCHES[2].color, WHITEBOARD_CHALK_SWATCHES[3].color], // 讲解蓝
  [WHITEBOARD_PEN_SWATCHES[3].color, WHITEBOARD_CHALK_SWATCHES[4].color], // 重点绿
  [WHITEBOARD_PEN_SWATCHES[4].color, WHITEBOARD_CHALK_SWATCHES[1].color], // 活力橙 <-> 粉笔黄
  [WHITEBOARD_PEN_SWATCHES[5].color, WHITEBOARD_CHALK_SWATCHES[5].color]  // 强调紫
];

/** Earlier default palettes before the contrast and pastel refresh, upgraded only when untouched. */
const LEGACY_DEFAULT_INK = ["#1c2024", "#e5484d", "#0090ff", "#30a46c", "#ffc53d"] as const;
const LEGACY_DEFAULT_HIGHLIGHTER = ["#e9c162", "#8eceaa", "#8ec8f6", "#f5ae73"] as const;

const samePalette = (list: readonly unknown[] | undefined, target: readonly string[]) =>
  Array.isArray(list) && list.length === target.length && target.every((c, i) => typeof list[i] === "string" && list[i].toLowerCase() === c);

/** Maps an untouched legacy default active color to the refreshed palette; leaves custom colors alone. */
export function migrateLegacyDefaultColor(color: string, highlighter: boolean, rawShortcuts?: Partial<PenShortcuts>): string {
  const legacy = highlighter ? LEGACY_DEFAULT_HIGHLIGHTER : LEGACY_DEFAULT_INK;
  const rawList = highlighter ? rawShortcuts?.highlighter : rawShortcuts?.ink;
  if (rawList !== undefined && !samePalette(rawList, legacy)) return color;
  const index = legacy.indexOf(color.toLowerCase() as never);
  if (index < 0) return color;
  return (highlighter ? defaultPenShortcuts.highlighter : defaultPenShortcuts.ink)[index] ?? color;
}

/**
 * Keeps the active pen color aligned with the destination surface's shortcut palette when crossing between
 * light boards and the dark chalkboard, preserving the same hue role whenever possible.
 */
export function adaptPenColorForSurface(
  color: string,
  fromBackground: WhiteboardBackground,
  toBackground: WhiteboardBackground,
  shortcuts: PenShortcuts,
  activeSlot = -1
): { color: string; slot: number; adjusted: boolean; notice?: string } {
  const fromDark = WHITEBOARD_SURFACES[fromBackground].isDark;
  const toDark = WHITEBOARD_SURFACES[toBackground].isDark;
  const targetColors = shortcuts[shortcutKeys(false, toBackground).colors];
  if (fromDark === toDark) {
    const slot = activeSlot >= 0 && activeSlot < targetColors.length && targetColors[activeSlot].toLowerCase() === color.toLowerCase()
      ? activeSlot
      : targetColors.findIndex(c => c.toLowerCase() === color.toLowerCase());
    return { color, slot, adjusted: false };
  }

  const lower = color.toLowerCase();
  const pair = MATCHING_HUE_PAIRS.find(([light, dark]) => (fromDark ? dark : light).toLowerCase() === lower);
  if (pair) {
    const mapped = toDark ? pair[1] : pair[0];
    const slot = targetColors.findIndex(c => c.toLowerCase() === mapped.toLowerCase());
    if (slot >= 0) return { color: targetColors[slot], slot, adjusted: false };
  }

  const checked = resolveReadableInkColor(color, toBackground);
  const matched = targetColors.findIndex(c => c.toLowerCase() === checked.color.toLowerCase());
  if (matched >= 0) return { color: targetColors[matched], slot: matched, adjusted: checked.adjusted, notice: checked.notice };
  if (activeSlot >= 0 && activeSlot < targetColors.length) {
    return { color: targetColors[activeSlot], slot: activeSlot, adjusted: checked.adjusted, notice: checked.notice };
  }
  return { color: checked.color, slot: -1, adjusted: checked.adjusted, notice: checked.notice };
}

/** Keep usable shortcuts when upgrading or recovering incomplete settings. */
export function readPenShortcuts(raw?: Partial<PenShortcuts>): PenShortcuts {
  const colors = (key: "ink" | "chalk" | "highlighter") => {
    if (key === "ink" && samePalette(raw?.ink, LEGACY_DEFAULT_INK)) return [...defaultPenShortcuts.ink];
    if (key === "highlighter" && samePalette(raw?.highlighter, LEGACY_DEFAULT_HIGHLIGHTER)) return [...defaultPenShortcuts.highlighter];
    return defaultPenShortcuts[key].map((fallback, index) => {
      const color = raw?.[key]?.[index];
      return typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : fallback;
    });
  };
  const widths = (key: keyof typeof maxWidth) => defaultPenShortcuts[key].map((fallback, index) => {
    const width = raw?.[key]?.[index];
    return typeof width === "number" && Number.isInteger(width) && width >= 1 && width <= maxWidth[key] ? width : fallback;
  });
  const penDashed = defaultPenShortcuts.penDashed.map((fallback, index) => {
    const dashed = raw?.penDashed?.[index];
    return typeof dashed === "boolean" ? dashed : fallback;
  });
  return {
    ink: colors("ink"), chalk: colors("chalk"), highlighter: colors("highlighter"),
    penWidths: widths("penWidths"), penDashed, highlighterWidths: widths("highlighterWidths")
  };
}
