import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Transaction } from "@tiptap/pm/state";
import {
  CHALKLEE_ORDINARY_CATEGORY, chalkLeeCategoryNumbering, chalkLeeCategorySpacePt, chalkLeeStyleSelector, chalkLeeCategoryNumberText, chalkLeeFamiliesWithLatin,
  isChalkLeeNumberedCategory, type ChalkLeeDesign, type ChalkLeeParagraphLook, type ChalkLeeQuestionCategory, type ChalkLeeTextAppearance
} from "@chalklee/format";
import { ChevronRight, Plus } from "lucide-react";
import { chalkLeeQuestionStyleKey as chalkLeeQuestionStyleKeyOf } from "@chalklee/format";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import { SettingsSwitch } from "../settings/settingsControls";
import { ChalkLeeHeadingLevelStyles } from "./ChalkLeeHeadingStyles";
import { useChalkLeeShownLook } from "./shownLook";
import { chineseFontOptions, latinFontOptions } from "../settings/fontOptions";
import {
  CHALKLEE_BODY_FONT_SIZES, CHALKLEE_BODY_LINE_HEIGHTS, chalkLeeBodyFontSizeLabel, chalkLeeBodyLineHeightLabel, chalkLeeShownBody
} from "./bodySettings";
import {
  chalkLeeChineseFontLabel, chalkLeeDocumentChineseFont, chalkLeeDocumentFontFamilies, chalkLeeDocumentLatinFont, chalkLeeLatinFontLabel,
  chalkLeeShownLatinLabel, useChalkLeeChineseFont
} from "./latinFont";
import { useLocalFontFamilies } from "./localFonts";
import { chalkLeeClassFrameName, type ChalkLeeEditorLayout } from "./layoutAppearance";
import { ChalkLeeFrameGallery, ChalkLeeStyleAsk, TypeNameRow } from "./ChalkLeeBoxProperties";
import { ChalkLeeCategoryNumberLooks } from "./ChalkLeeQuestionNumbering";
import { useChalkLeeInspector } from "./inspectorContext";
import { chalkLeeClassFrameTransaction } from "./boxStyles";
import { quoteCssFontFamily } from "../../../shared/document/bodyFonts";
import { ChalkLeeStyleColor } from "./ChalkLeeStyleColor";
import { arriveAtSubpage, InspectorSubpage } from "./InspectorSubpage";
import {
  CHALKLEE_ROLE_NAMES, chalkLeeCategoryNumberIn, chalkLeeCategoryNumberTransaction, chalkLeeStyleIsOwn, chalkLeeStyleKeyLabel, chalkLeeStyleLookIn, chalkLeeStylePatchProblem,
  chalkLeeStyleRenameTransaction, chalkLeeStyleResetTransaction, chalkLeeStyleTransaction, type ChalkLeeCategoryNumberPatch, type ChalkLeeStylePatch
} from "./paragraphStyleEdits";
import {
  chalkLeeAddCategoryTransaction, chalkLeeCategoryCounts, chalkLeeCategoryFirstNumber, chalkLeeCategoryNameIn, chalkLeeClassKey, chalkLeeClassOfKind,
  chalkLeeDocumentCategories, chalkLeeRemoveCategoryTransaction, type ChalkLeeClassPart
} from "./questionCategories";
import { ChalkLeeSolutionStyles } from "./ChalkLeeSolutionStyles";
import { chalkLeeClassSolutionPreset } from "../../../shared/document/solutionPresets";

const CSS = "css";

/** A value the presets do not have, as the document has it, after them. */
const withCurrent = (options: AppSelectOption[], current: string, label: string): AppSelectOption[] =>
  options.some(option => option.value === current) ? options : [...options, { value: current, label }];

const ALIGNMENTS: ReadonlyArray<{ value: NonNullable<ChalkLeeParagraphLook["textAlign"]>; label: string }> = [
  { value: "left", label: "左对齐" }, { value: "center", label: "居中" }, { value: "right", label: "右对齐" }, { value: "justify", label: "两端对齐" }
];

const BORDER_STYLES: ReadonlyArray<{ value: "solid" | "dashed" | "dotted"; label: string }> = [
  { value: "solid", label: "实线" }, { value: "dashed", label: "虚线" }, { value: "dotted", label: "点线" }
];

/** 题类编号的数字怎么写：例1、例1.、例1、、例(1)、例①、例一，变式跟着前一类题数成 变式1-1。 */
const NUMBER_STYLES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "plain", label: "1" }, { value: "dot", label: "1." }, { value: "comma", label: "1、" }, { value: "paren", label: "(1)" }, { value: "circle", label: "①" },
  { value: "chinese", label: "一" }, { value: "sub", label: "1-1" }
];

/** 新建一类时常用的题号前缀，一点即加；变式跟着前一道题数，写成 变式1-1。 */
const CLASS_SUGGESTIONS: ReadonlyArray<{ label: string; numberStyle?: "sub" }> = [
  { label: "变式", numberStyle: "sub" }, { label: "作业" }, { label: "辨析" }, { label: "拓展" }
];

/** A class's row (class.2), which opens the class's own page. */
const classOfRow = (key: string) => { const found = chalkLeeClassOfKind(key); return found && !found.part ? found.category : null; };

const trim = (value: number) => String(Number(value.toFixed(2)));

