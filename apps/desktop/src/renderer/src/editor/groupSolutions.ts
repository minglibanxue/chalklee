import { Extension, Node } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { ReplaceStep, StepMap } from "@tiptap/pm/transform";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { chalkLeeSolutionsUnderEach, projectChalkLeeGroupSolutions, restoreChalkLeeGroupSolutions } from "./groupSolutionContent";
import { blockContentKinds, SOLUTION } from "./blockContent";
import { CHALKLEE_TRANSIENT_ROOMS_META } from "./transientAnswerSpace";
import type { PaperView } from "./outputChoice";

type Solution = { node: PMNode; position: number };
const solutionsByOwner = new WeakMap<PMNode, Map<string, Solution[]>>();

export function chalkLeeSolutionsForQuestion(doc: PMNode, questionId: string) {
  let owners = solutionsByOwner.get(doc);
  if (!owners) {
    const index = new Map<string, Solution[]>();
    doc.descendants((node, position) => {
      if (node.type.name === "questionSolution") {
        const owner = node.attrs.questionId;
        const items = index.get(owner) ?? [];
        items.push({ node, position });
        index.set(owner, items);
      }
      return Boolean(blockContentKinds(node) & SOLUTION);
    });
    solutionsByOwner.set(doc, owners = index);
  }
  return owners.get(questionId)?.slice() ?? [];
}

export function chalkLeeSolutionForQuestion(doc: PMNode, questionId: string, regionType?: string) {
  return chalkLeeSolutionsForQuestion(doc, questionId).find(solution => !regionType || solution.node.content.content.some(region => region.type.name === regionType)) ?? null;
}

/**
 * How many short subquestion answers of a group share a line in its summary: five letters such as "D" or "AC",
 * three words such as "village", or 0 to keep one per line when any answer is longer than a word or more than
 * plain text. A Chinese character counts as two letters, being as wide.
 */
export function chalkLeeGroupAnswerColumns(group: PMNode): 0 | 3 | 5 {
  let widest = 0, count = 0, inline = true;
  group.forEach(child => {
    if (!inline || child.type.name !== "questionSolution" || child.attrs.regionType !== "questionAnswer") return;
    count++;
    const region = child.firstChild;
    const paragraph = region?.childCount === 1 ? region.firstChild : region?.childCount === 0 ? null : undefined;
    if (paragraph === undefined || (paragraph && paragraph.type.name !== "paragraph")) { inline = false; return; }
    paragraph?.forEach(node => { if (!node.isText) inline = false; });
    const text = paragraph?.textContent.trim() ?? "";
    widest = Math.max(widest, Array.from(text).reduce((width, character) => width + (/[⺀-鿿豈-﫿＀-￯]/.test(character) ? 2 : 1), 0));
  });
  if (!inline || count < 2) return 0;
  return widest <= 4 ? 5 : widest <= 16 ? 3 : 0;
}

export function chalkLeeQuestionWithSolutions(doc: PMNode, question: PMNode): PMNode {
  if (question.type.name === "questionGroup") return question.type.schema.nodeFromJSON(restoreChalkLeeGroupSolutions(question.toJSON()));
  const solutions = chalkLeeSolutionsForQuestion(doc, String(question.attrs.id));
  return solutions.length ? question.copy(solutions.reduce((content, solution) => content.append(solution.node.content), question.content)) : question;
}

const WRAPPERS = new Set(["questionGroup", "questionSolution", "subQuestionList", "question", "questionStem", "questionMaterial", "questionAnswer", "questionAnalysis", "optionGroup", "option"]);

/** What is written in questions, without the questions. */
const written = (content: Fragment): PMNode[] => content.content.flatMap(node =>
  WRAPPERS.has(node.type.name) ? written(node.content) : [node.isLeaf ? node : node.copy(Fragment.from(written(node.content)))]);

function holdsSolution(node: PMNode) {
  let found = node.type.name === "questionSolution";
  node.descendants(child => { found ||= child.type.name === "questionSolution"; return !found; });
  return found;
}

/** How many of the questions' own layers a selection that starts (or ends) inside `node` goes through. */
function layers(node: PMNode, depth: number, side: "firstChild" | "lastChild") {
  let count = 0;
  for (let at: PMNode | null = node, level = 0; at && level < depth; at = at[side], level++) if (WRAPPERS.has(at.type.name)) count++;
  return count;
}

