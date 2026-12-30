import { Pipette, RotateCcw } from "lucide-react";
import type { WhiteboardBackground } from "../../../shared/whiteboard/types";
import { penSwatchesForBackground, resolveReadableInkColor, WHITEBOARD_HIGHLIGHTER_SWATCHES } from "./palette";
import { defaultPenShortcuts, maxWidth, shortcutKeys, type PenShortcuts } from "./penShortcuts";

export type PenPopoverState =
  | { kind: "highlighter" }
  | { kind: "color"; tool: "pen" | "highlighter"; slot: number }
  | { kind: "stroke"; tool: "pen" | "highlighter"; slot: number };

function replaceSlot<T>(slots: readonly T[], slot: number, value: T) {
  return slots.map((item, index) => index === slot ? value : item);
}

const dotSize = (value: number, widthKey: keyof typeof maxWidth) =>
  Math.max(3, Math.round(16 * Math.sqrt(value / maxWidth[widthKey])));

function DashedGlyph({ width }: { width?: number }) {
  const strokeWidth = width === undefined ? 1.75 : Math.max(1.5, Math.min(3.4, 1.15 + width * 0.24));
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true">
      <path d="M1.5 8h2.5M6.75 8h2.5M12 8h2.5" strokeWidth={strokeWidth} />
    </svg>
  );
}

interface PenInlineShortcutsProps {
  background: WhiteboardBackground;
  tool: "pen" | "highlighter";
  color: string;
  width: number;
  dashed: boolean;
  activeColorSlot: number;
  activeWidthSlot: number;
  shortcuts: PenShortcuts;
  openPopover: PenPopoverState | null;
  onSelectColor(slot: number, value: string): void;
  onSelectStroke(slot: number, width: number, dashed: boolean): void;
  onToggleColorPopover(slot: number): void;
  onToggleStrokePopover(slot: number): void;
}

/** Persistent compact pill beside the right toolbar; clicking an active slot opens its own focused micro-popover. */
export function PenInlineShortcuts({
  background,
  tool,
  color,
  width,
  dashed,
  activeColorSlot,
  activeWidthSlot,
  shortcuts,
  openPopover,
  onSelectColor,
  onSelectStroke,
  onToggleColorPopover,
  onToggleStrokePopover
}: PenInlineShortcutsProps) {
  const highlighter = tool === "highlighter";
  const keys = shortcutKeys(highlighter, background);
  const colors = shortcuts[keys.colors], widths = shortcuts[keys.widths];
  const allSwatches = highlighter ? WHITEBOARD_HIGHLIGHTER_SWATCHES : penSwatchesForBackground(background);
  const colorName = (value: string) => allSwatches.find(s => s.color.toLowerCase() === value.toLowerCase())?.label ?? value.toUpperCase();

  return (
    <aside className="wb-right-subbar" aria-label={highlighter ? "荧光笔快捷栏" : "画笔快捷栏"}>
      <div className="wb-right-group" role="group" aria-label={highlighter ? "荧光笔常用颜色" : "画笔常用颜色"}>
        {colors.map((value, i) => {
          const selected = activeColorSlot === i && color.toLowerCase() === value.toLowerCase();
          const expanded = openPopover?.kind === "color" && openPopover.tool === tool && openPopover.slot === i;
          return (
            <button
              key={i}
              type="button"
              className={`wb-right-slot${selected ? " active" : ""}`}
              aria-pressed={selected}
              aria-expanded={expanded}
              title={selected ? `${colorName(value)}（再点一次更换颜色）` : colorName(value)}
              aria-label={colorName(value)}
              onClick={() => (selected ? onToggleColorPopover(i) : onSelectColor(i, value))}
            >
              <span className="wb-ink-dot" style={{ backgroundColor: value }} />
            </button>
          );
        })}
      </div>
      <span className="wb-right-sep" aria-hidden="true" />
      <div className="wb-right-group" role="group" aria-label={highlighter ? "荧光笔常用粗细" : "画笔常用笔画"}>
        {widths.map((value, i) => {
          const slotDashed = !highlighter && Boolean(shortcuts.penDashed[i]);
          const selected = activeWidthSlot === i && width === value && (highlighter || dashed === slotDashed);
          const expanded = openPopover?.kind === "stroke" && openPopover.tool === tool && openPopover.slot === i;
          const size = dotSize(value, keys.widths);
          const label = slotDashed ? `虚线 粗细 ${value}` : `粗细 ${value}`;
          return (
            <button
              key={i}
              type="button"
              className={`wb-right-slot${selected ? " active" : ""}`}
              aria-pressed={selected}
              aria-expanded={expanded}
              title={selected ? `${label}（再点一次调整）` : label}
              aria-label={label}
              onClick={() => (selected ? onToggleStrokePopover(i) : onSelectStroke(i, value, slotDashed))}
            >
              {slotDashed ? <DashedGlyph width={value} /> : <span className="wb-width-dot" style={{ width: size, height: size }} />}
            </button>
          );
        })}
      </div>
    </aside>
  );
}

