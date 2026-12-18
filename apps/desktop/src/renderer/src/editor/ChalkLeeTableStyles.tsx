import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { useEffect, useRef } from "react";
import { PanelTop } from "lucide-react";
import { chalkLeeCssDeclarations, type ChalkLeeTableStyle } from "@chalklee/format";
import { AppSelect } from "../ui/AppSelect";
import { ChalkLeeLookChoices, type ChalkLeeLookColour } from "./ChalkLeeLookStrip";
import { chalkLeeTableStyleTransaction } from "./paperElements";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { CHALKLEE_TABLE_HEADERS, CHALKLEE_TABLE_LOOKS, chalkLeeTableLook, chalkLeeTableStyleSettled, type ChalkLeeTableHeader, type ChalkLeeTableLook } from "../../../shared/document/tableLooks";

const HEADERS = CHALKLEE_TABLE_HEADERS.map(item => ({ value: item.id, label: item.name }));

/**
 * 全文 › 表格: how every table of the paper is drawn, the ones without lines aside. Its looks in a row, each shown on
 * the paper while pointed at; a colour; and, for the looks that set a header apart, which cells head the tables.
 */
export function ChalkLeeTableStyles({ editor, layout, css, onPreview }: {
  editor: Editor;
  layout: ChalkLeeEditorLayout;
  css?: string;
  /** The tables drawn in a look while it is pointed at; null shows them as they are. */
  onPreview(style: ChalkLeeTableStyle | undefined | null): void;
}) {
  // Nothing stays previewed once this page is gone.
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  useEffect(() => () => previewRef.current(null), []);
  const style: ChalkLeeTableStyle = layout.tableStyle ?? {};
  const declared = chalkLeeCssDeclarations(css, [":root"]).get("--design-primary")?.trim();
  const main = /^#[0-9a-f]{6}$/i.test(declared ?? "") ? declared! : "#113264";
  const look = style.look ?? "grid";
  const apply = (next: ChalkLeeTableStyle) => {
    const transaction = chalkLeeTableStyleTransaction(editor.state, next);
    if (!transaction) return;
    editor.view.dispatch(closeHistory(transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
  // The lines are near-black unless coloured; a header or stripes take the template's main colour.
  const colour: ChalkLeeLookColour = { value: style.color ?? null, shown: look === "header" || look === "stripes" ? chalkLeeTableLook(style, main).accent : null,
    reset: "自动", onChange: color => apply({ ...style, color: color ?? undefined }) };
  return <>
    <ChalkLeeLookChoices title="样式" label="表格的样式" current={look} colour={colour}>
      {CHALKLEE_TABLE_LOOKS.map(item => {
        const preview = chalkLeeTableStyleSettled({ ...style, look: item.id });
        return <button key={item.id} type="button" className="chalklee-box-style-thumb" aria-pressed={look === item.id} title={item.name}
          onMouseEnter={() => onPreview(preview)} onMouseLeave={() => onPreview(null)} onFocus={() => onPreview(preview)} onBlur={() => onPreview(null)}
          onClick={() => { onPreview(null); apply({ ...style, look: item.id }); }}>
          <span className="chalklee-box-style-thumb-paper chalklee-paper-style-thumb-paper" aria-hidden="true"><TableThumb style={{ ...style, look: item.id }} main={main} /></span>
          <small>{item.name}</small>
        </button>;
      })}
    </ChalkLeeLookChoices>
    {/* A grid or frame draws every cell alike, so only the looks that set a header apart ask where it is. */}
    {look === "threeLine" || look === "header" || look === "stripes" ? <section className="chalklee-inspector-section" aria-label="表头">
      <div className="chalklee-property-card">
        <div className="chalklee-property-row">
          <PanelTop size={16} strokeWidth={1.75} aria-hidden="true" /><span>表头</span>
          <AppSelect className="chalklee-property-select" label="表头" menuWidth="fit" menuAlign="end" value={style.header ?? "row"} options={HEADERS}
            onChange={value => apply({ ...style, header: value as ChalkLeeTableHeader })} />
        </div>
      </div>
    </section> : null}
  </>;
}

/** A table of four rows and three columns in miniature, drawn as tables.css draws it, grey bars for its words. */
function TableThumb({ style, main }: { style: ChalkLeeTableStyle & { look: ChalkLeeTableLook }; main: string }) {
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
    lines.push(<line key={key} x1={x1} y1={y1} x2={x2} y2={y2} stroke={stroke} strokeWidth={width} />);
  if (drawn.look === "threeLine") {
    line("top", left, top, right, top, 1.4);
    line("bottom", left, bottom, right, bottom, 1.4);
    if (drawn.headerRow) line("head", left, ys[1], right, ys[1], .6);
    if (drawn.headerColumn) line("side", xs[1], top, xs[1], bottom, .6);
  } else {
    ys.forEach((y, index) => line(`h${index}`, left, y, right, y, drawn.look === "frame" && (index === 0 || index === rows) ? 1.6 : .6));
    if (drawn.look !== "stripes") xs.forEach((x, index) => line(`v${index}`, x, top, x, bottom, drawn.look === "frame" && (index === 0 || index === columns.length) ? 1.6 : .6));
  }
  const words: JSX.Element[] = [];
  for (let row = 0; row < rows; row++) {
    columns.forEach((width, column) => {
      const head = (headRow && row === 0) || (headColumn && column === 0);
      words.push(<rect key={`w${row}-${column}`} x={xs[column] + 5} y={ys[row] + rowHeight / 2 - 1.3} width={width - 12 - (row + column) % 2 * 4} height={2.6} rx={1.1}
        fill={head && drawn.bold ? "#80838d" : "#d9d9e0"} />);
    });
  }
  return <svg viewBox="0 0 110 76">{fills}{words}{lines}</svg>;
}