/**
 * A text selection that reaches into the summaries of a group. Copied from its material on, it is still a group, each
 * answer back with its subquestion; copied from a subquestion on, its questions with theirs. Anything else in a summary
 * is copied as ordinary rich content: runtime ownership wrappers must not be pasted into a different group and orphaned.
 */
export function chalkLeeSolutionTextSlice(slice: Slice): Slice {
  if (!slice.openStart && !slice.openEnd) return slice;
  const settle = (content: Fragment, openStart: number, openEnd: number): Slice => {
    const nodes = content.content.flatMap((node, index) => {
      const first = index === 0, last = index === content.childCount - 1;
      if (!holdsSolution(node)) return [node];
      if (node.type.name !== "questionGroup") {
        const inner = settle(node.content, first ? Math.max(0, openStart - 1) : 0, last ? Math.max(0, openEnd - 1) : 0);
        if (first && openStart) openStart = inner.openStart + 1;
        if (last && openEnd) openEnd = inner.openEnd + 1;
        return [node.copy(inner.content)];
      }
      const questions = node.children.find(child => child.type.name === "subQuestionList");
      const restored = () => node.type.schema.nodeFromJSON(restoreChalkLeeGroupSolutions(node.toJSON()));
      if (questions && node.firstChild!.type.name === "questionMaterial") {
        if (last) openEnd = 0;
        return [restored()];
      }
      if (!questions) {
        if (first) openStart -= layers(node, openStart, "firstChild");
        if (last) openEnd -= layers(node, openEnd, "lastChild");
        return written(node.content);
      }
      // The answers of subquestions before the selection, and of the group, have no question here to go with.
      const here = new Set(questions.children.map(question => question.attrs.id));
      const others = written(Fragment.from(node.children.filter(child => child.type.name === "questionSolution" && !here.has(child.attrs.questionId))));
      if (first) openStart = Math.max(0, openStart - 2);
      if (last) openEnd = openEnd && others.at(-1)?.isTextblock ? 1 : 0;
      return [...restored().children.find(child => child.type.name === "subQuestionList")!.children, ...others];
    });
    return new Slice(Fragment.from(nodes), openStart, openEnd);
  };
  return slice.content.content.some(holdsSolution) ? settle(slice.content, slice.openStart, slice.openEnd) : slice;
}

/** Groups found in the form normalizeChalkLeeGroupSolutions gives them. A group an edit leaves alone is the same node
 * in the next version of the document, and rebuilding every group on each key typed took a while in a book. */
const projectedBlocks = { each: new WeakSet<PMNode>(), together: new WeakSet<PMNode>() };
type Placement = PaperView["subquestionSolutions"];
const placementKey = new PluginKey<Placement>("chalkLeeGroupSolutions");
const underEach = (doc: PMNode, placement: Placement) =>
  placement ? placement === "each" : chalkLeeSolutionsUnderEach(doc.attrs.runtimeLayout);

/** Only for documents built by prepareEditorContent or checked by the layout
 * plugin. Editing any descendant replaces its immutable top-level block. */
export function rememberProjectedSolutions(doc: PMNode, each = chalkLeeSolutionsUnderEach(doc.attrs.runtimeLayout)) {
  const projected = each ? projectedBlocks.each : projectedBlocks.together;
  doc.forEach(block => projected.add(block));
}

/** A display change moves intact regions. A regular replacement map would mark
 * earlier edits inside the group as deleted and undo would silently skip them.
 * Keep just the offsets of the moved content, without retaining either tree. */
class SolutionMoveMap extends StepMap {
  private readonly moved: { start: number; end: number; target: number }[] = [];

  constructor(from: number, before: PMNode, after: PMNode) {
    super([from, before.nodeSize, after.nodeSize]);
    const targets = new Map<string, { start: number; size: number }>();
    const container = (node: PMNode) => ["subQuestionList", "question", "questionSolution"].includes(node.type.name);
    // Keep both boundaries of a container, whose contents can change size.
    const boundaries = (start: number, size: number, target: number, newSize: number) => {
      this.moved.push({ start, end: start + 1, target },
        { start: start + size - 1, end: start + size, target: target + newSize - 1 });
    };
    boundaries(from, before.nodeSize, from, after.nodeSize);
    after.descendants((node, pos) => {
      if (node.attrs.id) targets.set(node.attrs.id, { start: from + 1 + pos, size: node.nodeSize });
      return container(node);
    });
    before.descendants((node, pos) => {
      const target = targets.get(node.attrs.id);
      const start = from + 1 + pos;
      if (target && container(node)) boundaries(start, node.nodeSize, target.start, target.size);
      else if (target) this.moved.push({ start, end: start + node.nodeSize, target: target.start });
      return container(node);
    });
  }

