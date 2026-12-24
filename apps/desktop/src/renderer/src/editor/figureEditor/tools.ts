import type { TikzDash, TikzFill } from "@chalklee/tikz";
import { Circle, CircleDot, DraftingCompass, MousePointer2, MoveUpRight, PaintBucket, RectangleHorizontal, Ruler, Scissors, Slash, Spline, Type, type LucideIcon } from "lucide-react";
import type { MarkKind } from "./marks";

export type Tool = "select" | "line" | "arrow" | "curve" | "box" | "circle" | "dot" | "label" | "angle" | "side" | "area" | "cut";

/** `about` says more than the name has room for, and `apart` begins another group. */
export const TOOLS: readonly { tool: Tool; name: string; about?: string; key: string; icon: LucideIcon; apart?: boolean }[] = [
  { tool: "select", name: "选择", key: "V", icon: MousePointer2 },
  { tool: "line", name: "直线", key: "L", icon: Slash, apart: true },
  { tool: "arrow", name: "箭头", key: "A", icon: MoveUpRight },
  { tool: "curve", name: "曲线", key: "C", icon: Spline },
  { tool: "box", name: "方框", key: "R", icon: RectangleHorizontal },
  { tool: "circle", name: "圆", key: "O", icon: Circle },
  { tool: "dot", name: "点", key: "D", icon: CircleDot },
  { tool: "label", name: "文字", key: "T", icon: Type },
  { tool: "angle", name: "标角", about: "标直角，或用弧线标角", key: "M", icon: DraftingCompass, apart: true },
  { tool: "side", name: "标线段", about: "标等长、平行、大括号、尺寸", key: "N", icon: Ruler },
  { tool: "area", name: "阴影", key: "S", icon: PaintBucket, apart: true },
  { tool: "cut", name: "修剪", key: "X", icon: Scissors }
];

export interface Sign { kind: MarkKind; count: number }
/** What new things look like, kept from one to the next. */
export interface ToolLook { dash: TikzDash; arrow: boolean; /** Of lines, dots and words; nothing for the one the drawing has. */ color?: string; /** The sign for an angle and the one for a side. */ angle: Sign; side: Sign; fill: Exclude<TikzFill, "none">; fillColor: string }
export const BLACK = "#000000", LIGHT = "#cccccc";
export const FIRST_LOOK: ToolLook = { dash: "solid", arrow: false, angle: { kind: "right", count: 1 }, side: { kind: "ticks", count: 1 }, fill: "north east lines", fillColor: BLACK };

export const SIGNS: Record<"angle" | "side", readonly { kind: MarkKind; name: string; hint: string }[]> = {
  angle: [{ kind: "right", name: "直角", hint: "点直角的里面" }, { kind: "angle", name: "弧线", hint: "点角的里面，或从角的一边拖到另一边" }],
  side: [
    { kind: "ticks", name: "等长", hint: "点一条线段" }, { kind: "parallel", name: "平行", hint: "点一条线段" },
    { kind: "brace", name: "大括号", hint: "点线段的一侧，或从一点拖到另一点" }, { kind: "measure", name: "尺寸", hint: "点线段的一侧，或从一点拖到另一点" }
  ]
};
/** The sign a tool puts down, if it is one that does. */
export const signOf = (tool: Tool, look: ToolLook): Sign | null => tool === "angle" || tool === "side" ? look[tool] : null;
export const FILLS: readonly { fill: Exclude<TikzFill, "none">; name: string }[] = [
  { fill: "solid", name: "纯色" }, { fill: "north east lines", name: "斜线" }, { fill: "north west lines", name: "反斜线" }, { fill: "horizontal lines", name: "横线" }, { fill: "vertical lines", name: "竖线" },
  { fill: "crosshatch", name: "网格" }, { fill: "dots", name: "点" }
];
const usual = (fill: TikzFill | "other") => fill === "solid" ? LIGHT : BLACK;
/** Too light for thin lines on paper. */
const isPale = (color: string) => { const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)); return 0.3 * r + 0.59 * g + 0.11 * b > 195; };
/** The color for another way to fill what has one: the same when it was chosen, unless a pattern would not show in it. */
export const colorFor = (fill: TikzFill, before: TikzFill | "other", color: string | null) => color && fill === before ? color : !color || color === usual(before) || fill !== "solid" && isPale(color) ? usual(fill) : color;

export const DASHES: readonly { dash: Exclude<TikzDash, "solid">; name: string }[] = [{ dash: "dashed", name: "虚线" }, { dash: "dotted", name: "点线" }, { dash: "dash dot", name: "点划线" }];

/**
 * Tools whose work is likely to be changed right after, so it is selected and they give way, and what asks them to stay.
 * With the others a click is all there is to it, and there is often another one to come.
 */
export const KEEPS: Partial<Record<Tool, string>> = { line: "连着画", arrow: "连着画", curve: "连着画", box: "连着画", circle: "连着画", label: "连着写" };

/** What to do with a tool, one step after the other. */
export function stepsOf(tool: Tool, look: ToolLook): readonly string[] {
  switch (tool) {
    case "select": return [];
    case "line": return ["选起点", "选终点"];
    case "arrow": return ["选起点", "选箭头指到的地方"];
    case "curve": return ["沿着线画一笔，或依次点几下", "双击结束"];
    case "box": return ["选一个角", "选对面的角"];
    case "circle": return ["选圆心", "选圆上一点"];
    case "dot": return ["点一下放一个点"];
    case "label": return ["点要写字的地方"];
    case "angle": case "side": return [SIGNS[tool].find(({ kind }) => kind === look[tool].kind)!.hint];
    case "area": return ["点要涂的区域"];
    case "cut": return ["点多出来的一截"];
  }
}
