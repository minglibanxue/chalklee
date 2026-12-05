import type { Editor } from "@tiptap/core";
import type { ChalkLeeDesign, ChalkLeeQuestionNumbering, ChalkLeeTextAppearance } from "@chalklee/format";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { ChevronRight, CircleCheck, Hash, Heading, LayoutTemplate, Pilcrow, type LucideIcon } from "lucide-react";
import { chalkLeeCurrentHeadingPreset } from "../../../shared/document/headingPresets";
import { chalkLeeCurrentQuestionNumberingPreset } from "../../../shared/document/paperPresets";
import { chalkLeeCurrentSolutionPreset } from "../../../shared/document/solutionPresets";
import { ChalkLeeStyleAsk } from "./ChalkLeeBoxProperties";
import { ChalkLeeBodyStyles } from "./ChalkLeeBodyStyles";
import { chalkLeeBodyFontSizeLabel, chalkLeeShownBody, type ChalkLeeBodyPatch } from "./bodySettings";
import { chalkLeeChineseFontLabel, chalkLeeDocumentChineseFont, chalkLeeDocumentLatinFont, chalkLeeLatinFontLabel } from "./latinFont";
import { ChalkLeeHeadingStyles } from "./ChalkLeeHeadingStyles";
import { ChalkLeeLayoutGallery, type ChalkLeeDocumentLooks } from "./ChalkLeeLayoutGallery";
import { ChalkLeeQuestionNumberingStyles } from "./ChalkLeeQuestionNumbering";
import { ChalkLeeSolutionStyles } from "./ChalkLeeSolutionStyles";
import { useChalkLeeInspector } from "./inspectorContext";
import { arriveAtSubpage, InspectorSubpage } from "./InspectorSubpage";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

export type ChalkLeeDocumentStylePart = "layout" | "headings" | "body" | "numbers" | "solutions";

/**
 * “样式” in the document properties: every look of the whole document in one place, each a row naming the look in use
 * that opens its choices on a page of their own over the document's, so the pane stays short and nothing in it moves.
 * 模板 sets them all together; the rows after it change one part of it. They are here, and not with a heading or a
 * question, because choosing one changes every heading, question number or answer of the document: what a single
 * heading chooses is its level, in the toolbar. Each page of looks starts, like 模板's, with a line to describe a look
 * to ChalkLee AI, for one the choices do not have; 正文 is three plain settings and needs none.
 */
