import type { Editor } from "@tiptap/core";
import { type ChalkLeeBoxStyle, type ChalkLeeDesign, type ChalkLeeQuestionNumbering, type ChalkLeeTableStyle, type ChalkLeeTextAppearance } from "@chalklee/format";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronRight, CircleCheck, Hash, Heading, LayoutTemplate, Pilcrow, Plus, Table2, type LucideIcon } from "lucide-react";
import { chalkLeeCurrentHeadingPreset } from "../../../shared/document/headingPresets";
import { chalkLeeLabelKind, chalkLeeTemplateCalled, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { CHALKLEE_STANDARD_SAMPLE_BOXES } from "../../../shared/document/layoutSample";
import { chalkLeeCurrentQuestionNumberingPreset } from "../../../shared/document/paperPresets";
import { chalkLeeCurrentSolutionPreset } from "../../../shared/document/solutionPresets";
import { chalkLeeBoxKinds } from "./boxKinds";
import { CHALKLEE_KNOWLEDGE_KIND, chalkLeeBoxGroup } from "../../../shared/document/blockKinds";
import { ChalkLeeKindFits } from "./ChalkLeeKindFits";
import { ChalkLeeFramedKindRow } from "./ChalkLeeKindRow";
import { ChalkLeeBoxProperties, ChalkLeeStyleAsk, TypeNameRow } from "./ChalkLeeBoxProperties";
import { ChalkLeeBodyStyles } from "./ChalkLeeBodyStyles";
import { chalkLeeBodyFontSizeLabel, chalkLeeShownBody, type ChalkLeeBodyPatch } from "./bodySettings";
import { chalkLeeChineseFontLabel, chalkLeeDocumentChineseFont, chalkLeeDocumentLatinFont, chalkLeeLatinFontLabel } from "./latinFont";
import { ChalkLeeHeadingNumberingRows, ChalkLeeHeadingStyles, type ChalkLeeHeadingPreview } from "./ChalkLeeHeadingStyles";
import { ChalkLeeLayoutGallery, type ChalkLeeDocumentLooks } from "./ChalkLeeLayoutGallery";
import { ChalkLeePalettes } from "./ChalkLeePalettes";
import type { ChalkLeePalette } from "../../../shared/document/palettes";
import { ChalkLeePaperElementRow } from "./ChalkLeePaperElementRow";
import type { ChalkLeePaperElement, ChalkLeePaperElements } from "./paperElements";
import { ChalkLeeStyleRows } from "./ChalkLeeParagraphStyles";
import { chalkLeeParagraphKeysIn, chalkLeeRoleKeys, chalkLeeStyleKeyLabel } from "./paragraphStyleEdits";
import { chalkLeeCategoryCounts, chalkLeeClassKey, chalkLeeClassOfKind, chalkLeeClassStyleName, chalkLeeDocumentCategories } from "./questionCategories";
import { ChalkLeeOptionLayoutRow } from "./ChalkLeeOptionLayoutRow";
import { ChalkLeeAnswerBracketRows, ChalkLeeAnswersInStemRows, ChalkLeeNumberColumnRow, ChalkLeeSubIndentRow, ChalkLeeAnswerSpaceRows, ChalkLeeSolutionLabelSettings, chalkLeeSolutionLabelsName, ChalkLeeSubquestionSolutionsRow, ChalkLeeQuestionNumberingStyles, ChalkLeeSubNumberRow, ChalkLeeSubNumberWeightRow } from "./ChalkLeeQuestionNumbering";
import { ChalkLeeSolutionStyles } from "./ChalkLeeSolutionStyles";
import { ChalkLeePictureAlignRow } from "./ChalkLeeBlockAlignRows";
import { ChalkLeeTableStyles } from "./ChalkLeeTableStyles";
import { ChalkLeeNoneInDocument } from "./ChalkLeeTypesetPlaces";
import { chalkLeeTableStyleChoice } from "../../../shared/document/tableLooks";
import { useChalkLeeInspector } from "./inspectorContext";
import { arriveAtSubpage, InspectorSubpage } from "./InspectorSubpage";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { TEMPLATE_BOX_NAME_LIMIT, validateTemplateBoxName } from "./templateBoxes";

export type ChalkLeeDocumentStylePart = "layout" | "headings" | "body" | "tables" | "numbers" | "solutions" | "labels";

export interface ChalkLeeTemplateBoxItem {
  id: string;
  label: string;
  isDefault: boolean;
  /** The names the style is for, 适用于; none for 默认, which is for every other. */
  keywords: readonly string[];
}

const TEMPLATE_ASK_PLACEHOLDERS = [
  "描述想要的修改，让 ChalkLee AI 调整模板",
  "让 ChalkLee AI 调整模板",
  "描述想要的模板修改",
  "描述修改"
];

/**
 * “样式” in the document properties: every look of the whole document in one place, each a row naming the look in use
 * that opens its choices on a page of their own over the document's, so the pane stays short and nothing in it moves.
 * 模板 sets them all together. The kinds are listed in the four groups the margin tag has — 标题, 正文和其他, 题目, 知识 —
 * each opening its page; in 排版 题目 and 知识 come first, under the template, each kind with the template's style it is
 * in. In template editing, a ChalkLee AI field comes first, and 题目 and 知识 list the template's styles with the names
 * each is for, with a way to add one.
 */
export function ChalkLeeDocumentStyles({ editor, design, layout, body, documentBody, defaultFonts, onBodyChange, template: look, looks, templateListed = false, printed, palettes, hasQuestions, open, onOpenChange, onPickKind, unframed, openKind, onHeadingPreview, onNumberingPreview, onTablePreview, onNotice, templateBoxes, openBoxId, onOpenBoxChange, onHoverBox, onBoxPreview, onAddTemplateBox, onRenameTemplateBox, onDeleteTemplateBox, onChangeTemplateBoxKeywords }: {
  editor: Editor;
  design: ChalkLeeDesign | undefined;
  layout: ChalkLeeEditorLayout;
  /** The body text as shown, in this computer's default faces where the document chose none. */
  body: ChalkLeeTextAppearance;
  /** The body text as the document saves it, so 正文 tells a face it chose from the computer's default. */
  documentBody: ChalkLeeTextAppearance;
  /** The fonts a body choosing none of its own is shown in, the computer's defaults, for what 默认 is. */
  defaultFonts: readonly string[];
  onBodyChange(patch: ChalkLeeBodyPatch): void;
  /** The template the document is in, in its colours, whose looks a kind of question may take. */
  template?: ChalkLeeLayout;
  /** The whole look, chosen from the layouts. */
  looks?: ChalkLeeDocumentLooks;
  /** 排版 lists the templates first on its pane, so they take no row here; their page opens over this. */
  templateListed?: boolean;
  /** 题目出处 and 题目难度, printed after the questions' numbers: whether each is, its look, and the way to its settings. */
  printed?: { elements: ChalkLeePaperElements; labels?: Partial<Record<ChalkLeePaperElement, string | null>>; open(element: ChalkLeePaperElement): void };
  /** A template being edited: its colours, all changed together. */
  palettes?: { palette: ChalkLeePalette | null; preview(palette: ChalkLeePalette | null | undefined): void; apply(palette: ChalkLeePalette | null): void };
  /** Question numbers and answers only matter to a document with questions. */
  hasQuestions: boolean;
  /** The row whose choices show, kept by the editor so they still show when the properties come back. */
  open: ChalkLeeDocumentStylePart | null;
  onOpenChange(open: ChalkLeeDocumentStylePart | null): void;
  /** 排版: a kind chosen from the list is picked as a click on the paper picks it; a box kind at its first box. */
  onPickKind?(kind: string, label: string, at?: number): void;
  /** 排版: knowledge with no frame to be given a look, how many pieces of it, and the way to frame them all. */
  unframed?: { count: number; frame(): void };
  /** A kind to open, as a click on a class's question on a template's sample paper asks; a new object each time. */
  openKind?: { key: string | null } | null;
  onHeadingPreview(preview: ChalkLeeHeadingPreview | null): void;
  onNumberingPreview(numbering: ChalkLeeQuestionNumbering | null): void;
  /** The tables drawn in a look while it is pointed at; null shows them as they are. */
  onTablePreview(style: ChalkLeeTableStyle | undefined | null): void;
  onNotice(text: string): void;
  /** Template editing only: all sample boxes listed directly in the overview so each opens in one click. */
  templateBoxes?: readonly ChalkLeeTemplateBoxItem[];
  openBoxId?: string | null;
  onOpenBoxChange?(id: string | null): void;
  onHoverBox?(id: string | null): void;
  onBoxPreview?(boxId: string, style: ChalkLeeBoxStyle | null): void;
  onAddTemplateBox?(label: string): void;
  onRenameTemplateBox?(boxId: string, nextLabel: string): void;
  onDeleteTemplateBox?(boxId: string): void;
  onChangeTemplateBoxKeywords?(boxId: string, keywords: readonly string[]): void;
}) {
  const { askAssistant, template } = useChalkLeeInspector();
  const withAsk = (what: string, choices: ReactNode) => <div className="chalklee-look-choices">
    {askAssistant ? <ChalkLeeStyleAsk onAsk={wish => askAssistant(`给${what}设计一个新样式：${wish}`)} /> : null}
    {choices}
  </div>;
  const shownBody = chalkLeeShownBody(documentBody, design?.css), shownSize = shownBody.fontSizePt;
  const ownChinese = chalkLeeDocumentChineseFont(documentBody.fontFamilies), ownLatin = chalkLeeDocumentLatinFont(documentBody.fontFamilies);
  // Faces the document CSS sets on the whole page are what shows, 自定义 as in 正文 itself.
  // Letters in the Chinese face go by its name alone.
  const fontSummary = shownBody.cssFontFaces ? ["自定义"] : [ownChinese && chalkLeeChineseFontLabel(ownChinese), ownLatin && !(ownLatin === "chinese" && ownChinese) && chalkLeeLatinFontLabel(ownLatin)];
  const bodySummary = [...fontSummary, shownSize != null && chalkLeeBodyFontSizeLabel(shownSize)]
    .filter(Boolean).join(" ") || null;
  // 说明 and 引文 are always there to be given a look before any is written; other paragraphs with a use of their own
  // (导语, 注释) once the paper has one.
  // 副标题 is listed with the headings, under 大标题.
  const roles = [...new Set([...COMMON_ROLE_KEYS, ...chalkLeeRoleKeys(editor.state.doc)])].filter(key => key !== SUBTITLE);
  // Every paper has 普通题、例题、练习, and any kind it added after them.
  const doc = editor.state.doc;
  const categories = useMemo(() => chalkLeeDocumentCategories(doc).map(category => chalkLeeClassKey(category)), [doc]);
  // 大标题 and 标题 1 to 标题 5, each there to set whether or not the paper has any yet.
  const headingLevels = [1, 2, 3, 4, 5, 6];
  const boxKinds = useMemo(() => template ? [] : chalkLeeBoxKinds(doc), [doc, template]);
  // The kinds always listed are there before the paper has any, and say so; a template is for papers that have them all.
  const present = useMemo(() => template ? null : new Set([...chalkLeeParagraphKeysIn(doc), ...[...chalkLeeCategoryCounts(doc).keys()].map(chalkLeeClassKey)]), [doc, template]);
  const hasTables = useMemo(() => {
    if (template) return true;
    let found = false;
    doc.descendants(node => { if (found) return false; if (node.type.name === "table") { found = true; return false; } return !node.isTextblock; });
    return found;
  }, [doc, template]);
  const styleRows = (title: string, keys: readonly string[], lead?: ReactNode, addCategory = false, trail?: ReactNode) => <ChalkLeeStyleRows editor={editor} body={documentBody} css={design?.css} title={title}
    items={keys.map(key => ({ key, name: template && chalkLeeClassOfKind(key) ? chalkLeeClassStyleName(layout?.styles, chalkLeeClassOfKind(key)!.category) : chalkLeeStyleKeyLabel(key, layout?.styles),
      ...present && !present.has(key) ? { none: true } : {} }))} look={look} lead={lead} trail={trail} onPick={onPickKind} addCategory={addCategory} openRequest={openKind}
    onLookPreview={onHeadingPreview} onNotice={onNotice}
    numbers={addCategory ? <ChalkLeeQuestionNumberingStyles editor={editor} numbering={layout.questionNumbering} css={design?.css} onPreview={onNumberingPreview} row /> : undefined} />;
  const parts: Partial<Record<ChalkLeeDocumentStylePart, { name: string; title?: string; Icon: LucideIcon; current: string | null | undefined; action?: ReactNode; choices(): ReactNode }>> = {
    ...(looks ? { layout: { name: "模板", Icon: LayoutTemplate, current: looks.current,
      ...(looks.createSample ? { action: <button type="button" className="inspector-subpage-action" title="从空白样式新建一套我的模板" onClick={looks.createSample}>
        <Plus size={13} strokeWidth={2.2} aria-hidden="true" /><span>新建模板</span>
      </button> } : {}),
      choices: () => <ChalkLeeLayoutGallery looks={looks} /> } } : {}),
    // A group's whole look is a page of choices; the kinds under it are listed beside it, one step from the overview.
    headings: { name: "标题", title: "标题样式", Icon: Heading, current: chalkLeeCurrentHeadingPreset(design?.css)?.name,
      choices: () => withAsk("标题", <ChalkLeeHeadingStyles editor={editor} design={design} layout={layout} body={body} onPreview={onHeadingPreview} onNotice={onNotice} />) },
    body: { name: "正文", Icon: Pilcrow, current: bodySummary,
      choices: () => withAsk("正文", <>
        <ChalkLeeBodyStyles editor={editor} body={documentBody} defaultFonts={defaultFonts} css={design?.css} onChange={onBodyChange} />
      </>) },
    tables: { name: "表格", title: "表格样式", Icon: Table2, ...hasTables ? {} : { action: <ChalkLeeNoneInDocument /> }, current: hasTables ? chalkLeeTableStyleChoice(layout.tableStyle).name : "暂无",
      choices: () => withAsk("表格", <ChalkLeeTableStyles editor={editor} layout={layout} css={design?.css} place={!template} onPreview={onTablePreview} />) },
    ...(hasQuestions ? {
      numbers: { name: "题号", Icon: Hash, current: chalkLeeCurrentQuestionNumberingPreset(layout.questionNumbering, design?.css)?.name,
        choices: () => withAsk("题号", <ChalkLeeQuestionNumberingStyles editor={editor} numbering={layout.questionNumbering} css={design?.css} onPreview={onNumberingPreview} />) },
      solutions: { name: "答案解析", title: "答案解析样式", Icon: CircleCheck, current: chalkLeeCurrentSolutionPreset(design?.css)?.name,
        choices: () => withAsk("答案和解析", <ChalkLeeSolutionStyles editor={editor} />) },
      labels: { name: "答案解析标签", Icon: CircleCheck, current: chalkLeeSolutionLabelsName(layout.solutionLabels, design?.css),
        choices: () => <ChalkLeeSolutionLabelSettings editor={editor} labels={layout.solutionLabels} body={documentBody} css={design?.css} /> }
    } : {})
  };
  const shown = open && parts[open] ? open : null;
  const openBox = openBoxId && templateBoxes ? templateBoxes.find(box => box.id === openBoxId) ?? null : null;
  useEffect(() => { if (open && !shown) onOpenChange(null); }, [open, shown, onOpenChange]);
  const rows = useRef<Partial<Record<ChalkLeeDocumentStylePart, HTMLButtonElement | null>>>({});
  const boxRows = useRef<Record<string, HTMLButtonElement | null>>({});
  const subpage = useRef<HTMLDivElement>(null);
  const boxSubpage = useRef<HTMLDivElement>(null);
  // Where keyboard focus goes once the page has changed: into the opened page, or back to the row it came from.
  const moved = useRef<"in" | ChalkLeeDocumentStylePart | null>(null);
  const boxMoved = useRef<"in" | string | null>(null);
  useLayoutEffect(() => {
    const to = moved.current;
    moved.current = null;
    if (to === "in") arriveAtSubpage(subpage.current);
    else if (to) rows.current[to]?.focus({ preventScroll: true });
  }, [shown]);
  useLayoutEffect(() => {
    const to = boxMoved.current;
    boxMoved.current = null;
    if (to === "in") arriveAtSubpage(boxSubpage.current);
    else if (to) boxRows.current[to]?.focus({ preventScroll: true });
  }, [openBox?.id]);
  const back = () => {
    if (subpage.current?.contains(document.activeElement)) moved.current = shown;
    onOpenChange(null);
  };
  const backBox = () => {
    if (boxSubpage.current?.contains(document.activeElement) && openBox) boxMoved.current = openBox.id;
    onOpenBoxChange?.(null);
  };
  const existingBoxLabels = (templateBoxes ?? []).map(box => box.label);
  // A row for a whole look; inside a group of kinds it goes without its icon, as the kinds do, and may say what it is there.
  const row = (part: ChalkLeeDocumentStylePart, inGroup?: string) => {
    const { name, Icon, current } = parts[part]!;
    return <button key={part} ref={element => { rows.current[part] = element; }} type="button" className="chalklee-property-row chalklee-property-link"
      onClick={() => { moved.current = "in"; onOpenChange(part); }}>
      {inGroup ? null : <Icon size={16} strokeWidth={1.75} aria-hidden="true" />}<span>{inGroup ?? name}</span>
      {/* A look ChalkLee AI wrote, or one level formatted by hand, is none of the choices. */}
      <small>{current ?? "自定义"}</small>
      <ChevronRight size={14} aria-hidden="true" />
    </button>;
  };
  // A document's framed kinds, each with the template's style it is in (记忆口诀 … 要点): 学习目标 is with 正文, the rest 知识.
  const boxRowsOf = (group: "body" | "knowledge") => onPickKind && !template ? boxKinds.filter(kind => kind.group === group).map(kind => (
    <ChalkLeeFramedKindRow key={kind.key} editor={editor} name={kind.name} group={group} styleRef={kind.style} position={kind.position}
      onOpen={() => onPickKind(kind.key, kind.name, kind.position)} />
  )) : [];
  // A template's framed styles, each with the names it is for, and a way to add one.
  const templateRowsOf = (group: "body" | "knowledge") => (templateBoxes ?? []).filter(box => (box.isDefault ? "knowledge" : chalkLeeBoxGroup(box.label)) === group).map(box => (
    <button key={box.id} ref={element => { boxRows.current[box.id] = element; }} type="button" className="chalklee-property-row chalklee-property-link"
      onMouseEnter={() => onHoverBox?.(box.id)} onMouseLeave={() => onHoverBox?.(null)}
      onFocus={() => onHoverBox?.(box.id)} onBlur={() => onHoverBox?.(null)}
      onClick={() => { onHoverBox?.(null); boxMoved.current = "in"; onOpenBoxChange?.(box.id); }}>
      <span>{box.label}</span>
      <small>{box.isDefault ? "其他知识" : box.keywords.filter(word => word !== box.label).join("、")}</small>
      <ChevronRight size={14} aria-hidden="true" />
    </button>
  ));
  const bodyRows = [...boxRowsOf("body"), ...templateRowsOf("body")], knowledgeRows = [...boxRowsOf("knowledge"), ...templateRowsOf("knowledge")];
  const headingRows = styleRows("标题", headingLevels.flatMap(level => level === 1 ? ["h1", SUBTITLE] : [`h${level}`]), <>
    {row("headings", "整套样式")}
    <ChalkLeeHeadingNumberingRows editor={editor} numbering={layout.headingNumbering} onNotice={onNotice} />
  </>);
  // 正文 and the paragraphs written for something: 说明, 引文, 学习目标; the paper's tables last.
  const wordRows = styleRows("正文和其他", roles, row("body", "正文"), false, <>{bodyRows}{row("tables", "表格")}{template ? null : <ChalkLeePictureAlignRow editor={editor} align={layout.pictureAlign} />}</>);
  // Each kind of question, whose page sets its frame, its number and the looks of its stems, options, answers and
  // analyses; 普通题's are the paper's own, which the others start from. How parts are numbered, options laid out and what
  // is printed after a number is set for all of them together under these.
  const questionRows = <>
    {styleRows("题目种类", categories, undefined, true)}
    <section className="chalklee-inspector-section" aria-label="题目通用">
      <header><strong>题目通用</strong></header>
      {/* The numbers, the answers, then the rest, each a card of its own. */}
      <div className="chalklee-property-card">
        <ChalkLeeNumberColumnRow editor={editor} numbering={layout.questionNumbering} />
        <ChalkLeeSubNumberRow editor={editor} numbering={layout.questionNumbering} />
        <ChalkLeeSubNumberWeightRow editor={editor} numbering={layout.questionNumbering} />
        <ChalkLeeSubIndentRow editor={editor} numbering={layout.questionNumbering} />
      </div>
      <div className="chalklee-property-card">
        {row("labels", "答案解析标签")}
        <ChalkLeeSubquestionSolutionsRow editor={editor} place={layout.subquestionSolutions} />
        <ChalkLeeAnswersInStemRows editor={editor} inStem={layout.answersInStem} />
      </div>
      <div className="chalklee-property-card">
        <ChalkLeeAnswerBracketRows editor={editor} place={layout.answerBracket} width={layout.answerBracketWidth} />
        {template ? null : <ChalkLeeAnswerSpaceRows editor={editor} amount={layout.answerSpaceAmount} />}
        {template ? null : <ChalkLeeOptionLayoutRow editor={editor} scope={ALL_OPTIONS} />}
        {printed ? (["citations", "difficulty"] as const).map(element =>
          <ChalkLeePaperElementRow key={element} element={element} elements={printed.elements} labels={printed.labels} onOpen={printed.open} />) : null}
      </div>
    </section>
  </>;
  const knowledge = <section className="chalklee-inspector-section" aria-label="知识">
    <header><strong>知识</strong>{onPickKind && look && !template && knowledgeRows.length ? <span>{chalkLeeTemplateCalled(look.name)}的样式</span> : null}</header>
    <div className="chalklee-property-card">
      {knowledgeRows}
      {/* Knowledge of an older document has no look until it is framed, which changes the paper, so the teacher asks for it. */}
      {unframed ? <div className="chalklee-property-row">
        <span>没有外框的 {unframed.count} 处</span>
        <button type="button" className="chalklee-property-action" title="给这些内容加上外框，标题留在外面" onClick={unframed.frame}>改成{CHALKLEE_KNOWLEDGE_KIND}</button>
      </div> : null}
      {/* A document names its own kinds of knowledge, so with none there is nothing to list by name. */}
      {template || knowledgeRows.length || unframed ? null : <div className="chalklee-property-row chalklee-property-none">本文档暂无</div>}
      {onAddTemplateBox ? <TemplateBoxCreator existingLabels={existingBoxLabels} onAdd={onAddTemplateBox} /> : null}
    </div>
  </section>;
  return <>
    {template && askAssistant ? <div className="chalklee-template-ask">
      <ChalkLeeStyleAsk placeholders={TEMPLATE_ASK_PLACEHOLDERS} label="描述想要的修改，由 ChalkLee AI 调整模板"
        onAsk={wish => askAssistant(`调整当前模板样式：${wish}`)} />
    </div> : null}
    {/* What the whole of the document takes, then every kind with a look of its own, one step from here, in the groups
        of the margin tag. */}
    {parts.layout && !templateListed || palettes ? <section className="chalklee-property-group chalklee-document-styles" aria-label="全文">
      <header>全文</header>
      <div className="chalklee-property-card">
        {parts.layout && !templateListed ? row("layout") : null}
        {palettes ? <ChalkLeePalettes palette={palettes.palette} native={null} onPreview={palettes.preview} onPick={palettes.apply} /> : null}
      </div>
    </section> : null}
    {shown ? <InspectorSubpage ref={subpage} page="document" title={parts[shown]!.title ?? parts[shown]!.name} action={parts[shown]!.action} onBack={back}>{parts[shown]!.choices()}</InspectorSubpage> : null}
    {/* What teachers set most comes first: questions and knowledge, then headings and the words; a template's own page
        has them in the same order. */}
    {questionRows}{knowledge}{headingRows}{wordRows}
    {openBox ? <InspectorSubpage ref={boxSubpage} page="document" title={openBox.label} onBack={backBox}>
      <ChalkLeeKindFits key={`fits-${openBox.id}`} name={openBox.label} words={openBox.isDefault ? null : openBox.keywords}
        onChange={onChangeTemplateBoxKeywords ? next => onChangeTemplateBoxKeywords(openBox.id, next) : undefined} />
      <ChalkLeeBoxProperties key={openBox.id} editor={editor} boxId={openBox.id} body={documentBody} css={design?.css}
        onPreview={style => onBoxPreview?.(openBox.id, style)} onNotice={onNotice} />
      {openBox.isDefault ? null : <TemplateBoxName box={openBox} existingLabels={existingBoxLabels}
        onRename={onRenameTemplateBox ? next => onRenameTemplateBox(openBox.id, next) : undefined}
        onDelete={onDeleteTemplateBox ? () => onDeleteTemplateBox(openBox.id) : undefined} />}
    </InspectorSubpage> : null}
  </>;
}

/** The name of a template's style, which is also one it is for, and taking the style away. */
function TemplateBoxName({ box, existingLabels, onRename, onDelete }: {
  box: ChalkLeeTemplateBoxItem;
  existingLabels: readonly string[];
  onRename?(nextLabel: string): void;
  onDelete?(): void;
}) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [box.id, box.label]);
  return <section className="chalklee-inspector-section" aria-label="名称">
    <header><strong>名称</strong></header>
    <div className="chalklee-property-card">
      {onRename ? <TypeNameRow value={box.label} placeholder="名称" onChange={next => {
        const name = next.replace(/\s+/g, " ").trim(), problem = name === box.label ? null : validateTemplateBoxName(name, existingLabels, box.label);
        setError(problem);
        if (!problem && name !== box.label) onRename(name);
      }} /> : null}
      {error ? <p className="chalklee-template-box-error" role="alert">{error}</p> : null}
      {onDelete ? <button type="button" className="chalklee-property-row chalklee-property-link chalklee-category-remove" title="叫这些名称的改用默认样式" onClick={onDelete}>
        <span>删除{box.label}</span>
      </button> : null}
    </div>
  </section>;
}

