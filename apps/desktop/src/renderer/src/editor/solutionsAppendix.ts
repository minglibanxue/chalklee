import { Extension, Node, type Editor } from "@tiptap/core";
import { Fragment, Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { chalkLeeSolutionsUnderEach, projectChalkLeeGroupSolutions } from "./groupSolutionContent";
import { CHALKLEE_TRANSIENT_ROOMS_META } from "./transientAnswerSpace";

/**
 * The answers and analysis collected at the end of the paper, as a paper with “文档末尾” prints them: on a page of
 * their own after everything else, under the heading 参考答案与解析, each question's by its number. They are copies the
 * editor lays out and paginates with the paper, shown as they print and never saved, copied or edited: the teacher
 * changes a solution under its question.
 */

/** Stable outline id for the collected solutions section at the end of the paper. */
export const CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID = "chalklee_output_appendix";
/** Dispatched from an appendix entry when the teacher clicks 修改 to jump back and edit its question's solutions. */
export const CHALKLEE_EDIT_APPENDIX_QUESTION_EVENT = "chalklee-edit-appendix-question";
/** Dispatched when the teacher clicks inside the read-only appendix without dragging to copy. */
export const CHALKLEE_APPENDIX_READONLY_NOTICE_EVENT = "chalklee-appendix-readonly-notice";

/** What the end of the paper collects: its heading, and each question's solutions by its id, label and section. */
export type ChalkLeeSolutionsAppendix = {
  title: string;
  answers: boolean;
  analysis: boolean;
  entries: readonly { questionId: string; label: string; section?: { id: string; title: string } }[];
};
export type ChalkLeeSolutionsAppendixSource = (doc: ProseMirrorNode) => ChalkLeeSolutionsAppendix;

type AppendixState = { source: ChalkLeeSolutionsAppendixSource | null };
const appendixKey = new PluginKey<AppendixState>("chalkLeeSolutionsAppendix");

const contentsOf = (dom: HTMLElement) => {
  const contents = document.createElement("div");
  contents.className = "chalklee-output-appendix-contents";
  dom.append(contents);
  return contents;
};

export const ChalkLeeOutputAppendixNode = Node.create({
  name: "outputAppendix",
  group: "block",
  content: "outputAppendixEntry+",
  isolating: true,
  selectable: false,
  draggable: false,
  addAttributes: () => ({ title: { default: "", rendered: false }, signature: { default: "", rendered: false } }),
  parseHTML: () => [],
  renderHTML: () => ["section", { "data-chalklee-output-appendix": "", class: "chalklee-print-appendix" }, 0],
  addNodeView: () => ({ node }) => {
    const dom = document.createElement("section");
    dom.className = "chalklee-print-appendix chalklee-output-appendix";
    dom.dataset.chalkleeOutputAppendix = "";
    dom.dataset.nodeId = CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID;
    dom.contentEditable = "false";
    const title = document.createElement("h2");
    dom.append(title);
    const contentDOM = contentsOf(dom);
    dom.addEventListener("click", event => {
      if ((event.target as HTMLElement | null)?.closest(".chalklee-appendix-edit-btn")) return;
      if (window.getSelection()?.toString()) return;
      dom.dispatchEvent(new CustomEvent(CHALKLEE_APPENDIX_READONLY_NOTICE_EVENT, { bubbles: true }));
    });
    const update = (next: ProseMirrorNode) => {
      if (next.type.name !== "outputAppendix") return false;
      title.textContent = next.attrs.title;
      return true;
    };
    update(node);
    return { dom, contentDOM, update, ignoreMutation: mutation => mutation.type === "attributes" || mutation.target === title || title.contains(mutation.target) };
  }
});

export const ChalkLeeOutputAppendixEntryNode = Node.create({
  name: "outputAppendixEntry",
  content: "(questionAnswer | questionAnalysis | questionSolution)+",
  isolating: true,
  selectable: false,
  draggable: false,
  addAttributes: () => ({ questionId: { default: null, rendered: false }, label: { default: "", rendered: false }, section: { default: null, rendered: false } }),
  parseHTML: () => [],
  renderHTML: () => ["article", { class: "chalklee-print-solution-entry" }, 0],
  addNodeView: () => ({ node }) => {
    const dom = document.createElement("article");
    dom.className = "chalklee-print-solution-entry";
    const section = document.createElement("h3"), label = document.createElement("h4");
    const labelText = document.createElement("span");
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "chalklee-appendix-edit-btn";
    editButton.textContent = "去原题修改";
    editButton.title = "切回每道题后并跳到这道题修改答案与解析";
    editButton.addEventListener("mousedown", event => { event.preventDefault(); event.stopPropagation(); });
    let currentQuestionId = "";
    editButton.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (!currentQuestionId) return;
      dom.dispatchEvent(new CustomEvent(CHALKLEE_EDIT_APPENDIX_QUESTION_EVENT, { bubbles: true, detail: { questionId: currentQuestionId } }));
    });
    label.append(labelText, editButton);
    dom.append(section, label);
    const contentDOM = contentsOf(dom);
    const update = (next: ProseMirrorNode) => {
      if (next.type.name !== "outputAppendixEntry") return false;
      currentQuestionId = next.attrs.questionId ?? "";
      dom.dataset.questionId = currentQuestionId;
      section.textContent = next.attrs.section ?? "";
      section.hidden = !next.attrs.section;
      labelText.textContent = next.attrs.label;
      return true;
    };
    update(node);
    const own = (target: globalThis.Node) => target === dom || section.contains(target) || label.contains(target);
    return { dom, contentDOM, update, ignoreMutation: mutation => mutation.type === "attributes" && mutation.target === dom || own(mutation.target) };
  }
});