/** The document's style sheet, which names its 题类. */
const stylesIn = (editor: Editor) => (editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles;

/** Re-reads the document's styles after every change, its own or an undo. */
export function useChalkLeeStyleRevision(editor: Editor) {
  const [, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh(count => count + 1);
    editor.on("transaction", update);
    return () => { editor.off("transaction", update); };
  }, [editor]);
}

/** One edit to the style sheet, its own undo step. */
export function chalkLeeApplyStyle(editor: Editor, transaction: Transaction | null) {
  if (!transaction) return;
  editor.view.dispatch(closeHistory(transaction));
  editor.view.dispatch(closeHistory(editor.state.tr));
}

/**
 * Rows of paragraph types under a look's own choices — 标题 1, 题干, 例题 — each opening every choice that type has
 * on a page of its own over the look's page. A style is written into the document's style sheet, so every paragraph of
 * that type changes at once, as on a paper: one undoable step each.
 */
export function ChalkLeeStyleRows({ editor, body, css, title, items, lead, trail, onPick, addCategory = false, openRequest, numbers, onLookPreview, onNotice }: {
  editor: Editor;
  /** The body text as shown, which a style choosing no face of its own follows. */
  body: ChalkLeeTextAppearance;
  /** The template's own CSS, whose page-wide faces a style without faces of its own shows. */
  css?: string;
  title: string;
  items: ReadonlyArray<{ key: string; name: string }>;
  /** Rows for the group's whole look, ahead of its kinds in the same card. */
  lead?: ReactNode;
  /** Rows after its kinds in the same card: the framed types after 副标题 and the like. */
  trail?: ReactNode;
  /** 排版: a kind's row picks the kind as a click on the paper does, so the paper shows every place of it; without it the row opens a page of its own. */
  onPick?(key: string, name: string): void;
  /** 题目: a row at the end makes a new class. */
  addCategory?: boolean;
  /**
   * A kind to open from outside, as a click on its place on a template's sample paper does, a new object each time;
   * one of another group's, or none, closes this group's page, so one page shows at a time.
   */
  openRequest?: { key: string | null } | null;
  /** 题目: the paper's number choices, on 一类题's page. */
  numbers?: ReactNode;
  /** 标题: a level's look pointed at, shown on the paper. */
  onLookPreview?(css: string | null): void;
  onNotice?(text: string): void;
}) {
  useChalkLeeStyleRevision(editor);
  const [open, setOpen] = useState<string | null>(null);
  // A class's page opens on the part asked for: an answer on the sample paper opens its class on 答案.
  const [openPart, setOpenPart] = useState<ChalkLeeClassPart>("");
  const rows = useRef<Record<string, HTMLButtonElement | null>>({});
  const subpage = useRef<HTMLDivElement>(null);
  const moved = useRef<"in" | string | null>(null);
  useLayoutEffect(() => {
    const to = moved.current;
    moved.current = null;
    if (to === "in") arriveAtSubpage(subpage.current);
    else if (to) rows.current[to]?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!openRequest) return;
    const asked = openRequest.key ? chalkLeeClassOfKind(openRequest.key) : null;
    const key = items.some(item => item.key === openRequest.key) ? openRequest.key : asked ? chalkLeeClassKey(asked.category) : null;
    if (!key || !items.some(item => item.key === key)) { setOpen(null); return; }
    moved.current = "in";
    setOpenPart(key === openRequest.key ? "" : asked!.part);
    setOpen(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest]);
  const shown = items.find(item => item.key === open) ?? null;
  const category = shown ? classOfRow(shown.key) : null;
  return <section className="chalklee-inspector-section" aria-label={title}>
    <header><strong>{title}</strong></header>
    <div className="chalklee-property-card">
      {lead}
      {items.map(item => <button key={item.key} ref={element => { rows.current[item.key] = element; }} type="button"
        className="chalklee-property-row chalklee-property-link"
        onClick={() => {
          // 排版: a 题类 is picked as a click on one of its questions picks it, every question of it shown on the paper.
          if (onPick) { onPick(item.key, item.name); return; }
          moved.current = "in"; setOpenPart(""); setOpen(item.key);
        }}>
        <span>{item.name}</span>
        {/* A class says how it numbers, 例1; a kind whose look was changed says so. */}
        {classOfRow(item.key) !== null ? <small>{chalkLeeCategoryFirstNumber(editor.state.doc, classOfRow(item.key)!)}</small>
          : <>{chalkLeeStyleIsOwn(editor.state, item.key) ? <small>已改</small> : null}<KindSample editor={editor} styleKey={item.key} /></>}
        <ChevronRight size={14} aria-hidden="true" />
      </button>)}
      {trail}
      {addCategory ? <ClassCreator editor={editor} onAdded={added => {
        if (onPick) { onPick(chalkLeeClassKey(added), chalkLeeCategoryNameIn(editor.state.doc, added)); return; }
        moved.current = "in"; setOpen(chalkLeeClassKey(added));
      }} /> : null}
    </div>
    {shown ? <InspectorSubpage ref={subpage} page="document"
      title={category !== null && openPart ? `${shown.name}的${CLASS_PARTS.find(item => item.part === openPart)!.name}` : shown.name}
      onBack={() => {
        // A part's page goes back to its class's.
        if (category !== null && openPart) { setOpenPart(""); return; }
        if (subpage.current?.contains(document.activeElement)) moved.current = shown.key; setOpen(null);
      }}>
      {category !== null ? <ChalkLeeCategoryDetail editor={editor} body={body} css={css} category={category} part={openPart} onOpenPart={setOpenPart}
        numbers={category === CHALKLEE_ORDINARY_CATEGORY ? numbers : undefined} onRemoved={() => setOpen(null)} />
        : <ChalkLeeStyleDetail key={shown.key} editor={editor} body={body} css={css} styleKey={shown.key} onLookPreview={onLookPreview} onNotice={onNotice} />}
    </InspectorSubpage> : null}
  </section>;
}

