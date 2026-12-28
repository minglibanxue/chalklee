import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import {
  CHALKLEE_BORDER_SIDES, CHALKLEE_ORDINARY_CATEGORY, CHALKLEE_ORDINARY_QUESTION, chalkLeeBorderSides, chalkLeeCategorySpacePt, chalkLeeClassSpacePt, chalkLeeClassStyleKey, chalkLeeDrawnNumbering, chalkLeeOrdinaryNumbering, chalkLeeParagraphLooks, chalkLeeQuestionSpacePt,
  chalkLeeStyleSelector, chalkLeeStyleTableForOwnLook, chalkLeeCategoryNumberText, isChalkLeeNumberedCategory, isChalkLeeOrdinaryApart, type ChalkLeeBlockText, type ChalkLeePageAppearance, type ChalkLeeBorderSide, type ChalkLeeCategoryNumberLook, type ChalkLeeDesign, type ChalkLeeParagraphLook, type ChalkLeeQuestionCategory, type ChalkLeeQuestionOwnLook, type ChalkLeeTextAppearance
} from "@chalklee/format";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { chalkLeeQuestionStyleKey as chalkLeeQuestionStyleKeyOf, chalkLeeDesignQuestionGround, CHALKLEE_SOLUTION_SPACE_MAX_PT, type ChalkLeeNumberWords, type ChalkLeeQuestionNumberWords } from "@chalklee/format";
import { ChalkLeeFontSizeSelect, ChalkLeePointsSelect } from "./ChalkLeeMeasureSelects";
import { chalkLeeBodyFontSizeLabel } from "./bodySettings";
import { chalkLeeHeadingNumberSource } from "./headingNumberSplit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppSelect } from "../ui/AppSelect";
import { ChalkLeeHeadingLevelStyles, type ChalkLeeHeadingPreview } from "./ChalkLeeHeadingStyles";
import { ChalkLeeOptionLayoutRow } from "./ChalkLeeOptionLayoutRow";
import { ChalkLeeParagraphLooks } from "./ChalkLeeParagraphLooks";
import { useChalkLeeShownLook } from "./shownLook";
import { chalkLeeApplyStyle, useChalkLeeStyleRevision } from "./styleSteps";
import { ChalkLeeAlignRow, ChalkLeeIndentRows, ChalkLeeParagraphRoomRows, NumberRow } from "./ChalkLeeParagraphRows";
import { ChalkLeeFaceRows, ChalkLeeLineHeightRow, ChalkLeeWordRows, ColorRow, ToggleRow, type ChalkLeeWordsPatch } from "./ChalkLeeWordRows";
import { chalkLeeBlockTextWith } from "../../../shared/document/blockText";
import { chalkLeeColumnLayout } from "../../../shared/document/columnLayout";
import { chalkLeeTitleAcross } from "../../../shared/document/titleAcross";
import { CHALKLEE_COLUMN_LABELS } from "./columnOptions";
import { chalkLeePageSettingsTransaction } from "./pageSettings";
import { ChalkLeeKindFits } from "./ChalkLeeKindFits";
import { ChalkLeeKindScope } from "./ChalkLeeKindScope";
import { chalkLeeTypesetSelector } from "./typesetTargets";
import { chalkLeeWithSampleKindQuestion, chalkLeeWithoutSampleKindQuestions } from "./templateBoxes";
import { ChalkLeeQuestionKindRow } from "./ChalkLeeKindRow";
import { chalkLeeClassFrames, ChalkLeeQuestionKindStyles } from "./ChalkLeeQuestionKindStyles";
import { ChalkLeeStyleParts, type ChalkLeeStylePart } from "./ChalkLeeStyleParts";
import { chalkLeeClassWords } from "../../../shared/document/blockKinds";
import { CHALKLEE_NO_LAYOUT, chalkLeeTemplateCalled, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { chalkLeeRememberKind } from "./kindMemory";
import { CHALKLEE_QUESTION_SPACE_PT, chalkLeeQuestionLookForKindTransaction, chalkLeeQuestionOwnLookTransaction, chalkLeeRestoreQuestionLookTransaction, type ChalkLeeQuestionOwnLookPatch } from "./questionOwnLook";
import { chalkLeeKindLookRestoreTransaction, chalkLeeKindLookTransaction, chalkLeeLevelStyleTransaction, chalkLeeOneHeadingLook, chalkLeeOneHeadingLookTransaction } from "./kindLook";
import { chalkLeeClassFrameName, chalkLeeQuestionFrameName, type ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeFrameTitleIn, ChalkLeeFrameGallery, ChalkLeeStyleAsk, TypeNameRow } from "./ChalkLeeBoxProperties";
import { chalkLeeDesignedLooksIn, chalkLeeNumberColourTransaction, chalkLeeNumberLookTransaction } from "./documentLooks";
import { ChalkLeeCategoryNumberLooks, chalkLeeNumberLookName } from "./ChalkLeeQuestionNumbering";
import { useChalkLeeInspector } from "./inspectorContext";
import { chalkLeeClassFrameTransaction } from "./boxStyles";
import { quoteCssFontFamily } from "../../../shared/document/bodyFonts";
import { arriveAtSubpage, InspectorSubpage } from "./InspectorSubpage";
import {
  CHALKLEE_ROLE_NAMES, chalkLeeCategoryNumberIn, chalkLeeCategoryNumberTransaction, chalkLeeOrdinaryWholeTransaction, chalkLeeStyleIsOwn, chalkLeeStyleKeyLabel, chalkLeeStyleLookIn, chalkLeeStylePatchProblem,
  chalkLeeStyleRenameTransaction, chalkLeeStyleResetTransaction, chalkLeeStyleTransaction, type ChalkLeeCategoryNumberPatch, type ChalkLeeStylePatch
} from "./paragraphStyleEdits";
import {
  chalkLeeAddQuestionKindTransaction, chalkLeeCategoryCounts, chalkLeeCategoryFirstNumber, chalkLeeCategoryNameIn, chalkLeeClassKey, chalkLeeClassKind, chalkLeeClassOfKind, chalkLeeClassStyleName,
  chalkLeeClassWordsTransaction, chalkLeeDocumentCategories, chalkLeeQuestionKindChangedParts, chalkLeeQuestionKindLookTransaction, chalkLeeQuestionKindName, chalkLeeQuestionKindStyleOf, chalkLeeRemoveCategoryTransaction, chalkLeeRenameQuestionKindTransaction, type ChalkLeeClassPart
} from "./questionCategories";
import { chalkLeeSolutionStyleName, ChalkLeeSolutionStyles } from "./ChalkLeeSolutionStyles";
import { chalkLeeClassSolutionPreset } from "../../../shared/document/solutionPresets";

const BORDER_STYLES: ReadonlyArray<{ value: "solid" | "dashed" | "dotted"; label: string }> = [
  { value: "solid", label: "实线" }, { value: "dashed", label: "虚线" }, { value: "dotted", label: "点线" }
];

const BORDER_SIDES: ReadonlyArray<{ value: string; label: string }> = [
  { value: CHALKLEE_BORDER_SIDES.join(), label: "四周" }, { value: "bottom", label: "下方" }, { value: "top", label: "上方" }, { value: "top,bottom", label: "上下" }, { value: "left", label: "左侧" }
];

/** 题类编号的数字怎么写：例1、例1.、例1、、例(1)、例①、例一，变式跟着前一类题数成 变式1-1。 */
const NUMBER_STYLES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "plain", label: "1" }, { value: "dot", label: "1." }, { value: "comma", label: "1、" }, { value: "paren", label: "(1)" }, { value: "circle", label: "①" },
  { value: "chinese", label: "一" }, { value: "sub", label: "1-1" }
];

/** 添加一种时常用的名称，一点即加；变式跟着前一道题数，写成 变式1-1。 */
const CLASS_SUGGESTIONS: readonly string[] = ["变式", "作业", "辨析", "拓展"];

