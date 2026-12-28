import {
  amber,
  amberDark,
  blue,
  blueDark,
  green,
  greenDark,
  mint,
  orange,
  orangeDark,
  pink,
  red,
  redDark,
  sageDark,
  slate,
  violet,
  violetDark,
  yellow
} from "@radix-ui/colors";
import type { WhiteboardBackground, WhiteboardHue, WhiteboardItem } from "../../../shared/whiteboard/types";
import type { FigureColors } from "./figures/drawFigures";

export interface WhiteboardSurfacePalette {
  id: WhiteboardBackground;
  label: string;
  /** Solid background used for canvas export and swatches. */
  background: string;
  /** Optional subtle CSS gradient for on-screen depth (all stops from Radix scales). */
  backgroundCss: string;
  gridColor: string;
  isDark: boolean;
  defaultInk: string;
  questionPaperBg: string;
  questionPaperBorder: string;
  questionTextColor: string;
  questionMutedColor: string;
  questionAccentColor: string;
  /** Floating chrome (toolbar, bottom capsule, popovers) harmonised with the board surface. */
  chromeBg: string;
  chromeBorder: string;
  chromeText: string;
  chromeMuted: string;
  chromeHoverBg: string;
  chromeFillBg: string;
  chromeSelectedBg: string;
  chromeSelectedFg: string;
  chromeSelectedBorder: string;
  chromeDanger: string;
}

/**
 * Whiteboard surfaces use @radix-ui/colors explicitly and stay independent of the app's light/dark chrome.
 * Chalkboard uses Radix dark green steps 2-3 for matte pine-green depth, sageDark step 12 for soft chalk-white text,
 * and sageDark translucent cards for floating controls so bright white bars never clash against the dark board.
 */
export const WHITEBOARD_SURFACES: Record<WhiteboardBackground, WhiteboardSurfacePalette> = {
  chalkboard: {
    id: "chalkboard",
    label: "深色黑板",
    background: greenDark.green3,
    backgroundCss: `radial-gradient(ellipse 85% 75% at 50% 35%, ${greenDark.green3} 0%, ${greenDark.green2} 100%)`,
    gridColor: greenDark.green6,
    isDark: true,
    defaultInk: sageDark.sage12,
    questionPaperBg: greenDark.green2,
    questionPaperBorder: greenDark.green6,
    questionTextColor: sageDark.sage12,
    questionMutedColor: sageDark.sage11,
    questionAccentColor: blueDark.blue11,
    chromeBg: "rgba(23, 25, 24, 0.88)",
    chromeBorder: sageDark.sage6,
    chromeText: sageDark.sage12,
    chromeMuted: sageDark.sage11,
    chromeHoverBg: sageDark.sage4,
    chromeFillBg: sageDark.sage3,
    chromeSelectedBg: blueDark.blue4,
    chromeSelectedFg: blueDark.blue11,
    chromeSelectedBorder: blueDark.blue6,
    chromeDanger: redDark.red11
  },
  light: {
    id: "light",
    label: "浅色白板",
    background: slate.slate1,
    backgroundCss: slate.slate1,
    gridColor: slate.slate5,
    isDark: false,
    defaultInk: slate.slate12,
    questionPaperBg: "#ffffff",
    questionPaperBorder: slate.slate6,
    questionTextColor: slate.slate12,
    questionMutedColor: slate.slate11,
    questionAccentColor: blue.blue11,
    chromeBg: "rgba(255, 255, 255, 0.94)",
    chromeBorder: slate.slate6,
    chromeText: slate.slate12,
    chromeMuted: slate.slate11,
    chromeHoverBg: slate.slate3,
    chromeFillBg: slate.slate3,
    chromeSelectedBg: blue.blue3,
    chromeSelectedFg: blue.blue11,
    chromeSelectedBorder: blue.blue6,
    chromeDanger: red.red11
  },
  warm: {
    id: "warm",
    label: "护眼浅底",
    background: amber.amber2,
    backgroundCss: amber.amber2,
    gridColor: amber.amber5,
    isDark: false,
    defaultInk: slate.slate12,
    questionPaperBg: amber.amber1,
    questionPaperBorder: amber.amber6,
    questionTextColor: slate.slate12,
    questionMutedColor: slate.slate11,
    questionAccentColor: blue.blue11,
    chromeBg: "rgba(254, 253, 251, 0.94)",
    chromeBorder: amber.amber6,
    chromeText: slate.slate12,
    chromeMuted: slate.slate11,
    chromeHoverBg: amber.amber3,
    chromeFillBg: amber.amber3,
    chromeSelectedBg: blue.blue3,
    chromeSelectedFg: blue.blue11,
    chromeSelectedBorder: blue.blue6,
    chromeDanger: red.red11
  }
};

export interface WhiteboardInkSwatch {
  id: string;
  label: string;
  color: string;
}

