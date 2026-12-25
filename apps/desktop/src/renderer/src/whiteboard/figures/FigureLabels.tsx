import { memo } from "react";
import type { WhiteboardAxesItem, WhiteboardItem } from "../../../../shared/whiteboard/types";
import { renderMath } from "../../markdown/render";
import { axesScene } from "./axes";
import { axesLabels, LABEL_SIZE } from "./axesLabels";
import type { FigureColors } from "./drawFigures";

const Label = memo(function Label({ latex, color, x, y, back }: { latex: string; color: string; x: number; y: number; back: readonly [number, number] }) {
  return <div className="wb-figure-label" style={{ left: `${x}px`, top: `${y}px`, transform: `translate(${back[0] * 100}%, ${back[1] * 100}%)`, color, fontSize: `${LABEL_SIZE}px` }} dangerouslySetInnerHTML={{ __html: renderMath(latex, false) }} />;
}, (a, b) => a.latex === b.latex && a.color === b.color && a.x === b.x && a.y === b.y && a.back[0] === b.back[0] && a.back[1] === b.back[1]);

const AxesLabels = memo(function AxesLabels({ item, colors }: { item: WhiteboardAxesItem; colors: FigureColors }) {
  const { rows } = axesScene(item);
  return <>{axesLabels(item).map(({ key, latex, row, x, y, back }) => <Label key={key} latex={latex} color={colors.hues[rows[row].row.hue].text} x={item.x + x} y={item.y + y} back={back} />)}</>;
});

/** The coordinates and formulas on coordinate systems, set as formulas over what the canvas draws. */
export function FigureLabels({ items, colors }: { items: readonly WhiteboardItem[]; colors: FigureColors }) {
  return <>{items.map(item => item.kind === "axes" ? <AxesLabels key={item.id} item={item} colors={colors} /> : null)}</>;
}
