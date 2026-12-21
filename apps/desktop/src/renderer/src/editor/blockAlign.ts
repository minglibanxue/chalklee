import { Extension } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { chalkLeeAlignNewPictures } from "./imageLayout";
import type { ChalkLeeBlockAlign, ChalkLeeEditorLayout } from "./layoutAppearance";

/**
 * Where the paper's tables stand across the line, one by one or all together, and the pictures and tables put in later
 * standing as the paper's 图片 and 表格 settings say.
 */

/** Where a table stands: one narrower than the line, at the left unless set otherwise. */
export const chalkLeeTableAlign = (node: PMNode): ChalkLeeBlockAlign => node.attrs.align === "center" || node.attrs.align === "right" ? node.attrs.align : "left";
const stored = (align: ChalkLeeBlockAlign) => align === "left" ? null : align;

/** A table drawn as one, aligned with the others; one without lines lays out pictures or sums and keeps its place. */
const alignedTable = (node: PMNode) => node.type.name === "table" && node.attrs.borderless !== true;

/** One table stands as `align`; null when it already does. */
export function chalkLeeAlignTableTransaction(state: EditorState, pos: number, align: ChalkLeeBlockAlign) {
  const node = state.doc.nodeAt(pos);
  if (!node || node.type.name !== "table" || chalkLeeTableAlign(node) === align) return null;
  return closeHistory(state.tr).setNodeMarkup(pos, undefined, { ...node.attrs, align: stored(align) }, node.marks);
}

/**
 * The paper's 表格 setting: every table drawn as one stands as `align`, and so do those put in later. One undoable
 * change; `changed` counts the tables that stood elsewhere. Null when neither they nor the setting change.
 */
export function chalkLeeAlignTablesTransaction(state: EditorState, align: ChalkLeeBlockAlign): { transaction: Transaction; changed: number } | null {
  const transaction = closeHistory(state.tr);
  let changed = 0;
  state.doc.descendants((node, pos) => {
    if (node.type.name !== "table") return !node.isTextblock;
    if (alignedTable(node) && chalkLeeTableAlign(node) !== align) {
      transaction.setNodeMarkup(pos, undefined, { ...node.attrs, align: stored(align) }, node.marks);
      changed += 1;
    }
    return false;
  });
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (layout && layout.tableAlign !== align) transaction.setDocAttribute("runtimeLayout", { ...layout, tableAlign: align });
  return transaction.docChanged ? { transaction, changed } : null;
}

const PLACED = new Set(["image", "imageInline", "table"]);
const placed = (node: PMNode) => PLACED.has(node.type.name);

/** Whether a change brought pictures or tables in: only then are the ones new to the paper looked for. */
function bringsBlocks(transactions: readonly Transaction[]) {
  for (const transaction of transactions) for (const step of transaction.steps) {
    const slice = (step as { slice?: { content: { size: number; descendants(f: (node: PMNode) => boolean | void): void } } }).slice;
    if (!slice?.content.size) continue;
    let found = false;
    slice.content.descendants(node => {
      if (found) return false;
      if (placed(node)) found = true;
      return !found;
    });
    if (found) return true;
  }
  return false;
}

/** The ids of the pictures and tables on the paper. */
function blockIds(doc: PMNode) {
  const ids = new Set<string>();
  doc.descendants(node => {
    if (placed(node) && node.attrs.id) ids.add(String(node.attrs.id));
  });
  return ids;
}

/**
 * Pictures and tables pasted, inserted or written in by ChalkLee AI stand as the paper's settings say, in the same
 * step, so one undo takes them out as they came. Those moved within the paper keep their ids and their place; undo and
 * redo bring back what was.
 */
export function chalkLeeNewBlocksAlignPlugin() {
  return new Plugin({
    key: new PluginKey("chalkLeeNewBlocksAlign"),
    appendTransaction(transactions, before, state) {
      const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
      if (!layout?.pictureAlign && !layout?.tableAlign) return null;
      if (!transactions.some(transaction => transaction.docChanged) || transactions.some(transaction => transaction.getMeta("history$"))) return null;
      if (!bringsBlocks(transactions)) return null;
      const old = blockIds(before.doc), fresh = new Set<string>();
      state.doc.descendants(node => {
        if (placed(node) && node.attrs.id && !old.has(String(node.attrs.id))) fresh.add(String(node.attrs.id));
      });
      if (!fresh.size) return null;
      const transaction = state.tr;
      if (layout.pictureAlign) chalkLeeAlignNewPictures(transaction, fresh, layout.pictureAlign);
      if (layout.tableAlign) {
        const align = layout.tableAlign;
        transaction.doc.descendants((node, pos) => {
          if (node.type.name !== "table") return !node.isTextblock;
          if (alignedTable(node) && fresh.has(String(node.attrs.id)) && chalkLeeTableAlign(node) !== align) transaction.setNodeMarkup(pos, undefined, { ...node.attrs, align: stored(align) }, node.marks);
          return false;
        });
      }
      return transaction.docChanged ? transaction : null;
    }
  });
}

export const ChalkLeeBlockAlignExtension = Extension.create({
  name: "chalkLeeBlockAlign",
  addProseMirrorPlugins: () => [chalkLeeNewBlocksAlignPlugin()]
});