/** A kind as the paper draws it now, in two words on a scrap of paper: its face, weight, colour and fill. None where the paper has none of it. */
function KindSample({ editor, styleKey }: { editor: Editor; styleKey: string }) {
  const shown = useChalkLeeShownLook(editor, chalkLeeStyleSelector(styleKey));
  return shown ? <span className="chalklee-kind-sample" aria-hidden="true" style={{
    color: shown.color, ...(shown.background ? { background: shown.background } : {}), fontFamily: shown.families.map(quoteCssFontFamily).join(", "),
    fontWeight: shown.bold ? 700 : 400, ...(shown.italic ? { fontStyle: "italic" } : {}), ...(shown.underline ? { textDecoration: "underline" } : {})
  }}>文字</span> : null;
}

/**
 * 正文's own paragraph choices beyond its face and size: alignment and indents, written into the style sheet's 正文,
 * the rest of 正文 (faces, size, line spacing, space after) staying where 正文 keeps it.
 */
export function ChalkLeeBodyParagraph({ editor }: { editor: Editor }) {
  useChalkLeeStyleRevision(editor);
  const look = chalkLeeStyleLookIn(editor.state, "body");
  const patch = (next: ChalkLeeStylePatch) => { if (!chalkLeeStylePatchProblem(next)) chalkLeeApplyStyle(editor, chalkLeeStyleTransaction(editor.state, "body", next)); };
  return <section className="chalklee-inspector-section" aria-label="段落">
    <header><strong>段落</strong></header>
    <div className="chalklee-property-card">
      <AlignRow name="正文" look={look} onPatch={patch} />
      <NumberRow label="段前" styleKey="body" field="spaceBeforePt" value={look.spaceBeforePt} onPatch={patch} />
      <NumberRow label="首行缩进" styleKey="body" field="firstLineIndentPt" value={look.firstLineIndentPt} onPatch={patch} allowNegative />
      <NumberRow label="左缩进" styleKey="body" field="indentLeftPt" value={look.indentLeftPt} onPatch={patch} />
      <NumberRow label="右缩进" styleKey="body" field="indentRightPt" value={look.indentRightPt} onPatch={patch} />
    </div>
  </section>;
}

const CLASS_ASK_PLACEHOLDERS = ["描述这一类题的样子，如蓝色标题条、题号加粗", "描述这一类题的样子", "描述样子"];
const CLASS_PARTS: ReadonlyArray<{ part: Exclude<ChalkLeeClassPart, "">; name: string }> = [
  { part: "stem", name: "题干" }, { part: "option", name: "选项" }, { part: "answer", name: "答案" }, { part: "analysis", name: "解析" }
];

/**
 * One class of question. Its page: how it is numbered (例1、练习1; 一类题 the paper's 1. (1) ①), the frame 二类题 and
 * the rest may be drawn in, its parts — 题干、选项、答案、解析, each a page of its own as on the paper, saying when a part
 * has a look of its own or takes 一类题's — and, for 二类题 and the rest, the look of the whole question. A part's page
 * has its looks, and for answers and analyses how they are marked (标签、红字).
 */