/** The page break the collected solutions start after, which is the paper's alone. */
const isAppendixBreak = (node: ProseMirrorNode) => node.type.name === "pageBreak" && node.attrs.runtimeAuto === true;
export const isChalkLeeAppendixNode = (node: ProseMirrorNode) => node.type.name === "outputAppendix" || isAppendixBreak(node);

/** Where the collected solutions stand: the page break and the solutions, at the end of the paper. */
function appendixRange(doc: ProseMirrorNode): { from: number; to: number; node: ProseMirrorNode | null } | null {
  let from = -1, to = -1, node: ProseMirrorNode | null = null;
  doc.forEach((child, offset) => {
    if (!isChalkLeeAppendixNode(child)) return;
    if (from < 0) from = offset;
    to = offset + child.nodeSize;
    if (child.type.name === "outputAppendix") node = child;
  });
  return from < 0 ? null : { from, to, node };
}

/** Whether a solution holds anything that prints, as the paper's output leaves an empty one out. */
function shows(region: ProseMirrorNode): boolean {
  let found = !!region.textContent.trim();
  if (!found) region.descendants(node => {
    if (["image", "imageInline", "graphic", "table", "blockMath", "mathInline", "blank", "answerLines"].includes(node.type.name)) found = true;
    return !found;
  });
  return found;
}

/** A copy with ids of its own, so nothing on the paper is found twice. */
function copied(state: EditorState, node: ProseMirrorNode): ProseMirrorNode {
  const visit = (json: { attrs?: Record<string, unknown>; content?: unknown[] }) => {
    if (json.attrs) {
      if (typeof json.attrs.id === "string") json.attrs = { ...json.attrs, id: `node_output_${crypto.randomUUID()}` };
      if (json.attrs.imagePairId) json.attrs = { ...json.attrs, imagePairId: null };
    }
    json.content?.forEach(child => visit(child as typeof json));
  };
  const json = node.toJSON();
  visit(json);
  return state.schema.nodeFromJSON(json);
}

