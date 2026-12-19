import { CHALKLEE_KNOWLEDGE_WORD } from "./knowledgeBoxes";
import type { Editor } from "@tiptap/core";
import { type ChalkLeeBoxStyle, type ChalkLeeDesign, type ChalkLeeQuestionNumbering, type ChalkLeeTableStyle, type ChalkLeeTextAppearance } from "@chalklee/format";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronRight, CircleCheck, Hash, Heading, LayoutTemplate, PencilLine, Pilcrow, Plus, SquareMenu, Table2, Trash2, X, type LucideIcon } from "lucide-react";
import { chalkLeeCurrentHeadingPreset } from "../../../shared/document/headingPresets";
import { CHALKLEE_BOX_KEYWORD_LIMIT, CHALKLEE_BOX_KEYWORD_MAX_LENGTH, chalkLeeBoxMatchDescription, chalkLeeLabelKind } from "../../../shared/document/layouts";
import { CHALKLEE_STANDARD_SAMPLE_BOXES } from "../../../shared/document/layoutSample";
import { chalkLeeCurrentQuestionNumberingPreset } from "../../../shared/document/paperPresets";
import { chalkLeeCurrentSolutionPreset } from "../../../shared/document/solutionPresets";
import { chalkLeeBoxKinds } from "./boxKinds";
import { ChalkLeeBoxProperties, ChalkLeeStyleAsk } from "./ChalkLeeBoxProperties";
import { ChalkLeeBodyStyles } from "./ChalkLeeBodyStyles";
import { chalkLeeBodyFontSizeLabel, chalkLeeShownBody, type ChalkLeeBodyPatch } from "./bodySettings";
import { chalkLeeChineseFontLabel, chalkLeeDocumentChineseFont, chalkLeeDocumentLatinFont, chalkLeeLatinFontLabel } from "./latinFont";
import { ChalkLeeHeadingStyles } from "./ChalkLeeHeadingStyles";
import { ChalkLeeLayoutGallery, type ChalkLeeDocumentLooks } from "./ChalkLeeLayoutGallery";
import { ChalkLeePalettes } from "./ChalkLeePalettes";
import type { ChalkLeePalette } from "../../../shared/document/palettes";
import { ChalkLeeBodyParagraph, ChalkLeeStyleRows } from "./ChalkLeeParagraphStyles";
import { chalkLeeHeadingLevelsIn, chalkLeeRoleKeys, chalkLeeStyleKeyLabel } from "./paragraphStyleEdits";
import { chalkLeeClassKey, chalkLeeDocumentCategories } from "./questionCategories";
import { ChalkLeeQuestionNumberingStyles } from "./ChalkLeeQuestionNumbering";
import { ChalkLeeSolutionStyles } from "./ChalkLeeSolutionStyles";
import { ChalkLeeTableStyles } from "./ChalkLeeTableStyles";
import { CHALKLEE_TABLE_LOOKS } from "../../../shared/document/tableLooks";
import { useChalkLeeInspector } from "./inspectorContext";
import { arriveAtSubpage, InspectorSubpage } from "./InspectorSubpage";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { parseTemplateBoxKeywords, TEMPLATE_BOX_NAME_LIMIT, validateTemplateBoxName } from "./templateBoxes";

export type ChalkLeeDocumentStylePart = "layout" | "headings" | "body" | "tables" | "numbers" | "solutions";