  mapResult(pos: number, assoc = 1) {
    const region = this.moved.find(({ start, end }) => (pos > start || pos === start && assoc > 0) && (pos < end || pos === end && assoc < 0));
    return region ? StepMap.empty.mapResult(region.target + pos - region.start) : super.mapResult(pos, assoc);
  }

  map(pos: number, assoc = 1) { return this.mapResult(pos, assoc).pos; }
}

class MoveGroupSolutions extends ReplaceStep {
  private readonly move: SolutionMoveMap;

  constructor(from: number, before: PMNode, after: PMNode) {
    super(from, from + before.nodeSize, new Slice(Fragment.from(after), 0, 0));
    this.move = new SolutionMoveMap(from, before, after);
  }

  getMap() { return this.move; }
}

/** Project the paper without changing runtimeLayout, which belongs to the saved document. */
export function showSubquestionSolutions(state: EditorState, placement: Placement) {
  if (placementKey.getState(state) === placement) return null;
  const tr = projectSolutions(state, underEach(state.doc, placement), true) ?? state.tr;
  return closeHistory(tr).setMeta(placementKey, placement ?? null).setMeta(CHALKLEE_TRANSIENT_ROOMS_META, true).setMeta("addToHistory", false);
}

export function normalizeChalkLeeGroupSolutions(state: EditorState) {
  return projectSolutions(state, underEach(state.doc, placementKey.getState(state)), false);
}

function projectSolutions(state: EditorState, each: boolean, preview: boolean) {
  const replacements: { node: PMNode; position: number; next: PMNode }[] = [];
  const projected = each ? projectedBlocks.each : projectedBlocks.together;
  state.doc.descendants((node, position) => {
    if (projected.has(node)) return false;
    if (node.type.name !== "questionGroup") return !node.isTextblock;
    const next = state.schema.nodeFromJSON(projectChalkLeeGroupSolutions(node.toJSON(), undefined, each));
    if (node.eq(next)) projected.add(node);
    else replacements.push({node, position, next});
    return false;
  });
  if (!replacements.length) {
    rememberProjectedSolutions(state.doc, each);
    return null;
  }
  const tr = state.tr;
  for (const {node, position, next} of replacements.reverse()) {
    if (preview) tr.step(new MoveGroupSolutions(position, node, next));
    else tr.replaceWith(position, position + node.nodeSize, next);
  }
  rememberProjectedSolutions(tr.doc, each);
  // A region can move from a child's tail to its group's summary. Keep both
  // endpoints on their stable text block, including a caret in a new region.
  const positions = new Map<string, { node: PMNode; pos: number }>();
  tr.doc.descendants((node, pos) => { if (node.attrs.id) positions.set(String(node.attrs.id), {node, pos}); });
  const selection = state.selection;
  if (selection instanceof NodeSelection) {
    const target = positions.get(String(selection.node.attrs.id));
    if (target) tr.setSelection(NodeSelection.create(tr.doc, target.pos));
  } else if (selection instanceof TextSelection) {
    const endpoint = (position: number) => {
      const old = state.doc.resolve(position), target = positions.get(String(old.parent.attrs.id));
      return target?.node.isTextblock ? target.pos + 1 + Math.min(old.parentOffset, target.node.content.size) : tr.mapping.map(position);
    };
    tr.setSelection(TextSelection.create(tr.doc, endpoint(selection.anchor), endpoint(selection.head)));
  }
  return tr;
}

/** The variable question-numbers.css writes a solution's number from, as it does a question's. */
const solutionNumberStyle = (attrs: PMNode["attrs"]): [string, string] =>
  attrs.numberValue === null ? ["--chalklee-number-text", JSON.stringify(attrs.label)] : ["--chalklee-number-value", String(attrs.numberValue)];

