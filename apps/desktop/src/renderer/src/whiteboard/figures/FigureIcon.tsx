import { sectorArc, shapeCorners, shapeIn, type ShapeChoice } from "./flatShapes";
import { isSolidChoice, type FigureChoice } from "./placing";
import { solidIn, solidParts } from "./solids";

type Spot = readonly [number, number];
const SIZE = 24, EDGE = 3.5;
const path = (points: readonly Spot[], closed = false) => points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`).join("") + (closed ? "Z" : "");

function outline(choice: Exclude<FigureChoice, "axes" | "numberLine">): { front: string; back?: string } {
  const room = SIZE - 2 * EDGE;
  if (isSolidChoice(choice)) {
    const slim = choice === "cylinder" ? 13 : choice === "cone" || choice === "frustum" ? 15 : room, tall = choice === "box" || choice === "frustum" || choice === "frustum4" ? 13 : room;
    const { front, back } = solidParts(solidIn(choice, { x: (SIZE - slim) / 2, y: (SIZE - tall) / 2, width: slim, height: tall }));
    return { front: front.map(line => path(line)).join(""), back: back.map(line => path(line)).join("") };
  }
  const wide = ["rect", "parallelogram", "trapezoid", "ellipse"].includes(choice), tall = wide ? 11 : ["triangle", "right", "isosceles", "equilateral"].includes(choice) ? 15 : room, shape = shapeIn(choice as ShapeChoice, { x: EDGE, y: (SIZE - tall) / 2, width: room, height: tall });
  return { front: shape.shapeType === "sector" ? path([shape.points[0], ...sectorArc(shape.points)], true) : path(shapeCorners(shape), true) };
}

/** A figure as it is drawn on the board, small. */
export function FigureIcon({ choice, size = 20 }: { choice: FigureChoice; size?: number }) {
  const inside = choice === "axes" ? <><path d="M3 15.5h17M8.5 21V4" /><path d="M17.5 13l3 2.5-3 2.5M6 6.5L8.5 3.5 11 6.5" /><path d="M10 13c2.2-6 5-6 8.5-6.5" /></>
    : choice === "numberLine" ? <><path d="M2.5 14H21M18.5 11.5L21 14l-2.5 2.5" /><path d="M6 14v-3M10.5 14v-3M15 14v-3" /></>
    : choice === "dot" ? <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
    : choice === "line" ? <path d="M4.5 18L19.5 6" />
    : choice === "arrow" ? <path d="M4.5 18L19.5 6M12.5 6.2l7-.2-1.6 6.8" />
    : choice === "circle" ? <circle cx="12" cy="12" r="8.25" />
    : choice === "ellipse" ? <ellipse cx="12" cy="12" rx="9" ry="5.5" />
    // The triangles tell themselves apart by the marks on their equal sides.
    : choice === "triangle" ? <path d="M3 18.5L8 6l13 12.5z" />
    : choice === "isosceles" ? <><path d="M6 19.5L12 4l6 15.5z" /><path d="M7.6 11l2.4 1M16.4 11L14 12" /></>
    : choice === "equilateral" ? <><path d="M3 19.5L12 4l9 15.5z" /><path d="M6.4 11l2.3 1.3M17.6 11l-2.3 1.3M12 18.2v2.6" /></>
    : null;
  const { front, back } = inside || choice === "axes" || choice === "numberLine" ? { front: undefined, back: undefined } : outline(choice);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${SIZE} ${SIZE}`} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {inside}
      {back ? <path d={back} strokeWidth={1} strokeDasharray="1.8 2" opacity={0.75} /> : null}
      {front ? <path d={front} /> : null}
    </svg>
  );
}