/** The collected solutions the paper wants now, and what they were made from. */
function wantedAppendix(state: EditorState, source: ChalkLeeSolutionsAppendixSource) {
  const { title, answers, analysis, entries } = source(state.doc);
  const questions = new Map<string, ProseMirrorNode>();
  state.doc.descendants(node => {
    if (node.type.name === "question" || node.type.name === "questionGroup") { questions.set(String(node.attrs.id), node); return false; }
    return !node.isTextblock && !isChalkLeeAppendixNode(node);
  });
  const kept = (part: ProseMirrorNode) => {
    const type = part.type.name === "questionSolution" ? part.attrs.regionType : part.type.name;
    return (type === "questionAnswer" ? answers : type === "questionAnalysis" && analysis) && shows(part);
  };
  const made: { questionId: string; label: string; section: string | null; parts: ProseMirrorNode[] }[] = [];
  const underEach = chalkLeeSolutionsUnderEach(state.doc.attrs.runtimeLayout);
  let sectionId: string | undefined;
  for (const entry of entries) {
    const original = questions.get(entry.questionId);
    if (!original) continue;
    // A group can keep its solutions under its individual questions. Collect
    // them on a copy, preserving their numbers and the editable paper's layout.
    const question = underEach && original.type.name === "questionGroup"
      ? state.schema.nodeFromJSON(projectChalkLeeGroupSolutions(original.toJSON()))
      : original;
    const parts: ProseMirrorNode[] = [];
    question.forEach(part => { if (["questionAnswer", "questionAnalysis", "questionSolution"].includes(part.type.name) && kept(part)) parts.push(part); });
    if (!parts.length) continue;
    made.push({ questionId: entry.questionId, label: entry.label, section: entry.section?.id !== sectionId && entry.section?.title ? entry.section.title : null, parts });
    sectionId = entry.section?.id;
  }
  if (!made.length) return null;
  const signature = JSON.stringify([title, made.map(({ questionId, label, section, parts }) => [questionId, label, section, parts.map(part => part.toJSON())])]);
  return { title, made, signature };
}

/** Puts the collected solutions the paper wants at its end, or takes them away, as no edit of the document; null if done. */
export function chalkLeeSolutionsAppendixTransaction(state: EditorState): Transaction | null {
  const source = appendixKey.getState(state)?.source ?? null;
  const wanted = source ? wantedAppendix(state, source) : null;
  const current = appendixRange(state.doc);
  const atEnd = current?.to === state.doc.content.size;
  if (!wanted && !current) return null;
  if (wanted && current && atEnd && current.node?.attrs.signature === wanted.signature) return null;
  const transaction = state.tr;
  if (current) transaction.delete(current.from, current.to);
  if (wanted) {
    const { schema } = state;
    const entries = wanted.made.map(entry => schema.nodes.outputAppendixEntry.create(
      { questionId: entry.questionId, label: entry.label, section: entry.section }, entry.parts.map(part => copied(state, part))));
    transaction.insert(transaction.doc.content.size, [
      schema.nodes.pageBreak.create({ id: `node_output_${crypto.randomUUID()}`, runtimeAuto: true }),
      schema.nodes.outputAppendix.create({ title: wanted.title, signature: wanted.signature }, entries)
    ]);
  }
  return transaction.setMeta(CHALKLEE_TRANSIENT_ROOMS_META, true).setMeta("addToHistory", false);
}

/** Content without the collected solutions: what is copied of them is their words, never the paper's copies. */
function withoutAppendix(fragment: Fragment): Fragment {
  let found = false;
  fragment.forEach(node => { if (isChalkLeeAppendixNode(node) || node.type.name === "outputAppendixEntry") found = true; });
  if (!found) return fragment;
  const nodes: ProseMirrorNode[] = [];
  const words = (node: ProseMirrorNode) => node.descendants(child => {
    if (child.type.name === "questionAnswer" || child.type.name === "questionAnalysis") { child.forEach(block => nodes.push(block)); return false; }
    return true;
  });
  fragment.forEach(node => {
    if (isAppendixBreak(node)) return;
    if (node.type.name === "outputAppendix" || node.type.name === "outputAppendixEntry") words(node);
    else nodes.push(node);
  });
  return Fragment.fromArray(nodes);
}

