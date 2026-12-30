import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Eye, EyeOff } from "lucide-react";
import { createContext, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { questionBlockRenderer } from "../questionBank/QuestionBankContent";
import { appSelectMenuPosition } from "../ui/appSelectBehavior";
import { hideManualPopover, showManualPopover } from "../ui/manualPopover";
import { findChalkLeeQuestionContext } from "./editorContext";
import { chalkLeeQuestionWithSolutions } from "./groupSolutions";
import { ChalkLeeImageDisplayContext } from "./imageDisplayUrls";
import { hasSolutionContent } from "./paperSolutions";
import { onPress } from "./press";
import { chalkLeeQuestionShownLabels } from "./questionNames";

/** Only the active student paper offers a preview, never a card or an output surface. */
export const StudentSolutionPreviewContext = createContext(false);

/** Keep the options and all the visible parts of a group with their stem. */
export function studentSolutionPosition(
  column: Pick<DOMRect, "left" | "right" | "bottom">, tool: Pick<DOMRect, "top" | "bottom">,
  viewport: { width: number; height: number }, width: number, height: number,
  view?: Pick<DOMRect, "left" | "right">
) {
  const bounds = { left: column.left, width, top: tool.top, bottom: Math.max(tool.bottom, column.bottom) };
  const position = appSelectMenuPosition(bounds, viewport, height, width, 420);
  if (position.maxHeight >= Math.min(height, 120)) return position;

  // A tall question can occupy the whole view. Use the space beside it if
  // available, otherwise leave its start and the collapse button in sight.
  const gap = 8;
  const right = column.right + gap;
  const left = column.left - gap - width;
  const beside = right + width <= (view?.right ?? viewport.width) - gap ? right
    : left >= (view?.left ?? 0) + gap ? left : null;
  const space = Math.max(0, viewport.height - tool.bottom - 2 * gap);
  const maxHeight = beside === null ? Math.min(240, space / 2) : Math.min(420, space);
  return { ...position, left: beside ?? position.left, maxHeight,
    top: beside === null ? viewport.height - gap - Math.min(height, maxHeight) : tool.bottom + gap };
}

function solutionRows(question: ProseMirrorNode) {
  const rows: { region: ProseMirrorNode; part?: string }[] = [];
  const add = (owner: ProseMirrorNode, part?: string) => {
    for (const region of owner.children) {
      if ((region.type.name === "questionAnswer" || region.type.name === "questionAnalysis") && hasSolutionContent(region)) {
        rows.push({ region, part });
      }
    }
  };
  add(question);
  const parts = question.children.find(child => child.type.name === "subQuestionList");
  parts?.forEach(part => { if (part.type.name === "question") add(part, part.attrs.id); });
  return rows;
}

export function StudentSolutionButton({ editor, question, resolved }: {
  editor: Editor; question: ProseMirrorNode; resolved?: ProseMirrorNode;
}) {
  const enabled = useContext(StudentSolutionPreviewContext);
  if (!enabled) return null;
  const rows = solutionRows(resolved ?? chalkLeeQuestionWithSolutions(editor.state.doc, question));
  if (!rows.length) return null;
  const name = rows.some(row => row.region.type.name === "questionAnswer") ? "答案" : "解析";
  return <SolutionToggle key={question.attrs.id} editor={editor} questionId={question.attrs.id} name={name} />;
}

function SolutionToggle({ editor, questionId, name }: { editor: Editor; questionId: string; name: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const images = useContext(ChalkLeeImageDisplayContext);

  useLayoutEffect(() => {
    const anchor = button.current, panel = card.current;
    if (!open || !anchor || !panel) return;
    const close = () => setOpen(false);
    const paper = anchor.closest(".chalklee-paper");
    const question = anchor.closest<HTMLElement>(".chalklee-question-object")!;
    const bar = anchor.parentElement!;
    const scroller = paper?.closest(".chalklee-editor-scroll");
    showManualPopover(panel);
    const place = () => {
      // The union of a question's fragments can span an entire sheet. Use the column with its toolbar.
      const tool = bar.getBoundingClientRect();
      const column = question.getClientRects()[0];
      const view = scroller?.getBoundingClientRect();
      if (!column || !tool.width || (view && (tool.bottom <= view.top || tool.top >= view.bottom))) { close(); return; }
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const width = Math.min(460, Math.max(280, column.width), viewport.width - 16);
      panel.style.width = width + "px";
      const pos = studentSolutionPosition(column, tool, viewport, width, panel.scrollHeight + 2, view);
      panel.style.left = pos.left + "px";
      panel.style.top = pos.top + "px";
      panel.style.maxHeight = pos.maxHeight + "px";
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(panel);
    resize.observe(question);
    const outside = (event: Event) => {
      if (event.target instanceof Node && (anchor.contains(event.target) || panel.contains(event.target))) return;
      close();
    };
    const stop = onPress(window, outside);
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (panel.contains(document.activeElement)) anchor.focus({ preventScroll: true });
      close();
    };
    window.addEventListener("keydown", key, true);
    scroller?.addEventListener("scroll", place);
    window.addEventListener("resize", close);
    window.addEventListener("focusin", outside, true);
    paper?.addEventListener("chalklee:viewport-change", place);
    paper?.addEventListener("chalklee:pagination-change", place);
    editor.on("selectionUpdate", close);
    editor.on("update", close);
    return () => {
      stop();
      resize.disconnect();
      window.removeEventListener("keydown", key, true);
      scroller?.removeEventListener("scroll", place);
      window.removeEventListener("resize", close);
      window.removeEventListener("focusin", outside, true);
      paper?.removeEventListener("chalklee:viewport-change", place);
      paper?.removeEventListener("chalklee:pagination-change", place);
      editor.off("selectionUpdate", close);
      editor.off("update", close);
      hideManualPopover(panel);
    };
  }, [editor, open]);

  // Read the live model only while open. Plain text edits need not have republished the node view.
  const doc = editor.state.doc;
  const current = open && findChalkLeeQuestionContext(doc, questionId);
  const blocks = questionBlockRenderer(({ attrs }) => (attrs?.svgText && images?.textPicture(attrs.assetId, attrs.svgText))
    ?? images?.getAsset(attrs?.assetId));
  return <>
    <button type="button" ref={button} className="text chalklee-solution-toggle" aria-expanded={open}
      aria-controls={open ? id : undefined} onMouseDown={event => event.preventDefault()}
      onClick={event => { event.stopPropagation(); setOpen(value => !value); }}>
      <Eye size={15} aria-hidden="true" /><EyeOff size={15} aria-hidden="true" />{open ? "收起" : "查看"}{name}
    </button>
    {current && createPortal(<div ref={card} id={id} className="chalklee-solution-preview question-bank-rich"
      role="region" aria-label={current.label + "答案与解析"} tabIndex={0}
      onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}
      onKeyDown={event => event.stopPropagation()}>
      {solutionRows(chalkLeeQuestionWithSolutions(doc, current.node)).map(({ region, part }) => {
        const label = part && chalkLeeQuestionShownLabels(doc).get(part);
        const answer = region.type.name === "questionAnswer";
        return <div className="chalklee-solution-row" key={region.attrs.id}>
          <span>{label && `（${label}）`}{answer ? "答案" : "解析"}{region.attrs.origin === "ai" && "（AI）"}</span>
          <div>{blocks(region.toJSON().content)}</div>
        </div>;
      })}
    </div>, editor.view.dom.closest(".chalklee-editor-pane") ?? document.body)}
  </>;
}
