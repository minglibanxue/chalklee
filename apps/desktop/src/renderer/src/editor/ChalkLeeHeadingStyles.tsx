import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Transaction } from "@tiptap/pm/state";
import { compileChalkLeeDesign, type ChalkLeeDesign, type ChalkLeeHeadingNumbering, type ChalkLeeTextAppearance } from "@chalklee/format";
import { useEffect, useId, useMemo, useRef } from "react";
import { CHALKLEE_HEADING_PRESETS, chalkLeeCurrentHeadingPreset, type ChalkLeeHeadingPreset } from "../../../shared/document/headingPresets";
import { chalkLeeHandNumberLength } from "../../../shared/document/layouts";
import { AppSelect } from "../ui/AppSelect";
import { useLookHover } from "./ChalkLeeLayoutGallery";
import { chalkLeeHeadingLookCss, chalkLeeHeadingPresetTransaction } from "./documentLooks";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

const NUMBERING = [
  { value: "none", label: "不编号" },
  { value: "chinese", label: "一、（一）1." },
  { value: "decimal", label: "1　1.1　1.1.1" }
];

/**
 * Headings of a page in miniature, written with the document's CSS and the preset's heading look. With numbering the
 * numbers are the automatic ones, as the paper will show them.
 */
function HeadingSheet({ css, body, numbering }: { css: string; body: ChalkLeeTextAppearance; numbering: ChalkLeeHeadingNumbering["style"] | null }) {
  const scope = `heading-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const compiled = useMemo(() => { try { return css ? compileChalkLeeDesign(css, scope, { keepControls: false }) : ""; } catch { return ""; } }, [css, scope]);
  return (
    <span className="chalklee-look-sheet-frame chalklee-heading-sheet-frame" aria-hidden="true">
      {compiled ? <style>{compiled}</style> : null}
      <span className="chalklee-look-sheet chalklee-heading-sheet" data-chalklee-design={scope} data-sheet-numbering={numbering ?? undefined}
        style={{ fontFamily: body.fontFamilies.map(font => /^[\w-]+$/.test(font) ? font : `"${font}"`).join(", "), fontSize: `${body.fontSizePt}pt`, lineHeight: body.lineHeight, color: body.color }}>
        <span className="chalklee-editor-content chalklee-look-sheet-content">
          <h1>第三章 函数</h1>
          <h2>{numbering ? "" : "一、"}知识梳理</h2>
          <p>函数的概念、表示方法和基本性质，是后面学习各类函数的基础。</p>
          <h3>{numbering ? "" : "1. "}函数的单调性</h3>
          <p>在区间内，函数值随自变量增大而增大或减小。</p>
        </span>
      </span>
    </span>
  );
}

/**
 * Takes the hand-written numbers off the headings automatic numbering covers, when most of them have one; returns how
 * many it took off. Only plain text at a heading's start is touched.
 */
function withoutHandNumbers(transaction: Transaction, fromLevel: number): number {
  const found: { from: number; length: number }[] = [];
  let headings = 0;
  transaction.doc.forEach((node, offset) => {
    if (node.type.name !== "heading" || Number(node.attrs.level) < fromLevel || !node.textContent.trim()) return;
    headings++;
    const first = node.firstChild;
    const length = first?.isText ? chalkLeeHandNumberLength(first.text ?? "") : 0;
    if (length && length < node.textContent.length) found.push({ from: offset + 1, length });
  });
  if (!found.length || found.length * 2 < headings) return 0;
  for (const { from, length } of found.reverse()) transaction.delete(from, from + length);
  return found.length;
}

/** Turning the headings' automatic numbering on or off, from its own row or with a look that sets the number apart. */
function headingNumberingActions(editor: Editor, onNotice: (text: string) => void) {
  const apply = (transaction: Transaction | null) => {
    if (!transaction) return;
    editor.view.dispatch(closeHistory(transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
  /** Numbering turned on or off in a transaction; numbers written by hand give way to the automatic ones, or each heading would show two. */
  const withNumbering = (transaction: Transaction, style: ChalkLeeHeadingNumbering["style"] | null) => {
    const now = transaction.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
    if (!now) return { changed: false, stripped: 0 };
    const { headingNumbering: before, ...rest } = now;
    const next: ChalkLeeHeadingNumbering | null = style ? { style, fromLevel: before?.fromLevel ?? 2 } : null;
    if (JSON.stringify(before ?? null) === JSON.stringify(next)) return { changed: false, stripped: 0 };
    transaction.setDocAttribute("runtimeLayout", next ? { ...rest, headingNumbering: next } : rest);
    return { changed: true, stripped: next ? withoutHandNumbers(transaction, next.fromLevel ?? 2) : 0 };
  };
  const stripNotice = (stripped: number, extra = "") => {
    if (stripped) onNotice(`已去掉 ${stripped} 个标题里手写的编号，改用自动编号${extra}，可撤销`);
    else if (extra) onNotice(`已打开标题自动编号${extra}，可撤销`);
  };
  const numbering = (value: string) => {
    const transaction = editor.state.tr;
    const { changed, stripped } = withNumbering(transaction, value === "none" ? null : value as ChalkLeeHeadingNumbering["style"]);
    if (!changed) return;
    apply(transaction);
    stripNotice(stripped);
  };
  return { apply, withNumbering, stripNotice, numbering };
}

/** 标题编号, a row of the document's “样式”: the automatic numbers of the headings from the second level. */
export function ChalkLeeHeadingNumbering({ editor, layout, onNotice }: { editor: Editor; layout: ChalkLeeEditorLayout; onNotice(text: string): void }) {
  return <AppSelect className="chalklee-property-select" label="标题编号" menuWidth="fit" menuAlign="end"
    value={layout.headingNumbering?.style ?? "none"} options={NUMBERING} onChange={headingNumberingActions(editor, onNotice).numbering} />;
}

/**
 * The look of every heading in the document, in the document properties' “样式”: the presets, chosen once for all
 * of them. Pointing at a look shows it on the paper; choosing it is one undoable step.
 */
export function ChalkLeeHeadingStyles({ editor, design, layout, body, onPreview, onNotice }: {
  editor: Editor;
  design: ChalkLeeDesign | undefined;
  layout: ChalkLeeEditorLayout;
  body: ChalkLeeTextAppearance;
  onPreview(css: string | null): void;
  onNotice(text: string): void;
}) {
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  useEffect(() => () => previewRef.current(null), []);
  const hover = useLookHover(onPreview);
  const current = chalkLeeCurrentHeadingPreset(design?.css);
  const { apply, withNumbering, stripNotice } = headingNumberingActions(editor, onNotice);
  // A look that sets the number apart brings numbering with it when the document has none.
  const pick = (preset: ChalkLeeHeadingPreset) => {
    const transaction = chalkLeeHeadingPresetTransaction(editor.state, preset);
    if (!preset.numbered || layout.headingNumbering) return apply(transaction);
    const numbered = transaction ?? editor.state.tr;
    const { changed, stripped } = withNumbering(numbered, "decimal");
    if (!transaction && !changed) return;
    apply(numbered);
    if (changed) stripNotice(stripped, "，编号放进标题的色块");
  };
  const looks = useMemo(() => CHALKLEE_HEADING_PRESETS.map(preset => ({ preset, css: chalkLeeHeadingLookCss(design, preset) })), [design]);
  return <div className="chalklee-box-style-thumbs chalklee-heading-thumbs" role="group" aria-label="标题样式">
      {looks.map(({ preset, css }) => (
        <button key={preset.id} type="button" className="chalklee-box-style-thumb chalklee-layout-thumb" aria-pressed={current?.id === preset.id} title={preset.name}
          onMouseEnter={() => hover.enter(css)} onMouseLeave={hover.leave}
          onFocus={() => hover.enter(css)} onBlur={hover.leave}
          onClick={() => { hover.cancel(); pick(preset); }}>
          <HeadingSheet css={css} body={body} numbering={layout.headingNumbering?.style ?? (preset.numbered ? "decimal" : null)} />
          <small>{preset.name}</small>
        </button>
      ))}
    </div>;
}
