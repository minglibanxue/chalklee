import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { useEffect, useRef } from "react";
import { CopyCheck, Undo2 } from "lucide-react";
import { chalkLeeCssDeclarations, chalkLeeDesignTableRules, type ChalkLeeDesign, type ChalkLeeDesignedLook, type ChalkLeeTableStyle, type ChalkLeeTextAppearance } from "@chalklee/format";
import { AppSelect } from "../ui/AppSelect";
import { ChalkLeeTableAlignRow } from "./ChalkLeeBlockAlignRows";
import { ChalkLeeLookChoices, type ChalkLeeLookColour } from "./ChalkLeeLookStrip";
import { ChalkLeeFontSizeSelect, ChalkLeePointsSelect } from "./ChalkLeeMeasureSelects";
import { ChalkLeeFaceRows, ColorRow, ToggleRow } from "./ChalkLeeWordRows";
import { chalkLeeBodyFontSizeLabel } from "./bodySettings";
import { useChalkLeeShownLook } from "./shownLook";
import { chalkLeeDesignedLooksIn } from "./documentLooks";
import { chalkLeeTableStyleTransaction } from "./paperElements";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import {
  CHALKLEE_TABLE_HEADERS, CHALKLEE_TABLE_LINE_PT, CHALKLEE_TABLE_ROOM_PT, CHALKLEE_TABLE_STYLES, chalkLeeTableOutlineOptional, chalkLeeTableLook, chalkLeeTableOwnStyle, chalkLeeTableStyleAttributes, chalkLeeTableStyleChoice, chalkLeeTableStyleSettled,
  chalkLeeTableStylePatched, chalkLeeTableStyleShown, chalkLeeTableStyleVariables, chalkLeeTableStyleWith, type ChalkLeeTableHeader
} from "../../../shared/document/tableLooks";

const LINE_WIDTHS = [.5, CHALKLEE_TABLE_LINE_PT, 1, 1.5, 2.25, 3];
/** The room above and below the words of a cell, beside the usual one. */
const CELL_ROOMS_PT = [1, 2, 3, 5, 6, 8];
/** The widths to choose from, with one written otherwise among them. */
const lineWidths = (own: number | undefined) => [...new Set([...LINE_WIDTHS, ...own ? [own] : []])].sort((a, b) => a - b).map(value => ({ value: String(value), label: `${value} 磅` }));

/** About how the document's own CSS draws a table, for its picture: the colour of its lines and its header's ground. */
function designedTableThumb({ css, tableStyle }: ChalkLeeDesignedLook): ChalkLeeTableStyle {
  const colour = (pattern: RegExp) => pattern.exec(css)?.[1];
  const color = colour(/border[\w-]*\s*:[^;}]*(#[0-9a-f]{6})\b/i), headerFill = colour(/(?:data-repeat-header|first-child)[^{}]*\{[^}]*background(?:-color)?\s*:[^;}]*(#[0-9a-f]{6})\b/i);
  return { ...tableStyle, ...color ? { color } : {}, ...headerFill ? { headerFill } : {} };
}

const HEADERS = CHALKLEE_TABLE_HEADERS.map(item => ({ value: item.id, label: item.name }));

/** The tables with lines in the document: where each is, and its node with the style it keeps of its own. */
function drawnTables(doc: ProseMirrorNode) {
  const tables: Array<{ pos: number; node: ProseMirrorNode }> = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "table") { if (node.attrs.borderless !== true) tables.push({ pos, node }); return false; }
    return !node.isTextblock;
  });
  return tables;
}

/**
 * Every table drawn `style`, those drawn their own way too, as one undoable step: the document's style becomes it
 * and no table keeps one of its own.
 */
export function chalkLeeAllTablesTransaction(state: EditorState, style: ChalkLeeTableStyle | undefined): Transaction | null {
  const tr = chalkLeeTableStyleTransaction(state, style) ?? state.tr;
  for (const table of drawnTables(state.doc)) if (table.node.attrs.style) tr.setNodeAttribute(table.pos, "style", null);
  return tr.docChanged || tr.steps.length ? tr : null;
}

