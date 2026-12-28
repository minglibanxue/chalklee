import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Transaction } from "@tiptap/pm/state";
import {
  chalkLeeDesignHeadingLevelRules, chalkLeeStyleTableCss, compileChalkLeeDesign, type ChalkLeeDesign, type ChalkLeeHeadingNumbering, type ChalkLeeParagraphLook, type ChalkLeeStyleTable, type ChalkLeeTextAppearance
} from "@chalklee/format";
import { useCallback, useEffect, useId, useMemo, useRef } from "react";
import { CHALKLEE_HEADING_PRESETS, chalkLeeCurrentHeadingLevelPreset, chalkLeeHeadingLevelColour, chalkLeeCurrentHeadingPreset, chalkLeeDesignWithHeadingLevelPreset, chalkLeeHeadingLevelPresets,
  type ChalkLeeHeadingLevelPreset, type ChalkLeeHeadingPreset } from "../../../shared/document/headingPresets";
import { chalkLeeDesignedLooks } from "../../../shared/document/designedLooks";
import { chalkLeeHandNumberLength } from "../../../shared/document/layouts";
import { chalkLeeHeadingsHaveTypedNumbers } from "../../../shared/document/headingNumberParts";
import { chalkLeePaperFontStyle } from "../../../shared/document/bodyFonts";
import { ChalkLeeThumbNumber, useLookHover } from "./ChalkLeeLayoutGallery";
import { chalkLeeHeadingLevelsNumberedApart } from "./headingNumberSplit";
import { headingPart, headingPartCss, headingPartTransaction } from "./partStyles";
import { ChalkLeeLookChoices } from "./ChalkLeeLookStrip";
import { chalkLeeHeadingLevelColourTransaction, chalkLeeHeadingLevelPresetTransaction, chalkLeeHeadingLevelStyles, chalkLeeHeadingLookCss, chalkLeeHeadingPresetStyles, chalkLeeHeadingPresetTransaction } from "./documentLooks";
import { chalkLeeLookSwatch } from "../../../shared/document/palettes";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeHeadingLevelName } from "../../../shared/document/specialParagraphs";
import { AppSelect } from "../ui/AppSelect";

/** A heading look pointed at: the document's CSS with it, and the paragraph styles it leaves. */
export interface ChalkLeeHeadingPreview { css: string; styles: ChalkLeeStyleTable | undefined }

/** One level's heading on a thumbnail of its own, by itself over a line of text. */
/** `typed` is a number written into the words, always shown; `number` stands for the automatic one where numbering is off. */
const LEVEL_SAMPLES: Record<number, { words: string; number?: string; typed?: string }> = {
  1: { words: " 函数", typed: "第三章" }, 2: { words: "知识梳理", number: "一、" }, 3: { words: " 函数的单调性", number: "1." }, 4: { words: "判断方法" }
};

/**
 * Headings of a page in miniature, written with the document's CSS and the preset's heading look. With numbering the
 * numbers are the automatic ones, as the paper will show them. With a level, only that level's heading shows.
 */
