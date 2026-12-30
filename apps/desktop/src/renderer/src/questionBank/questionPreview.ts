import { CHALKLEE_CIRCLED_NUMBER_MAX, chalkLeeQuestionLabelValue, isChalkLeeNumberedCategory } from "@chalklee/format";
import { getSchema, type JSONContent } from "@tiptap/core";
import type { Node as PaperNode, Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { EditorView, type NodeView } from "@tiptap/pm/view";
import { chalkLeeExtensions } from "../editor/editorSchema";
import { readOnlyMathView } from "../editor/mathNodeView";
import { chalkLeeMathPunctuationDecorations } from "../editor/mathPunctuation";
import { chalkLeeQuestionTypeMark, chalkLeeQuestionTypePlugin } from "../editor/questionTypeMarks";
import { chalkLeeEqualsPlugin } from "../editor/equalsLayout";
import { chalkLeeTabStopsPlugin } from "../editor/tabStops";
import { chalkLeeSearchDecorations, type ChalkLeeSearchTerms } from "../editor/searchHighlight";

/** Text and formulas use the paper schema directly. Interactive objects,
 * annotations and groups still need their full editor node views. */
export function canPreviewQuestion(content: JSONContent) {
  const question = content.content?.[0];
  if (question?.type !== "question" || content.attrs?.runtimeDesign?.css) return false;
  const attrs = question.attrs;
  if (attrs?.note || attrs?.sourceBlankId || attrs?.citation || attrs?.answerSpace) return false;
  // Numbered categories and stems without an opening paragraph use the editor's dedicated number layout.
  if (attrs?.number?.mode === "fixed" && (isChalkLeeNumberedCategory(attrs.category) || attrs.ownLook
    || question.content?.[0]?.content?.[0]?.type !== "paragraph")) return false;
  return question.content?.every(region =>
    (region.type === "questionStem" || region.type === "questionAnswer" || region.type === "questionAnalysis")
    && region.content?.every(block => block.type === "blockMath" || block.type === "paragraph"
      && block.content?.every(child => child.type === "text" || child.type === "mathInline" || child.type === "hardBreak")));
}

function questionView(node: PaperNode, view: EditorView): NodeView {
  const dom = document.createElement("div");
  dom.className = "react-renderer node-question";
  const section = document.createElement("section");
  section.className = "chalklee-question-object";
  const mark = chalkLeeQuestionTypeMark(view.state, node.attrs.id);
  Object.assign(section.dataset, {
    nodeViewWrapper: "", nodeId: node.attrs.id, chalkleeQuestion: "", questionNumberMode: "none",
    stemEmpty: "false", sourceBlank: "false", inlineNumber: "false", materialNumber: "false", linkedPlaceholder: "false"
  });
  const number = node.attrs.number;
  if (number?.mode === "fixed") {
    section.dataset.questionNumberMode = "fixed";
    const label = String(number.label).trim();
    const value = chalkLeeQuestionLabelValue(label);
    if (value === null) {
      section.dataset.numberWritten = "true";
      section.style.setProperty("--chalklee-number-text", JSON.stringify(label));
    } else {
      if (value > CHALKLEE_CIRCLED_NUMBER_MAX) section.dataset.numberLarge = "true";
      section.style.setProperty("--chalklee-number-value", String(value));
    }
  }
  if (node.attrs.styleRef) section.dataset.questionStyle = node.attrs.styleRef;
  if (mark?.role) section.dataset.questionRole = mark.role;
  if (mark?.type) section.dataset.questionType = mark.type;
  section.style.whiteSpace = "normal";
  for (const [key, value] of Object.entries(node.attrs.runtimeStyle ?? {})) {
    if (key.startsWith("--")) section.style.setProperty(key, String(value));
    else Object.assign(section.style, { [key]: value });
  }
  const body = document.createElement("div");
  body.className = "chalklee-question-object-content";
  body.dataset.nodeViewContent = "";
  body.style.whiteSpace = "pre-wrap";
  const contentDOM = document.createElement("div");
  contentDOM.dataset.nodeViewContentReact = "";
  contentDOM.style.whiteSpace = "inherit";
  body.append(contentDOM);
  section.append(body);
  dom.append(section);
  return { dom, contentDOM };
}

let schema: Schema | undefined;
export function mountQuestionPreview(host: HTMLElement, content: JSONContent, highlight: ChalkLeeSearchTerms) {
  schema ??= getSchema(chalkLeeExtensions);
  const doc = schema.nodeFromJSON(content);
  const hits = chalkLeeSearchDecorations(doc, doc.firstChild!.attrs.id, highlight);
  const decorations = hits.add(doc, chalkLeeMathPunctuationDecorations(doc));
  const view = new EditorView(host, {
    state: EditorState.create({ doc, plugins: [chalkLeeQuestionTypePlugin(), chalkLeeTabStopsPlugin(), chalkLeeEqualsPlugin()] }),
    editable: () => false,
    attributes: { class: "chalklee-editor-content", "aria-label": "题目内容" },
    handleDOMEvents: { mousedown: () => true },
    nodeViews: { question: questionView, mathInline: readOnlyMathView, blockMath: readOnlyMathView },
    decorations: () => decorations
  });
  return { view, hits };
}