interface PenAnchorPopoverProps {
  popover: PenPopoverState;
  background: WhiteboardBackground;
  highlighterStraight: boolean;
  shortcuts: PenShortcuts;
  onChangeHighlighterStraight(straight: boolean): void;
  onUpdateSlotColor(tool: "pen" | "highlighter", slot: number, color: string, nextShortcuts: PenShortcuts): void;
  onUpdateSlotStroke(tool: "pen" | "highlighter", slot: number, width: number, dashed: boolean, nextShortcuts: PenShortcuts): void;
  onNotice(message: string): void;
}

/** Focused single-purpose micro-popover anchored directly beside the clicked color slot, stroke slot, or highlighter button. */
export function PenAnchorPopover({
  popover,
  background,
  highlighterStraight,
  shortcuts,
  onChangeHighlighterStraight,
  onUpdateSlotColor,
  onUpdateSlotStroke,
  onNotice
}: PenAnchorPopoverProps) {
  if (popover.kind === "highlighter") {
    return (
      <div className="wb-popover wb-popover-right wb-tool-popover" role="dialog" aria-label="荧光笔设置">
        <div className="wb-popover-label">绘制方式</div>
        <div className="wb-popover-row wb-segmented">
          <button type="button" className={!highlighterStraight ? "active" : ""} onClick={() => onChangeHighlighterStraight(false)}>自由勾画</button>
          <button type="button" className={highlighterStraight ? "active" : ""} onClick={() => onChangeHighlighterStraight(true)}>直线高亮</button>
        </div>
        <p className="wb-popover-hint">
          {highlighterStraight ? "拖动直接拉出笔直高亮，按住 Shift 吸附角度" : "勾画后停笔片刻或按住 Shift 会自动拉直"}
        </p>
      </div>
    );
  }

  const highlighter = popover.tool === "highlighter";
  const keys = shortcutKeys(highlighter, background);

  if (popover.kind === "color") {
    const colors = shortcuts[keys.colors];
    const slot = Math.min(popover.slot, colors.length - 1);
    const current = colors[slot] ?? colors[0];
    const fallback = defaultPenShortcuts[keys.colors][slot];
    const allSwatches = highlighter ? WHITEBOARD_HIGHLIGHTER_SWATCHES : penSwatchesForBackground(background);
    const presets = highlighter ? allSwatches : allSwatches.filter(s => !resolveReadableInkColor(s.color, background).adjusted);
    const apply = (value: string) => {
      const ink = highlighter ? { color: value.toLowerCase(), adjusted: false } : resolveReadableInkColor(value, background);
      if (ink.adjusted && ink.notice) onNotice(ink.notice);
      onUpdateSlotColor(popover.tool, slot, ink.color, { ...shortcuts, [keys.colors]: replaceSlot(colors, slot, ink.color) });
    };
    return (
      <div className="wb-popover wb-popover-right wb-slot-popover" role="dialog" aria-label="更改快捷颜色">
        <div className="wb-swatch-grid">
          {presets.map(swatch => (
            <button
              key={swatch.id}
              type="button"
              className={`wb-swatch-btn${current.toLowerCase() === swatch.color.toLowerCase() ? " active" : ""}`}
              style={{ backgroundColor: swatch.color }}
              title={swatch.label}
              aria-label={swatch.label}
              onClick={() => apply(swatch.color)}
            />
          ))}
          <label className="wb-custom-color-btn" title="自定义颜色">
            <Pipette size={12} aria-hidden="true" />
            <input type="color" value={current} aria-label="自定义颜色" onChange={event => apply(event.currentTarget.value)} />
          </label>
        </div>
        {current.toLowerCase() !== fallback.toLowerCase() ? (
          <button type="button" className="wb-popover-action" onClick={() => apply(fallback)}>
            <RotateCcw size={13} /><span>恢复默认颜色</span>
          </button>
        ) : null}
      </div>
    );
  }

  const widths = shortcuts[keys.widths];
  const slot = Math.min(popover.slot, widths.length - 1);
  const currentWidth = widths[slot] ?? widths[0];
  const currentDashed = !highlighter && Boolean(shortcuts.penDashed[slot]);
  const fallbackWidth = defaultPenShortcuts[keys.widths][slot];
  const fallbackDashed = !highlighter && defaultPenShortcuts.penDashed[slot];
  const minW = highlighter ? 4 : 1;
  const maxW = maxWidth[keys.widths];
  const filled = `${((currentWidth - minW) / (maxW - minW)) * 100}%`;
  const size = dotSize(currentWidth, keys.widths);
  const changed = currentWidth !== fallbackWidth || currentDashed !== fallbackDashed;

  return (
    <div className="wb-popover wb-popover-right wb-slot-popover" role="dialog" aria-label={highlighter ? "调整粗细" : "调整笔画"}>
      {!highlighter ? (
        <div className="wb-popover-row wb-segmented">
          <button
            type="button"
            className={!currentDashed ? "active" : ""}
            onClick={() => onUpdateSlotStroke(popover.tool, slot, currentWidth, false, { ...shortcuts, penDashed: replaceSlot(shortcuts.penDashed, slot, false) })}
          >
            实线
          </button>
          <button
            type="button"
            className={currentDashed ? "active" : ""}
            onClick={() => onUpdateSlotStroke(popover.tool, slot, currentWidth, true, { ...shortcuts, penDashed: replaceSlot(shortcuts.penDashed, slot, true) })}
          >
            虚线
          </button>
        </div>
      ) : null}
      <label className="wb-quick-width active">
        {currentDashed ? <DashedGlyph width={currentWidth} /> : <span className="wb-width-dot" style={{ width: size, height: size }} />}
        <input
          type="range"
          min={minW}
          max={maxW}
          value={currentWidth}
          style={{ "--wb-filled": filled } as React.CSSProperties}
          aria-label="笔画粗细"
          onChange={event => {
            const nextWidth = event.currentTarget.valueAsNumber;
            onUpdateSlotStroke(popover.tool, slot, nextWidth, currentDashed, { ...shortcuts, [keys.widths]: replaceSlot(widths, slot, nextWidth) });
          }}
        />
        <span>{currentWidth}</span>
      </label>
      {changed ? (
        <button
          type="button"
          className="wb-popover-action"
          onClick={() => onUpdateSlotStroke(popover.tool, slot, fallbackWidth, fallbackDashed, {
            ...shortcuts,
            [keys.widths]: replaceSlot(widths, slot, fallbackWidth),
            ...(highlighter ? {} : { penDashed: replaceSlot(shortcuts.penDashed, slot, fallbackDashed) })
          })}
        >
          <RotateCcw size={13} /><span>{highlighter ? "恢复默认粗细" : "恢复默认笔画"}</span>
        </button>
      ) : null}
    </div>
  );
}