/** High-legibility chalk swatches for dark chalkboard (Radix dark steps 9-12). */
export const WHITEBOARD_CHALK_SWATCHES: WhiteboardInkSwatch[] = [
  { id: "chalk-white", label: "粉笔白", color: sageDark.sage12 },
  { id: "chalk-amber", label: "粉笔黄", color: amberDark.amber9 },
  { id: "chalk-red", label: "批注红", color: redDark.red11 },
  { id: "chalk-blue", label: "讲解蓝", color: blueDark.blue11 },
  { id: "chalk-green", label: "重点绿", color: greenDark.green11 },
  { id: "chalk-violet", label: "强调紫", color: violetDark.violet11 },
  { id: "ink", label: "深墨", color: slate.slate12 }
];

/** High-legibility ink swatches for light and warm surfaces (Radix light steps 9-12). */
export const WHITEBOARD_PEN_SWATCHES: WhiteboardInkSwatch[] = [
  { id: "ink", label: "深墨", color: slate.slate12 },
  { id: "red", label: "批注红", color: red.red10 },
  { id: "blue", label: "讲解蓝", color: blue.blue11 },
  { id: "green", label: "重点绿", color: green.green10 },
  { id: "orange", label: "活力橙", color: orange.orange10 },
  { id: "violet", label: "强调紫", color: violet.violet9 },
  { id: "white", label: "白色", color: "#ffffff" }
];

export function penSwatchesForBackground(background: WhiteboardBackground): WhiteboardInkSwatch[] {
  return WHITEBOARD_SURFACES[background].isDark ? WHITEBOARD_CHALK_SWATCHES : WHITEBOARD_PEN_SWATCHES;
}

export const WHITEBOARD_HIGHLIGHTER_SWATCHES: WhiteboardInkSwatch[] = [
  { id: "yellow", label: "柠檬黄", color: yellow.yellow5 },
  { id: "mint", label: "薄荷绿", color: mint.mint6 },
  { id: "blue", label: "晴空蓝", color: blue.blue6 },
  { id: "pink", label: "樱花粉", color: pink.pink6 }
];

const same = (color: string) => ({ line: color, text: color });
/** Curves keep their color when the board's surface changes, in a shade that is readable there. */
const CURVE_HUES: Record<"light" | "dark", Record<Exclude<WhiteboardHue, "ink">, { line: string; text: string }>> = {
  light: {
    blue: { line: blue.blue9, text: blue.blue11 }, red: { line: red.red9, text: red.red11 }, green: { line: green.green9, text: green.green11 },
    orange: { line: orange.orange9, text: orange.orange11 }, violet: { line: violet.violet9, text: violet.violet11 }
  },
  dark: { blue: same(blueDark.blue11), red: same(redDark.red11), green: same(greenDark.green11), orange: same(orangeDark.orange11), violet: same(violetDark.violet11) }
};
export const WHITEBOARD_HUE_NAMES: Record<WhiteboardHue, string> = { blue: "蓝色", red: "红色", green: "绿色", orange: "橙色", violet: "紫色", ink: "墨色" };
export function figureColors(background: WhiteboardBackground): FigureColors {
  const surface = WHITEBOARD_SURFACES[background];
  return { board: surface.background, grid: surface.gridColor, hues: { ...CURVE_HUES[surface.isDark ? "dark" : "light"], ink: same(surface.defaultInk) } };
}

export const WHITEBOARD_PEN_WIDTHS = [2, 3, 5, 7, 10] as const;

/** Adapt the two writing inks for display and export only. Leave annotations and highlighters in their chosen hues. */
export function whiteboardDisplayItems(items: readonly WhiteboardItem[], background: WhiteboardBackground): WhiteboardItem[] {
  const color = WHITEBOARD_SURFACES[background].defaultInk;
  return items.map(item => {
    if (item.kind === "image" || (item.kind === "stroke" && item.tool === "highlighter") || item.color === color) return item;
    return item.color === WHITEBOARD_SURFACES.chalkboard.defaultInk || item.color === WHITEBOARD_SURFACES.light.defaultInk
      ? { ...item, color } : item;
  });
}

function parseHexLuminance(hex: string): number | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const raw = match[1];
  const full = raw.length === 3 ? raw.split("").map(c => c + c).join("") : raw;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Prevents invisible ink when a dark swatch is chosen on chalkboard or light chalk is chosen on a light board. */
export function resolveReadableInkColor(
  color: string,
  background: WhiteboardBackground
): { color: string; adjusted: boolean; notice?: string } {
  const surface = WHITEBOARD_SURFACES[background];
  const lum = parseHexLuminance(color);
  if (lum === null) return { color, adjusted: false };
  if (surface.isDark && lum < 0.22) {
    return { color: surface.defaultInk, adjusted: true, notice: "深色黑板上深墨不易看清，已切换为粉笔白" };
  }
  if (!surface.isDark && lum > 0.82) {
    return { color: slate.slate12, adjusted: true, notice: "浅色底板上粉笔白不易看清，已切换为深墨" };
  }
  return { color, adjusted: false };
}