const ALL_OPTIONS = {};
const SUBTITLE = "role.subtitle";
const COMMON_ROLE_KEYS = [SUBTITLE, "role.note", "role.quote"];

/** 添加一种, at the foot of a template's 知识: type any name or take a missing common one. */
function TemplateBoxCreator({ existingLabels, onAdd }: {
  existingLabels: readonly string[];
  onAdd(label: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (open) inputRef.current?.focus(); }, [open]);

  const existingKinds = new Set(existingLabels.map(item => chalkLeeLabelKind(item)).filter(Boolean));
  const missingStandard = CHALKLEE_STANDARD_SAMPLE_BOXES.filter(item => !item.forQuestions && !existingLabels.includes(item.label) && !existingKinds.has(item.kind));

  const reset = () => { setOpen(false); setLabel(""); setError(null); };
  const submit = () => {
    const problem = validateTemplateBoxName(label, existingLabels);
    if (problem) { setError(problem); return; }
    const cleaned = label.replace(/\s+/g, " ").trim();
    reset();
    onAdd(cleaned);
  };

  if (!open) {
    return (
      <button type="button" className="chalklee-property-row chalklee-property-link chalklee-option-add" onClick={() => setOpen(true)}>
        <Plus size={15} strokeWidth={2} aria-hidden="true" />
        <span>添加一种</span>
      </button>
    );
  }
  return (
    <form className="chalklee-template-box-creator" onSubmit={event => { event.preventDefault(); submit(); }}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); reset(); } }}>
      <input ref={inputRef} value={label} maxLength={TEMPLATE_BOX_NAME_LIMIT} aria-label="名称"
        placeholder="名称，如“实验步骤”“易错点”"
        onChange={event => {
          const next = event.target.value;
          setLabel(next);
          setError(null);
        }} />
      {missingStandard.length ? (
        <div className="chalklee-template-box-presets" aria-label="常用的类型">
          {missingStandard.map(item => (
            <button key={item.label} type="button" onClick={() => { reset(); onAdd(item.label); }}>
              <Plus size={11} aria-hidden="true" />{item.label}
            </button>
          ))}
        </div>
      ) : null}
      {error ? <p className="chalklee-template-box-error" role="alert">{error}</p> : null}
      <div className="chalklee-template-box-creator-actions">
        <button type="button" className="is-quiet" onClick={reset}>取消</button>
        <button type="submit" className="primary" disabled={!label.trim()}>添加</button>
      </div>
    </form>
  );
}