function HeadingSheet({ css, body, numbering, level, look }: { css: string; body: ChalkLeeTextAppearance; numbering: ChalkLeeHeadingNumbering["style"] | null; level?: number; look?: ChalkLeeParagraphLook }) {
  const scope = `heading-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  // A look of the document's own is drawn with the settings it was designed with.
  const settings = look && level ? chalkLeeStyleTableCss({ version: 1, paragraphs: { [`h${level}`]: { id: `h${level}`, name: "", look } } }) : "";
  const compiled = useMemo(() => {
    try {
      return [css ? compileChalkLeeDesign(css, scope, { keepControls: false, panelCss: settings }) : "", settings ? compileChalkLeeDesign(settings, scope, { keepControls: false, ownSheet: true }) : ""].join("\n").trim();
    } catch { return ""; }
  }, [css, scope, settings]);
  return (
    <span className="chalklee-look-sheet-frame chalklee-heading-sheet-frame" data-level={level} aria-hidden="true">
      {compiled ? <style>{compiled}</style> : null}
      {/* A level by itself is numbered only as a section, which counts from its own first. */}
      <span className="chalklee-look-sheet chalklee-heading-sheet" data-chalklee-design={scope} data-heading-apart={chalkLeeHeadingLevelsNumberedApart(css)} data-sheet-numbering={(level === undefined || level === 2) && numbering ? numbering : undefined}
        style={{ ...chalkLeePaperFontStyle(body.fontFamilies), fontSize: `${body.fontSizePt}pt`, lineHeight: body.lineHeight, color: body.color }}>
        {level !== undefined ? <span className="chalklee-editor-content chalklee-look-sheet-content">
          {(() => {
            const Tag = `h${level}` as "h1";
            const sample = LEVEL_SAMPLES[level] ?? LEVEL_SAMPLES[4];
            return <Tag data-pstyle={`h${level}`}><span className="chalklee-heading-text"><ChalkLeeThumbNumber text={sample.typed ?? (numbering ? undefined : sample.number)} />{sample.words}</span></Tag>;
          })()}
          <p>函数的概念、表示方法和基本性质，是后面学习各类函数的基础。</p>
        </span> : <span className="chalklee-editor-content chalklee-look-sheet-content">
          <h1><span className="chalklee-heading-text"><ChalkLeeThumbNumber text="第三章" /> 函数</span></h1>
          <h2><span className="chalklee-heading-text"><ChalkLeeThumbNumber text={numbering ? undefined : "一、"} />知识梳理</span></h2>
          <p>函数的概念、表示方法和基本性质，是后面学习各类函数的基础。</p>
          <h3><span className="chalklee-heading-text"><ChalkLeeThumbNumber text={numbering ? undefined : "1."} /> 函数的单调性</span></h3>
          <p>在区间内，函数值随自变量增大而增大或减小。</p>
        </span>}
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

/** Turning the headings' automatic numbering on with a look that sets the number apart. */
function headingNumberingActions(editor: Editor, onNotice: (text: string) => void) {
  const apply = (transaction: Transaction | null) => {
    if (!transaction) return;
    editor.view.dispatch(closeHistory(transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
  /** Numbering turned on or off in a transaction; numbers written by hand give way to the automatic ones, or each heading would show two. */
  const withNumbering = (transaction: Transaction, style: ChalkLeeHeadingNumbering["style"] | null, fromLevel?: ChalkLeeHeadingNumbering["fromLevel"]) => {
    const now = transaction.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
    if (!now) return { changed: false, stripped: 0 };
    const { headingNumbering: before, ...rest } = now;
    const next: ChalkLeeHeadingNumbering | null = style ? { style, fromLevel: fromLevel ?? before?.fromLevel ?? 2 } : null;
    if (JSON.stringify(before ?? null) === JSON.stringify(next)) return { changed: false, stripped: 0 };
    transaction.setDocAttribute("runtimeLayout", next ? { ...rest, headingNumbering: next } : rest);
    return { changed: true, stripped: next ? withoutHandNumbers(transaction, next.fromLevel ?? 2) : 0 };
  };
  const stripNotice = (stripped: number, extra = "") => {
    if (stripped) onNotice(`已去掉 ${stripped} 个标题里手写的编号，改用自动编号${extra}，可撤销`);
    else if (extra) onNotice(`已打开标题自动编号${extra}，可撤销`);
  };
  return { apply, withNumbering, stripNotice };
}

const NUMBERING_STYLES: ReadonlyArray<{ value: "none" | ChalkLeeHeadingNumbering["style"]; label: string }> = [
  { value: "none", label: "无" }, { value: "chinese", label: "一、（一）1." }, { value: "decimal", label: "1　1.1　1.1.1" }
];
const NUMBERED_FROM = [1, 2, 3] as const;

/** 标题's automatic numbering: whether there is any and how it is written, then the level it counts from. */
export function ChalkLeeHeadingNumberingRows({ editor, numbering, onNotice }: { editor: Editor; numbering: ChalkLeeHeadingNumbering | undefined; onNotice(text: string): void }) {
  const { apply, withNumbering, stripNotice } = headingNumberingActions(editor, onNotice);
  const set = (style: ChalkLeeHeadingNumbering["style"] | null, fromLevel?: ChalkLeeHeadingNumbering["fromLevel"]) => {
    const transaction = editor.state.tr, { changed, stripped } = withNumbering(transaction, style, fromLevel);
    if (!changed) return;
    apply(transaction);
    stripNotice(stripped);
  };
  return <>
    <div className="chalklee-property-row">
      <span>自动编号</span>
      <AppSelect className="chalklee-property-select" label="标题自动编号" menuWidth="fit" menuAlign="end" value={numbering?.style ?? "none"} options={NUMBERING_STYLES}
        onChange={value => set(value === "none" ? null : value as ChalkLeeHeadingNumbering["style"])} />
    </div>
    {numbering ? <div className="chalklee-property-row">
      <span>编号起始</span>
      <AppSelect className="chalklee-property-select" label="从哪一级标题开始编号" menuWidth="fit" menuAlign="end" value={String(numbering.fromLevel ?? 2)}
        options={NUMBERED_FROM.map(level => ({ value: String(level), label: chalkLeeHeadingLevelName(level) }))}
        onChange={value => set(numbering.style, Number(value) as ChalkLeeHeadingNumbering["fromLevel"])} />
    </div> : null}
  </>;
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
  onPreview(preview: ChalkLeeHeadingPreview | null): void;
  onNotice(text: string): void;
}) {
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  useEffect(() => () => previewRef.current(null), []);
  const hover = useLookHover(onPreview);
  const previewed = (css: string): ChalkLeeHeadingPreview => ({ css, styles: chalkLeeHeadingPresetStyles(editor.state) });
  const current = chalkLeeCurrentHeadingPreset(design?.css);
  const { apply, withNumbering, stripNotice } = headingNumberingActions(editor, onNotice);
  // A look that sets the number apart brings numbering with it when the document has none.
  const pick = (preset: ChalkLeeHeadingPreset) => {
    const transaction = chalkLeeHeadingPresetTransaction(editor.state, preset);
    // Numbers typed into the headings are drawn apart as automatic ones would be: they stay as they are.
    if (!preset.numbered || layout.headingNumbering || chalkLeeHeadingsHaveTypedNumbers(editor.state.doc, level => level >= 2)) return apply(transaction);
    const numbered = transaction ?? editor.state.tr;
    const { changed, stripped } = withNumbering(numbered, "decimal");
    if (!transaction && !changed) return;
    apply(numbered);
    if (changed) stripNotice(stripped, "，编号放进标题的色块");
  };
  const looks = useMemo(() => CHALKLEE_HEADING_PRESETS.map(preset => ({ preset, css: chalkLeeHeadingLookCss(design, preset) })), [design]);
  return <ChalkLeeLookChoices title="整套样式" label="标题样式" shelf={{
    name: current?.name ?? "标题", style: { for: "headings", css: "", levels: [1, 2, 3, 4, 5, 6].map(level => headingPart(editor.state, level)) },
    draw: style => <HeadingSheet css={style.levels!.map(item => headingPartCss(item.css, item)).join("\n")} body={body} numbering={layout.headingNumbering?.style ?? null} />,
    pick: style => { hover.cancel(); apply(headingPartTransaction(editor.state, style)); }
  }}>
      {looks.map(({ preset, css }) => (
        <button key={preset.id} type="button" className="chalklee-box-style-thumb chalklee-layout-thumb" aria-pressed={current?.id === preset.id} title={preset.name}
          onMouseEnter={() => hover.enter(previewed(css))} onMouseLeave={hover.leave}
          onFocus={() => hover.enter(previewed(css))} onBlur={hover.leave}
          onClick={() => { hover.cancel(); pick(preset); }}>
          <HeadingSheet css={css} body={body} numbering={layout.headingNumbering?.style ?? (preset.numbered ? "decimal" : null)} />
          <small>{preset.name}</small>
        </button>
      ))}
    </ChalkLeeLookChoices>;
}

/**
 * The look of one level of headings by itself, on the level's own page: 标题 1 in 胶囊 while 标题 2 stays 双线, in a
 * row under the line to ChalkLee AI. Pointing at a look shows it on the paper; choosing it is one undoable step.
 */
export function ChalkLeeHeadingLevelStyles({ editor, level, body, onPreview, onNotice }: {
  editor: Editor;
  level: number;
  body: ChalkLeeTextAppearance;
  onPreview?(preview: ChalkLeeHeadingPreview | null): void;
  onNotice?(text: string): void;
}) {
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  useEffect(() => () => previewRef.current?.(null), []);
  const show = useCallback((preview: ChalkLeeHeadingPreview | null) => previewRef.current?.(preview), []);
  const hover = useLookHover(show);
  const previewed = (look: ChalkLeeHeadingLevelPreset, css: string): ChalkLeeHeadingPreview => ({ css, styles: chalkLeeHeadingLevelStyles(editor.state, look) });
  const css = (editor.state.doc.attrs.runtimeDesign as ChalkLeeDesign | null)?.css;
  const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  // The document's own looks first: the one it was designed with, still there to go back to once another is chosen.
  const kept = layout?.designedLooks;
  const styles = layout?.styles;
  const designed = useMemo(() => chalkLeeDesignedLooks(kept, { css, styles }, `h${level}`), [kept, css, styles, level]);
  const looks = useMemo(() => [...designed.map(({ id, name, look }): ChalkLeeHeadingLevelPreset => ({ id, name, level, css: look.css, designed: look, alike: [], needsBackground: /\bbackground\s*:/.test(look.css), numbered: false })),
    ...chalkLeeHeadingLevelPresets(level)].map(look => ({ look, css: chalkLeeDesignWithHeadingLevelPreset(css, look) })), [css, level, designed]);
  if (!looks.length) return null;
  const current = designed.find(look => look.current) ?? chalkLeeCurrentHeadingLevelPreset(css, level);
  const { apply, withNumbering, stripNotice } = headingNumberingActions(editor, text => onNotice?.(text));
  // A look that sets the number apart brings numbering with it when the document has none.
  const pick = (look: ChalkLeeHeadingLevelPreset) => {
    const transaction = chalkLeeHeadingLevelPresetTransaction(editor.state, look);
    if (!look.numbered || layout?.headingNumbering || chalkLeeHeadingsHaveTypedNumbers(editor.state.doc, at => at === level)) return apply(transaction);
    const numbered = transaction ?? editor.state.tr;
    const { changed, stripped } = withNumbering(numbered, "decimal");
    if (!transaction && !changed) return;
    apply(numbered);
    if (changed) stripNotice(stripped, "，编号放进标题的色块");
  };
  // A look drawn in the layout's colours can take one of its own for this level alone; a plain one has none to change.
  const own = chalkLeeHeadingLevelColour(css, level);
  const coloured = own !== null || /var\(--design-(primary|secondary|soft)\b/.test(chalkLeeDesignHeadingLevelRules(css, level));
  const colour = coloured ? { value: own, shown: chalkLeeLookSwatch({ design: { css: css ?? "" } })?.primary ?? null, reset: "跟随配色",
    onChange: (color: string | null) => apply(chalkLeeHeadingLevelColourTransaction(editor.state, level, color)) } : null;
  const thumbs = looks.map(({ look, css: lookCss }) => (
        <button key={look.id} type="button" className="chalklee-box-style-thumb chalklee-layout-thumb" aria-pressed={current?.id === look.id} title={look.name}
          onMouseEnter={() => hover.enter(previewed(look, lookCss))} onMouseLeave={hover.leave}
          onFocus={() => hover.enter(previewed(look, lookCss))} onBlur={hover.leave}
          onClick={() => { hover.cancel(); pick(look); }}>
          <HeadingSheet css={lookCss} body={body} level={level} look={look.designed?.look} numbering={layout?.headingNumbering?.style ?? (look.numbered ? "decimal" : null)} />
          <small>{look.name}</small>
        </button>
  ));
  return <ChalkLeeLookChoices title="样式" detail={current ? null : "自定义"} label={`${chalkLeeHeadingLevelName(level)}的样式`} colour={colour}
    shelf={{
      name: current && !current.id.startsWith("document-") ? current.name : chalkLeeHeadingLevelName(level), style: headingPart(editor.state, level),
      draw: style => <HeadingSheet css={headingPartCss(style.css, style)} body={body} level={level} look={style.look} numbering={layout?.headingNumbering?.style ?? null} />,
      pick: style => { hover.cancel(); apply(headingPartTransaction(editor.state, style)); }
    }} documentLooks={thumbs.slice(0, designed.length)}>
    {thumbs.slice(designed.length)}
  </ChalkLeeLookChoices>;
}