export const ChalkLeeQuestionSolutionNode = Node.create({
  name: "questionSolution",
  content: "questionAnswer? questionAnalysis?",
  isolating: true,
  selectable: false,
  addAttributes: () => ({
    id: {default:null, parseHTML: element => element.getAttribute("data-node-id")},
    questionId: {default:null, parseHTML: element => element.getAttribute("data-solution-question")},
    // The subquestion's number, empty when it prints none or the words open with it; one that is only a number is
    // written in the style of the subquestions' own, or of the paper's where they go on with those.
    label: {default:"", parseHTML: element => element.getAttribute("data-label") ?? ""},
    numberValue: {default:null, rendered:false},
    continues: {default:false, parseHTML: element => element.hasAttribute("data-solution-continues")},
    heading: {default:"", parseHTML: element => element.getAttribute("data-heading") ?? ""},
    // The heading stands for answers or analyses ChalkLee AI wrote, all of them, not checked yet: it says “答案（AI）”.
    aiHeading: {default:false, parseHTML: element => element.hasAttribute("data-heading-ai")},
    regionType: {default:"", parseHTML: element => element.getAttribute("data-solution-region") ?? ""}
  }),
  parseHTML: () => [{tag: "section[data-chalklee-solution]"}],
  renderHTML: ({node}) => ["section", {"data-chalklee-solution":"", "data-node-id":node.attrs.id, "data-solution-question":node.attrs.questionId, "data-label":node.attrs.label,
    "data-heading":node.attrs.heading, "data-heading-ai":node.attrs.aiHeading ? "" : undefined, "data-solution-region":node.attrs.regionType, "data-solution-continues":node.attrs.continues ? "" : undefined, style:solutionNumberStyle(node.attrs).join(": "), class:"chalklee-group-solution"}, 0],
  addNodeView: () => ({node}) => {
    const dom = document.createElement("section");
    dom.className = "chalklee-group-solution";
    dom.dataset.chalkleeSolution = "";
    let displayed: PMNode["attrs"] | undefined;
    const update = (next: PMNode) => {
      if (next.type.name !== "questionSolution") return false;
      if (next.attrs === displayed) return true;
      displayed = next.attrs;
      dom.dataset.nodeId = next.attrs.id;
      dom.dataset.solutionQuestion = next.attrs.questionId;
      dom.dataset.label = next.attrs.label;
      dom.dataset.heading = next.attrs.heading;
      if (next.attrs.aiHeading) dom.dataset.headingAi = "";
      else delete dom.dataset.headingAi;
      dom.dataset.solutionRegion = next.attrs.regionType;
      if (next.attrs.continues) dom.dataset.solutionContinues = "";
      else delete dom.dataset.solutionContinues;
      for (const name of ["--chalklee-number-value", "--chalklee-number-text"]) dom.style.removeProperty(name);
      dom.style.setProperty(...solutionNumberStyle(next.attrs));
      return true;
    };
    update(node);
    return {
      dom, contentDOM: dom, update,
      // Page measurements are presentation state. Re-parsing them as edits
      // would recreate page gaps and image portals during every reflow.
      ignoreMutation: mutation => mutation.type === "attributes" && mutation.target === dom
        && mutation.attributeName?.startsWith("data-pagination-") === true
    };
  }
});

export const ChalkLeeGroupSolutionsExtension = Extension.create({
  name: "chalkLeeGroupSolutions",
  addProseMirrorPlugins() {
    return [new Plugin<Placement>({
      key: placementKey,
      state: {
        init: () => undefined,
        apply(tr, current) {
          const placement = tr.getMeta(placementKey) as Placement | null;
          return placement === undefined ? current : placement ?? undefined;
        }
      },
      props: {
        transformCopied(slice, view) {
          // A copied whole subquestion includes its answer even though the
          // teacher selected its stem on the paper. No editor-only wrappers
          // are included when copying a whole group.
          if (slice.openStart || slice.openEnd) return chalkLeeSolutionTextSlice(slice);
          const nodes: PMNode[] = [];
          slice.content.forEach(node => {
            if (node.type.name === "question") nodes.push(chalkLeeQuestionWithSolutions(view.state.doc, node));
            else if (node.type.name === "questionGroup") nodes.push(view.state.schema.nodeFromJSON(restoreChalkLeeGroupSolutions(node.toJSON())));
            else nodes.push(node);
          });
          return new Slice(Fragment.fromArray(nodes), 0, 0);
        }
      },
      appendTransaction(transactions, _old, state) {
        return transactions.some(tr => tr.docChanged) ? normalizeChalkLeeGroupSolutions(state) : null;
      }
    })];
  }
});
