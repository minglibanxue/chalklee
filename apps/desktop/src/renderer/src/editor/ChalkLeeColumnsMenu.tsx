import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import { closeHistory } from "@tiptap/pm/history";
import type { Transaction } from "@tiptap/pm/state";
import type { ChalkLeeColumnRule, ChalkLeeColumns, ChalkLeePageAppearance } from "@chalklee/format";
import { Check, ChevronDown } from "lucide-react";
import { CHALKLEE_DEFAULT_COLUMN_GAP_PT, chalkLeeColumnLayout } from "../../../shared/document/columnLayout";
import { CHALKLEE_MAX_BOX_COLUMNS } from "../../../shared/document/columnRuns";
import type { SubquestionColumns } from "../../../shared/document/subquestionColumns";
import { AppSelect } from "../ui/AppSelect";
import { TextColumns } from "../ui/lucideBackports";
import { CHALKLEE_BOX_COLUMN_GAP_PT } from "./boxColumns";
import { PageMillimetreInput } from "./ChalkLeePaperProperties";
import { ChalkLeeStyleColor } from "./ChalkLeeStyleColor";
import {
  chalkLeeBlocksColumnsTransaction, chalkLeeBoxColumnsTransaction, chalkLeeColumnsOfScope, chalkLeeColumnsScopes, chalkLeeMappedColumnsScope, chalkLeePaperInColumns, findQuestion, type ChalkLeeColumnsScope
} from "./columnRegions";
import type { ChalkLeePagePatch } from "./pageSettings";
import { chalkLeePaperFrames, type ChalkLeePaperFrame } from "./paperFrames";
import { chalkLeeSubquestionLayoutTransaction, chalkLeeSubquestionsBesideStem, chalkLeeSubquestionStemTransaction, chalkLeeSubquestionsShownBesideStem, CHALKLEE_SUBQUESTION_STEMS } from "./subquestionColumns";

const NUMERALS = ["一", "二", "三", "四"], PER_ROW = ["一", "两", "三", "四"];
const RULES: ReadonlyArray<{ style: ChalkLeeColumnRule["style"] | null; label: string }> = [
  { style: null, label: "无" }, { style: "solid", label: "实线" }, { style: "dashed", label: "虚线" }, { style: "dotted", label: "点线" }
];
/** How thick the line between columns can be, in points; 0.5 where it says none. */
const RULE_WIDTHS = [.5, .75, 1, 1.5, 2.25, 3];
const EDGE = 8;

type Shown = { frames: ChalkLeePaperFrame[]; fit: number | null; besideStem?: boolean };
const NOTHING: Shown = { frames: [], fit: null };

/** Where a scope is on the paper, how many subquestions its rows really hold, and whether the first is on the stem's line. */
function shownScope(editor: Editor, scope: ChalkLeeColumnsScope, paper: HTMLElement, scale: number): Shown {
  const { doc } = editor.state;
  if (scope.kind === "blocks") return { frames: chalkLeePaperFrames(editor.view, scope.ranges, paper, scale), fit: null };
  if (scope.kind === "paper") return { frames: chalkLeePaperFrames(editor.view, [{ from: 0, to: doc.content.size }], paper, scale), fit: null };
  const found = scope.kind === "box" ? { node: doc.nodeAt(scope.position), position: scope.position } : findQuestion(doc, scope.id);
  if (!found?.node) return NOTHING;
  const list = scope.kind === "parts" ? (editor.view.nodeDOM(found.position) as HTMLElement | null)?.querySelector?.<HTMLElement>("[data-chalklee-subquestions][data-sub-columns]") : null;
  return {
    frames: chalkLeePaperFrames(editor.view, [{ from: found.position, to: found.position + found.node.nodeSize }], paper, scale),
    fit: list ? list.dataset.subRowsOverflow ? 1 : Number(list.dataset.subFit) || null : null,
    besideStem: Boolean(list && chalkLeeSubquestionsShownBesideStem(list))
  };
}

