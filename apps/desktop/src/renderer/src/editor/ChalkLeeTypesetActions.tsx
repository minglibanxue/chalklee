import { ChevronDown, CopyPlus, FilePlus2, LayoutTemplate, PencilRuler, RefreshCw, Sparkles } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CHALKLEE_NO_LAYOUT } from "../../../shared/document/layouts";
import { AppContextMenu, type AppContextMenuItem } from "../ui/AppContextMenu";
import { ChalkLeeStyleAsk } from "./ChalkLeeBoxProperties";
import { useChalkLeeTemplateLibrary, type ChalkLeeDocumentLooks } from "./ChalkLeeLayoutGallery";

const EDGE = 8;

/**
 * 排版's own actions at the toolbar's end: the template the paper is in, to change, keep or write back, and a line to
 * ChalkLee AI about what is picked on the paper, or about the whole paper when nothing is.
 */
export function ChalkLeeTypesetActions({ looks, picked, askAssistant, onOpenTemplates }: {
  looks: ChalkLeeDocumentLooks | undefined;
  /** What is picked on the paper, by the name the panel shows; null for nothing. */
  picked: string | null;
  askAssistant?(text: string): void;
  /** Opens the template gallery in 排版's panel. */
  onOpenTemplates(): void;
}) {
  return <>
    {askAssistant ? <TypesetAsk picked={picked} askAssistant={askAssistant} /> : null}
    {looks ? <TemplateMenu looks={looks} onOpenTemplates={onOpenTemplates} /> : null}
  </>;
}

function TemplateMenu({ looks, onOpenTemplates }: { looks: ChalkLeeDocumentLooks; onOpenTemplates(): void }) {
  const { template, palette, taken, changed, own, canSave, save, update, dialog } = useChalkLeeTemplateLibrary(looks);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const name = looks.current ?? CHALKLEE_NO_LAYOUT;
  const items: AppContextMenuItem[] = [
    { value: "pick", label: "换模板", icon: <LayoutTemplate size={14} />, action: true, onSelect: onOpenTemplates },
    ...(canSave ? [{ value: "save", label: "存为新模板", icon: <FilePlus2 size={14} />, action: true, onSelect: save }] : []),
    ...(taken && own && (changed || palette) ? [{ value: "update", label: `更新“${taken.name}”`, icon: <RefreshCw size={14} />, action: true, onSelect: () => void update(taken) }] : []),
    // A built-in template stays the app's: editing it makes the teacher's own copy.
    ...(taken && looks.editSample && taken.name !== CHALKLEE_NO_LAYOUT ? [own
      ? { value: "edit", label: `编辑“${taken.name}”`, icon: <PencilRuler size={14} />, action: true, separatorBefore: true, onSelect: () => looks.editSample?.(template!, false) }
      : { value: "edit", label: `复制并编辑“${taken.name}”`, icon: <CopyPlus size={14} />, action: true, separatorBefore: true, onSelect: () => looks.editSample?.(taken, true) }] : [])
  ];
  return <>
    <button ref={button} type="button" className="chalklee-typeset-action" aria-haspopup="menu" aria-expanded={Boolean(menu)}
      title={changed ? `模板：${name}（已修改）` : `模板：${name}`}
      onMouseDown={event => event.preventDefault()}
      onClick={() => {
        if (menu) { setMenu(null); return; }
        const rect = button.current!.getBoundingClientRect();
        setMenu({ x: rect.left, y: rect.bottom });
      }}>
      <LayoutTemplate size={15} aria-hidden="true" />
      <span>{name}</span>
      {changed ? <small>已修改</small> : null}
      <ChevronDown size={12} aria-hidden="true" />
    </button>
    {menu ? <AppContextMenu x={menu.x} y={menu.y} label="模板" items={items} onClose={() => setMenu(null)} /> : null}
    {dialog}
  </>;
}

/** A line to ChalkLee AI under its button: what it is asked to design is what is picked, or the whole paper. */
function TypesetAsk({ picked, askAssistant }: { picked: string | null; askAssistant(text: string): void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = popover.current, anchor = button.current;
    if (!open || !element || !anchor) return;
    element.popover = "manual";
    element.showPopover?.();
    const at = anchor.getBoundingClientRect(), size = element.getBoundingClientRect();
    element.style.top = `${at.bottom + 6}px`;
    element.style.left = `${Math.max(EDGE, Math.min(window.innerWidth - EDGE - size.width, at.right - size.width))}px`;
    element.querySelector("input")?.focus();
    return () => { if (element.matches?.(":popover-open")) element.hidePopover(); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!popover.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);
  const what = picked ?? "整份文档";
  return <>
    <button ref={button} type="button" className="chalklee-typeset-action is-icon" aria-label="用 ChalkLee AI 设计" aria-expanded={open}
      title={`用 ChalkLee AI 设计${picked ? `“${picked}”` : "整份文档"}的样式`}
      onMouseDown={event => event.preventDefault()} onClick={() => setOpen(value => !value)}>
      <Sparkles size={15} aria-hidden="true" />
    </button>
    {open ? createPortal(<div ref={popover} className="chalklee-typeset-ask-popover"
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); button.current?.focus(); } }}>
      <strong>设计{picked ? `“${picked}”` : "整份文档"}的样式</strong>
      <ChalkLeeStyleAsk label={`描述${what}想要的样子，由 ChalkLee AI 设计`}
        placeholders={picked ? ["描述想要的样子，如加粗、蓝色、段前空一行", "描述想要的样子"] : ["描述整份文档想要的样子，如简洁的讲义风格", "描述想要的样子"]}
        onAsk={wish => { setOpen(false); askAssistant(picked ? `给${picked}设计样式：${wish}` : `调整这份文档的排版样式：${wish}`); }} />
    </div>, document.body) : null}
  </>;
}
