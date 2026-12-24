import { ChevronDown } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import type { TikzFill } from "@chalklee/tikz";
import { useSwatchPopover } from "../swatchPopover";
import { ChalkLeeTextColorPalette } from "../toolbarControls";
import { FillSample } from "./samples";
import { colorFor, FILLS } from "./tools";

/**
 * A button of a bar with the color of a line, of words or of an area, which opens the colors of the toolbar. Ways to fill
 * an area are above them, and it stays open after one of these, as its color is likely next.
 */
export function FigureColor({ name, color, fill, noFill = false, onColor, onFill }: {
  name: string; /** Nothing when there are several. */ color: string | null;
  /** For an area, how it is filled, and whether it can also go without. */ fill?: TikzFill | "other"; noFill?: boolean;
  onColor: (color: string) => void; onFill?: (fill: TikzFill) => void;
}) {
  const { open, setOpen, button, popover } = useSwatchPopover("left"), shown = color ?? "#ffffff";
  // The keys stay with the drawing, where Escape would put the tool away.
  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); } };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [open]);
  const fills = fill === undefined || !onFill ? null : <div className="figure-editor-fills" role="group" aria-label="样子">
    {[...(noFill ? [{ fill: "none" as const, name: "不填充" }] : []), ...FILLS].map(({ fill: one, name }) => <button key={one} type="button" aria-pressed={fill === one} aria-label={name} title={name}
      onClick={() => { if (fill !== one) onFill(one); if (one === "none") setOpen(false); }}><FillSample fill={one} color={colorFor(one, fill, color)} /></button>)}
  </div>;
  return <>
    <button ref={button} type="button" className="figure-editor-color" title={name} aria-label={name} aria-expanded={open} onClick={() => setOpen(!open)}>
      {name}{fill === undefined ? <i data-several={color ? undefined : ""} style={{ background: color ?? undefined }} /> : <FillSample fill={fill} color={shown} />}<ChevronDown size={12} aria-hidden="true" />
    </button>
    {open ? createPortal(<div ref={popover} className="chalklee-style-color-popover figure-editor-palette">
      {fills}
      <ChalkLeeTextColorPalette label={`选择${name}`} current={fill === "none" ? null : color?.toUpperCase() ?? null} resetLabel={null} onPick={picked => { if (picked) onColor(picked.toLowerCase()); setOpen(false); }} />
    </div>, document.body) : null}
  </>;
}
