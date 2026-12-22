import type { TikzFill } from "@chalklee/tikz";
import { Circle, CircleDot, DraftingCompass, MousePointer2, PaintBucket, Scissors, Slash, Spline, Type, type LucideIcon } from "lucide-react";
import type { MarkKind } from "./marks";

export type Tool = "select" | "line" | "curve" | "circle" | "dot" | "label" | "sign" | "area" | "cut";

export const TOOLS: readonly { tool: Tool; name: string; key: string; icon: LucideIcon }[] = [
  { tool: "select", name: "选择", key: "V", icon: MousePointer2 },
  { tool: "line", name: "直线", key: "L", icon: Slash },
  { tool: "curve", name: "曲线", key: "C", icon: Spline },
  { tool: "circle", name: "圆", key: "O", icon: Circle },
  { tool: "dot", name: "点", key: "D", icon: CircleDot },
  { tool: "label", name: "文字", key: "T", icon: Type },
  { tool: "sign", name: "标记", key: "M", icon: DraftingCompass },
  { tool: "area", name: "阴影", key: "S", icon: PaintBucket },
  { tool: "cut", name: "修剪", key: "X", icon: Scissors }
];

/** What new things look like, kept from one to the next. */
export interface ToolLook { dashed: boolean; arrow: boolean; sign: MarkKind; count: number; fill: Exclude<TikzFill, "none"> }
export const FIRST_LOOK: ToolLook = { dashed: false, arrow: false, sign: "right", count: 1, fill: "north east lines" };

export const SIGNS: readonly { kind: MarkKind; name: string; hint: string }[] = [
  { kind: "right", name: "直角", hint: "点直角的里面" }, { kind: "angle", name: "角", hint: "点角的里面" }, { kind: "ticks", name: "等长", hint: "点一条线段" },
  { kind: "parallel", name: "平行", hint: "点一条线段" }, { kind: "brace", name: "大括号", hint: "点线段要标的一侧，或从一点拖到另一点" }, { kind: "measure", name: "尺寸", hint: "点线段要标的一侧，或从一点拖到另一点" }
];
export const FILLS: readonly { fill: Exclude<TikzFill, "none">; name: string }[] = [
  { fill: "north east lines", name: "斜线" }, { fill: "north west lines", name: "反斜线" }, { fill: "horizontal lines", name: "横线" }, { fill: "vertical lines", name: "竖线" },
  { fill: "crosshatch", name: "网格" }, { fill: "dots", name: "点" }, { fill: "gray", name: "灰色" }, { fill: "black", name: "黑色" }, { fill: "white", name: "白色" }
];

/** What to do with a tool, one step after the other. */
export function stepsOf(tool: Tool, look: ToolLook): readonly string[] {
  switch (tool) {
    case "select": return [];
    case "line": return ["选起点", "选终点"];
    case "curve": return ["沿着线画一笔，或依次点几下", "双击结束"];
    case "circle": return ["选圆心", "选圆上一点"];
    case "dot": return ["点一下放一个点"];
    case "label": return ["点要写字的地方"];
    case "sign": return [SIGNS.find(({ kind }) => kind === look.sign)!.hint];
    case "area": return ["点要涂的区域"];
    case "cut": return ["点多出来的一截"];
  }
}
