import type { WhiteboardAxesItem, WhiteboardItem, WhiteboardShapeItem, WhiteboardSolidItem } from "../../../../shared/whiteboard/types";
import { LINE_HEIGHT, newAxes } from "./axes";
import { isEvenShape, isLineShape, shapeIn, shapeNames, shapeSize, type ShapeChoice } from "./flatShapes";
import { freshNames } from "./names";
import { isEvenSolid, solidIn, solidNames, solidSize, type SolidChoice } from "./solids";

type Spot = [number, number];
/** What the shapes menu offers. */
export type FigureChoice = "axes" | "numberLine" | ShapeChoice | SolidChoice;
export const FLAT_CHOICES: readonly ShapeChoice[] = ["dot", "line", "arrow", "circle", "ellipse", "sector", "triangle", "right", "isosceles", "equilateral", "rect", "parallelogram", "rhombus", "trapezoid", "pentagon", "hexagon"];
export const SOLID_CHOICES: readonly SolidChoice[] = ["cube", "box", "prism3", "pyramid3", "pyramid4", "frustum4", "cylinder", "cone", "frustum", "sphere"];
export const FIGURE_NAMES: Record<FigureChoice, string> = {
  axes: "坐标系", numberLine: "数轴", dot: "点", line: "线段", arrow: "箭头", circle: "圆", ellipse: "椭圆", sector: "扇形", triangle: "三角形", right: "直角三角形", isosceles: "等腰三角形", equilateral: "等边三角形",
  rect: "矩形", parallelogram: "平行四边形", rhombus: "菱形", trapezoid: "梯形", pentagon: "正五边形", hexagon: "正六边形",
  cube: "正方体", box: "长方体", prism3: "三棱柱", pyramid3: "三棱锥", pyramid4: "四棱锥", frustum4: "四棱台", cylinder: "圆柱", cone: "圆锥", frustum: "圆台", sphere: "球"
};
export const isFigureChoice = (value: unknown): value is FigureChoice => typeof value === "string" && Object.hasOwn(FIGURE_NAMES, value);
export const isSolidChoice = (choice: FigureChoice): choice is SolidChoice => (SOLID_CHOICES as readonly string[]).includes(choice);
/** Drawn one after the other; anything else is selected once it is drawn, to go on with it. */
export const isDrawnOn = (choice: FigureChoice) => choice === "dot" || isLineShape(choice);
const isAxes = (choice: FigureChoice): choice is "axes" | "numberLine" => choice === "axes" || choice === "numberLine";

const PLANE = 400, LINE = 480;
/** The size a mere click gives, as a share of the usual one where the board has less room than that. */
export const usualSize = (choice: FigureChoice): Spot => choice === "axes" ? [PLANE, PLANE] : choice === "numberLine" ? [LINE, LINE_HEIGHT] : isSolidChoice(choice) ? solidSize(choice) : shapeSize(choice);

export interface FigureLook { color: string; width: number; dashed: boolean; grid: boolean; numbers: boolean }

/** The figure for a drag from one place to another, or null while that is too short to be one. */
export function figureBetween(choice: FigureChoice, id: string, from: Spot, to: Spot, look: FigureLook, even: boolean): WhiteboardShapeItem | WhiteboardSolidItem | WhiteboardAxesItem | null {
  const stroke = { color: look.color, width: look.width }, dashed = look.dashed ? { dashed: true } : {};
  if (choice === "dot") return { id, kind: "shape", ...stroke, ...shapeIn("dot", { x: to[0], y: to[1], width: 0, height: 0 }) };
  if (!isAxes(choice) && !isSolidChoice(choice) && isLineShape(choice)) return Math.hypot(to[0] - from[0], to[1] - from[1]) < 4 ? null : { id, kind: "shape", shapeType: choice, ...stroke, ...dashed, points: [from, to] };
  let width = Math.abs(to[0] - from[0]), height = Math.abs(to[1] - from[1]);
  if (choice === "numberLine") { if (width < 80) return null; return newAxes(id, true, { x: Math.min(from[0], to[0]), y: from[1] - LINE_HEIGHT / 2, width, height: LINE_HEIGHT }, look); }
  const keeps = choice === "axes" ? even : isSolidChoice(choice) ? even || isEvenSolid(choice) : even || isEvenShape(choice);
  if (keeps) {
    // As large as the longer side of the drag asks for, in the shape's own proportions.
    const [w, h] = choice === "equilateral" ? shapeSize(choice) : [1, 1], by = Math.max(width / w, height / h);
    [width, height] = [w * by, h * by];
  }
  if (width < 10 || height < 10 || choice === "axes" && Math.min(width, height) < 80) return null;
  const box = { x: to[0] < from[0] ? from[0] - width : from[0], y: to[1] < from[1] ? from[1] - height : from[1], width, height };
  if (choice === "axes") return newAxes(id, false, box, look);
  if (isSolidChoice(choice)) return { id, kind: "solid", ...stroke, ...solidIn(choice, box) };
  return { id, kind: "shape", ...stroke, ...dashed, ...shapeIn(choice, box) };
}

/** The figure at its usual size around a place, kept inside what is seen of the board. */
export function figureAt(choice: FigureChoice, id: string, [x, y]: Spot, look: FigureLook, seen: { x: number; y: number; width: number; height: number }) {
  const [w, h] = usualSize(choice), by = isAxes(choice) ? Math.min(1, Math.max(0.5, Math.min((seen.width - 40) / w, (seen.height - 40) / h))) : 1, width = w * by, height = choice === "numberLine" ? LINE_HEIGHT : h * by;
  const inside = (at: number, size: number, low: number, room: number) => size > room ? at - size / 2 : Math.max(low, Math.min(low + room - size, at - size / 2));
  if (choice === "dot") return figureBetween(choice, id, [x, y], [x, y], look, false);
  const left = inside(x, width, seen.x + 8, seen.width - 16), top = inside(y, height, seen.y + 8, seen.height - 16);
  if (isAxes(choice)) return newAxes(id, choice === "numberLine", { x: left, y: top, width, height }, look);
  return figureBetween(choice, id, [left, top], [left + width, top + height], look, false);
}

export const lettersTaken = (items: readonly WhiteboardItem[]): string[] => items.flatMap(item => (item.kind === "shape" || item.kind === "solid") && item.names ? [item.names] : []);
/** The usual letters for a figure, or the next free ones. */
export const namesFor = (item: WhiteboardShapeItem | WhiteboardSolidItem, taken: readonly string[]) => item.kind === "solid" ? solidNames(item.solid, taken) : item.shapeType === "dot" ? freshNames("A", taken) : shapeNames(item, taken);