export function ChalkLeeCategoryDetail({ editor, body, css, category, part = "", onOpenPart, onRemoved, numbers }: {
  editor: Editor;
  body: ChalkLeeTextAppearance;
  css?: string;
  category: ChalkLeeQuestionCategory;
  /** The part whose page this is; none for the class's own page. */
  part?: ChalkLeeClassPart;
  /** Opens a part's page from the class's, as a click on the part on the paper does. */
  onOpenPart(part: Exclude<ChalkLeeClassPart, "">): void;
  onRemoved(): void;
  /** 一类题: how the paper numbers its questions (1. (1) ①, 蓝色), the choices shown under 编号. */
  numbers?: ReactNode;
}) {
  useChalkLeeStyleRevision(editor);
  const { askAssistant } = useChalkLeeInspector();
  const numbered = isChalkLeeNumberedCategory(category);
  const name = chalkLeeCategoryNameIn(editor.state.doc, category);
  const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null, frameName = chalkLeeClassFrameName(layout, category);
  if (part) {
    const key = numbered ? chalkLeeQuestionStyleKeyOf(category, part) : `q.${part}`;
    const partName = `${name}的${CLASS_PARTS.find(item => item.part === part)?.name ?? ""}`;
    return <>
      {askAssistant ? <div className="chalklee-style-detail-ask">
        <ChalkLeeStyleAsk onAsk={wish => askAssistant(`给${partName}设计样式：${wish}`)} />
      </div> : null}
      {/* 答案 and 解析 are marked by a label (标签, 红字): 一类题's are the document's, the rest may have their own. */}
      {part === "answer" || part === "analysis" ? <ChalkLeeSolutionStyles editor={editor} category={numbered ? category : undefined} row /> : null}
      <ChalkLeeStyleDetail key={key} editor={editor} body={body} css={css} styleKey={key} ask={false} />
    </>;
  }
  const numbering = chalkLeeCategoryNumberIn(editor.state, category);
  const number = (patch: ChalkLeeCategoryNumberPatch) => chalkLeeApplyStyle(editor, chalkLeeCategoryNumberTransaction(editor.state, category, patch));
  const paperSpace = chalkLeeCategorySpacePt(stylesIn(editor), CHALKLEE_ORDINARY_CATEGORY) ?? CHALKLEE_QUESTION_SPACE_PT;
  const spacing: ClassSpacing = {
    value: chalkLeeCategorySpacePt(stylesIn(editor), category), shown: numbered ? paperSpace : CHALKLEE_QUESTION_SPACE_PT,
    onValue: value => number({ spaceBeforePt: value })
  };
  const count = chalkLeeCategoryCounts(editor.state.doc).get(category) ?? 0;
  const prefixes = chalkLeeDocumentCategories(editor.state.doc).filter(item => item !== category && isChalkLeeNumberedCategory(item))
    .map(item => chalkLeeCategoryNumbering(stylesIn(editor), item)?.label ?? "");
  const whole = numbered ? chalkLeeQuestionStyleKeyOf(category, "") : null;
  return <>
    {/* The whole class described to ChalkLee AI: its numbers, its frame and its looks, as the rows below set them. */}
    {askAssistant ? <div className="chalklee-style-detail-ask">
      <ChalkLeeStyleAsk onAsk={wish => askAssistant(`给${name}设计样式：${wish}`)} placeholders={CLASS_ASK_PLACEHOLDERS} />
    </div> : null}
    {/* The looks first, each a row: the frame round each question, then how its numbers look, before the stem; how
        二类题's numbers are written comes after them, then how its answers and analyses are labelled. */}
    <ChalkLeeFrameGallery editor={editor} current={frameName}
      onPick={choice => chalkLeeApplyStyle(editor, chalkLeeClassFrameTransaction(editor.state, category, choice))} />
    {numbering ? <ChalkLeeCategoryNumberLooks look={numbering} css={css} onPick={badge => number({ numberLook: badge })} onColour={color => number({ color })} /> : numbers}
    {numbering ? <section className="chalklee-inspector-section" aria-label="编号">
      <header><strong>编号</strong><span>{chalkLeeCategoryNumberText(numbering, 1, 1)}、{chalkLeeCategoryNumberText(numbering, 2, 1)}</span></header>
      <div className="chalklee-property-card">
        <PrefixRow value={numbering.label} taken={prefixes} onChange={label => number({ label })} />
        <div className="chalklee-property-row">
          <span>写法</span>
          <AppSelect className="chalklee-property-select" label={`${name}编号写法`} menuWidth="fit" menuAlign="end" value={numbering.numberStyle}
            options={NUMBER_STYLES} onChange={value => number({ numberStyle: value as typeof numbering.numberStyle })} />
        </div>
        {/* A number drawn as one piece (色块, 双色) is set apart by it and prints no 【】. */}
        {numbering.badge ? null : <ToggleRow label="用【】括起" checked={numbering.brackets} onChange={on => number({ brackets: on ? true : null })} />}
        {/* The number's own colour is the 题号 row's; 斜标's words are on the template's main colour unless given one. */}
        <ColorRow label="前缀颜色" value={numbering.labelColor ?? null} auto={numbering.badge === "slash" ? "主色" : "随数字"} onChange={color => number({ labelColor: color })} />
      </div>
    </section> : null}
    <ChalkLeeSolutionStyles editor={editor} category={numbered ? category : undefined} row title="答案解析" />
    <section className="chalklee-inspector-section" aria-label="各部分">
      <header><strong>各部分</strong></header>
      <div className="chalklee-property-card">
        {CLASS_PARTS.map(item => {
          const key = numbered ? chalkLeeQuestionStyleKeyOf(category, item.part) : `q.${item.part}`;
          // A part of 二类题 with no look of its own looks as 一类题's; answers also by their labels.
          const own = chalkLeeStyleIsOwn(editor.state, key)
            || ((item.part === "answer" || item.part === "analysis") && numbered && chalkLeeClassSolutionPreset((editor.state.doc.attrs.runtimeDesign as ChalkLeeDesign | null)?.css, category) !== "document");
          return <button key={item.part} type="button" className="chalklee-property-row chalklee-property-link" onClick={() => onOpenPart(item.part)}>
            <span>{item.name}</span>{own ? <small>已改</small> : numbered ? <small>跟一类题</small> : null}<ChevronRight size={14} aria-hidden="true" />
          </button>;
        })}
      </div>
    </section>
    {/* 二类题 and the rest: the look of the whole question, under what its parts set, with their 题间距. 一类题's is the
        paper's, which the rest follow until given their own. */}
    {whole ? <ChalkLeeStyleDetail key={whole} editor={editor} body={body} css={css} styleKey={whole} ask={false} spacing={spacing} /> : <section className="chalklee-inspector-section" aria-label="段落">
      <header><strong>段落</strong></header>
      <div className="chalklee-property-card">{spacingRow(spacing, `class.${category}`)}</div>
    </section>}
    {/* 二类、三类 are always there, as 一类 is; a class added after them can go again. */}
    {numbered && category > 3 ? <section className="chalklee-inspector-section" aria-label="删除">
      <div className="chalklee-property-card">
        <button type="button" className="chalklee-property-row chalklee-property-link chalklee-category-remove"
          title={count ? `这 ${count} 道题改为一类题，与全卷一起编号` : undefined}
          onClick={() => { chalkLeeApplyStyle(editor, chalkLeeRemoveCategoryTransaction(editor.state, category)); onRemoved(); }}>
          <span>删除{name}</span>
        </button>
      </div>
    </section> : null}
  </>;
}