export interface ChalkLeeTemplateBoxItem {
  id: string;
  label: string;
  styleLabel: string;
  isDefault: boolean;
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
 * 模板 sets them all together; the rows after it change one part of it. In template editing, a top ChalkLee AI field
 * and the template's boxes list (default box + titled box types, with add/rename/delete and transparent match rules)
 * sit right alongside “样式” so every configurable part is visible in one overview.
 */
export function ChalkLeeDocumentStyles({ editor, design, layout, body, documentBody, defaultFonts, onBodyChange, looks, templateListed = false, palettes, hasQuestions, open, onOpenChange, onPickKind, openKind, onHeadingPreview, onNumberingPreview, onTablePreview, onNotice, templateBoxes, openBoxId, onOpenBoxChange, onHoverBox, onBoxPreview, onAddTemplateBox, onRenameTemplateBox, onDeleteTemplateBox, onChangeTemplateBoxKeywords }: {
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
  /** The whole look, chosen from the layouts. */
  looks?: ChalkLeeDocumentLooks;
  /** 排版 lists the templates first on its pane, so they take no row here; their page opens over this. */
  templateListed?: boolean;
  /** A template being edited: its colours, all changed together. */
  palettes?: { palette: ChalkLeePalette | null; preview(palette: ChalkLeePalette | null | undefined): void; apply(palette: ChalkLeePalette | null): void };
  /** Question numbers and answers only matter to a document with questions. */
  hasQuestions: boolean;
  /** The row whose choices show, kept by the editor so they still show when the properties come back. */
  open: ChalkLeeDocumentStylePart | null;
  onOpenChange(open: ChalkLeeDocumentStylePart | null): void;
  /** 排版: a kind chosen from the list is picked as a click on the paper picks it; a box kind at its first box. */
  onPickKind?(kind: string, label: string, at?: number): void;
  /** A kind to open, as a click on a class's question on a template's sample paper asks; a new object each time. */
  openKind?: { key: string | null } | null;
  onHeadingPreview(css: string | null): void;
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
  onAddTemplateBox?(options: { label: string; forQuestions: boolean }): void;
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
  const fontSummary = shownBody.cssFontFaces ? ["自定义"] : [ownChinese && chalkLeeChineseFontLabel(ownChinese), ownLatin && chalkLeeLatinFontLabel(ownLatin)];
  const bodySummary = [...fontSummary, shownSize != null && chalkLeeBodyFontSizeLabel(shownSize)]
    .filter(Boolean).join(" ") || null;
  // The special paragraphs most papers have a use for are always there to be given a look before any is written; the
  // others once the paper has one.
  // 副标题 is listed with the headings, under 大标题.
  const roles = [...new Set([...COMMON_ROLE_KEYS, ...chalkLeeRoleKeys(editor.state.doc)])].filter(key => key !== SUBTITLE);
  // A paper lists the heading levels it uses, each a thing to click on it; a template sets them all. Every paper has
  // 一类、二类、三类题, and any class it added after them.
  const doc = editor.state.doc;
  const categories = useMemo(() => chalkLeeDocumentCategories(doc).map(category => chalkLeeClassKey(category)), [doc]);
  // 大标题, 标题 1 and 标题 2 (h1 to h3) are always there to set, level by level, and any deeper level the paper uses.
  const headingLevels = template ? [1, 2, 3, 4, 5, 6] : [...new Set([1, 2, 3, ...chalkLeeHeadingLevelsIn(doc)])].sort((a, b) => a - b);
  const boxKinds = useMemo(() => template ? [] : chalkLeeBoxKinds(doc), [doc, template]);
  // 表格 is there once the paper has a table, and in a template, which sets how its papers' tables are drawn.
  const hasTables = useMemo(() => {
    if (template) return true;
    let found = false;
    doc.descendants(node => { if (found) return false; if (node.type.name === "table") { found = true; return false; } return !node.isTextblock; });
    return found;
  }, [doc, template]);
  const styleRows = (title: string, keys: readonly string[], lead?: ReactNode, addCategory = false, trail?: ReactNode) => <ChalkLeeStyleRows editor={editor} body={documentBody} css={design?.css} title={title}
    items={keys.map(key => ({ key, name: chalkLeeStyleKeyLabel(key, layout?.styles) }))} lead={lead} trail={trail} onPick={onPickKind} addCategory={addCategory} openRequest={openKind}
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
        <ChalkLeeBodyStyles body={documentBody} defaultFonts={defaultFonts} css={design?.css} onChange={onBodyChange} />
        <ChalkLeeBodyParagraph editor={editor} />
      </>) },
    ...(hasTables ? { tables: { name: "表格", title: "表格样式", Icon: Table2, current: CHALKLEE_TABLE_LOOKS.find(item => item.id === (layout.tableStyle?.look ?? "grid"))?.name,
      choices: () => withAsk("表格", <ChalkLeeTableStyles editor={editor} layout={layout} css={design?.css} onPreview={onTablePreview} />) } } : {}),
    ...(hasQuestions ? {
      numbers: { name: "题号", Icon: Hash, current: chalkLeeCurrentQuestionNumberingPreset(layout.questionNumbering, design?.css)?.name,
        choices: () => withAsk("题号", <ChalkLeeQuestionNumberingStyles editor={editor} numbering={layout.questionNumbering} css={design?.css} onPreview={onNumberingPreview} />) },
      solutions: { name: "答案解析", title: "答案解析样式", Icon: CircleCheck, current: chalkLeeCurrentSolutionPreset(design?.css)?.name,
        choices: () => withAsk("答案和解析", <ChalkLeeSolutionStyles editor={editor} />) }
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
  // Each framed type by its name, and its look where that is a name of its own (网格), not a title it prints.
  const frameLayout = doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const named = (kind: { style: string | null; look: string; name: string }) => kind.look !== kind.name && kind.look !== "默认"
    && kind.look !== (kind.style ? frameLayout?.boxStyles?.[kind.style]?.frame?.label?.trim() : undefined);

  // 知识 first, as in the type menu.
  const frameRows = onPickKind && !template && boxKinds.length ? [...boxKinds].sort((a, b) => Number(b.word === CHALKLEE_KNOWLEDGE_WORD) - Number(a.word === CHALKLEE_KNOWLEDGE_WORD)).map(kind => (
    <button key={kind.key} type="button" className="chalklee-property-row chalklee-property-link" onClick={() => onPickKind(kind.key, kind.name, kind.position)}>
      <span>{kind.name}</span>
      {named(kind) ? <small>{kind.look}</small> : null}
      <ChevronRight size={14} aria-hidden="true" />
    </button>
  )) : null;
  // A template's framed types, each matched by its title when the template is applied, and a way to add one.
  const templateTypeRows = templateBoxes?.length ? <>
    {templateBoxes.map(box => (
      <button key={box.id} ref={element => { boxRows.current[box.id] = element; }} type="button" className="chalklee-property-row chalklee-property-link"
        title={chalkLeeBoxMatchDescription(box.label, box.isDefault, box.keywords)}
        onMouseEnter={() => onHoverBox?.(box.id)} onMouseLeave={() => onHoverBox?.(null)}
        onFocus={() => onHoverBox?.(box.id)} onBlur={() => onHoverBox?.(null)}
        onClick={() => { onHoverBox?.(null); boxMoved.current = "in"; onOpenBoxChange?.(box.id); }}>
        <span>{box.label}</span>
        {box.styleLabel !== box.label ? <small>{box.styleLabel}</small> : null}
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    ))}
    {onAddTemplateBox ? <TemplateBoxCreator existingLabels={existingBoxLabels} onAdd={onAddTemplateBox} /> : null}
  </> : null;
  const specialLead = frameRows ?? templateTypeRows;
  return <>
    {template && askAssistant ? <div className="chalklee-template-ask">
      <ChalkLeeStyleAsk placeholders={TEMPLATE_ASK_PLACEHOLDERS} label="描述想要的修改，由 ChalkLee AI 调整模板"
        onAsk={wish => askAssistant(`调整当前模板样式：${wish}`)} />
    </div> : null}
    {/* Every kind with a look of its own is one step from here, listed under its group as on the paper; first what the
        whole of it takes, the template and the body text the rest is sized from. */}
    <section className="chalklee-property-group chalklee-document-styles" aria-label="全文">
      <header>全文</header>
      <div className="chalklee-property-card">
        {parts.layout && !templateListed ? row("layout") : null}
        {row("body")}
        {parts.tables ? row("tables") : null}
        {palettes ? <ChalkLeePalettes palette={palettes.palette} native={null} onPreview={palettes.preview} onPick={palettes.apply} /> : null}
      </div>
      {shown ? <InspectorSubpage ref={subpage} page="document" title={parts[shown]!.title ?? parts[shown]!.name} action={parts[shown]!.action} onBack={back}>{parts[shown]!.choices()}</InspectorSubpage> : null}
    </section>
    {styleRows("标题", headingLevels.flatMap(level => level === 1 ? ["h1", SUBTITLE] : [`h${level}`]), row("headings", "整套样式"))}
    {/* Each class, whose page sets how it numbers its questions, the looks of its stems, options, answers and analyses
        and how its answers are marked — 一类题's being the paper's own, which the other classes start from. */}
    {hasQuestions ? styleRows("题目", categories, undefined, true) : null}
    {/* 特殊段落: paragraphs written for something (导语, 注释, 引用). */}
    {styleRows("特殊段落", roles)}
    {/* 栏目: the named blocks of a handout (知识, 学习目标, 注意, 方法), each kind one look — on a paper in 排版 each it
        has, picked as a click on one of them picks it; in a template each it gives a look to. */}
    {specialLead ? <section className="chalklee-inspector-section" aria-label="栏目">
      <header><strong>栏目</strong></header>
      <div className="chalklee-property-card">{specialLead}</div>
    </section> : null}
    {openBox ? <InspectorSubpage ref={boxSubpage} page="document" title={openBox.label} onBack={backBox}>
      <TemplateBoxSubpageHeader box={openBox} existingLabels={existingBoxLabels}
        onRename={onRenameTemplateBox ? next => onRenameTemplateBox(openBox.id, next) : undefined}
        onDelete={onDeleteTemplateBox ? () => onDeleteTemplateBox(openBox.id) : undefined}
        onChangeKeywords={onChangeTemplateBoxKeywords ? next => onChangeTemplateBoxKeywords(openBox.id, next) : undefined} />
      <ChalkLeeBoxProperties key={openBox.id} editor={editor} boxId={openBox.id}
        onPreview={style => onBoxPreview?.(openBox.id, style)} onNotice={onNotice} />
    </InspectorSubpage> : null}
  </>;
}

/** Shows how a box type matches document boxes on template apply, with editable keywords and rename/delete for named box types. */
function TemplateBoxSubpageHeader({ box, existingLabels, onRename, onDelete, onChangeKeywords }: {
  box: ChalkLeeTemplateBoxItem;
  existingLabels: readonly string[];
  onRename?(nextLabel: string): void;
  onDelete?(): void;
  onChangeKeywords?(keywords: readonly string[]): void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(box.label);
  const [error, setError] = useState<string | null>(null);
  const [addingKeyword, setAddingKeyword] = useState(false);
  const [keywordDraft, setKeywordDraft] = useState("");
  const keywordInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setRenaming(false); setDraft(box.label); setError(null);
    setAddingKeyword(false); setKeywordDraft("");
  }, [box.id, box.label]);
  useLayoutEffect(() => { if (addingKeyword) keywordInputRef.current?.focus(); }, [addingKeyword]);

  const commit = () => {
    const trimmed = draft.replace(/\s+/g, " ").trim();
    if (trimmed === box.label) { setRenaming(false); setError(null); return; }
    const problem = validateTemplateBoxName(trimmed, existingLabels, box.label);
    if (problem) { setError(problem); return; }
    setRenaming(false);
    setError(null);
    onRename?.(trimmed);
  };
  const commitKeyword = () => {
    const added = parseTemplateBoxKeywords(keywordDraft);
    setKeywordDraft("");
    setAddingKeyword(false);
    if (!added.length) return;
    onChangeKeywords?.([...box.keywords, ...added]);
  };
  const removeKeyword = (word: string) => {
    onChangeKeywords?.(box.keywords.filter(item => item !== word));
  };

  return (
    <div className="chalklee-template-box-meta">
      <div className="chalklee-property-card">
        {!box.isDefault && (onRename || onDelete) ? (
          renaming ? (
            <form className="chalklee-template-box-rename-form" onSubmit={event => { event.preventDefault(); commit(); }}>
              <input value={draft} maxLength={TEMPLATE_BOX_NAME_LIMIT} autoFocus aria-label="名称"
                onFocus={event => event.currentTarget.select()}
                onChange={event => { setDraft(event.target.value); setError(null); }}
                onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setRenaming(false); setDraft(box.label); setError(null); } }} />
              <button type="submit" aria-label="确认改名" title="确认改名"><Check size={14} /></button>
              <button type="button" aria-label="取消改名" title="取消" onClick={() => { setRenaming(false); setDraft(box.label); setError(null); }}><X size={14} /></button>
            </form>
          ) : (
            <div className="chalklee-property-row chalklee-template-box-actions-row">
              <SquareMenu size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{box.label}</span>
              {onRename ? <button type="button" className="chalklee-template-box-action" title="改名" onClick={() => { setDraft(box.label); setError(null); setRenaming(true); }}>
                <PencilLine size={13} aria-hidden="true" />改名
              </button> : null}
              {onDelete ? <button type="button" className="chalklee-template-box-action danger" title="从模板删除这一种（这类标题将改用默认栏目样式）" onClick={onDelete}>
                <Trash2 size={13} aria-hidden="true" />删除
              </button> : null}
            </div>
          )
        ) : null}
        {error ? <p className="chalklee-template-box-error" role="alert">{error}</p> : null}
        {box.isDefault ? (
          <p className="chalklee-template-box-rule">{chalkLeeBoxMatchDescription(box.label, true)}</p>
        ) : (
          <div className="chalklee-template-box-keywords">
            <span className="chalklee-template-box-keywords-caption">
              {box.keywords.length ? `套用时标题为“${box.label}”或含以下词的栏目用这个样式` : `套用时标题为“${box.label}”的栏目用这个样式`}
            </span>
            <div className="chalklee-template-box-keyword-list">
              {box.keywords.map(word => (
                <span key={word} className="chalklee-template-box-keyword-chip">
                  <span>{word}</span>
                  {onChangeKeywords ? <button type="button" aria-label={`移除关键词“${word}”`} title={`移除“${word}”`} onClick={() => removeKeyword(word)}>
                    <X size={11} aria-hidden="true" />
                  </button> : null}
                </span>
              ))}
              {onChangeKeywords && box.keywords.length < CHALKLEE_BOX_KEYWORD_LIMIT ? (
                addingKeyword ? (
                  <input ref={keywordInputRef} className="chalklee-template-box-keyword-input" value={keywordDraft}
                    maxLength={CHALKLEE_BOX_KEYWORD_MAX_LENGTH * 3}
                    aria-label="添加匹配关键词" placeholder="关键词，回车添加"
                    onChange={event => setKeywordDraft(event.target.value)}
                    onBlur={commitKeyword}
                    onKeyDown={event => {
                      if (event.key === "Enter") { event.preventDefault(); commitKeyword(); }
                      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setKeywordDraft(""); setAddingKeyword(false); }
                    }} />
                ) : (
                  <button type="button" className="chalklee-template-box-keyword-add" title="添加更多可匹配的标题关键词（支持顿号或逗号分隔多个）" onClick={() => setAddingKeyword(true)}>
                    <Plus size={11} aria-hidden="true" />添加词
                  </button>
                )
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const SUBTITLE = "role.subtitle";
const COMMON_ROLE_KEYS = [SUBTITLE, "role.note", "role.quote"];

/** Inline creator at the foot of the template's 特殊段落 card: type any name or one-click a missing common one. */
function TemplateBoxCreator({ existingLabels, onAdd }: {
  existingLabels: readonly string[];
  onAdd(options: { label: string; forQuestions: boolean }): void;
}) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (open) inputRef.current?.focus(); }, [open]);

  const existingKinds = new Set(existingLabels.map(item => chalkLeeLabelKind(item)).filter(Boolean));
  const missingStandard = CHALKLEE_STANDARD_SAMPLE_BOXES.filter(item => !existingLabels.includes(item.label) && !existingKinds.has(item.kind));

  const reset = () => { setOpen(false); setLabel(""); setError(null); };
  const submit = () => {
    const problem = validateTemplateBoxName(label, existingLabels);
    if (problem) { setError(problem); return; }
    const cleaned = label.replace(/\s+/g, " ").trim();
    reset();
    onAdd({ label: cleaned, forQuestions: false });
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
            <button key={item.label} type="button" onClick={() => { reset(); onAdd({ label: item.label, forQuestions: item.forQuestions }); }}>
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