/**
 * 分栏 on the toolbar, for everything that can be set in columns: the subquestions of a question, the section it is in,
 * what is selected or ticked, or the whole paper. The nearest is taken first and framed on the paper; the menu stays
 * open, so the columns, the line between them and their gap are set one after another with the paper following.
 */
export function ChalkLeeColumnsMenu({ editor, scale, onPageChange, ticked }: {
  editor: Editor | null;
  /** The paper's zoom, 1 for its own size. */
  scale: number;
  onPageChange(patch: ChalkLeePagePatch): void;
  /** Whether a question is ticked; absent while none is. */
  ticked?: (id: string) => boolean;
}) {
  const menuRef = useRef<HTMLDivElement>(null), panelRef = useRef<HTMLDivElement>(null);
  const [scopes, setScopes] = useState<Array<ChalkLeeColumnsScope | null> | null>(null);
  const [chosen, setChosen] = useState(0);
  const [shown, setShown] = useState<Shown>(NOTHING);
  const open = scopes !== null, scope = scopes?.[chosen] ?? null;
  const paper = open && editor && !editor.isDestroyed ? editor.view.dom.closest<HTMLElement>(".chalklee-paper") : null;
  const close = () => setScopes(null);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!menuRef.current?.contains(target) && !target.closest?.(".chalklee-style-color-popover")) close();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) close(); };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); window.removeEventListener("keydown", escape); };
  }, [open]);

  // What it is set for keeps its place while the paper changes under it, by this menu, by typing or by undoing.
  useEffect(() => {
    if (!open || !editor) return;
    const follow = ({ transaction }: { transaction: Transaction }) => setScopes(current => current && current.map(item =>
      item && (transaction.docChanged ? chalkLeeMappedColumnsScope(item, transaction.mapping) : item)));
    editor.on("transaction", follow);
    return () => { editor.off("transaction", follow); };
  }, [open, editor]);
  useEffect(() => { if (open && !scope) close(); }, [open, scope]);

  // Over everything else and inside the window, whether the button is on the toolbar or folded into 更多编辑工具.
  useLayoutEffect(() => {
    const panel = panelRef.current, button = menuRef.current;
    if (!open || !panel || !button) return;
    panel.popover = "manual";
    panel.showPopover?.();
    const place = () => {
      const at = button.getBoundingClientRect(), { width, height } = panel.getBoundingClientRect();
      panel.style.left = `${Math.max(EDGE, Math.min(at.left, window.innerWidth - EDGE - width))}px`;
      panel.style.top = `${Math.max(EDGE, Math.min(at.bottom + 6, window.innerHeight - EDGE - height))}px`;
    };
    place();
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    resize?.observe(panel);
    window.addEventListener("resize", place);
    return () => {
      resize?.disconnect();
      window.removeEventListener("resize", place);
      if (typeof panel.hidePopover === "function" && panel.matches(":popover-open")) panel.hidePopover();
    };
  }, [open]);

  // Framed on the paper after it is laid out, and again as its pages settle.
  useLayoutEffect(() => {
    if (!scope || !editor || !paper) { setShown(NOTHING); return; }
    let frame = 0;
    const measure = () => {
      frame = 0;
      if (editor.isDestroyed) return;
      const next = shownScope(editor, scope, paper, scale);
      setShown(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    measure();
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    resize?.observe(editor.view.dom);
    const changes = new MutationObserver(schedule);
    changes.observe(editor.view.dom, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "data-sub-fit", "data-sub-beside", "data-sub-rows-overflow"] });
    return () => { if (frame) window.cancelAnimationFrame(frame); resize?.disconnect(); changes.disconnect(); };
  }, [editor, scope, paper, scale]);

  const state = editor?.state, page = state?.doc.attrs.runtimePage as ChalkLeePageAppearance | null | undefined;
  const { columns, mixed } = state && scope ? chalkLeeColumnsOfScope(state, scope) : { columns: null, mixed: false };
  const parts = scope?.kind === "parts";
  const count = columns?.count ?? 1, gapPt = columns?.gapPt ?? (scope?.kind === "paper" ? CHALKLEE_DEFAULT_COLUMN_GAP_PT : CHALKLEE_BOX_COLUMN_GAP_PT);
  const room = page ? chalkLeeColumnLayout({ ...page, columnCount: count, columnGapPt: gapPt }) : null;
  const rule = columns?.rule ?? null;
  const group = parts && state ? findQuestion(state.doc, scope.id)?.node : null, besideStem = group ? chalkLeeSubquestionsBesideStem(group) : null;

  const setBesideStem = (beside: boolean) => {
    const question = editor && scope?.kind === "parts" ? findQuestion(editor.state.doc, scope.id) : null;
    const transaction = question && chalkLeeSubquestionStemTransaction(editor!.state, question.position, beside);
    if (transaction) apply(transaction);
  };
  const apply = (transaction: Transaction) => {
    if (!editor) return;
    editor.view.dispatch(closeHistory(transaction).scrollIntoView());
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
  const set = (patch: Partial<ChalkLeeColumns>) => {
    if (!editor || !scope) return;
    const current = chalkLeeColumnsOfScope(editor.state, scope).columns;
    const merged = { ...current, ...patch } as ChalkLeeColumns;
    if (!merged.rule) delete merged.rule;
    const next = merged.count > 1 ? merged : null;
    if (scope.kind === "paper") {
      onPageChange(next ? { columnCount: next.count, columnRule: next.rule, ...(next.gapPt !== undefined ? { columnGapPt: next.gapPt } : {}) } : { columnCount: 1, columnRule: undefined });
      return;
    }
    const question = scope.kind === "parts" ? findQuestion(editor.state.doc, scope.id) : null;
    const transaction = scope.kind === "blocks" ? chalkLeeBlocksColumnsTransaction(editor.state, scope.ranges, next)
      : scope.kind === "box" ? chalkLeeBoxColumnsTransaction(editor.state, scope.position, next)
        : question && chalkLeeSubquestionLayoutTransaction(editor.state, question.position, merged.count as SubquestionColumns);
    if (transaction) apply(transaction);
  };
  const keep = (event: React.MouseEvent) => event.preventDefault();

  return (
    <div ref={menuRef} className="chalklee-line-height-menu chalklee-columns-menu">
      <button
        type="button"
        className={`chalklee-line-height-trigger${open ? " active" : ""}`}
        title="分栏"
        aria-label="分栏"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={!editor}
        onMouseDown={keep}
        onClick={() => {
          if (open || !editor) { close(); return; }
          setChosen(0);
          setScopes(chalkLeeColumnsScopes(editor.state, ticked));
        }}
      ><TextColumns size={15} /><ChevronDown size={12} /></button>
      {open && scope ? (
        <div ref={panelRef} className="chalklee-columns-panel" role="dialog" aria-label="分栏">
          <div className="chalklee-columns-scopes" role="radiogroup" aria-label="给哪里分栏">
            {scopes.map((item, index) => {
              // Once the whole paper is in columns, its blocks are not set apart in it.
              if (!item || !state || chalkLeePaperInColumns(state) && (item.kind === "blocks" || item.kind === "box")) return null;
              const now = chalkLeeColumnsOfScope(state, item), of = now.mixed ? null : now.columns?.count;
              return <button key={index} type="button" role="radio" aria-checked={index === chosen} title={item.label} onMouseDown={keep} onClick={() => setChosen(index)}>
                <Check size={12} className="chalklee-menu-check" aria-hidden="true" /><span>{item.label}</span>
                {of && of > 1 ? <small>{item.kind === "parts" ? `每行${PER_ROW[of - 1]}个` : `${PER_ROW[of - 1] ?? of}栏`}</small> : null}
              </button>;
            })}
          </div>
          <i className="chalklee-columns-divider" aria-hidden="true" />
          <div className="chalklee-columns-row">
            <span>{parts ? "每行" : "栏数"}</span>
            <div className="chalklee-segmented" role="radiogroup" aria-label={parts ? "每行几个小题" : "栏数"}>
              {NUMERALS.map((_, index) => {
                const value = index + 1;
                return <button key={value} type="button" role="radio" aria-checked={!mixed && value === count} disabled={value > (parts ? 4 : scope.kind === "paper" ? room?.maxCount ?? 4 : Math.min(room?.maxCount ?? 4, CHALKLEE_MAX_BOX_COLUMNS))}
                  onMouseDown={keep} onClick={() => set({ count: value })}>{`${PER_ROW[index]}${parts ? "个" : "栏"}`}</button>;
              })}
            </div>
          </div>
          {parts && shown.fit && shown.fit < count ? <small className="chalklee-columns-note">有小题较长，现在每行{PER_ROW[shown.fit - 1]}个</small> : null}
          {besideStem !== null ? <div className="chalklee-columns-row">
            <span>题干</span>
            <div className="chalklee-segmented" role="radiogroup" aria-label="题干的位置">
              {CHALKLEE_SUBQUESTION_STEMS.map(({ beside, label }) => <button key={label} type="button" role="radio" aria-checked={beside === besideStem}
                onMouseDown={keep} onClick={() => setBesideStem(beside)}>{label}</button>)}
            </div>
          </div> : null}
          {besideStem && shown.fit === count && !shown.besideStem ? <small className="chalklee-columns-note">同一行放不下，题干单独占一行</small> : null}
          {!parts && count > 1 ? <>
            <div className="chalklee-columns-row">
              <span>分隔线</span>
              <div className="chalklee-segmented" role="radiogroup" aria-label="分隔线">
                {RULES.map(item => <button key={item.label} type="button" role="radio" aria-checked={(rule?.style ?? null) === item.style}
                  onMouseDown={keep} onClick={() => set({ rule: item.style ? { ...rule, style: item.style } : undefined })}>{item.label}</button>)}
              </div>
            </div>
            {rule ? <>
              <div className="chalklee-columns-row">
                <span>粗细</span>
                <AppSelect className="chalklee-property-select" label="分隔线粗细" menuWidth="fit" menuAlign="end" value={String(rule.widthPt ?? .5)}
                  options={[...new Set([...RULE_WIDTHS, rule.widthPt ?? .5])].sort((left, right) => left - right).map(value => ({ value: String(value), label: `${value} 磅` }))}
                  renderOptionIcon={option => <i className="chalklee-columns-rule-sample" style={{ height: Math.max(1, Number(option.value) * 4 / 3) }} />}
                  onChange={value => set({ rule: { ...rule, widthPt: Number(value) } })} />
              </div>
              <div className="chalklee-columns-row">
                <span>颜色</span>
                <ChalkLeeStyleColor label="分隔线颜色" value={rule.color ?? null} auto="自动" onChange={color => {
                  const { color: _color, ...plain } = rule;
                  set({ rule: color ? { ...plain, color } : plain });
                }} />
              </div>
            </> : null}
            <div className="chalklee-columns-row">
              <span>栏间距</span>
              <PageMillimetreInput ariaLabel="栏间距（毫米）" value={gapPt} max={Math.floor(Math.min(144, room?.maxGapPt ?? 144) * 25.4 / 72 * 10) / 10} onChange={value => set({ gapPt: value })} />
            </div>
          </> : null}
        </div>
      ) : null}
      {open && paper && shown.frames.length ? createPortal(<div className="chalklee-columns-scope-layer" aria-hidden="true">
        {shown.frames.map((frame, index) => <span key={index} style={frame} />)}
      </div>, paper) : null}
    </div>
  );
}
