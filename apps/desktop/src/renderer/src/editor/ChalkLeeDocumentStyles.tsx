import type { Editor } from "@tiptap/core";
import type { ChalkLeeDesign, ChalkLeeQuestionNumbering, ChalkLeeTextAppearance } from "@chalklee/format";
import { Fragment, useLayoutEffect, useRef, type ReactNode } from "react";
import { ChevronDown, ChevronRight, CircleCheck, Hash, Heading, LayoutTemplate, ListTree, type LucideIcon } from "lucide-react";
import { chalkLeeCurrentHeadingPreset } from "../../../shared/document/headingPresets";
import { chalkLeeCurrentQuestionNumberingPreset } from "../../../shared/document/paperPresets";
import { chalkLeeCurrentSolutionPreset } from "../../../shared/document/solutionPresets";
import { ChalkLeeHeadingNumbering, ChalkLeeHeadingStyles } from "./ChalkLeeHeadingStyles";
import { ChalkLeeLayoutGallery, type ChalkLeeDocumentLooks } from "./ChalkLeeLayoutGallery";
import { ChalkLeeQuestionNumberingStyles } from "./ChalkLeeQuestionNumbering";
import { ChalkLeeSolutionStyles } from "./ChalkLeeSolutionStyles";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { revealOpenedChoices } from "./revealOpened";

export type ChalkLeeDocumentStylePart = "layout" | "headings" | "numbers" | "solutions";

/**
 * “样式” in the document properties: every look of the whole document in one place, each a row with the look in use
 * that opens its choices in place, one at a time, so the pane stays short. 版式 sets them all together; the rows
 * after it change one part of it. They are here, and not with a heading or a question, because choosing one changes
 * every heading, question number or answer of the document: what a single heading chooses is its level, in the
 * toolbar.
 */
export function ChalkLeeDocumentStyles({ editor, design, layout, body, looks, hasQuestions, open, onOpenChange, onHeadingPreview, onNumberingPreview, onNotice }: {
  editor: Editor;
  design: ChalkLeeDesign | undefined;
  layout: ChalkLeeEditorLayout;
  body: ChalkLeeTextAppearance;
  /** The whole look, chosen from the layouts. */
  looks?: ChalkLeeDocumentLooks;
  /** Question numbers and answers only matter to a document with questions. */
  hasQuestions: boolean;
  /** The row opened, kept by the editor so it stays open while the properties are away. */
  open: ChalkLeeDocumentStylePart | null;
  onOpenChange(open: ChalkLeeDocumentStylePart | null): void;
  onHeadingPreview(css: string | null): void;
  onNumberingPreview(numbering: ChalkLeeQuestionNumbering | null): void;
  onNotice(text: string): void;
}) {
  const section = useRef<HTMLElement>(null);
  const opened = useRef(false);
  useLayoutEffect(() => {
    if (!opened.current) return;
    opened.current = false;
    revealOpenedChoices(section.current?.querySelector<HTMLElement>('[aria-expanded="true"]') ?? null);
  }, [open]);
  const toggle = (part: ChalkLeeDocumentStylePart) => {
    opened.current = open !== part;
    onOpenChange(open === part ? null : part);
  };
  const row = (part: ChalkLeeDocumentStylePart, name: string, Icon: LucideIcon, current: string | null | undefined, choices: () => ReactNode) => {
    const expanded = open === part;
    return <Fragment key={part}>
      <button type="button" className="chalklee-property-row chalklee-property-link" aria-expanded={expanded} onClick={() => toggle(part)}>
        <Icon size={16} strokeWidth={1.75} aria-hidden="true" /><span>{name}</span>
        {/* A look ChalkLee AI wrote, or one level formatted by hand, is none of the choices. */}
        <small>{current ?? "自定义"}</small>
        {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
      </button>
      {expanded ? <div className="chalklee-style-choices" role="group" aria-label={`${name}样式`}>{choices()}</div> : null}
    </Fragment>;
  };
  return <section ref={section} className="chalklee-property-group chalklee-document-styles" aria-label="样式">
    <header>样式</header>
    <div className="chalklee-property-card">
      {looks ? row("layout", "版式", LayoutTemplate, looks.current, () => <ChalkLeeLayoutGallery looks={looks} />) : null}
      {row("headings", "标题", Heading, chalkLeeCurrentHeadingPreset(design?.css)?.name,
        () => <ChalkLeeHeadingStyles editor={editor} design={design} layout={layout} body={body} onPreview={onHeadingPreview} onNotice={onNotice} />)}
      <div className="chalklee-property-row">
        <ListTree size={16} strokeWidth={1.75} aria-hidden="true" /><span>标题编号</span>
        <ChalkLeeHeadingNumbering editor={editor} layout={layout} onNotice={onNotice} />
      </div>
      {hasQuestions ? <>
        {row("numbers", "题号", Hash, chalkLeeCurrentQuestionNumberingPreset(layout.questionNumbering)?.name,
          () => <ChalkLeeQuestionNumberingStyles editor={editor} numbering={layout.questionNumbering} onPreview={onNumberingPreview} />)}
        {row("solutions", "答案解析", CircleCheck, chalkLeeCurrentSolutionPreset(design?.css)?.name, () => <ChalkLeeSolutionStyles editor={editor} />)}
      </> : null}
    </div>
  </section>;
}