/** A class's row (class.2), which opens the class's own page. */
const classOfRow = (key: string) => { const found = chalkLeeClassOfKind(key); return found && !found.part ? found.category : null; };

const trim = (value: number) => String(Number(value.toFixed(2)));

/** The document's style sheet, which names its 题类. */
const stylesIn = (editor: Editor) => (editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles;

/**
 * Rows of paragraph types under a look's own choices — 标题 1, 题干, 例题 — each opening every choice that type has
 * on a page of its own over the look's page. A style is written into the document's style sheet, so every paragraph of
 * that type changes at once, as on a paper: one undoable step each.
 */
export function ChalkLeeStyleRows({ editor, body, css, title, items, lead, trail, foldNone = false, onPick, addCategory = false, look, openRequest, numbers, onLookPreview, onNotice }: {
  editor: Editor;
  /** The body text as shown, which a style choosing no face of its own follows. */
  body: ChalkLeeTextAppearance;
  /** The template's own CSS, whose page-wide faces a style without faces of its own shows. */
  css?: string;
  title: string;
  /** `none`: a kind always listed, which the document has none of yet. */
  items: ReadonlyArray<{ key: string; name: string; none?: boolean }>;
  /** Rows for the group's whole look, ahead of its kinds in the same card. */
  lead?: ReactNode;
  /** Rows after its kinds in the same card: the framed types after 副标题 and the like. */
  trail?: ReactNode;
  /** Collapse absent (`none`) items behind a quiet one-click toggle so active kinds stay scannable. */
  foldNone?: boolean;
  /** 排版: a kind's row picks the kind as a click on the paper does, so the paper shows every place of it; without it the row opens a page of its own. */
  onPick?(key: string, name: string): void;
  /** 题目: a row at the end adds a kind. */
  addCategory?: boolean;
  /** A document's template, in its colours, whose looks a kind of question may take. */
  look?: ChalkLeeLayout;
  /**
   * A kind to open from outside, as a click on its place on a template's sample paper does, a new object each time;
   * one of another group's, or none, closes this group's page, so one page shows at a time.
   */
  openRequest?: { key: string | null } | null;
  /** 题目: the paper's number choices, on 普通题's page. */
  numbers?: ReactNode;
  /** 标题: a level's look pointed at, shown on the paper. */
  onLookPreview?(preview: ChalkLeeHeadingPreview | null): void;
  onNotice?(text: string): void;
}) {
  useChalkLeeStyleRevision(editor);
  const { template } = useChalkLeeInspector();
  const [open, setOpen] = useState<string | null>(null);
  const [showUnused, setShowUnused] = useState(false);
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
  // A template's page shows on the sample paper what it is about.
  useEffect(() => {
    const category = open ? chalkLeeClassOfKind(open)?.category : undefined;
    const selector = !template || !open ? null : chalkLeeTypesetSelector(category !== undefined && openPart ? chalkLeeClassKind(category, openPart) : open, editor.state.doc);
    if (!selector) return;
    const frame = requestAnimationFrame(() => {
      const place = editor.isDestroyed ? null : editor.view.dom.querySelector(selector), { top = 0, bottom = 0 } = place?.getBoundingClientRect() ?? {};
      if (place && (top < 120 || bottom > window.innerHeight - 80)) place.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, template, open, openPart]);
  const shown = items.find(item => item.key === open) ?? null;
  const category = shown ? classOfRow(shown.key) : null;
  // 排版: a kind is picked as a click on one of its places picks it, every one of them shown on the paper.
  const openItem = (item: { key: string; name: string }) => {
    if (onPick) { onPick(item.key, item.name); return; }
    moved.current = "in"; setOpenPart(""); setOpen(item.key);
  };
  const renderItem = (item: { key: string; name: string; none?: boolean }) => look && !template && onPick && classOfRow(item.key) !== null
    // A document's kind of question, with the template's style it is in.
    ? <ChalkLeeQuestionKindRow key={item.key} editor={editor} category={classOfRow(item.key)!} name={item.name} none={item.none} template={look} onOpen={() => openItem(item)} />
    : <button key={item.key} ref={element => { rows.current[item.key] = element; }} type="button"
    className="chalklee-property-row chalklee-property-link"
    onClick={() => openItem(item)}>
    <span>{item.name}</span>
    {/* A kind of question says how it numbers, 例1, and in a template the names it is for; one whose look was changed says so. */}
    {item.none ? <small>暂无</small> : classOfRow(item.key) !== null ? <small>{template ? chalkLeeClassFitsText(editor, classOfRow(item.key)!) : chalkLeeCategoryFirstNumber(editor.state.doc, classOfRow(item.key)!)}</small>
      : <>{chalkLeeStyleIsOwn(editor.state, item.key) ? <small>已改</small> : null}<KindSample editor={editor} styleKey={item.key} /></>}
    <ChevronRight size={14} aria-hidden="true" />
  </button>;
  const presentItems = foldNone ? items.filter(item => !item.none) : items;
  const absentItems = foldNone ? items.filter(item => item.none) : [];
  return <section className="chalklee-inspector-section" aria-label={title}>
    <header><strong>{title}</strong>{addCategory && look && look.name !== CHALKLEE_NO_LAYOUT && onPick && !template ? <span>{chalkLeeTemplateCalled(look.name)}的样式</span> : null}</header>
    <div className="chalklee-property-card">
      {lead}
      {presentItems.map(renderItem)}
      {trail}
      {absentItems.length ? <>
        {showUnused ? absentItems.map(renderItem) : null}
        <button type="button" className="chalklee-property-row chalklee-property-link chalklee-fold-none-toggle" aria-expanded={showUnused}
          onClick={() => setShowUnused(value => !value)}>
          <span>{showUnused ? "收起未用到的项" : `未用到的 ${absentItems.length} 项`}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </> : null}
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
      {category !== null ? <ChalkLeeCategoryDetail editor={editor} body={body} css={css} category={category} look={look} part={openPart} onOpenPart={setOpenPart}
        numbers={category === CHALKLEE_ORDINARY_CATEGORY ? numbers : undefined} onRemoved={() => setOpen(null)} />
        : <ChalkLeeStyleDetail key={shown.key} editor={editor} body={body} css={css} styleKey={shown.key} onLookPreview={onLookPreview} onNotice={onNotice} />}
    </InspectorSubpage> : null}
  </section>;
}

/** What a template's class of question is for, in a row: 例, or 其他题目 for 一类. */
function chalkLeeClassFitsText(editor: Editor, category: ChalkLeeQuestionCategory) {
  if (!isChalkLeeNumberedCategory(category)) return "其他题目";
  return chalkLeeClassWords(stylesIn(editor), category).words.join("、");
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
 * the rest of 正文 (faces, size, line spacing, space after) staying where 正文 keeps it. Those two of them that are about
 * the paragraph come as rows to stand where every kind's page has them.
 */
export function ChalkLeeBodyParagraph({ editor, css, sizePt, lineHeight, spaceAfter }: { editor: Editor; css?: string; sizePt: number; lineHeight: ReactNode; spaceAfter: ReactNode }) {
  useChalkLeeStyleRevision(editor);
  const look = chalkLeeStyleLookIn(editor.state, "body");
  const shown = useChalkLeeShownLook(editor, chalkLeeStyleSelector("body"));
  const patch = (next: ChalkLeeStylePatch) => { if (!chalkLeeStylePatchProblem(next)) chalkLeeApplyStyle(editor, chalkLeeStyleTransaction(editor.state, "body", next)); };
  return <>
    <section className="chalklee-inspector-section" aria-label="段落">
      <header><strong>段落</strong></header>
      <div className="chalklee-property-card">
        <ChalkLeeAlignRow name="正文" look={look} onPatch={patch} />
        {lineHeight}
        <NumberRow label="段前" name="正文" field="spaceBeforePt" value={look.spaceBeforePt} onPatch={patch} />
        {spaceAfter}
        <ChalkLeeIndentRows name="正文" look={look} sizePt={sizePt} onPatch={patch} />
      </div>
    </section>
    <FrameSection name="正文" styleKey="body" look={look} shown={shown} css={css} onPatch={patch} />
  </>;
}

const CLASS_ASK_PLACEHOLDERS = ["描述这一种题的样子，如蓝色标题条、题号加粗", "描述这一种题的样子", "描述样子"];
const CLASS_PARTS: ReadonlyArray<{ part: Exclude<ChalkLeeClassPart, "">; name: string }> = [
  { part: "stem", name: "题干" }, { part: "option", name: "选项" }, { part: "answer", name: "答案" }, { part: "analysis", name: "解析" }
];

/** The question picked on the paper, whose look may be set alone: 只这一道. */
export interface ChalkLeeOneQuestion {
  id: string;
  ownLook: ChalkLeeQuestionOwnLook | null;
  /** Whether the page changes this question alone. */
  alone: boolean;
  onAlone(alone: boolean): void;
}

/**
 * One kind of question (普通题, 例题), or in a template one of its classes (一类, 二类). Its page: the template's looks to
 * take whole, then its parts — the frame round it, its number, 题干、选项、答案、解析, each a page of its own as on the
 * paper — and its words. What it prints before its numbers is written on the paper. A template's says which names it is
 * for. With a question picked, the page may change that one alone.
 */
export function ChalkLeeCategoryDetail({ editor, body, css, category, look: templateLook, question, part = "", onOpenPart, onRemoved, numbers }: {
  editor: Editor;
  body: ChalkLeeTextAppearance;
  css?: string;
  category: ChalkLeeQuestionCategory;
  /** The template the document is in, in the document's colours: the looks under 样式. */
  look?: ChalkLeeLayout;
  question?: ChalkLeeOneQuestion | null;
  /** The part whose page this is; none for the kind's own page. */
  part?: ChalkLeeClassPart;
  /** Opens a part's page from the kind's, as a click on the part on the paper does. */
  onOpenPart(part: Exclude<ChalkLeeClassPart, "">): void;
  onRemoved(): void;
  /** 普通题: how the paper numbers its questions (1. (1) ①, 蓝色), the choices shown under 题号. */
  numbers?: ReactNode;
}) {
  useChalkLeeStyleRevision(editor);
  const { askAssistant, template } = useChalkLeeInspector();
  const numbered = isChalkLeeNumberedCategory(category);
  // 普通题's words and spacing are what every kind starts from, until it takes a look of its own.
  const ordinaryApart = isChalkLeeOrdinaryApart(stylesIn(editor)), apart = numbered || ordinaryApart;
  const keyOf = (of: ChalkLeeClassPart) => apart ? chalkLeeClassStyleKey(category, of) : chalkLeeQuestionStyleKeyOf(category, of);
  const name = template ? chalkLeeClassStyleName(stylesIn(editor), category) : chalkLeeCategoryNameIn(editor.state.doc, category);
  const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const frames = template ? layout : templateLook;
  const classFrames = useMemo(() => frames ? chalkLeeClassFrames(frames) : undefined, [frames]);
  // Inline part tabs stay on the same 2nd-level page: clicking a stem/option/answer/analysis on the paper opens 文字
  // straight on that sub-part instead of pushing a 3rd/4th full-screen drawer.
  const opened = useState<string | null>(() => part ? "words" : null);
  const [activeTab, setActiveTab] = opened;
  const [wordPart, setWordPart] = useState<ChalkLeeClassPart>(part);
  const oneAlone = Boolean(question?.alone);
  useEffect(() => {
    if (part) { setActiveTab("words"); setWordPart(part); }
  }, [part, setActiveTab]);
  useEffect(() => { if (oneAlone) { setActiveTab(null); setWordPart(""); } }, [oneAlone, setActiveTab]);
  const openWordPart = (next: Exclude<ChalkLeeClassPart, "">) => {
    setActiveTab("words");
    setWordPart(next);
  };
  const scope = question ? <ChalkLeeKindScope name={name} one="只这一道" alone={question.alone} changed={Boolean(question.ownLook)} onAlone={question.onAlone}
    onRestore={() => chalkLeeApplyStyle(editor, chalkLeeRestoreQuestionLookTransaction(editor.state, question.id))}
    onForAll={() => { chalkLeeApplyStyle(editor, chalkLeeQuestionLookForKindTransaction(editor.state, question.id)); question.onAlone(false); }} /> : null;
  if (question?.alone) return <>{scope}<OneQuestionLook editor={editor} body={body} css={css} category={category} name={name} look={template ? undefined : templateLook} question={question} /></>;
  const numbering = chalkLeeCategoryNumberIn(editor.state, category);
  const number = (patch: ChalkLeeCategoryNumberPatch) => chalkLeeApplyStyle(editor, chalkLeeCategoryNumberTransaction(editor.state, category, patch));
  const paperSpace = chalkLeeCategorySpacePt(stylesIn(editor), CHALKLEE_ORDINARY_CATEGORY) ?? CHALKLEE_QUESTION_SPACE_PT;
  const spacing: ClassSpacing = {
    value: apart ? chalkLeeClassSpacePt(stylesIn(editor), category) : chalkLeeCategorySpacePt(stylesIn(editor), category), shown: apart ? paperSpace : CHALKLEE_QUESTION_SPACE_PT,
    onValue: value => number({ spaceBeforePt: value })
  };
  const count = chalkLeeCategoryCounts(editor.state.doc).get(category) ?? 0;
  const whole = chalkLeeClassStyleKey(category), wholeLook = chalkLeeStyleLookIn(editor.state, whole);
  const setWhole = (next: ChalkLeeStylePatch) => chalkLeeApplyStyle(editor, numbered ? chalkLeeStyleTransaction(editor.state, whole, next) : chalkLeeOrdinaryWholeTransaction(editor.state, next));
  // The ground the document's own CSS puts behind them is this row's too, and goes when another, or none, is chosen.
  const ground = chalkLeeDesignQuestionGround(css, category);
  const setGround = (background: string | null) => {
    const patch = chalkLeeQuestionGround(wholeLook, background);
    const styled = numbered ? chalkLeeStyleTransaction(editor.state, whole, patch) : chalkLeeOrdinaryWholeTransaction(editor.state, patch);
    if (ground.rest === (css ?? "")) { chalkLeeApplyStyle(editor, styled); return; }
    const design = editor.state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
    chalkLeeApplyStyle(editor, (styled ?? editor.state.tr).setDocAttribute("runtimeDesign", ground.rest || design?.name ? { ...(design?.name ? { name: design.name } : {}), css: ground.rest } : null));
  };
  const ordinaryName = template ? chalkLeeClassStyleName(stylesIn(editor), CHALKLEE_ORDINARY_CATEGORY) : chalkLeeCategoryNameIn(editor.state.doc, CHALKLEE_ORDINARY_CATEGORY);
  // 二类 and 三类 are a template's by their place; a kind added after them goes by its name, as a document's all do.
  const renamed = numbered && (!template || category > 3);
  // Of a template's style, the frame and the rest are its parts; without one, the kind's settings are all there is.
  const style = templateLook && !template ? chalkLeeQuestionKindStyleOf(editor.state.doc, category, templateLook) : null;
  const changedParts = style ? chalkLeeQuestionKindChangedParts(editor.state.doc, category, templateLook!) : null;
  const changedIn = (...names: string[]) => names.some(item => changedParts?.has(item));
  // What is set for the words of the whole question, whether each starts a page being a row of its own.
  const wordsSet = Object.keys(layout?.styles?.paragraphs?.[whole]?.look ?? {}).filter(key => !["pageBreakBefore", "background", "paddingPt"].includes(key));
  const partRows = CLASS_PARTS.map(item => {
    const own = chalkLeeStyleIsOwn(editor.state, keyOf(item.part)), changed = changedParts ? changedParts.has(item.name) : own;
    // With no look of its own it looks as 普通题's where that has one, which is over the kind's words, or as those.
    const follows = numbered && !ordinaryApart && chalkLeeStyleIsOwn(editor.state, chalkLeeQuestionStyleKeyOf(CHALKLEE_ORDINARY_CATEGORY, item.part)) ? ordinaryName : "整道题";
    return { ...item, changed, value: changed ? "已改" : own && style ? chalkLeeClassStyleName(templateLook!.styles, style.from) : `同${follows}` };
  });
  const own = stylesIn(editor)?.categories?.[String(category)] ?? {};
  const numberWords = <QuestionNumberWords editor={editor} name={name} look={own.words ?? {}} category={category} body={body} css={css} onPatch={words => number({ words })} />;
  const settings: ChalkLeeStylePart[] = [
    { key: "frame", name: "外框", value: chalkLeeFrameTitleIn(layout, chalkLeeClassFrameName(layout, category), classFrames), changed: changedIn("外框"),
      page: { title: `${name}的外框`, content: () => <ChalkLeeFrameGallery editor={editor} current={chalkLeeClassFrameName(layout, category)} classFrames={classFrames}
        onPick={choice => chalkLeeApplyStyle(editor, chalkLeeClassFrameTransaction(editor.state, category, choice))} /> } },
    ...numbering || numbers ? [{ key: "number", name: "题号", changed: changedIn("题号"),
      value: chalkLeeNumberLookName(numbering ? numbering.badge : chalkLeeOrdinaryNumbering(stylesIn(editor))?.badge) ?? chalkLeeCategoryFirstNumber(editor.state.doc, category),
      page: { title: `${name}的题号`, content: () => numbering ? <>
        <ChalkLeeCategoryNumberLooks editor={editor} category={category} look={numbering} css={css} ordinary={layout?.questionNumbering} designed={chalkLeeDesignedLooksIn(editor.state, `number.${category}`)}
          onPick={badge => chalkLeeApplyStyle(editor, chalkLeeNumberLookTransaction(editor.state, category, badge))} onDesigned={own => chalkLeeApplyStyle(editor, chalkLeeNumberLookTransaction(editor.state, category, own))}
          onColour={color => chalkLeeApplyStyle(editor, chalkLeeNumberColourTransaction(editor.state, category, color))} />
        <section className="chalklee-inspector-section" aria-label="编号">
          <header><strong>编号</strong><span>{chalkLeeCategoryNumberText(numbering, 1, 1)}、{chalkLeeCategoryNumberText(numbering, 2, 1)}</span></header>
          <div className="chalklee-property-card">
            <div className="chalklee-property-row">
              <span>写法</span>
              <AppSelect className="chalklee-property-select" label={`${name}编号写法`} menuWidth="fit" menuAlign="end" value={numbering.numberStyle}
                options={NUMBER_STYLES} onChange={value => number({ numberStyle: value as typeof numbering.numberStyle })} />
            </div>
            <NumberPieceRows look={numbering} onPatch={number} />
          </div>
        </section>
        {numberWords}
      </> : <>{numbers}{numberWords}</> } }] : [],
    { key: "words", name: "文字", changed: changedParts ? changedIn("文字", ...CLASS_PARTS.map(item => item.name)) : wordsSet.length > 0 || partRows.some(item => item.changed),
      page: { title: wordPart ? `${name}的${CLASS_PARTS.find(item => item.part === wordPart)?.name ?? ""}` : `${name}的文字`,
        content: () => <QuestionWords editor={editor} body={body} css={css} name={name} styleKey={whole}
          activePart={wordPart} onSelectPart={setWordPart} keyOf={keyOf} parts={partRows} onPatch={setWhole}
          onReset={wordsSet.length && !style ? () => setWhole(Object.fromEntries(wordsSet.map(key => [key, null]))) : undefined} /> } },
    // 答案 and 解析 are marked by a label (标签, 红字), chosen with the kind's look, not on their own pages: 普通题's
    // are the document's until it has a look of its own, the rest may have their own. Their words are set from here too.
    { key: "solutions", name: "答案解析", value: chalkLeeSolutionStyleName(editor.state, apart ? category : undefined), changed: changedIn("答案解析"),
      page: { title: `${name}的答案解析`, content: () => <>
        <ChalkLeeSolutionStyles editor={editor} category={apart ? category : undefined} row />
        <section className="chalklee-inspector-section" aria-label="底色和间距">
          <div className="chalklee-property-card">
            <ColorRow label="底色" value={own.solutionFill ?? null} auto="自动" onChange={solutionFill => number({ solutionFill })} />
            <div className="chalklee-property-row">
              <span>与题目间距</span>
              <ChalkLeePointsSelect label="与题目间距" value={own.solutionSpacePt ?? null} unset="默认" sizes={[0, 2, 4, 6, 8, 12, 18]} min={0} max={CHALKLEE_SOLUTION_SPACE_MAX_PT} onChange={solutionSpacePt => number({ solutionSpacePt })} />
            </div>
          </div>
        </section>
        <PartLinks title="文字和段落" parts={partRows.filter(item => item.part === "answer" || item.part === "analysis")} onOpenPart={openWordPart} />
      </> } }
  ];
  return <>
    {scope}
    {/* The whole kind described to ChalkLee AI: its numbers, its frame and its looks, as the rows below set them. */}
    {askAssistant ? <div className="chalklee-style-detail-ask">
      <ChalkLeeStyleAsk scope={`全部${name}`} onAsk={wish => askAssistant(`给${name}设计样式：${wish}`)} placeholders={CLASS_ASK_PLACEHOLDERS} />
    </div> : null}
    {template ? <ChalkLeeKindFits words={numbered ? chalkLeeClassWords(stylesIn(editor), category).words : null} {...(category > 3 ? { name } : {})}
      onChange={words => chalkLeeApplyStyle(editor, chalkLeeClassWordsTransaction(editor.state, category, words))} /> : null}
    <ChalkLeeStyleParts label={style ? "分项调整" : null} parts={settings} opened={opened}
      overview={templateLook && !template && templateLook.name !== CHALKLEE_NO_LAYOUT
        ? <ChalkLeeQuestionKindStyles editor={editor} category={category} name={name} template={templateLook} /> : null}
      restore={style?.changed ? { name: chalkLeeClassStyleName(templateLook!.styles, style.from),
      onRestore: () => chalkLeeApplyStyle(editor, chalkLeeQuestionKindLookTransaction(editor.state, category, templateLook!, style.from)) } : null}>
      {/* 普通题's 题间距 is the paper's, which the rest follow until given their own. */}
      <ColorRow label="底色" value={wholeLook.background ?? ground.color} auto="无" onChange={setGround} />
      {wholeLook.background && !wholeLook.border ? <div className="chalklee-property-row">
        <span>底色范围</span>
        <AppSelect className="chalklee-property-select" label={`${name}底色范围`} menuWidth="fit" menuAlign="end" value={own.groundScope ?? "whole"}
          options={[{ value: "whole", label: "整道题" }, { value: "asked", label: "只题干和选项" }]} onChange={value => number({ groundScope: value === "asked" ? "asked" : null })} />
      </div> : null}
      {spacingRow(spacing, `class.${category}`)}
      {template ? null : <ChalkLeeOptionLayoutRow editor={editor} scope={{ category }} />}
      <ToggleRow label="每道另起一页" checked={wholeLook.pageBreakBefore === true} onChange={on => setWhole({ pageBreakBefore: on ? true : null })} />
    </ChalkLeeStyleParts>
    {/* The kind itself, apart from its look. 例题 and 练习 are always there, as 普通题 is; one added after them can go again. */}
    {activeTab === null && (renamed || numbered && category > 3) ? <section className="chalklee-inspector-section" aria-label="种类">
      <div className="chalklee-property-card">
        {renamed ? <TypeNameRow value={chalkLeeCategoryNameIn(editor.state.doc, category)} placeholder="名称"
          onChange={next => chalkLeeApplyStyle(editor, chalkLeeRenameQuestionKindTransaction(editor.state, category, next))} /> : null}
        {numbered && category > 3 ? <button type="button" className="chalklee-property-row chalklee-property-link chalklee-category-remove"
          title={count && !template ? `这 ${count} 道题改为普通题，与全卷一起编号` : undefined}
          onClick={() => { chalkLeeApplyStyle(editor, chalkLeeRemoveCategoryTransaction(editor.state, category, template ? transaction => chalkLeeWithoutSampleKindQuestions(transaction, category) : undefined)); onRemoved(); }}>
          <span>删除{name}</span>
        </button> : null}
      </div>
    </section> : null}
  </>;
}

/** 文字 of a kind's numbers: their face, size and weight apart from the stem's; their colours are chosen with their look. */
function QuestionNumberWords({ editor, name, category, look, body, css, onPatch }: {
  editor: Editor; name: string; category: ChalkLeeQuestionCategory; look: ChalkLeeQuestionNumberWords; body: ChalkLeeTextAppearance; css?: string; onPatch(words: ChalkLeeQuestionNumberWords | null): void;
}) {
  // The paper prints it in front of the question's first words, not on the number's own element, which only counts.
  const questions = isChalkLeeNumberedCategory(category) ? `[data-chalklee-category="${category}"]` : CHALKLEE_ORDINARY_QUESTION;
  const shown = useChalkLeeShownLook(editor, `${questions} :is([data-chalklee-region="stem"] > p:first-child, [data-chalklee-region="material"] > p:first-of-type)`, "::before");
  const patch = (next: { [K in keyof ChalkLeeQuestionNumberWords]?: ChalkLeeQuestionNumberWords[K] | null }) => {
    const words = Object.fromEntries(Object.entries({ ...look, ...next }).filter(([, value]) => value !== null && value !== undefined)) as ChalkLeeQuestionNumberWords;
    onPatch(Object.keys(words).length ? words : null);
  };
  return <section className="chalklee-inspector-section" aria-label="题号文字">
    <header>
      <strong>题号文字</strong>
      {Object.keys(look).length ? <button type="button" className="chalklee-property-action" title={`${name}的题号恢复原来的字体和字号`} onClick={() => onPatch(null)}>恢复默认</button> : null}
    </header>
    <div className="chalklee-property-card">
      <ChalkLeeFaceRows name={`${name}题号`} look={look} shown={shown} body={body} css={css} onPatch={patch} />
      <div className="chalklee-property-row">
        <span>字号</span>
        <ChalkLeeFontSizeSelect label={`${name}题号字号`} value={look.fontSizePt ?? null} unset={shown ? chalkLeeBodyFontSizeLabel(shown.sizePt) : "默认"} onChange={fontSizePt => patch({ fontSizePt })} />
      </div>
      <ToggleRow label="加粗" checked={look.fontWeight ? look.fontWeight === "bold" : shown?.bold ?? true} onChange={on => patch({ fontWeight: on ? "bold" : "normal" })} />
      <ToggleRow label="斜体" checked={look.italic ?? Boolean(shown?.italic)} onChange={on => patch({ italic: on })} />
    </div>
  </section>;
}

/** A number's 【】 and the colour of its words, where its look leaves them to choose. */
function NumberPieceRows({ look, onPatch }: { look: ChalkLeeCategoryNumberLook; onPatch(patch: { brackets?: boolean | null; labelColor?: string | null }): void }) {
  return <>
    {/* A number drawn as one piece (色块, 双色) is set apart by it and prints no 【】. */}
    {look.badge ? null : <ToggleRow label="用【】括起" checked={look.brackets} onChange={on => onPatch({ brackets: on ? true : null })} />}
    {/* The number's own colour is the 题号 row's; 斜标's words are on the template's main colour unless given one. */}
    {look.label ? <ColorRow label="前缀颜色" value={look.labelColor ?? null} auto={look.badge === "slash" ? "主色" : "随数字"} onChange={color => onPatch({ labelColor: color })} /> : null}
  </>;
}

/** Edit the whole question or one of its parts without leaving the 文字 tab. */
function QuestionWords({ editor, body, css, name, styleKey, activePart, onSelectPart, keyOf, parts, onPatch: write, onReset }: {
  editor: Editor; body: ChalkLeeTextAppearance; css?: string; name: string;
  styleKey: string;
  activePart: ChalkLeeClassPart;
  onSelectPart(part: ChalkLeeClassPart): void;
  keyOf(part: Exclude<ChalkLeeClassPart, "">): string;
  parts: ReadonlyArray<{ part: Exclude<ChalkLeeClassPart, "">; name: string; value: string; changed: boolean }>;
  onPatch(patch: ChalkLeeStylePatch): void;
  /** Takes the whole's words off, where there are any and the kind is in no template's style to go back to. */
  onReset?(): void;
}) {
  const shown = useChalkLeeShownLook(editor, chalkLeeStyleSelector(styleKey));
  const look = chalkLeeStyleLookIn(editor.state, styleKey);
  const onPatch = (next: ChalkLeeStylePatch) => { if (!chalkLeeStylePatchProblem(next)) write(next); };
  const selected = parts.find(item => item.part === activePart);
  return <>
    <div className="chalklee-property-card">
      <div className="chalklee-property-row">
        <span>文字范围</span>
        <AppSelect className="chalklee-property-select" label="文字范围" value={activePart || "all"} menuWidth="fit" menuAlign="end"
          options={[{ value: "all", label: "整道题" }, ...parts.map(item => ({ value: item.part, label: item.name, meta: item.value }))]}
          onChange={value => onSelectPart(parts.find(item => item.part === value)?.part ?? "")} />
      </div>
    </div>
    {selected ? (
      <ChalkLeeStyleDetail key={keyOf(selected.part)} editor={editor} body={body} css={css} styleKey={keyOf(selected.part)}
        wordsTitle={selected.name + "文字"} ask={false} />
    ) : <section className="chalklee-inspector-section" aria-label="整道题">
      <header>
        <strong>文字与行距</strong>
        {onReset ? <button type="button" className="chalklee-property-action" title={`去掉${name}的这些设置`} onClick={onReset}>恢复默认</button> : null}
      </header>
      <div className="chalklee-property-card">
        <ChalkLeeWordRows name={name} look={look} shown={shown} body={body} css={css} onPatch={onPatch} />
        <ChalkLeeLineHeightRow name={name} look={look} shown={shown} body={body} onPatch={onPatch} />
      </div>
    </section>}
  </>;
}

/** Parts of a kind of question, each a row saying whether it is set apart from the whole and opening its own page. */
function PartLinks({ title, parts, onOpenPart }: {
  title: string;
  parts: ReadonlyArray<{ part: Exclude<ChalkLeeClassPart, "">; name: string; value: string }>;
  onOpenPart(part: Exclude<ChalkLeeClassPart, "">): void;
}) {
  return <section className="chalklee-inspector-section" aria-label={title}>
    <header><strong>{title}</strong></header>
    <div className="chalklee-property-card">
      {parts.map(item => <button key={item.part} type="button" className="chalklee-property-row chalklee-property-link" onClick={() => onOpenPart(item.part)}>
        <span>{item.name}</span><small>{item.value}</small><ChevronRight size={14} aria-hidden="true" />
      </button>)}
    </div>
  </section>;
}

/**
 * 只这一道: the look, frame, number, words and space of one question alone, in the order its kind's page has them; what it
 * does not set follows its kind.
 */
function OneQuestionLook({ editor, body, css, category, name, look: templateLook, question }: {
  editor: Editor; body: ChalkLeeTextAppearance; css?: string; category: ChalkLeeQuestionCategory; name: string; look?: ChalkLeeLayout; question: ChalkLeeOneQuestion;
}) {
  const { askAssistant } = useChalkLeeInspector();
  const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const own = question.ownLook;
  const numbered = isChalkLeeNumberedCategory(category);
  const look = chalkLeeDrawnNumbering(chalkLeeStyleTableForOwnLook(layout?.styles, category, own), category);
  const patch = (next: ChalkLeeQuestionOwnLookPatch) => chalkLeeApplyStyle(editor, chalkLeeQuestionOwnLookTransaction(editor.state, question.id, next));
  const kindSpace = chalkLeeQuestionSpacePt(stylesIn(editor), category) ?? CHALKLEE_QUESTION_SPACE_PT;
  // As the paper draws its stem: the kind's words, then what its stems are set to, then this question's own.
  const words: ChalkLeeBlockText = { ...chalkLeeParagraphLooks(layout?.styles, [chalkLeeClassStyleKey(category), "q.stem", chalkLeeClassStyleKey(category, "stem")]), ...own?.text };
  const shown = useChalkLeeShownLook(editor, `.chalklee-question-object[data-node-id="${question.id.replace(/["\\]/g, "\\$&")}"] :is([data-chalklee-region="stem"], [data-chalklee-region="material"]) p`);
  const write = (next: ChalkLeeWordsPatch) => { if (!chalkLeeStylePatchProblem(next)) patch({ text: chalkLeeBlockTextWith(own?.text, next) ?? null }); };
  const classFrames = useMemo(() => templateLook ? chalkLeeClassFrames(templateLook) : undefined, [templateLook]);
  const settings: ChalkLeeStylePart[] = [
    { key: "frame", name: "外框", value: chalkLeeFrameTitleIn(layout, chalkLeeQuestionFrameName(layout, category, own), classFrames),
      page: { title: "这道题的外框", content: () => <ChalkLeeFrameGallery editor={editor} current={chalkLeeQuestionFrameName(layout, category, own)} classFrames={classFrames}
        onPick={choice => chalkLeeApplyStyle(editor, chalkLeeQuestionOwnLookTransaction(editor.state, question.id, {}, choice))} /> } },
    { key: "number", name: "题号", value: chalkLeeNumberLookName(look?.badge) ?? chalkLeeCategoryFirstNumber(editor.state.doc, category),
      page: { title: "这道题的题号", content: () => <>
        {/* 普通题's numbers are the paper's: in words again, one has no look of its own unless its kind has. */}
        <ChalkLeeCategoryNumberLooks editor={editor} category={category} look={look} css={css} ordinary={layout?.questionNumbering}
          onSingle={style => patch({ numberLook: style.numbering?.numberLook ?? (numbered || chalkLeeOrdinaryNumbering(layout?.styles)?.badge ? "none" : null),
            color: style.numbering?.color ?? null, labelColor: style.numbering?.labelColor ?? null, brackets: numbered ? Boolean(style.category?.brackets) : null })}
          onPick={badge => patch({ numberLook: badge ?? (numbered || chalkLeeOrdinaryNumbering(layout?.styles)?.badge ? "none" : null) })} onColour={color => patch({ color })} />
        {numbered && look ? <section className="chalklee-inspector-section" aria-label="编号">
          <header><strong>编号</strong></header>
          <div className="chalklee-property-card">
            <NumberPieceRows look={look} onPatch={next => patch("brackets" in next ? { brackets: Boolean(next.brackets) } : { labelColor: next.labelColor })} />
          </div>
        </section> : null}
      </> } },
    { key: "words", name: "文字", changed: Boolean(own?.text), page: { title: "这道题的文字", content: () => <section className="chalklee-inspector-section" aria-label="整道题">
      <header>
        <strong>整道题</strong>
        {own?.text ? <button type="button" className="chalklee-property-action" title={`这道题的文字和行距恢复成${name}的样子`} onClick={() => patch({ text: null })}>恢复默认</button> : null}
      </header>
      <div className="chalklee-property-card">
        <ChalkLeeWordRows name="这道题" look={words} shown={shown} body={body} css={css} onPatch={write} />
        <ChalkLeeLineHeightRow name="这道题" look={words} shown={shown} body={body} onPatch={write} />
      </div>
    </section> } }
  ];
  return <>
    {askAssistant ? <div className="chalklee-style-detail-ask">
      <ChalkLeeStyleAsk scope="只这一道" onAsk={wish => askAssistant(`只给这道题设计样式：${wish}`)} />
    </div> : null}
    <ChalkLeeStyleParts label={templateLook ? "分项调整" : null} parts={settings} ask={false}
      overview={templateLook && templateLook.name !== CHALKLEE_NO_LAYOUT
        ? <ChalkLeeQuestionKindStyles editor={editor} category={category} name={name} template={templateLook} question={question} /> : null}>
      {/* Space for one question alone is dragged under it on the paper (留白); one set here before can still be changed. */}
      {own?.spaceBeforePt != null ? spacingRow({ value: own.spaceBeforePt, shown: kindSpace, onValue: value => patch({ spaceBeforePt: value }) }, `class.${category}`) : null}
      <ChalkLeeOptionLayoutRow editor={editor} scope={{ id: question.id }} />
    </ChalkLeeStyleParts>
  </>;
}

const GROUND_ROOM = { top: 4, right: 6, bottom: 4, left: 6 };
/** The ground behind the whole of each question, which comes with room round the words and takes it away again. */
export const chalkLeeQuestionGround = (look: ChalkLeeParagraphLook, background: string | null): ChalkLeeStylePatch => ({
  background, ...(background && !look.paddingPt ? { paddingPt: GROUND_ROOM } : !background && JSON.stringify(look.paddingPt) === JSON.stringify(GROUND_ROOM) ? { paddingPt: null } : {})
});

const FRAME_ROOM = { top: 4, right: 4, bottom: 4, left: 4 };

/** 边框与底色 of one kind of paragraph, 正文 among them: each paragraph of it is drawn on its own fill, in its own frame. */
function FrameSection({ name, styleKey, look, shown, css, onPatch }: {
  name: string; styleKey: string; look: ChalkLeeParagraphLook; shown: ReturnType<typeof useChalkLeeShownLook>; css?: string; onPatch(patch: ChalkLeeStylePatch): void;
}) {
  const border = look.border && look.border.style !== "none" ? look.border : null;
  const sides = chalkLeeBorderSides(look).join();
  const padding = look.paddingPt;
  // A frame comes with room between its line and the words, and takes it away again; a heading's is its template's.
  const roomy = !/^h[1-6]$/.test(styleKey);
  const paddingValue = padding ? (padding.top === padding.bottom && padding.left === padding.right && padding.top === padding.left ? padding.top : null) : 0;
  return <section className="chalklee-inspector-section" aria-label="边框与底色">
    <header><strong>边框与底色</strong></header>
    <div className="chalklee-property-card">
      <ColorRow label="底色" value={look.background ?? null} shown={shown?.background} auto="无" reset={css?.trim() ? "随模板" : "无"} onChange={background => onPatch({ background })} />
      <ToggleRow label="边框" checked={Boolean(border)} onChange={on => onPatch(on
        ? { border: { style: "solid", widthPt: .75, color: "#c9ccd2" }, ...(roomy && !padding ? { paddingPt: FRAME_ROOM } : {}) }
        : { border: null, borderSides: null, ...(roomy && paddingValue === FRAME_ROOM.top ? { paddingPt: null } : {}) })} />
      {border ? <>
        <div className="chalklee-property-row">
          <span>位置</span>
          <AppSelect className="chalklee-property-select" label={`${name}边框位置`} menuWidth="fit" menuAlign="end" value={sides} valueLabel={BORDER_SIDES.some(item => item.value === sides) ? undefined : "自定义"}
            options={BORDER_SIDES} onChange={value => onPatch({ borderSides: value === BORDER_SIDES[0].value ? null : value.split(",") as ChalkLeeBorderSide[] })} />
        </div>
        <div className="chalklee-property-row">
          <span>线型</span>
          <AppSelect className="chalklee-property-select" label={`${name}边框线型`} menuWidth="fit" menuAlign="end" value={border.style}
            options={BORDER_STYLES} onChange={value => onPatch({ border: { ...border, style: value as typeof border.style } })} />
        </div>
        <NumberRow label="粗细" name={name} field="borderWidth" value={border.widthPt} onPatch={onPatch}
          onChange={value => onPatch({ border: { ...border, widthPt: value } })} />
        <ColorRow label="线色" value={border.color} onChange={color => { if (color) onPatch({ border: { ...border, color } }); }} />
      </> : null}
      {(look.background || border) && !styleKey.startsWith("q.") ? <div className="chalklee-property-row">
        <span>宽度</span>
        <AppSelect className="chalklee-property-select" label={`${name}底色宽度`} menuWidth="fit" menuAlign="end" value={look.fitWords ? "words" : "column"}
          options={[{ value: "column", label: "整行" }, { value: "words", label: "随文字" }]} onChange={value => onPatch({ fitWords: value === "words" ? true : null })} />
      </div> : null}
      <NumberRow label="内边距" name={name} field="padding" value={paddingValue} onPatch={onPatch}
        onChange={value => onPatch({ paddingPt: { top: value, right: value, bottom: value, left: value } })} />
      <NumberRow label="圆角" name={name} field="borderRadiusPt" value={look.borderRadiusPt} onPatch={onPatch} />
    </div>
  </section>;
}

/** The four groups of choices one paragraph type has: 文字、段落、边框与底色、分页. */
export function ChalkLeeStyleDetail({ editor, body, css, styleKey, ask = true, one, onLookPreview, onNotice, wordsTitle }: {
  editor: Editor;
  wordsTitle?: string;
  /** The heading picked on the paper, which can be changed by itself. */
  one?: { at: number; changed: boolean; alone: boolean; onAlone(alone: boolean): void } | null;
  body: ChalkLeeTextAppearance;
  css?: string;
  styleKey: string;
  /** Whether the page opens with the line to ChalkLee AI; a class's page asks for the whole class above. */
  ask?: boolean;
  /** A heading level's look pointed at, shown on the paper as the document's CSS; null when the pointer leaves. */
  onLookPreview?(preview: ChalkLeeHeadingPreview | null): void;
  onNotice?(text: string): void;
}) {
  const { askAssistant } = useChalkLeeInspector();
  useChalkLeeStyleRevision(editor);
  const onApply = (transaction: Transaction | null) => chalkLeeApplyStyle(editor, transaction);
  const onPatch = (next: ChalkLeeStylePatch) => { if (!chalkLeeStylePatchProblem(next)) onApply(chalkLeeLevelStyleTransaction(editor.state, styleKey, next)); };
  const look = chalkLeeStyleLookIn(editor.state, styleKey);
  const own = chalkLeeStyleIsOwn(editor.state, styleKey);
  const name = chalkLeeStyleKeyLabel(styleKey, stylesIn(editor));
  // What the paper draws now: a heading is bold though its style says nothing of it, and a switch says so.
  const shown = useChalkLeeShownLook(editor, chalkLeeStyleSelector(styleKey));
  const scope = one ? <ChalkLeeKindScope name={name} one="只这一处" alone={one.alone} changed={one.changed} onAlone={one.onAlone}
    onRestore={() => chalkLeeApplyStyle(editor, chalkLeeKindLookRestoreTransaction(editor.state, one.at))}
    onForAll={() => { chalkLeeApplyStyle(editor, chalkLeeKindLookTransaction(editor.state, one.at)?.transaction ?? null); one.onAlone(false); }} /> : null;
  if (one?.alone) return <>{scope}<OneHeading editor={editor} body={body} css={css} name={name} at={one.at} kind={look} styleKey={styleKey} /></>;
  const role = /^role\.(.+)$/.exec(styleKey)?.[1];
  const headingLevel = Number(/^h([1-6])$/.exec(styleKey)?.[1] ?? 0);
  const wordHeading = headingLevel ? "标题文字" : wordsTitle ?? "文字";
  const numberSource = headingLevel ? chalkLeeHeadingNumberSource(editor.state, headingLevel) : null;
  return <>
    {scope}
    {/* Every kind can be described to ChalkLee AI, which writes the same style these controls do. */}
    {ask && askAssistant ? <div className="chalklee-style-detail-ask">
      <ChalkLeeStyleAsk scope={name} onAsk={wish => askAssistant(`给${name}设计样式：${wish}`)} />
    </div> : null}
    {/* A heading level takes a look of its own, as the whole set of headings does. */}
    {headingLevel ? <ChalkLeeHeadingLevelStyles editor={editor} level={headingLevel} body={body} onPreview={onLookPreview} onNotice={onNotice} /> : null}
    {role ? <ChalkLeeParagraphLooks editor={editor} styleKey={styleKey} name={name} body={body} css={css} /> : null}
    <section className="chalklee-inspector-section" aria-label={wordHeading}>
      <header>
        <strong>{wordHeading}</strong>
        {own ? <button type="button" className="chalklee-property-action" title={`去掉${name}的这些设置`}
          onClick={() => onApply(chalkLeeStyleResetTransaction(editor.state, styleKey))}>恢复默认</button> : null}
      </header>
      <div className="chalklee-property-card">
        <ChalkLeeWordRows name={name} look={look} shown={shown} body={body} css={css} onPatch={onPatch} />
      </div>
    </section>
    {headingLevel && (look.number || numberSource) ? <HeadingNumberWords key={styleKey} editor={editor} name={name} styleKey={styleKey}
      automatic={numberSource === "automatic"} titleColor={shown?.color} look={look.number ?? {}} body={body} css={css} onPatch={onPatch} /> : null}
    <section className="chalklee-inspector-section" aria-label="段落">
      <header><strong>段落</strong></header>
      <div className="chalklee-property-card">
        <ChalkLeeAlignRow name={name} look={look} shown={shown?.align ?? null} onPatch={onPatch} />
        {headingLevel === 1 ? <TitleAcrossRow editor={editor} /> : null}
        <ChalkLeeLineHeightRow name={name} look={look} shown={shown} body={body} onPatch={onPatch} />
        <ChalkLeeParagraphRoomRows name={name} look={look} sizePt={look.fontSizePt ?? shown?.sizePt ?? body.fontSizePt} onPatch={onPatch} />
      </div>
    </section>
    <FrameSection name={name} styleKey={styleKey} look={look} shown={shown} css={css} onPatch={onPatch} />
    <section className="chalklee-inspector-section" aria-label="分页">
      <header><strong>分页</strong></header>
      <div className="chalklee-property-card">
        <ToggleRow label="段前分页" checked={look.pageBreakBefore === true} onChange={on => onPatch({ pageBreakBefore: on ? true : null })} />
        <ToggleRow label="与下段同页" checked={look.keepWithNext === true} onChange={on => onPatch({ keepWithNext: on ? true : null })} />
      </div>
    </section>
    {/* A special paragraph goes by a name the teacher may change, as a framed type does. */}
    {role ? <section className="chalklee-inspector-section" aria-label="名称">
      <div className="chalklee-property-card">
        <TypeNameRow value={name} placeholder={CHALKLEE_ROLE_NAMES[role] ?? role}
          onChange={next => onApply(chalkLeeStyleRenameTransaction(editor.state, styleKey, next))} />
      </div>
    </section> : null}
  </>;
}

/** 编号 of a heading level: how 第一讲 or 一、 is written, the heading's words staying as they are. */
function HeadingNumberWords({ editor, name, styleKey, automatic, titleColor, look, body, css, onPatch }: {
  automatic: boolean; titleColor?: string;
  editor: Editor; name: string; styleKey: string; look: ChalkLeeNumberWords; body: ChalkLeeTextAppearance; css?: string; onPatch(patch: ChalkLeeStylePatch): void;
}) {
  const selector = chalkLeeStyleSelector(styleKey);
  const shown = useChalkLeeShownLook(editor, automatic ? selector : `${selector} .chalklee-heading-number`, automatic ? "::before" : undefined);
  const changed = Object.keys(look).length > 0;
  const inherited = shown && titleColor && shown.color !== titleColor ? "随样式" : "同标题";
  const patch = (next: ChalkLeeWordsPatch) => {
    const words = Object.fromEntries(Object.entries({ ...look, ...next }).filter(([, value]) => value !== null && value !== undefined)) as ChalkLeeNumberWords;
    onPatch({ number: Object.keys(words).length ? words : null });
  };
  const [expanded, setExpanded] = useState(false);
  const { askAssistant } = useChalkLeeInspector();
  return <section className="chalklee-inspector-section" aria-label="标题编号">
    <header>
      <button className="chalklee-heading-number-toggle" type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        <strong>标题编号</strong>
        <ChevronDown size={14} aria-hidden="true" />
        {!changed ? <span>{inherited}</span> : !expanded ? <span>已自定义</span> : null}
      </button>
      {expanded && changed ? <button type="button" className="chalklee-property-action" title={`恢复${name}编号的原有样式`}
        onClick={() => onPatch({ number: null })}>恢复默认</button> : null}
    </header>
    {expanded ? <>
      {askAssistant ? <div className="chalklee-style-detail-ask">
        <ChalkLeeStyleAsk scope={`${name}的编号`} onAsk={wish => askAssistant(`给${name}的编号设计样式：${wish}`)} />
      </div> : null}
      <div className="chalklee-property-card">
        <ChalkLeeWordRows name={`${name}编号`} look={look} shown={shown} body={body} css={css} onPatch={patch} />
      </div>
    </> : null}
  </section>;
}

/** One heading by itself: its words and where it sits, as the toolbar sets them while writing. */
function OneHeading({ editor, body, css, name, at, kind, styleKey }: {
  editor: Editor; body: ChalkLeeTextAppearance; css?: string; name: string; at: number; kind: ChalkLeeParagraphLook; styleKey: string;
}) {
  const { askAssistant } = useChalkLeeInspector();
  const look = chalkLeeOneHeadingLook(editor.state, at)?.look ?? kind;
  const id = String(editor.state.doc.nodeAt(at)?.attrs.id ?? "");
  const shown = useChalkLeeShownLook(editor, `[data-pstyle][data-node-id="${id.replace(/["\\]/g, "\\$&")}"]`);
  const onPatch = (next: ChalkLeeStylePatch) => { if (!chalkLeeStylePatchProblem(next)) chalkLeeApplyStyle(editor, chalkLeeOneHeadingLookTransaction(editor.state, at, next)); };
  return <>
    {askAssistant ? <div className="chalklee-style-detail-ask">
      <ChalkLeeStyleAsk scope="只这一处" onAsk={wish => askAssistant(`只给这个标题设计样式：${wish}`)} />
    </div> : null}
    <section className="chalklee-inspector-section" aria-label="文字">
      <header><strong>文字</strong></header>
      <div className="chalklee-property-card">
        <ChalkLeeWordRows name={name} look={look} shown={shown} body={body} css={css} kind={kind} onPatch={onPatch} />
      </div>
    </section>
    <section className="chalklee-inspector-section" aria-label="段落">
      <header><strong>段落</strong></header>
      <div className="chalklee-property-card">
        <ChalkLeeAlignRow name={name} look={look} shown={shown?.align ?? null} onPatch={onPatch} />
        {/* The only 大标题 is all of them. */}
        {styleKey === "h1" && titleCount(editor) === 1 ? <TitleAcrossRow editor={editor} /> : null}
        <ChalkLeeLineHeightRow name={name} look={look} shown={shown} body={body} onPatch={onPatch} />
        <ChalkLeeParagraphRoomRows name={name} look={look} sizePt={look.fontSizePt ?? shown?.sizePt ?? body.fontSizePt} onPatch={onPatch} />
      </div>
    </section>
  </>;
}

function titleCount(editor: Editor) {
  let count = 0;
  editor.state.doc.forEach(node => { if (node.type.name === "heading" && node.attrs.level === 1) count += 1; });
  return count;
}

/** 横跨两栏, on a paper in columns: every 大标题 above the columns, or each in its own. */
function TitleAcrossRow({ editor }: { editor: Editor }) {
  const page = editor.state.doc.attrs.runtimePage as ChalkLeePageAppearance | null, columns = page ? chalkLeeColumnLayout(page).count : 1;
  if (!page || columns < 2) return null;
  return <ToggleRow label={`横跨${CHALKLEE_COLUMN_LABELS[columns - 1]}`} checked={chalkLeeTitleAcross(page)}
    onChange={on => chalkLeeApplyStyle(editor, chalkLeePageSettingsTransaction(editor.state, { titleAcrossColumns: on }))} />;
}

/** ＋ 新种类: a kind of question by its name, which it prints before its numbers until that is changed on the paper. */
function ClassCreator({ editor, onAdded }: { editor: Editor; onAdded(category: ChalkLeeQuestionCategory): void }) {
  const { template } = useChalkLeeInspector();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (open) input.current?.focus(); }, [open]);
  const listed = chalkLeeDocumentCategories(editor.state.doc).map(category => chalkLeeCategoryNameIn(editor.state.doc, category));
  const reset = () => { setOpen(false); setLabel(""); setError(null); };
  const add = (value: string) => {
    const name = chalkLeeQuestionKindName(value);
    if (!name) { setError("1 至 8 个字，不含引号和尖括号"); return; }
    const added = chalkLeeAddQuestionKindTransaction(editor.state, name);
    if (!added) { setError("已有二十种，先删去不用的"); return; }
    if (!added.added) { setError(`已有“${name}”`); return; }
    chalkLeeApplyStyle(editor, template ? chalkLeeWithSampleKindQuestion(added.transaction, added.category) : added.transaction);
    if (!template) chalkLeeRememberKind("question", name);
    reset();
    onAdded(added.category);
  };
  if (!open) return <button type="button" className="chalklee-property-row chalklee-property-link chalklee-option-add" onClick={() => setOpen(true)}>
    <Plus size={15} strokeWidth={2} aria-hidden="true" /><span>{template ? "添加一种" : "新种类"}</span>
  </button>;
  const suggestions = CLASS_SUGGESTIONS.filter(item => !listed.includes(item));
  return <form className="chalklee-template-box-creator" onSubmit={event => { event.preventDefault(); add(label); }}
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); reset(); } }}>
    <input ref={input} value={label} maxLength={8} aria-label="名称" placeholder="名称，如“跟踪训练”"
      onChange={event => { setLabel(event.target.value); setError(null); }} />
    {suggestions.length ? <div className="chalklee-template-box-presets" aria-label="常用名称">
      {suggestions.map(item => <button key={item} type="button" onClick={() => add(item)}><Plus size={11} aria-hidden="true" />{item}</button>)}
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

/** A class's 题间距: its own, or empty showing the one it follows. */
type ClassSpacing = { value: number | null; shown: number; onValue(value: number | null): void };

const spacingRow = (spacing: ClassSpacing, key: string) => <NumberRow label="题间距" name={chalkLeeStyleKeyLabel(key)} field="spaceBeforePt"
  value={spacing.value} placeholder={String(spacing.shown)} onPatch={() => undefined} onValue={spacing.onValue} />;

