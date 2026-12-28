import { ChevronRight, type LucideIcon } from "lucide-react";
import { SettingsSwitch } from "../settings/settingsControls";
import { CHALKLEE_PAPER_ELEMENT_NAMES } from "./inspectorContext";
import type { ChalkLeePaperElement, ChalkLeePaperElements } from "./paperElements";

const isOn = (elements: ChalkLeePaperElements, element: ChalkLeePaperElement) =>
  element === "cover" ? Boolean(elements.cover) : element === "toc" ? Boolean(elements.tableOfContents)
    : element === "watermark" ? Boolean(elements.watermark || elements.watermarkImage) : Boolean(elements[element]);

/**
 * A part of the paper in 排版: clicking the left area opens its settings subpage, and when toggleable a switch on the
 * right turns it on or off in one click without leaving the overview. With no decorations yet, the switch opens the picker.
 */
export function ChalkLeePaperElementRow({ element, Icon, elements, labels, onOpen, onToggle }: {
  element: ChalkLeePaperElement;
  Icon?: LucideIcon;
  elements: ChalkLeePaperElements;
  labels?: Partial<Record<ChalkLeePaperElement, string | null>>;
  onOpen(element: ChalkLeePaperElement): void;
  onToggle?(on: boolean): void;
}) {
  const name = CHALKLEE_PAPER_ELEMENT_NAMES[element], none = elements.none?.some(item => item === element);
  const on = isOn(elements, element);
  const chooseDecoration = element === "decoration" && elements.decoration === null;
  if (onToggle && !none) {
    return <div className="chalklee-property-row chalklee-paper-element-row is-split" data-on={on ? "true" : undefined}>
      <button type="button" className="chalklee-paper-element-trigger" title={on ? `调整${name}` : `设置${name}`} onClick={() => onOpen(element)}>
        {Icon ? <Icon size={16} strokeWidth={1.75} aria-hidden="true" /> : null}
        <span>{name}</span>
        {on ? <small>{labels?.[element] ?? "自定义"}</small> : null}
        <ChevronRight size={14} aria-hidden="true" />
      </button>
      <SettingsSwitch label={`显示${name}`} checked={on} onChange={chooseDecoration ? () => onOpen(element) : onToggle} />
    </div>;
  }
  return <button type="button" className="chalklee-property-row chalklee-property-link chalklee-paper-element-row" data-on={on && !none ? "true" : undefined}
    title={on || element === "decoration" ? `调整${name}` : `打开${name}`} onClick={() => onOpen(element)}>
    {Icon ? <Icon size={16} strokeWidth={1.75} aria-hidden="true" /> : null}
    <span>{name}</span>
    <small>{none ? "暂无" : on ? labels?.[element] ?? "自定义" : chooseDecoration ? "无" : "关闭"}</small>
    <ChevronRight size={14} aria-hidden="true" />
  </button>;
}
