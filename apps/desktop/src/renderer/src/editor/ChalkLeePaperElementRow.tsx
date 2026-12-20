import { ChevronRight, type LucideIcon } from "lucide-react";
import { CHALKLEE_PAPER_ELEMENT_NAMES } from "./inspectorContext";
import type { ChalkLeePaperElement, ChalkLeePaperElements } from "./paperElements";

const isOn = (elements: ChalkLeePaperElements, element: ChalkLeePaperElement) =>
  element === "cover" ? Boolean(elements.cover) : element === "toc" ? Boolean(elements.tableOfContents)
    : element === "watermark" ? Boolean(elements.watermark || elements.watermarkImage) : element !== "decoration" && Boolean(elements[element]);

/**
 * A part of the paper in 排版: a row saying whether it is on and in which look, that opens its settings. One thing to do
 * on a row, the switch on its page; 装饰 has none, its page listing what is drawn.
 */
export function ChalkLeePaperElementRow({ element, Icon, elements, labels, onOpen }: {
  element: ChalkLeePaperElement;
  Icon?: LucideIcon;
  elements: ChalkLeePaperElements;
  labels?: Partial<Record<ChalkLeePaperElement, string | null>>;
  onOpen(element: ChalkLeePaperElement): void;
}) {
  const name = CHALKLEE_PAPER_ELEMENT_NAMES[element], none = elements.none?.some(item => item === element), drawn = element === "decoration";
  const on = drawn ? Boolean(labels?.decoration) : isOn(elements, element);
  return <button type="button" className="chalklee-property-row chalklee-property-link chalklee-paper-element-row" data-on={on && !none ? "true" : undefined}
    title={on || drawn ? `调整${name}` : `打开${name}`} onClick={() => onOpen(element)}>
    {Icon ? <Icon size={16} strokeWidth={1.75} aria-hidden="true" /> : null}
    <span>{name}</span>
    <small>{none ? "暂无" : on ? labels?.[element] ?? "自定义" : drawn ? "无" : "关闭"}</small>
    <ChevronRight size={14} aria-hidden="true" />
  </button>;
}