export function ChalkLeeDocumentStyles({ editor, design, layout, body, documentBody, onBodyChange, looks, hasQuestions, open, onOpenChange, onHeadingPreview, onNumberingPreview, onNotice }: {
  editor: Editor;
  design: ChalkLeeDesign | undefined;
  layout: ChalkLeeEditorLayout;
  /** The body text as shown, in this computer's default faces where the document chose none. */
  body: ChalkLeeTextAppearance;
  /** The body text as the document saves it, so 正文 tells a face it chose from the computer's default. */
  documentBody: ChalkLeeTextAppearance;
  onBodyChange(patch: ChalkLeeBodyPatch): void;
  /** The whole look, chosen from the layouts. */
  looks?: ChalkLeeDocumentLooks;
  /** Question numbers and answers only matter to a document with questions. */
  hasQuestions: boolean;
  /** The row whose choices show, kept by the editor so they still show when the properties come back. */
  open: ChalkLeeDocumentStylePart | null;
  onOpenChange(open: ChalkLeeDocumentStylePart | null): void;
  onHeadingPreview(css: string | null): void;
  onNumberingPreview(numbering: ChalkLeeQuestionNumbering | null): void;
  onNotice(text: string): void;
}) {
  // No ChalkLee AI on a template's sample paper: its properties come without it.
  const { askAssistant } = useChalkLeeInspector();
  const withAsk = (what: string, choices: ReactNode) => <div className="chalklee-look-choices">
    {askAssistant ? <ChalkLeeStyleAsk onAsk={wish => askAssistant(`给${what}设计一个新样式：${wish}`)} /> : null}
    {choices}
  </div>;
  const shownSize = chalkLeeShownBody(documentBody, design?.css).fontSizePt;
  // A face of its own is named before the size; the default one is the same in every document and goes unsaid.
  // The faces this document chose itself, then its size: what differs from any other document's body here.
  const ownChinese = chalkLeeDocumentChineseFont(documentBody.fontFamilies), ownLatin = chalkLeeDocumentLatinFont(documentBody.fontFamilies);
  const bodySummary = [ownChinese && chalkLeeChineseFontLabel(ownChinese), ownLatin && chalkLeeLatinFontLabel(ownLatin), shownSize != null && chalkLeeBodyFontSizeLabel(shownSize)]
    .filter(Boolean).join(" ") || null;
  const parts: Partial<Record<ChalkLeeDocumentStylePart, { name: string; Icon: LucideIcon; current: string | null | undefined; choices(): ReactNode }>> = {
    ...(looks ? { layout: { name: "模板", Icon: LayoutTemplate, current: looks.current, choices: () => <ChalkLeeLayoutGallery looks={looks} /> } } : {}),
    headings: { name: "标题", Icon: Heading, current: chalkLeeCurrentHeadingPreset(design?.css)?.name,
      choices: () => withAsk("标题", <ChalkLeeHeadingStyles editor={editor} design={design} layout={layout} body={body} onPreview={onHeadingPreview} onNotice={onNotice} />) },
    body: { name: "正文", Icon: Pilcrow, current: bodySummary,
      choices: () => <ChalkLeeBodyStyles body={documentBody} shownFonts={body.fontFamilies} css={design?.css} onChange={onBodyChange} /> },
    ...(hasQuestions ? {
      numbers: { name: "题号", Icon: Hash, current: chalkLeeCurrentQuestionNumberingPreset(layout.questionNumbering, design?.css)?.name,
        choices: () => withAsk("题号", <ChalkLeeQuestionNumberingStyles editor={editor} numbering={layout.questionNumbering} css={design?.css} onPreview={onNumberingPreview} />) },
      solutions: { name: "答案解析", Icon: CircleCheck, current: chalkLeeCurrentSolutionPreset(design?.css)?.name,
        choices: () => withAsk("答案和解析", <ChalkLeeSolutionStyles editor={editor} />) }
    } : {})
  };
  const shown = open && parts[open] ? open : null;
  // A row gone with the last question takes its page with it, so it does not come back with the next one.
  useEffect(() => { if (open && !shown) onOpenChange(null); }, [open, shown, onOpenChange]);
  const rows = useRef<Partial<Record<ChalkLeeDocumentStylePart, HTMLButtonElement | null>>>({});
  const subpage = useRef<HTMLDivElement>(null);
  // Where keyboard focus goes once the page has changed: into the opened page, or back to the row it came from.
  const moved = useRef<"in" | ChalkLeeDocumentStylePart | null>(null);
  useLayoutEffect(() => {
    const to = moved.current;
    moved.current = null;
    if (to === "in") arriveAtSubpage(subpage.current);
    else if (to) rows.current[to]?.focus({ preventScroll: true });
  }, [shown]);
  const back = () => {
    if (subpage.current?.contains(document.activeElement)) moved.current = shown;
    onOpenChange(null);
  };
  const row = (part: ChalkLeeDocumentStylePart) => {
    const { name, Icon, current } = parts[part]!;
    return <button key={part} ref={element => { rows.current[part] = element; }} type="button" className="chalklee-property-row chalklee-property-link"
      onClick={() => { moved.current = "in"; onOpenChange(part); }}>
      <Icon size={16} strokeWidth={1.75} aria-hidden="true" /><span>{name}</span>
      {/* A look ChalkLee AI wrote, or one level formatted by hand, is none of the choices. */}
      <small>{current ?? "自定义"}</small>
      <ChevronRight size={14} aria-hidden="true" />
    </button>;
  };
  return <section className="chalklee-property-group chalklee-document-styles" aria-label="样式">
    <header>样式</header>
    <div className="chalklee-property-card">
      {parts.layout ? row("layout") : null}
      {row("headings")}
      {row("body")}
      {parts.numbers ? row("numbers") : null}
      {parts.solutions ? row("solutions") : null}
    </div>
    {shown ? <InspectorSubpage ref={subpage} page="document" title={parts[shown]!.name} onBack={back}>{parts[shown]!.choices()}</InspectorSubpage> : null}
  </section>;
}