/** The four groups of choices one paragraph type has: 文字、段落、边框与底色、分页. */
export function ChalkLeeStyleDetail({ editor, body, css, styleKey, ask = true, spacing, onLookPreview, onNotice }: {
  editor: Editor;
  /** A whole class: its 题间距, after its line spacing. */
  spacing?: ClassSpacing;
  body: ChalkLeeTextAppearance;
  css?: string;
  styleKey: string;
  /** Whether the page opens with the line to ChalkLee AI; a class's page asks for the whole class above. */
  ask?: boolean;
  /** A heading level's look pointed at, shown on the paper as the document's CSS; null when the pointer leaves. */
  onLookPreview?(css: string | null): void;
  onNotice?(text: string): void;
}) {
  const { askAssistant } = useChalkLeeInspector();
  useChalkLeeStyleRevision(editor);
  const onApply = (transaction: Transaction | null) => chalkLeeApplyStyle(editor, transaction);
  const onPatch = (next: ChalkLeeStylePatch) => { if (!chalkLeeStylePatchProblem(next)) onApply(chalkLeeStyleTransaction(editor.state, styleKey, next)); };
  const look = chalkLeeStyleLookIn(editor.state, styleKey);
  const own = chalkLeeStyleIsOwn(editor.state, styleKey);
  const name = chalkLeeStyleKeyLabel(styleKey, stylesIn(editor));
  // What the paper draws now: a heading is bold though its style says nothing of it, and a switch says so.
  const shown = useChalkLeeShownLook(editor, chalkLeeStyleSelector(styleKey));
  const defaultChinese = useChalkLeeChineseFont();
  const { families: localFamilies, load: loadLocalFonts } = useLocalFontFamilies();
  const families = look.fontFamilies ?? body.fontFamilies;
  const chinese = chalkLeeDocumentChineseFont(families), latin = chalkLeeDocumentLatinFont(families);
  // Faces the template sets on the whole page show through a style that names none of its own.
  const cssFaces = look.fontFamilies ? null : chalkLeeShownBody(body, css).cssFontFaces;
  const cssLatin = Boolean(cssFaces && chalkLeeFamiliesWithLatin(cssFaces, [CSS])[0] !== CSS);
  const chineseValue = cssFaces ? CSS : chinese ?? "default", latinValue = cssLatin ? CSS : latin ?? "default";
  const face = (which: "chinese" | "latin", value: string) => {
    if (value === CSS) return;
    onPatch({ fontFamilies: chalkLeeDocumentFontFamilies(families, which === "chinese" ? { chinese: value === "default" ? null : value } : { latin: value === "default" ? null : value }) });
  };
  const size = look.fontSizePt == null ? "custom" : String(look.fontSizePt);
  const line = look.lineHeight == null ? "custom" : String(look.lineHeight);
  const border = look.border && look.border.style !== "none" ? look.border : null;
  const padding = look.paddingPt;
  const paddingValue = padding ? (padding.top === padding.bottom && padding.left === padding.right && padding.top === padding.left ? padding.top : null) : 0;
  const role = /^role\.(.+)$/.exec(styleKey)?.[1];
  const headingLevel = Number(/^h([1-6])$/.exec(styleKey)?.[1] ?? 0);
  // A whole class of question: its words take the look, and its frame, spacing and fill are its 外观's and its parts'.
  const whole = /^q\.\d+$/.test(styleKey);
  return <>
    {/* Every kind can be described to ChalkLee AI, which writes the same style these controls do. */}
    {ask && askAssistant ? <div className="chalklee-style-detail-ask">
      <ChalkLeeStyleAsk onAsk={wish => askAssistant(`给${name}设计样式：${wish}`)} />
    </div> : null}
    {/* A special paragraph goes by a name the teacher may change, as a framed type does. */}
    {role ? <section className="chalklee-inspector-section" aria-label="名称">
      <div className="chalklee-property-card">
        <TypeNameRow value={name} placeholder={CHALKLEE_ROLE_NAMES[role] ?? role}
          onChange={next => onApply(chalkLeeStyleRenameTransaction(editor.state, styleKey, next))} />
      </div>
    </section> : null}
    {/* A heading level takes a look of its own, as the whole set of headings does. */}
    {headingLevel ? <ChalkLeeHeadingLevelStyles editor={editor} level={headingLevel} body={body} onPreview={onLookPreview} onNotice={onNotice} /> : null}
    <section className="chalklee-inspector-section" aria-label="文字">
      <header>
        <strong>文字</strong>
        {own ? <button type="button" className="chalklee-property-action" title={`去掉${name}的这些设置`}
          onClick={() => onApply(chalkLeeStyleResetTransaction(editor.state, styleKey))}>恢复默认</button> : null}
      </header>
      <div className="chalklee-property-card">
        <div className="chalklee-property-row">
          <span>中文字体</span>
          <AppSelect className="chalklee-property-select" label={`${name}中文字体`} menuWidth={240} menuAlign="end" value={chineseValue}
            options={withCurrent([
              { value: "default", label: "默认", meta: chalkLeeChineseFontLabel(defaultChinese), style: { fontFamily: quoteCssFontFamily(defaultChinese) } },
              ...chineseFontOptions(localFamilies)
            ], chineseValue, cssFaces ? "自定义" : chinese ? chalkLeeChineseFontLabel(chinese) : "默认")}
            onOpen={loadLocalFonts} onChange={value => face("chinese", value)} />
        </div>
        <div className="chalklee-property-row">
          <span>英文字体</span>
          <AppSelect className="chalklee-property-select" label={`${name}英文字体`} menuWidth={240} menuAlign="end" value={latinValue}
            options={withCurrent([
              { value: "default", label: "默认", meta: chalkLeeShownLatinLabel(body.fontFamilies), style: { fontFamily: quoteCssFontFamily(body.fontFamilies[0] ?? "") } },
              ...latinFontOptions(localFamilies).filter(option => option.value !== "auto").map(({ meta: _meta, ...option }) => option)
            ], latinValue, cssLatin ? "自定义" : latin ? chalkLeeLatinFontLabel(latin) : "默认")}
            onOpen={loadLocalFonts} onChange={value => face("latin", value)} />
        </div>
        <div className="chalklee-property-row">
          <span>字号</span>
          <AppSelect className="chalklee-property-select" label={`${name}字号`} menuWidth="fit" menuAlign="end" value={size}
            options={withCurrent(CHALKLEE_BODY_FONT_SIZES.map(item => ({ value: String(item.pt), label: chalkLeeBodyFontSizeLabel(item.pt), ...(item.name ? { meta: `${item.pt} 磅` } : {}) })), size,
              look.fontSizePt == null ? shown ? chalkLeeBodyFontSizeLabel(shown.sizePt) : "默认" : chalkLeeBodyFontSizeLabel(look.fontSizePt))}
            onChange={value => onPatch({ fontSizePt: Number(value) })} />
        </div>
        {/* Off is written as off, so a kind bold by the template or the application can be made plain. */}
        <ToggleRow label="加粗" checked={look.fontWeight ? look.fontWeight === "bold" : Boolean(shown?.bold)} onChange={on => onPatch({ fontWeight: on ? "bold" : "normal" })} />
        <ToggleRow label="斜体" checked={look.italic ?? Boolean(shown?.italic)} onChange={on => onPatch({ italic: on })} />
        <ToggleRow label="下划线" checked={look.underline ?? Boolean(shown?.underline)} onChange={on => onPatch({ underline: on })} />
        <ColorRow label="字色" value={look.color ?? null} shown={shown?.color} auto="自动" onChange={color => onPatch({ color })} />
      </div>
    </section>
    <section className="chalklee-inspector-section" aria-label="段落">
      <header><strong>段落</strong></header>
      <div className="chalklee-property-card">
        {whole ? null : <AlignRow name={name} look={look} shown={shown?.align ?? null} onPatch={onPatch} />}
        <div className="chalklee-property-row">
          <span>行距</span>
          <AppSelect className="chalklee-property-select" label={`${name}行距`} menuWidth="fit" menuAlign="end" value={line}
            options={withCurrent(CHALKLEE_BODY_LINE_HEIGHTS.map(value => ({ value: String(value), label: chalkLeeBodyLineHeightLabel(value) })), line,
              look.lineHeight == null ? shown?.lineHeight ? chalkLeeBodyLineHeightLabel(shown.lineHeight) : "默认" : chalkLeeBodyLineHeightLabel(look.lineHeight))}
            onChange={value => onPatch({ lineHeight: Number(value) })} />
        </div>
        {spacing ? spacingRow(spacing, styleKey) : null}
        {whole ? null : <>
        <NumberRow label="段前" styleKey={styleKey} field="spaceBeforePt" value={look.spaceBeforePt} onPatch={onPatch} />
        <NumberRow label="段后" styleKey={styleKey} field="spaceAfterPt" value={look.spaceAfterPt} onPatch={onPatch} />
        <NumberRow label="首行缩进" styleKey={styleKey} field="firstLineIndentPt" value={look.firstLineIndentPt} onPatch={onPatch} allowNegative />
        <NumberRow label="左缩进" styleKey={styleKey} field="indentLeftPt" value={look.indentLeftPt} onPatch={onPatch} />
        <NumberRow label="右缩进" styleKey={styleKey} field="indentRightPt" value={look.indentRightPt} onPatch={onPatch} />
        </>}
      </div>
    </section>
    {whole ? null : <section className="chalklee-inspector-section" aria-label="边框与底色">
      <header><strong>边框与底色</strong></header>
      <div className="chalklee-property-card">
        <ColorRow label="底色" value={look.background ?? null} shown={shown?.background} auto="无" reset={css?.trim() ? "随模板" : "无"} onChange={background => onPatch({ background })} />
        <ToggleRow label="边框" checked={Boolean(border)} onChange={on => onPatch({ border: on ? { style: "solid", widthPt: .75, color: "#c9ccd2" } : null })} />
        {border ? <>
          <div className="chalklee-property-row">
            <span>线型</span>
            <AppSelect className="chalklee-property-select" label={`${name}边框线型`} menuWidth="fit" menuAlign="end" value={border.style}
              options={BORDER_STYLES} onChange={value => onPatch({ border: { ...border, style: value as typeof border.style } })} />
          </div>
          <NumberRow label="粗细" styleKey={styleKey} field="borderWidth" value={border.widthPt} onPatch={onPatch}
            onChange={value => onPatch({ border: { ...border, widthPt: value } })} />
          <ColorRow label="线色" value={border.color} onChange={color => { if (color) onPatch({ border: { ...border, color } }); }} />
        </> : null}
        <NumberRow label="内边距" styleKey={styleKey} field="padding" value={paddingValue} onPatch={onPatch}
          onChange={value => onPatch({ paddingPt: { top: value, right: value, bottom: value, left: value } })} />
        <NumberRow label="圆角" styleKey={styleKey} field="borderRadiusPt" value={look.borderRadiusPt} onPatch={onPatch} />
      </div>
    </section>}
    <section className="chalklee-inspector-section" aria-label="分页">
      <header><strong>分页</strong></header>
      <div className="chalklee-property-card">
        <ToggleRow label={whole ? "每道另起一页" : "段前分页"} checked={look.pageBreakBefore === true} onChange={on => onPatch({ pageBreakBefore: on ? true : null })} />
        {whole ? null : <ToggleRow label="与下段同页" checked={look.keepWithNext === true} onChange={on => onPatch({ keepWithNext: on ? true : null })} />}
      </div>
    </section>
  </>;
}

