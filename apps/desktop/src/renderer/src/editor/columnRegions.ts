import type { ChalkLeeColumns, ChalkLeePageAppearance } from "@chalklee/format";
import { NodeRange, Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { NodeSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { ReplaceAroundStep, type Mappable } from "@tiptap/pm/transform";
import { chalkLeeBoxColumns } from "./boxColumns";
import type { ChalkLeePickedColumns } from "./columnOptions";
import { chalkLeeBoxKindReader } from "./boxKinds";
import { withStyle, withoutUnusedPresetCopies } from "./boxStyles";
import { chalkLeeBoxStyle, chalkLeeBoxStyleName, type ChalkLeeEditorLayout } from "./layoutAppearance";
import { paragraphSectionLevel } from "./outline";
import { chalkLeeQuestionNames } from "./questionNames";
import { chalkLeeSubquestionLayoutOf } from "./subquestionColumns";
import { chalkLeeBoxStyleForKind, chalkLeeBoxStyleShows } from "../../../shared/document/blockKinds";
import { CHALKLEE_COLUMNS_HELD as HELD, CHALKLEE_COLUMNS_KIND, CHALKLEE_COLUMNS_STYLE as COLUMNS_STYLE } from "../../../shared/document/columnRuns";

export { CHALKLEE_COLUMNS_KIND };

/** Consecutive blocks, including a selection starting or ending within an existing column run. */
export type ChalkLeeBlockRange = { from: number; to: number };

/** What 分栏 can set in columns, named as the teacher reads it. */
export type ChalkLeeColumnsScope = { label: string } & (
  /** The subquestions of a question, side by side in rows. */
  | { kind: "parts"; id: string }
  /** Blocks of the paper: those selected or ticked, those of a section, or a run already in columns. */
  | { kind: "blocks"; ranges: ChalkLeeBlockRange[]; picked?: ChalkLeePickedColumns & { all: ChalkLeeBlockRange[] } }
  /** A box the teacher drew, which stays a box. */
  | { kind: "box"; position: number }
  | { kind: "paper" });

const isQuestion = (node: ProseMirrorNode) => node.type.name === "question" || node.type.name === "questionGroup";
const isBlank = (node: ProseMirrorNode) => node.type.name === "paragraph" && node.content.size === 0;
/** A heading, or a paragraph an imported paper has for one (一、选择题): it stays across the page, and a section begins with it. */
const isSectionStart = (node: ProseMirrorNode) => node.type.name === "heading" || node.type.name === "paragraph" && paragraphSectionLevel(node.textContent) !== null;

/** A block of 分栏 with no look of its own: only the columns a run of the paper is set in, not a box the teacher drew. */
export function isChalkLeeColumnsRun(state: EditorState, node: ProseMirrorNode) {
  if (node.type.name !== "box" || node.attrs.knowledge) return false;
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  return chalkLeeBoxKindReader(state.doc)(node.attrs).word === CHALKLEE_COLUMNS_KIND && !chalkLeeBoxStyleShows(chalkLeeBoxStyle(layout, node.attrs.styleRef));
}

/** Material this long is a passage. */
const PASSAGE_LENGTH = 150;

type Block = ChalkLeeBlockRange & { node: ProseMirrorNode; run: boolean };

/** The blocks in a range that columns can hold, in groups; headings, page breaks and boxes stay across the page between them. */
function blockGroups(state: EditorState, range: ChalkLeeBlockRange, doc = state.doc): Block[][] {
  const groups: Block[][] = [];
  let open: Block[] | null = null;
  doc.forEach((node, from) => {
    const to = from + node.nodeSize;
    if (to <= range.from || from >= range.to) return;
    const run = isChalkLeeColumnsRun(state, node);
    if (!run && (!HELD.has(node.type.name) || isSectionStart(node))) { open = null; return; }
    if (!open) groups.push(open = []);
    open.push({ node, from, to, run });
  });
  // Empty lines around what is set in columns stay outside it, or a column would begin lower than the one beside it.
  return groups.map(group => {
    let first = 0, last = group.length;
    while (first < last && isBlank(group[first].node)) first++;
    while (last > first && isBlank(group[last - 1].node)) last--;
    return group.slice(first, last);
  }).filter(group => group.length);
}

/**
 * The columns blocks are in: `columns` when every group of them is one run set alike, null for blocks across the page;
 * `mixed` when they are neither, with the first columns among them, whose line and gap setting them together keeps.
 */
function columnsOfRanges(state: EditorState, ranges: readonly ChalkLeeBlockRange[]): { columns: ChalkLeeColumns | null; mixed: boolean } {
  const groups = ranges.flatMap(range => blockGroups(state, range)), runs = groups.flat().filter(block => block.run);
  if (!runs.length) return { columns: null, mixed: false };
  const columns = chalkLeeBoxColumns(runs[0].node.attrs.columns), key = JSON.stringify(columns);
  const alike = groups.every(group => group.length === 1 && group[0].run && JSON.stringify(chalkLeeBoxColumns(group[0].node.attrs.columns)) === key);
  return { columns, mixed: !alike };
}

export const chalkLeePaperInColumns = (state: EditorState) => ((state.doc.attrs.runtimePage as ChalkLeePageAppearance | null)?.columnCount ?? 1) > 1;

/** What a scope is set in now. A question's parts have only how many go to a row; `written` ones are still written on in a line. */
export function chalkLeeColumnsOfScope(state: EditorState, scope: ChalkLeeColumnsScope): { columns: ChalkLeeColumns | null; mixed: boolean } {
  if (scope.kind === "paper") {
    const page = state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
    if (!page || !((page.columnCount ?? 1) > 1)) return { columns: null, mixed: false };
    return { columns: { count: page.columnCount!, ...(page.columnGapPt !== undefined ? { gapPt: page.columnGapPt } : {}), ...(page.columnRule ? { rule: page.columnRule } : {}) }, mixed: false };
  }
  if (scope.kind === "box") return { columns: chalkLeeBoxColumns(state.doc.nodeAt(scope.position)?.attrs.columns), mixed: false };
  if (scope.kind === "blocks") return columnsOfRanges(state, scope.ranges.length ? scope.ranges : scope.picked?.all ?? []);
  const found = findQuestion(state.doc, scope.id), layout = found && chalkLeeSubquestionLayoutOf(found.node);
  return typeof layout === "number" && layout > 1 ? { columns: { count: layout }, mixed: false } : { columns: null, mixed: layout === "written" };
}

/** A question on the page or in a box, not one inside another. */
export function findQuestion(doc: ProseMirrorNode, id: string): { node: ProseMirrorNode; position: number } | null {
  let found: { node: ProseMirrorNode; position: number } | null = null;
  doc.descendants((node, position) => {
    if (found) return false;
    if (isQuestion(node)) { if (node.attrs.id === id) found = { node, position }; return false; }
    return node.type.name === "box";
  });
  return found;
}

/** 一、单选题（每小题 3 分，共 24 分） is known by what stands before its marks. */
function sectionLabel(heading: ProseMirrorNode) {
  const text = heading.textContent.replace(/\s+/g, " ").trim();
  return text.replace(/\s*[（(【[].*$/u, "").trim() || text || "这一节";
}

/** The section a block is in: from under its heading to the next heading. None above the first heading, or under the paper's own title. */
function sectionAt(doc: ProseMirrorNode, index: number): { label: string; range: ChalkLeeBlockRange } | null {
  let start = index;
  while (start >= 0 && !isSectionStart(doc.child(start))) start--;
  if (start < 0) return null;
  const heading = doc.child(start);
  let blankAbove = true;
  for (let above = 0; above < start; above++) blankAbove &&= isBlank(doc.child(above));
  if (blankAbove && heading.type.name === "heading" && (Number(heading.attrs.level) || 1) === 1) return null;
  let from = 0;
  for (let above = 0; above <= start; above++) from += doc.child(above).nodeSize;
  let to = from;
  for (let next = start + 1; next < doc.childCount && !isSectionStart(doc.child(next)); next++) to += doc.child(next).nodeSize;
  return { label: sectionLabel(heading), range: { from, to } };
}

/** Only layout wrappers are transparent. Other boxes and headings separate groups of questions. */
function columnBlocks(state: EditorState, visit: (node: ProseMirrorNode, from: number) => void) {
  state.doc.forEach((node, from) => {
    if (isChalkLeeColumnsRun(state, node)) node.forEach((child, offset) => visit(child, from + 1 + offset));
    else visit(node, from);
  });
}

/** Taking columns away can include single checked questions. Adding columns requires neighbours. */
export function chalkLeeTickedRanges(state: EditorState, ticked: (id: string) => boolean, alone = false) {
  const groups: Array<{ range: ChalkLeeBlockRange; ids: string[] }> = [];
  let boxed = 0;
  let open: typeof groups[number] | null = null;
  columnBlocks(state, (node, from) => {
    if (isBlank(node)) return;
    // A drawn frame cannot be split. Its checked questions still count towards the scope.
    if (node.type.name === "box") node.descendants(child => {
      if (isQuestion(child) && ticked(child.attrs.id)) boxed++;
      return child.type.name === "box";
    });
    if (!isQuestion(node) || !ticked(node.attrs.id)) { open = null; return; }
    if (!open) {
      open = { range: { from, to: from }, ids: [] };
      groups.push(open);
    }
    open.range.to = from + node.nodeSize;
    open.ids.push(node.attrs.id);
  });
  const kept = alone ? groups : groups.filter(group => group.ids.length > 1);
  return { ranges: kept.map(group => group.range), ids: kept.flatMap(group => group.ids),
    all: groups.map(group => group.range), boxed, total: groups.reduce((n, group) => n + group.ids.length, boxed) };
}

/** Keep the checked scope available even if the selection does not form a run.
 * Switching to another scope, particularly the whole paper, is then an explicit choice. */
export function chalkLeeColumnsScopes(state: EditorState, ticked?: (id: string) => boolean): ChalkLeeColumnsScope[] {
  const { doc, selection } = state, { $from, $to } = selection;
  const paper: ChalkLeeColumnsScope = { kind: "paper", label: "整份文档" };
  const scopes: ChalkLeeColumnsScope[] = [];
  const index = $from.index(0), first = doc.maybeChild(index);
  const local = !chalkLeePaperInColumns(state);
  if (!first) return [paper];
  const from = $from.posAtIndex(index, 0);
  if (ticked && local) {
    const { ranges, ids, all, total, boxed } = chalkLeeTickedRanges(state, ticked);
    if (total > 1) scopes.push({ kind: "blocks", ranges, picked: { total, together: ids.length, boxed, all }, label: `勾选的 ${total} 道题` });
  }
  let several = false;
  if (!selection.empty) {
    let start = -1, to = 0, questions = 0, others = 0;
    columnBlocks(state, (node, pos) => {
      if (pos + node.nodeSize <= $from.pos || pos >= $to.pos) return;
      if (start < 0) start = pos;
      else several = true;
      to = pos + node.nodeSize;
      if (isQuestion(node)) questions++;
      else if (!isBlank(node)) others++;
    });
    const range = { from: start, to };
    if (local && several && blockGroups(state, range).length) scopes.push({ kind: "blocks", ranges: [range], label: questions && !others ? `选中的 ${questions} 道题` : "选中的内容" });
  }
  const section = local ? sectionAt(doc, index) : null;
  if (!several) {
    // The question the caret is in, or that is selected whole, on the page or in a box.
    const ancestors = Array.from({ length: $from.depth }, (_, depth) => $from.node(depth + 1));
    const question = [...ancestors, ...(selection instanceof NodeSelection ? [selection.node] : [])].find(isQuestion);
    if (question && chalkLeeSubquestionLayoutOf(question)) {
      const id = String(question.attrs.id);
      scopes.push({ kind: "parts", id, label: `${chalkLeeQuestionNames(doc).get(id) ?? "这道题"}的小题` });
    }
    // A passage to read runs down columns as in a paper; a calculation's subquestions would come out uneven that way.
    if (local && question && question === first && question.type.name === "questionGroup" && (question.firstChild?.textContent.length ?? 0) >= PASSAGE_LENGTH) {
      scopes.push({ kind: "blocks", ranges: [{ from, to: from + first.nodeSize }], label: "整道题，连同材料" });
    }
    if (local && first.type.name === "box") {
      if (!isChalkLeeColumnsRun(state, first)) scopes.push({ kind: "box", position: from, label: "这一块" });
      else if (!section || blockGroups(state, section.range).flat().length > 1) scopes.push({ kind: "blocks", ranges: [{ from, to: from + first.nodeSize }], label: "已分栏的这一段" });
    } else if (local && !question && !selection.empty && HELD.has(first.type.name) && !isSectionStart(first)) {
      scopes.push({ kind: "blocks", ranges: [{ from, to: from + first.nodeSize }], label: "选中的内容" });
    }
  }
  // The section, for one place in it or for blocks selected within it.
  if (section && (!several || $to.pos <= section.range.to) && blockGroups(state, section.range).length) scopes.push({ kind: "blocks", ranges: [section.range], label: section.label });
  return [...scopes, paper];
}

/** A scope after an edit: where its blocks are now; null once they are gone. */
export function chalkLeeMappedColumnsScope(scope: ChalkLeeColumnsScope, mapping: Mappable): ChalkLeeColumnsScope | null {
  if (scope.kind === "box") {
    const { pos, deletedAfter } = mapping.mapResult(scope.position, 1);
    return deletedAfter ? null : { ...scope, position: pos };
  }
  if (scope.kind !== "blocks") return scope;
  const follow = (ranges: ChalkLeeBlockRange[]) => ranges.map(range => ({
    from: mapping.map(range.from, 1), to: mapping.map(range.to, -1)
  })).filter(range => range.to > range.from);
  const ranges = follow(scope.ranges);
  if (scope.picked) return { ...scope, ranges, picked: { ...scope.picked, all: follow(scope.picked.all) } };
  return ranges.length ? { ...scope, ranges } : null;
}

/** A box set in these columns, or in none; a run that was only columns goes with them. One undoable step. */
export function chalkLeeBoxColumnsTransaction(state: EditorState, position: number, columns: ChalkLeeColumns | null): Transaction | null {
  const node = state.doc.nodeAt(position);
  if (node?.type.name !== "box") return null;
  if (!columns && isChalkLeeColumnsRun(state, node)) return closeHistory(unwrap(state.tr, position, node));
  if (JSON.stringify(columns) === JSON.stringify(chalkLeeBoxColumns(node.attrs.columns))) return null;
  return closeHistory(state.tr.setNodeMarkup(position, undefined, { ...node.attrs, columns }));
}

/** Takes a run's box off what it holds, which keeps its place, the caret in it too. */
const unwrap = (transaction: Transaction, position: number, node: ProseMirrorNode) =>
  transaction.step(new ReplaceAroundStep(position, position + node.nodeSize, position + 1, position + node.nodeSize - 1, Slice.empty, 0, true));

/**
 * Top-level blocks set in columns, or in none: each group between headings, page breaks and boxes goes into one block of
 * 分栏, in the template's look for it or one with no frame, and runs already in columns among them become part of it.
 * What the blocks hold is not touched, so the selection stays where it is. One undoable step; null when nothing changes.
 */
export function chalkLeeBlocksColumnsTransaction(state: EditorState, ranges: readonly ChalkLeeBlockRange[], columns: ChalkLeeColumns | null): Transaction | null {
  const transaction = state.tr;
  // Reapplying the current setting to part of a run must not split it.
  const changes = ranges.filter(range => {
    const current = columnsOfRanges(state, [range]);
    return current.mixed || JSON.stringify(current.columns) !== JSON.stringify(columns);
  });
  // Split at the edges of the selected children before joining or unwrapping. The two outside
  // pieces keep their own layout. Split steps map the caret and are undone with the column change.
  const edges = new Set(changes.flatMap(range => [range.from, range.to]));
  for (const edge of [...edges].sort((a, b) => b - a)) {
    const at = transaction.doc.resolve(edge);
    if (at.depth !== 1 || !at.parentOffset || at.parentOffset === at.parent.content.size || !isChalkLeeColumnsRun(state, at.parent)) continue;
    transaction.split(edge, 1, [{ type: at.parent.type, attrs: { ...at.parent.attrs, id: `node_${crypto.randomUUID()}` } }]);
  }
  const groups = changes.flatMap(range => blockGroups(state, {
    from: transaction.mapping.map(range.from, 1), to: transaction.mapping.map(range.to, -1)
  }, transaction.doc)).sort((left, right) => right[0].from - left[0].from);
  let layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null, styleRef: string | null | undefined;
  for (const group of groups) {
    const from = group[0].from;
    if (columns && group.length === 1 && group[0].run) {
      if (JSON.stringify(chalkLeeBoxColumns(group[0].node.attrs.columns)) !== JSON.stringify(columns)) transaction.setNodeMarkup(from, undefined, { ...group[0].node.attrs, columns });
      continue;
    }
    for (const block of [...group].reverse()) if (block.run) unwrap(transaction, block.from, block.node);
    if (!columns) continue;
    if (styleRef === undefined) {
      // The template's look for 分栏, or the one runs of it already have; else one without a frame.
      styleRef = chalkLeeBoxStyleForKind(layout?.boxStyles ?? {}, layout?.boxStyleRef ?? undefined, CHALKLEE_COLUMNS_KIND) ?? null;
      if (!styleRef && layout) { const added = withStyle(layout, COLUMNS_STYLE); styleRef = added.name; layout = added.layout; }
      styleRef ??= chalkLeeBoxStyleName(layout, undefined) ?? null;
    }
    const to = from + group.reduce((size, block) => size + (block.run ? block.node.content.size : block.node.nodeSize), 0);
    transaction.wrap(new NodeRange(transaction.doc.resolve(from), transaction.doc.resolve(to), 0), [{ type: state.schema.nodes.box,
      attrs: { id: `node_${crypto.randomUUID()}`, kind: CHALKLEE_COLUMNS_KIND, styleRef, label: "", columns } }]);
  }
  if (!transaction.docChanged) return null;
  if (layout && layout !== state.doc.attrs.runtimeLayout) {
    const used = new Set<string>();
    transaction.doc.forEach(node => { if (node.type.name === "box") used.add(String(node.attrs.styleRef ?? "")); });
    transaction.setDocAttribute("runtimeLayout", withoutUnusedPresetCopies(layout, used, transaction.doc));
  }
  return closeHistory(transaction);
}
