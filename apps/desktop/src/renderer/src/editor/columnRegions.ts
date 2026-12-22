import type { ChalkLeeColumnRule, ChalkLeeColumns, ChalkLeePageAppearance } from "@chalklee/format";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { chalkLeeBoxColumns } from "./boxColumns";
import { chalkLeeBoxKindReader } from "./boxKinds";
import { withStyle, withoutUnusedPresetCopies } from "./boxStyles";
import { chalkLeeBoxStyle, chalkLeeBoxStyleName, type ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeBoxStyleForKind, chalkLeeBoxStyleShows } from "../../../shared/document/blockKinds";
import { CHALKLEE_COLUMNS_HELD as HELD, CHALKLEE_COLUMNS_KIND, CHALKLEE_COLUMNS_STYLE as COLUMNS_STYLE } from "../../../shared/document/columnRuns";

export { CHALKLEE_COLUMNS_KIND };

/** Where columns go: the box the selection is in, the blocks it covers, or, with nothing selected, the whole paper. */
export type ChalkLeeColumnsTarget =
  | { kind: "box"; position: number; node: ProseMirrorNode; columns: ChalkLeeColumns | null }
  | { kind: "blocks"; from: number; to: number }
  | { kind: "paper"; count: number; rule: ChalkLeeColumnRule | null };

export function chalkLeeColumnsTarget(state: EditorState): ChalkLeeColumnsTarget {
  const { $from, $to, empty } = state.selection;
  const boxAt = (depth: number) => depth >= 1 && $from.node(1).type.name === "box" ? $from.before(1) : null;
  const box = boxAt($from.depth);
  // In one box, or the box selected whole.
  if (box !== null && $to.depth >= 1 && $to.before(1) === box || state.doc.nodeAt($from.pos)?.type.name === "box" && $to.pos === $from.pos + state.doc.nodeAt($from.pos)!.nodeSize) {
    const position = box ?? $from.pos, node = state.doc.nodeAt(position)!;
    return { kind: "box", position, node, columns: chalkLeeBoxColumns(node.attrs.columns) };
  }
  if (!empty && $from.depth >= 1) return { kind: "blocks", from: $from.before(1), to: $to.depth >= 1 ? $to.after(1) : $to.pos };
  const page = state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
  return { kind: "paper", count: page?.columnCount ?? 1, rule: page?.columnRule ?? null };
}

/** A run in columns that is no more than that: in its own look, without a frame or a title, so taking its columns away takes it away. */
/** A block of 分栏 with no look of its own: only the columns a run of the paper is set in, not a box the teacher drew. */
export function isChalkLeeColumnsRun(state: EditorState, node: ProseMirrorNode) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  return chalkLeeBoxKindReader(state.doc)(node.attrs).word === CHALKLEE_COLUMNS_KIND && !chalkLeeBoxStyleShows(chalkLeeBoxStyle(layout, node.attrs.styleRef));
}

/**
 * A box set in `count` columns, its line between them kept; one column takes the columns away, and a run that was only
 * columns with them. One undoable step.
 */
export function chalkLeeBoxColumnsTransaction(state: EditorState, position: number, count: number, rule?: ChalkLeeColumnRule | null): Transaction | null {
  const node = state.doc.nodeAt(position);
  if (node?.type.name !== "box") return null;
  const current = chalkLeeBoxColumns(node.attrs.columns);
  if (count <= 1) {
    if (isChalkLeeColumnsRun(state, node)) {
      const transaction = state.tr.replaceWith(position, position + node.nodeSize, node.content);
      return closeHistory(transaction.setSelection(TextSelection.near(transaction.doc.resolve(Math.min(position + 1, transaction.doc.content.size)))));
    }
    return current ? closeHistory(state.tr.setNodeMarkup(position, undefined, { ...node.attrs, columns: null })) : null;
  }
  const kept = rule === undefined ? current?.rule : rule ?? undefined;
  const columns: ChalkLeeColumns = { ...current, count, ...(kept ? { rule: kept } : {}) };
  if (!kept) delete columns.rule;
  if (JSON.stringify(columns) === JSON.stringify(current)) return null;
  return closeHistory(state.tr.setNodeMarkup(position, undefined, { ...node.attrs, columns }));
}

/**
 * The top-level blocks from `from` to `to` set in columns: each run between headings, page breaks and boxes goes into
 * a block of 分栏, in the template's look for it or one with no frame. Headings stay across the page above their runs.
 */
export function chalkLeeColumnsRunTransaction(state: EditorState, from: number, to: number, count: number, rule?: ChalkLeeColumnRule | null): Transaction | null {
  if (count <= 1) return null;
  const runs: Array<{ from: number; to: number; nodes: ProseMirrorNode[] }> = [];
  let open: (typeof runs)[number] | null = null;
  state.doc.forEach((node, position) => {
    if (position + node.nodeSize <= from || position >= to) return;
    if (!HELD.has(node.type.name)) { open = null; return; }
    if (open) { open.nodes.push(node); open.to = position + node.nodeSize; }
    else runs.push(open = { from: position, to: position + node.nodeSize, nodes: [node] });
  });
  // Empty lines alone are no run.
  const kept = runs.filter(run => run.nodes.some(node => node.type.name !== "paragraph" || node.content.size));
  if (!kept.length) return null;
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  // The template's look for 分栏, or the one runs of it already have; else one without a frame.
  const found = chalkLeeBoxStyleForKind(layout?.boxStyles ?? {}, layout?.boxStyleRef ?? undefined, CHALKLEE_COLUMNS_KIND);
  let styleRef = found ?? chalkLeeBoxStyleName(layout, undefined);
  let nextLayout = layout;
  if (!found && layout) {
    const added = withStyle(layout, COLUMNS_STYLE);
    styleRef = added.name;
    nextLayout = added.layout;
  }
  const columns: ChalkLeeColumns = { count, ...(rule ? { rule } : {}) };
  const transaction = state.tr;
  for (const run of [...kept].reverse()) {
    const box = state.schema.nodes.box.create({ id: `node_${crypto.randomUUID()}`, kind: CHALKLEE_COLUMNS_KIND, styleRef, label: "", columns }, run.nodes);
    transaction.replaceWith(run.from, run.to, box);
  }
  if (nextLayout && nextLayout !== layout) {
    const used = new Set<string>();
    transaction.doc.forEach(node => { if (node.type.name === "box") used.add(String(node.attrs.styleRef ?? "")); });
    transaction.setDocAttribute("runtimeLayout", withoutUnusedPresetCopies(nextLayout, used, transaction.doc));
  }
  const first = kept[0].from;
  transaction.setSelection(TextSelection.near(transaction.doc.resolve(Math.min(first + 2, transaction.doc.content.size))));
  return closeHistory(transaction);
}