function AlignRow({ name, look, shown = null, onPatch }: { name: string; look: ChalkLeeParagraphLook; shown?: string | null; onPatch(patch: ChalkLeeStylePatch): void }) {
  return <div className="chalklee-property-row">
    <span>对齐</span>
    <AppSelect className="chalklee-property-select" label={`${name}对齐`} menuWidth="fit" menuAlign="end" value={look.textAlign ?? "default"}
      valueLabel={look.textAlign ? undefined : ALIGNMENTS.find(item => item.value === shown)?.label}
      options={[{ value: "default", label: "默认" }, ...ALIGNMENTS]}
      onChange={value => onPatch({ textAlign: value === "default" ? null : value as NonNullable<ChalkLeeParagraphLook["textAlign"]> })} />
  </div>;
}

/** A color of a style, picked from the same palette as the toolbar's text color; `auto` names taking it off. */
function ColorRow({ label, value, shown, auto, reset, onChange }: { label: string; value: string | null; shown?: string | null; auto?: string; reset?: string; onChange(color: string | null): void }) {
  return <div className="chalklee-property-row">
    <span>{label}</span>
    <ChalkLeeStyleColor label={label} value={value} shown={shown} auto={auto} {...(reset ? { reset } : {})} onChange={onChange} />
  </div>;
}