/** One table drawn `style` as one undoable step; the document's own style leaves it following the document. */
export function chalkLeeOneTableTransaction(state: EditorState, pos: number, style: ChalkLeeTableStyle | undefined): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (node?.type.name !== "table") return null;
  const designed = Boolean(chalkLeeDesignTableRules((state.doc.attrs.runtimeDesign as ChalkLeeDesign | null)?.css).own);
  const own = chalkLeeTableOwnStyle(style, (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.tableStyle, designed) ?? null;
  return JSON.stringify(own) === JSON.stringify(node.attrs.style ?? null) ? null : state.tr.setNodeAttribute(pos, "style", own);
}

/**
 * How tables are drawn, the ones without lines aside: with `tableId`, that one table, picked on the paper; without,
 * every table that has no look of its own (全文 › 表格). Its looks in a row, each shown on the paper while pointed at;
 * a colour; and, for the looks that set a header apart, which cells head the table. A table drawn its own way can go
 * back to the document's look, and any look can be given to every table at once.
 */
export function ChalkLeeTableStyles({ editor, layout, body, css, tableId, place = true, onPreview }: {
  editor: Editor;
  layout: ChalkLeeEditorLayout;
  /** The body text as shown, which a header's words follow where they have no face of their own. */
  body: ChalkLeeTextAppearance;
  css?: string;
  tableId?: string | null;
  /** Where the tables stand is asked; a template's sample has no tables of a paper to place. */
  place?: boolean;
  /** The document's tables drawn in a look while it is pointed at; null shows them as they are. */
  onPreview(style: ChalkLeeTableStyle | undefined | null): void;
}) {
  const tables = drawnTables(editor.state.doc);
  const table = tableId ? tables.find(item => item.node.attrs.id === tableId) ?? null : null;
  const own = (table?.node.attrs.style ?? null) as ChalkLeeTableStyle | null;
  // The document's own look, drawn by its CSS, is there beside the others; one table alone goes back to it by following.
  const looks = chalkLeeDesignedLooksIn(editor.state, "tables"), drawn = looks.find(item => item.current);
  const designed = tableId ? drawn ? [{ ...drawn, current: !own }] : [] : looks, inUse = designed.find(item => item.current);
  // Changing one thing of it starts from the style nearest to it, as its picture shows it.
  const style: ChalkLeeTableStyle = inUse ? designedTableThumb(inUse.look) : table ? chalkLeeTableStyleShown(own, layout.tableStyle) : layout.tableStyle ?? {};
  // One table is previewed on its own element, as its node view draws it; the document's tables by the paper.
  const preview = (next: ChalkLeeTableStyle | undefined | null) => {
    if (!tableId) { onPreview(next); return; }
    const target = editor.view.dom.querySelector<HTMLElement>(`[data-chalklee-table][data-table-id="${CSS.escape(tableId)}"]`);
    if (!target) return;
    const shown = next === null ? own : next ?? {};
    for (const [name, value] of Object.entries(chalkLeeTableStyleAttributes(shown))) {
      if (shown && value) target.setAttribute(name, value);
      else target.removeAttribute(name);
    }
    for (const [name, value] of Object.entries(chalkLeeTableStyleVariables(shown, true))) {
      if (shown) target.style.setProperty(name, value);
      else target.style.removeProperty(name);
    }
  };
  // Nothing stays previewed once this page is gone.
  const previewRef = useRef(preview);
  previewRef.current = preview;
  useEffect(() => () => previewRef.current(null), [tableId]);
  const declared = chalkLeeCssDeclarations(css, [":root"]).get("--design-primary")?.trim();
  const main = /^#[0-9a-f]{6}$/i.test(declared ?? "") ? declared! : "#113264";
  const look = style.look ?? "grid", chosen = inUse ? null : chalkLeeTableStyleChoice(style);
  const headed = look === "threeLine" || look === "header" || look === "stripes";
  const dispatch = (transaction: Transaction | null) => {
    if (!transaction) return;
    editor.view.dispatch(closeHistory(transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
  const apply = (next: ChalkLeeTableStyle) => dispatch(table ? chalkLeeOneTableTransaction(editor.state, table.pos, next) : chalkLeeTableStyleTransaction(editor.state, next));
  const headerAt = style.header ?? "row", words = style.headerWords ?? {};
  const shownWords = useChalkLeeShownLook(editor, `[data-chalklee-table]${tableId ? `[data-table-id="${CSS.escape(tableId)}"]` : ':not([data-borderless="true"])'} > tbody > tr:first-child > td:first-child > p`);
  const setWords = (headerWords: Parameters<typeof chalkLeeTableStylePatched>[1]["headerWords"]) => apply(chalkLeeTableStyleSettled(chalkLeeTableStylePatched(style, { headerWords })) ?? {});
  // The lines are near-black unless coloured; a header or stripes take the template's main colour.
  const colour: ChalkLeeLookColour = { value: style.color ?? null, shown: look === "header" || look === "stripes" ? chalkLeeTableLook(style, main).accent : null,
    reset: "自动", onChange: color => apply({ ...style, color: color ?? undefined }) };
  const settled = (value: ChalkLeeTableStyle | null | undefined) => JSON.stringify(chalkLeeTableStyleSettled(value) ?? {});
  // Every table alike, offered where some table is drawn otherwise than this.
  const unlike = tables.some(item => settled(chalkLeeTableStyleShown(item.node.attrs.style, layout.tableStyle)) !== settled(style));
  return <>
    <ChalkLeeLookChoices title="样式" label="表格的样式" colour={colour} shelf={{
      name: chosen?.name ?? "表格", style: !table && inUse ? inUse.look : { for: "tables", css: "", tableStyle: chalkLeeTableStyleSettled(style) },
      accepts: saved => !table || !saved.css,
      draw: saved => <span className="chalklee-box-style-thumb-paper chalklee-paper-style-thumb-paper" aria-hidden="true"><TableThumb style={designedTableThumb(saved)} main={main} /></span>,
      pick: saved => {
        preview(null);
        if (table) apply(saved.tableStyle ?? {});
        else dispatch(chalkLeeTableStyleTransaction(editor.state, saved.tableStyle, saved.css ? saved : undefined));
      }
    }} documentLooks={designed.map(({ id, name, look: kept, current }) => <button key={id} type="button" className="chalklee-box-style-thumb" aria-pressed={current} title={name}
        onClick={() => { preview(null); dispatch(table ? chalkLeeOneTableTransaction(editor.state, table.pos, undefined) : chalkLeeTableStyleTransaction(editor.state, undefined, kept)); }}>
        <span className="chalklee-box-style-thumb-paper chalklee-paper-style-thumb-paper" aria-hidden="true"><TableThumb style={designedTableThumb(kept)} main={main} /></span>
        <small>{name}</small>
      </button>)}>
      {CHALKLEE_TABLE_STYLES.map(item => {
        const taken = chalkLeeTableStyleWith(style, item), next = chalkLeeTableStyleSettled(taken) ?? {};
        return <button key={item.id} type="button" className="chalklee-box-style-thumb" aria-pressed={chosen === item} title={item.name}
          onMouseEnter={() => preview(next)} onMouseLeave={() => preview(null)} onFocus={() => preview(next)} onBlur={() => preview(null)}
          onClick={() => { preview(null); apply(taken); }}>
          <span className="chalklee-box-style-thumb-paper chalklee-paper-style-thumb-paper" aria-hidden="true"><TableThumb style={taken} main={main} /></span>
          <small>{item.name}</small>
        </button>;
      })}
    </ChalkLeeLookChoices>
    <section className="chalklee-inspector-section" aria-label="分项调整">
      <div className="chalklee-property-card">
        <div className="chalklee-property-row">
          <span>线宽</span>
          <AppSelect className="chalklee-property-select" label="线宽" menuWidth="fit" menuAlign="end" value={String(style.lineWidthPt ?? CHALKLEE_TABLE_LINE_PT)} options={lineWidths(style.lineWidthPt)}
            onChange={value => apply({ ...style, lineWidthPt: Number(value) })} />
        </div>
        <div className="chalklee-property-row">
          <span>格内留白</span>
          <ChalkLeePointsSelect label="格内留白" value={style.cellPaddingPt ?? null} unset={`${CHALKLEE_TABLE_ROOM_PT} 磅`} sizes={CELL_ROOMS_PT} min={0} max={24} onChange={room => apply({ ...style, cellPaddingPt: room ?? undefined })} />
        </div>
        {chalkLeeTableOutlineOptional(style) ? <ToggleRow label="外框线" checked={style.outline !== false} onChange={on => apply({ ...style, outline: on ? undefined : false })} /> : null}
        <div className="chalklee-property-row">
          <span>文字对齐</span>
          <AppSelect className="chalklee-property-select" label="格内文字对齐" menuWidth="fit" menuAlign="end" value={style.cellAlign ?? "left"}
            options={[{ value: "left", label: "靠左" }, ...headerAt === "none" ? [] : [{ value: "header", label: "表头居中" }], { value: "all", label: "全部居中" }]}
            onChange={value => apply({ ...style, cellAlign: value === "left" ? undefined : value as ChalkLeeTableStyle["cellAlign"] })} />
        </div>
        {place ? <ChalkLeeTableAlignRow editor={editor} align={layout.tableAlign} table={table} /> : null}
      </div>
    </section>
    {/* A grid or frame draws every cell alike, so only a header set apart, by the look or its own, asks where it is. */}
    {headed || headerAt !== "none" ? <section className="chalklee-inspector-section" aria-label="表头">
      <header>
        <strong>表头</strong>
        {Object.keys(words).length ? <button type="button" className="chalklee-property-action" title="表头的字恢复所选样式的字体、字号和颜色" onClick={() => setWords(null)}>恢复默认</button> : null}
      </header>
      <div className="chalklee-property-card">
        {headed || style.headerFill || style.headerWords || style.cellAlign === "header" ? <div className="chalklee-property-row">
          <span>位置</span>
          <AppSelect className="chalklee-property-select" label="表头" menuWidth="fit" menuAlign="end" value={headerAt} options={HEADERS}
            onChange={value => apply({ ...style, header: value as ChalkLeeTableHeader })} />
        </div> : null}
        {headerAt === "none" ? null : <>
          <ColorRow label="表头底色" value={style.headerFill ?? null} auto="自动" onChange={color => apply({ ...style, headerFill: color ?? undefined })} />
          <ChalkLeeFaceRows name="表头" look={words} shown={shownWords} body={body} css={css} onPatch={setWords} />
          <div className="chalklee-property-row">
            <span>字号</span>
            <ChalkLeeFontSizeSelect label="表头字号" value={words.fontSizePt ?? null} unset={shownWords ? chalkLeeBodyFontSizeLabel(shownWords.sizePt) : "默认"} onChange={fontSizePt => setWords({ fontSizePt } as typeof words)} />
          </div>
          <ToggleRow label="加粗" checked={words.fontWeight ? words.fontWeight === "bold" : shownWords?.bold ?? false} onChange={on => setWords({ fontWeight: on ? "bold" : "normal" })} />
          <ColorRow label="字色" value={words.color ?? null} shown={shownWords?.color} auto="自动" onChange={color => setWords({ color } as typeof words)} />
        </>}
      </div>
    </section> : null}
    {unlike || (table && own) ? <section className="chalklee-property-group" aria-label="表格操作">
      <div className="chalklee-property-card">
        {unlike ? <button type="button" className="chalklee-property-row chalklee-property-link" onClick={() => dispatch(chalkLeeAllTablesTransaction(editor.state, style))}>
          <CopyCheck size={16} strokeWidth={1.75} aria-hidden="true" /><span>所有表格都改成这样</span>
        </button> : null}
        {table && own ? <button type="button" className="chalklee-property-row chalklee-property-link" onClick={() => dispatch(editor.state.tr.setNodeAttribute(table.pos, "style", null))}>
          <Undo2 size={16} strokeWidth={1.75} aria-hidden="true" /><span>改回全文的样子</span>
        </button> : null}
      </div>
    </section> : null}
  </>;
}

/** A table of four rows and three columns in miniature, drawn as tables.css draws it, grey bars for its words. */
function TableThumb({ style, main }: { style: ChalkLeeTableStyle; main: string }) {
  const drawn = chalkLeeTableLook(style, main);
  const left = 14, top = 12, rowHeight = 13, rows = 4, columns = [26, 28, 28];
  const right = left + columns.reduce((sum, width) => sum + width, 0), bottom = top + rowHeight * rows;
  const xs = columns.reduce<number[]>((at, width) => [...at, at[at.length - 1] + width], [left]);
  const ys = Array.from({ length: rows + 1 }, (_, index) => top + index * rowHeight);
  const headRow = drawn.headerRow && (drawn.look === "threeLine" || drawn.bold), headColumn = drawn.headerColumn && (drawn.look === "threeLine" || drawn.bold);
  const fills: JSX.Element[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns.length; column++) {
      const head = (drawn.headerRow && row === 0) || (drawn.headerColumn && column === 0);
      const band = drawn.stripeFill && !head && (drawn.headerRow ? row >= 2 && row % 2 === 0 : row % 2 === 1);
      const fill = head && drawn.headerFill ? drawn.headerFill : band ? drawn.stripeFill : null;
      if (fill) fills.push(<rect key={`f${row}-${column}`} x={xs[column]} y={ys[row]} width={columns[column]} height={rowHeight} fill={fill} />);
    }
  }
  const lines: JSX.Element[] = [];
  const line = (key: string, x1: number, y1: number, x2: number, y2: number, width: number, stroke = drawn.line) =>
    lines.push(<line key={key} x1={x1} y1={y1} x2={x2} y2={y2} stroke={stroke} strokeWidth={Math.min(4, width * drawn.weight)} />);
  if (drawn.look === "threeLine") {
    line("top", left, top, right, top, 1.4);
    line("bottom", left, bottom, right, bottom, 1.4);
    if (drawn.headerRow) line("head", left, ys[1], right, ys[1], .6);
    if (drawn.headerColumn) line("side", xs[1], top, xs[1], bottom, .6);
    if (drawn.rowLine) for (let row = drawn.headerRow ? 2 : 1; row < rows; row++) line(`row${row}`, left, ys[row], right, ys[row], .6, drawn.rowLine);
  } else {
    // 斑马 has lines round its header and at its foot only; a heavy frame is drawn over the paler lines inside it.
    const stripes = drawn.look === "stripes", frame = drawn.look === "frame";
    ys.forEach((y, index) => {
      if (index === 0 || index === rows ? !frame && !drawn.open : !stripes || (index === 1 && drawn.headerRow)) line(`h${index}`, left, y, right, y, .6, drawn.innerLine ?? undefined);
    });
    if (!stripes) xs.forEach((x, index) => { if (!frame && !drawn.open || (index > 0 && index < columns.length)) line(`v${index}`, x, top, x, bottom, .6, drawn.innerLine ?? undefined); });
    if (frame) lines.push(<rect key="frame" x={left} y={top} width={right - left} height={bottom - top} fill="none" stroke={drawn.line} strokeWidth={Math.min(4, 1.6 * drawn.weight)} />);
  }
  const words: JSX.Element[] = [];
  for (let row = 0; row < rows; row++) {
    columns.forEach((width, column) => {
      const head = (headRow && row === 0) || (headColumn && column === 0);
      words.push(<rect key={`w${row}-${column}`} x={xs[column] + 5} y={ys[row] + rowHeight / 2 - 1.3} width={width - 12 - (row + column) % 2 * 4} height={2.6} rx={1.1}
        fill={head && drawn.filled ? "#ffffff" : head && drawn.bold ? "#80838d" : "#d9d9e0"} />);
    });
  }
  return <svg viewBox="0 0 110 76">{fills}{words}{lines}</svg>;
}
