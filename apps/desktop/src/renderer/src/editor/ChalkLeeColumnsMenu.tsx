import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import type { ChalkLeeColumnRule } from "@chalklee/format";
import { Check, ChevronDown } from "lucide-react";
import { TextColumns } from "../ui/lucideBackports";
import { chalkLeeBoxColumnsTransaction, chalkLeeColumnsRunTransaction, chalkLeeColumnsTarget, type ChalkLeeColumnsTarget } from "./columnRegions";
import type { ChalkLeePagePatch } from "./pageSettings";

const COUNTS = [{ count: 1, label: "一栏" }, { count: 2, label: "两栏" }, { count: 3, label: "三栏" }] as const;
const RULES: ReadonlyArray<{ style: ChalkLeeColumnRule["style"] | null; label: string }> = [
  { style: null, label: "无分隔线" }, { style: "solid", label: "细线" }, { style: "dashed", label: "虚线" }, { style: "dotted", label: "点线" }
];

/** What the menu sets the columns of, as its title says. */
const TARGET_TITLES: Record<ChalkLeeColumnsTarget["kind"], string> = { paper: "整份文档", blocks: "选中的内容", box: "这一块" };

/**
 * 分栏 on the toolbar: the selected blocks, the block the caret is in, or with nothing selected the whole paper, set in
 * one to three columns, with a line between them or none. Headings in a selection stay across the page above their runs.
 */
export function ChalkLeeColumnsMenu({ editor, onPageChange }: { editor: Editor | null; onPageChange: (patch: ChalkLeePagePatch) => void }) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<ChalkLeeColumnsTarget | null>(null);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePointer = (event: PointerEvent) => { if (!menuRef.current?.contains(event.target as Node)) setOpen(false); };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  // A paper in columns is set in them as a whole: its blocks are not set apart.
  const read = (): ChalkLeeColumnsTarget | null => {
    if (!editor) return null;
    const found = chalkLeeColumnsTarget(editor.state);
    return found.kind !== "paper" && (editor.state.doc.attrs.runtimePage?.columnCount ?? 1) > 1
      ? { kind: "paper", count: editor.state.doc.attrs.runtimePage.columnCount, rule: editor.state.doc.attrs.runtimePage.columnRule ?? null } : found;
  };
  const shown = target ?? read();
  const count = shown?.kind === "paper" ? shown.count : shown?.kind === "box" ? shown.columns?.count ?? 1 : null;
  const rule = shown?.kind === "paper" ? shown.rule : shown?.kind === "box" ? shown.columns?.rule ?? null : null;

  const run = (transaction: ReturnType<typeof chalkLeeBoxColumnsTransaction>) => {
    if (editor && transaction) editor.view.dispatch(transaction.scrollIntoView());
  };
  const setCount = (next: number) => {
    const current = read();
    if (!editor || !current) return;
    if (current.kind === "paper") onPageChange(next > 1 ? { columnCount: next } : { columnCount: 1, columnRule: undefined });
    else if (current.kind === "box") run(chalkLeeBoxColumnsTransaction(editor.state, current.position, next));
    else run(chalkLeeColumnsRunTransaction(editor.state, current.from, current.to, next));
    setOpen(false);
  };
  const setRule = (style: ChalkLeeColumnRule["style"] | null) => {
    const current = read();
    if (!editor || !current) return;
    const next = style ? { style } : null;
    if (current.kind === "paper") onPageChange({ columnRule: next ?? undefined });
    else if (current.kind === "box" && current.columns) run(chalkLeeBoxColumnsTransaction(editor.state, current.position, current.columns.count, next));
    else if (current.kind === "blocks") run(chalkLeeColumnsRunTransaction(editor.state, current.from, current.to, 2, next));
    setOpen(false);
  };
  const ruleShown = count != null && count > 1 || shown?.kind === "blocks";

  return (
    <div ref={menuRef} className="chalklee-line-height-menu chalklee-columns-menu">
      <button
        type="button"
        className={`chalklee-line-height-trigger${open ? " active" : ""}`}
        title="分栏"
        aria-label="分栏"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={!editor}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => { setTarget(read()); setOpen((value) => !value); }}
      ><TextColumns size={15} /><ChevronDown size={12} /></button>
      {open && editor && shown ? (
        <div className="chalklee-line-height-popover chalklee-columns-popover" role="menu" aria-label={`${TARGET_TITLES[shown.kind]}分栏`}>
          <div className="chalklee-columns-popover-title">{TARGET_TITLES[shown.kind]}</div>
          {COUNTS.map((item) => {
            const active = item.count === count;
            return (
              <button key={item.count} type="button" role="menuitemradio" aria-checked={active} className={active ? "active" : ""}
                disabled={shown.kind === "blocks" && item.count === 1}
                onMouseDown={(event) => event.preventDefault()} onClick={() => setCount(item.count)}
              ><Check size={12} className="chalklee-menu-check" /><span>{item.label}</span></button>
            );
          })}
          {ruleShown ? <>
            <i className="chalklee-columns-popover-divider" aria-hidden="true" />
            {RULES.map((item) => {
              const active = count != null && count > 1 && (rule?.style ?? null) === item.style;
              return (
                <button key={item.style ?? "none"} type="button" role="menuitemradio" aria-checked={active} className={active ? "active" : ""}
                  onMouseDown={(event) => event.preventDefault()} onClick={() => setRule(item.style)}
                ><Check size={12} className="chalklee-menu-check" /><span>{item.label}</span></button>
              );
            })}
          </> : null}
        </div>
      ) : null}
    </div>
  );
}