function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange(on: boolean): void }) {
  return <div className="chalklee-property-row">
    <span>{label}</span>
    <SettingsSwitch label={label} checked={checked} onChange={onChange} />
  </div>;
}

/**
 * A class's prefix (例、练习), written as it is typed so the paper follows; one another class prints already is said
 * under the field and not written, as two classes printing 例 could not be told apart.
 */
function PrefixRow({ value, taken, onChange }: { value: string; taken: readonly string[]; onChange(label: string): void }) {
  const [draft, setDraft] = useState(value);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (document.activeElement !== input.current) { setDraft(value); setProblem(null); } }, [value]);
  const change = (text: string) => {
    setDraft(text);
    const label = text.trim();
    const found = label && taken.includes(label) ? `已有一类题印“${label}”` : null;
    setProblem(found);
    if (!found) onChange(label);
  };
  return <>
    <div className="chalklee-property-row">
      <span>前缀</span>
      <input ref={input} type="text" className="chalklee-style-text" maxLength={8} aria-label="题号前缀" value={draft} placeholder="只写数字"
        onChange={event => change(event.currentTarget.value)} onBlur={() => { if (problem) { setDraft(value); setProblem(null); } }} />
    </div>
    {problem ? <p className="chalklee-template-box-error" role="alert">{problem}</p> : null}
  </>;
}

