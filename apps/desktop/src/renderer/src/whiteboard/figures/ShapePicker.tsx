import { FigureIcon } from "./FigureIcon";
import { FIGURE_NAMES, FLAT_CHOICES, SOLID_CHOICES, type FigureChoice } from "./placing";

/** What the shapes button offers: click one, then draw it on the board. */
export function ShapePicker({ chosen, onChoose }: { chosen: FigureChoice | null; onChoose(choice: FigureChoice): void }) {
  const button = (choice: FigureChoice, named = false) => (
    <button key={choice} type="button" className={`${named ? "wb-shape-named" : "wb-shape-btn"}${chosen === choice ? " active" : ""}`} title={named ? undefined : FIGURE_NAMES[choice]} aria-label={FIGURE_NAMES[choice]} aria-pressed={chosen === choice} onClick={() => onChoose(choice)}>
      <FigureIcon choice={choice} size={named ? 20 : 22} />{named ? <span>{FIGURE_NAMES[choice]}</span> : null}
    </button>
  );
  return (
    <div className="wb-popover wb-popover-right wb-shapes" style={{ top: "50%", transform: "translateY(-50%)" }} role="dialog" aria-label="图形">
      <div className="wb-popover-row">{button("axes", true)}{button("numberLine", true)}</div>
      <div className="wb-popover-label">平面图形</div>
      <div className="wb-shape-grid">{FLAT_CHOICES.map(choice => button(choice))}</div>
      <div className="wb-popover-label">立体图形</div>
      <div className="wb-shape-grid">{SOLID_CHOICES.map(choice => button(choice))}</div>
      <p className="wb-popover-hint">选好后在白板上拖动画出，单击放一个常用大小</p>
    </div>
  );
}
