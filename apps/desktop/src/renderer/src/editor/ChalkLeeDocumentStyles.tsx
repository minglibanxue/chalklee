import type { Editor } from "@tiptap/core";
import type { ChalkLeeDesign, ChalkLeeQuestionNumbering, ChalkLeeTextAppearance } from "@chalklee/format";
import { Fragment, type ReactNode } from "react";
import { ChevronDown, ChevronRight, CircleCheck, Hash, Heading, type LucideIcon } from "lucide-react";
import { chalkLeeCurrentHeadingPreset } from "../../../shared/document/headingPresets";
import { chalkLeeCurrentQuestionNumberingPreset } from "../../../shared/document/paperPresets";
import { chalkLeeCurrentSolutionPreset } from "../../../shared/document/solutionPresets";
import { ChalkLeeHeadingStyles } from "./ChalkLeeHeadingStyles";
import { ChalkLeeQuestionNumberingStyles } from "./ChalkLeeQuestionNumbering";
import { ChalkLeeSolutionStyles } from "./ChalkLeeSolutionStyles";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

export type ChalkLeeDocumentStylePart = "headings" | "numbers" | "solutions";

/**
 * “样式” in the document properties: the looks that belong to the whole document, each a row with the look in use
 * that opens its presets in place. They are here, and not with a heading or a question, because choosing one changes
 * every heading, question number or answer of the document.
 */
export function ChalkLeeDocumentStyles({ editor, design, layout, body, hasQuestions, open, onOpenChange, onHeadingPreview, onNumberingPreview, onNotice }: {
  editor: Editor;
  design: ChalkLeeDesign | undefined;
  layout: ChalkLeeEditorLayout;
  body: ChalkLeeTextAppearance;
  /** Question numbers and answers only matter to a document with questions. */
  hasQuestions: boolean;
  /** The rows opened, kept by the editor so they stay open while the properties are away. */
  open: readonly ChalkLeeDocumentStylePart[];
  onOpenChange(open: ChalkLeeDocumentStylePart[]): void;
  onHeadingPreview(css: string | null): void;
  onNumberingPreview(numbering: ChalkLeeQuestionNumbering | null): void;
  onNotice(text: string): void;
}) {
  const parts: Array<{ part: ChalkLeeDocumentStylePart; name: string; Icon: LucideIcon; current: string | undefined; choices: () => ReactNode }> = [
    { part: "headings", name: "标题", Icon: Heading, current: chalkLeeCurrentHeadingPreset(design?.css)?.name,
      choices: () => <ChalkLeeHeadingStyles editor={editor} design={design} layout={layout} body={body} onPreview={onHeadingPreview} onNotice={onNotice} /> },
    ...hasQuestions ? [
      { part: "numbers" as const, name: "题号", Icon: Hash, current: chalkLeeCurrentQuestionNumberingPreset(layout.questionNumbering)?.name,
        choices: () => <ChalkLeeQuestionNumberingStyles editor={editor} numbering={layout.questionNumbering} onPreview={onNumberingPreview} /> },
      { part: "solutions" as const, name: "答案解析", Icon: CircleCheck, current: chalkLeeCurrentSolutionPreset(design?.css)?.name,
        choices: () => <ChalkLeeSolutionStyles editor={editor} /> }
    ] : []
  ];
  const toggle = (part: ChalkLeeDocumentStylePart) => onOpenChange(open.includes(part) ? open.filter(item => item !== part) : [...open, part]);
  return <section className="chalklee-property-group chalklee-document-styles" aria-label="样式">
    <header>样式</header>
    <div className="chalklee-property-card">
      {parts.map(({ part, name, Icon, current, choices }) => {
        const expanded = open.includes(part);
        return <Fragment key={part}>
          <button type="button" className="chalklee-property-row chalklee-property-link" aria-expanded={expanded} onClick={() => toggle(part)}>
            <Icon size={16} strokeWidth={1.75} aria-hidden="true" /><span>{name}</span>
            {/* A look ChalkLee AI wrote, or one level formatted by hand, is none of the presets. */}
            <small>{current ?? "自定义"}</small>
            {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          </button>
          {expanded ? <div className="chalklee-style-choices" role="group" aria-label={`${name}样式`}>{choices()}</div> : null}
        </Fragment>;
      })}
    </div>
  </section>;
}