/** Whether a step changes the collected solutions only in part: they change as a whole or not at all. */
function editsInside(transaction: Transaction, state: EditorState) {
  const range = appendixRange(state.doc);
  if (!range) return false;
  return transaction.mapping.maps.some((map, index) => {
    const before = transaction.mapping.slice(0, index);
    const from = before.map(range.from, 1), to = before.map(range.to, -1);
    let inside = false;
    map.forEach((start, end) => {
      if (start === end ? start > from && start < to : start < to && end > from && !(start <= from && end >= to)) inside = true;
    });
    return inside;
  });
}

const flushers = new WeakMap<EditorView, () => boolean>();

export const ChalkLeeSolutionsAppendixExtension = Extension.create({
  name: "chalkLeeSolutionsAppendix",
  addProseMirrorPlugins() {
    return [new Plugin<AppendixState>({
      key: appendixKey,
      state: {
        init: () => ({ source: null }),
        apply(transaction, value) {
          const asked = transaction.getMeta(appendixKey) as AppendixState | undefined;
          return asked ?? value;
        }
      },
      // The teacher's edits leave the collected solutions as they are: they follow the questions.
      filterTransaction: (transaction, state) => !transaction.docChanged || transaction.getMeta(CHALKLEE_TRANSIENT_ROOMS_META) === true
        || !editsInside(transaction, state),
      // A caret does not stay in them; a selection to copy may.
      appendTransaction(_transactions, _old, state) {
        const range = appendixRange(state.doc);
        const { selection } = state;
        if (!range || !selection.empty || selection.from <= range.from) return null;
        return state.tr.setSelection(TextSelection.near(state.doc.resolve(range.from), -1)).setMeta("addToHistory", false);
      },
      props: {
        transformCopied(slice) {
          const content = withoutAppendix(slice.content);
          return content === slice.content ? slice : new Slice(content, 0, 0);
        }
      },
      view(view) {
        let timer: number | undefined, queued = false;
        let synced: ProseMirrorNode | null = null;
        const sync = () => {
          window.clearTimeout(timer);
          timer = undefined;
          queued = false;
          if (view.isDestroyed) return false;
          const transaction = chalkLeeSolutionsAppendixTransaction(view.state);
          if (transaction) view.dispatch(transaction);
          synced = view.state.doc;
          return transaction !== null;
        };
        const soon = () => {
          window.clearTimeout(timer);
          timer = undefined;
          if (queued) return;
          queued = true;
          queueMicrotask(() => { if (queued) sync(); });
        };
        // Before printing or putting out: whatever waits, and whatever a view made again since did not see.
        flushers.set(view, sync);
        // The editor makes its plugins' views again as it changes its plugins: the solutions still follow the paper.
        if (appendixKey.getState(view.state)?.source || appendixRange(view.state.doc)) soon();
        return {
          update(current, previous) {
            const now = appendixKey.getState(current.state)?.source, before = appendixKey.getState(previous)?.source;
            if (now !== before) soon();
            else if (current.state.doc !== previous.doc && current.state.doc !== synced && !queued && (now || appendixRange(current.state.doc))) {
              window.clearTimeout(timer);
              timer = window.setTimeout(sync, 250);
            }
          },
          destroy() {
            window.clearTimeout(timer);
            queued = false;
            flushers.delete(view);
          }
        };
      }
    })];
  }
});

/** A transaction that tells the paper what it collects at its end from now on, or that it collects nothing. */
export const chalkLeeSolutionsAppendixChoice = (transaction: Transaction, source: ChalkLeeSolutionsAppendixSource | null) =>
  transaction.setMeta(appendixKey, { source }).setMeta("addToHistory", false);

export function setChalkLeeSolutionsAppendix(editor: Editor, source: ChalkLeeSolutionsAppendixSource | null) {
  if (editor.isDestroyed || appendixKey.getState(editor.state)?.source === source) return;
  editor.view.dispatch(chalkLeeSolutionsAppendixChoice(editor.state.tr, source));
}

/** Lays out the collected solutions still waiting for typing to pause, before the pages are printed. True if they changed. */
export function flushChalkLeeSolutionsAppendix(editor: Editor): boolean {
  return editor.isDestroyed ? false : flushers.get(editor.view)?.() ?? false;
}