/** 新建一类：写下它的题号前缀，或点一个常用的。 */
function ClassCreator({ editor, onAdded }: { editor: Editor; onAdded(category: ChalkLeeQuestionCategory): void }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (open) input.current?.focus(); }, [open]);
  const existing = chalkLeeDocumentCategories(editor.state.doc).filter(isChalkLeeNumberedCategory)
    .map(item => chalkLeeCategoryNumbering(stylesIn(editor), item)?.label ?? "");
  const reset = () => { setOpen(false); setLabel(""); setError(null); };
  const add = (value: string, numberStyle?: "sub") => {
    const cleaned = value.trim();
    if (!cleaned || [...cleaned].length > 8 || /[\s"'<>]/u.test(cleaned)) { setError("1 至 8 个字，不含空格、引号和尖括号"); return; }
    if (existing.includes(cleaned)) { setError(`已有一类题印“${cleaned}”`); return; }
    const added = chalkLeeAddCategoryTransaction(editor.state, cleaned, numberStyle ? { numberStyle } : {});
    if (!added) { setError("已有二十类，先删去不用的"); return; }
    chalkLeeApplyStyle(editor, added.transaction);
    reset();
    onAdded(added.category);
  };
  if (!open) return <button type="button" className="chalklee-property-row chalklee-property-link chalklee-option-add" onClick={() => setOpen(true)}>
    <Plus size={15} strokeWidth={2} aria-hidden="true" /><span>新建一类</span>
  </button>;
  const suggestions = CLASS_SUGGESTIONS.filter(item => !existing.includes(item.label));
  return <form className="chalklee-template-box-creator" onSubmit={event => { event.preventDefault(); add(label); }}
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); reset(); } }}>
    <input ref={input} value={label} maxLength={8} aria-label="题号前缀" placeholder="题号前缀，如“跟踪训练”"
      onChange={event => { setLabel(event.target.value); setError(null); }} />
    {suggestions.length ? <div className="chalklee-template-box-presets" aria-label="常用前缀">
      {suggestions.map(item => <button key={item.label} type="button" onClick={() => add(item.label, item.numberStyle)}>
        <Plus size={11} aria-hidden="true" />{item.label}
      </button>)}
    </div> : null}
    {error ? <p className="chalklee-template-box-error" role="alert">{error}</p> : null}
    <div className="chalklee-template-box-creator-actions">
      <button type="button" className="is-quiet" onClick={reset}>取消</button>
      <button type="submit" className="primary" disabled={!label.trim()}>添加</button>
    </div>
  </form>;
}

function TextRow({ label, styleKey, value, placeholder, onChange }: {
  label: string;
  styleKey: string;
  value: string;
  placeholder?: string;
  onChange(text: string): void;
}) {
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (document.activeElement !== input.current) setDraft(value); }, [value]);
  return <div className="chalklee-property-row">
    <span>{label}</span>
    <input ref={input} type="text" className="chalklee-style-text" maxLength={8} aria-label={`${chalkLeeStyleKeyLabel(styleKey)}${label}`}
      value={draft} placeholder={placeholder} onChange={event => { setDraft(event.currentTarget.value); onChange(event.currentTarget.value.trim()); }} />
  </div>;
}

/**
 * A number in points, written by hand. What is typed is kept until it is a number the style sheet allows, so a value
 * half typed (“1” of “12”) never reaches the file; an empty field takes the setting off.
 */
/** The paper's own space before a question, in points, when no class sets one. */
const CHALKLEE_QUESTION_SPACE_PT = 6;

/** A class's 题间距: its own, or empty showing the one it follows. */
type ClassSpacing = { value: number | null; shown: number; onValue(value: number | null): void };

const spacingRow = (spacing: ClassSpacing, key: string) => <NumberRow label="题间距" styleKey={key} field="spaceBeforePt"
  value={spacing.value} placeholder={String(spacing.shown)} onPatch={() => undefined} onValue={spacing.onValue} />;

function NumberRow({ label, styleKey, field, value, onPatch, onChange, onValue, placeholder = "默认", allowNegative = false }: {
  label: string;
  styleKey: string;
  field: string;
  /** The value shown; `null` for a setting written some way the one field cannot show, as four paddings that differ. */
  value: number | null | undefined;
  onPatch(patch: ChalkLeeStylePatch): void;
  onChange?(value: number): void;
  /** A setting kept outside the style: a number, or null when the field is emptied. */
  onValue?(value: number | null): void;
  /** What an empty field stands for: the value followed. */
  placeholder?: string;
  allowNegative?: boolean;
}) {
  const shown = value == null ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (document.activeElement !== input.current) setDraft(shown); }, [shown]);
  const commit = (text: string) => {
    setDraft(text);
    const trimmed = text.trim();
    if (onValue) {
      const number = Number(trimmed);
      if (!trimmed) onValue(null);
      else if (Number.isFinite(number) && number >= 0) onValue(number);
      return;
    }
    // A field written through `onChange` sets more than one setting (a frame's width, a padding all round), and an
    // empty one has nothing to say.
    if (onChange) {
      const number = Number(trimmed);
      if (trimmed && Number.isFinite(number) && (allowNegative || number >= 0)) onChange(number);
      return;
    }
    if (!trimmed) { onPatch({ [field]: null } as ChalkLeeStylePatch); return; }
    const number = Number(trimmed);
    if (Number.isFinite(number)) onPatch({ [field]: number } as ChalkLeeStylePatch);
  };
  return <div className="chalklee-property-row">
    <span>{label}</span>
    <span className="chalklee-paper-number-input chalklee-property-input chalklee-style-number" data-unit="pt">
      <input ref={input} type="number" inputMode="decimal" aria-label={`${chalkLeeStyleKeyLabel(styleKey)}${label}`}
        min={allowNegative ? -144 : 0} max={144} step="0.5" value={draft} placeholder={placeholder}
        onChange={event => commit(event.currentTarget.value)} />
      <small>磅</small>
    </span>
  </div>;
}
