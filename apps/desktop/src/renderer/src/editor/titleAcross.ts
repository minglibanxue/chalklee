import type { ChalkLeePageAppearance } from "@chalklee/format";
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { chalkLeeTitleAcross, chalkLeeTitleRuns } from "../../../shared/document/titleAcross";

const isTitle = (node: ProseMirrorNode) => node.type.name === "heading" && node.attrs.level === 1;

/** Whether a title reaches across the columns of this paper, whose sheets then have columns of unequal heights. */
export const chalkLeeHasTitleAcross = (doc: ProseMirrorNode) =>
  chalkLeeTitleAcross(doc.attrs.runtimePage as ChalkLeePageAppearance | null) && doc.content.content.some(isTitle);

/** Marks 大标题 and the lines that go with it where they reach across the paper's columns (paper.css draws them so). */
export function chalkLeeTitleAcrossDecorations(doc: ProseMirrorNode): DecorationSet {
  if (!chalkLeeTitleAcross(doc.attrs.runtimePage as ChalkLeePageAppearance | null)) return DecorationSet.empty;
  const runs = chalkLeeTitleRuns(doc.childCount, index => isTitle(doc.child(index)), index => {
    const node = doc.child(index);
    return { type: node.type.name, role: node.attrs.role, textAlign: node.attrs.textAlign,
      text: node.isTextblock ? node.textBetween(0, node.content.size, "", leaf => leaf.type.name === "blank" ? "____" : " ") : "" };
  });
  if (!runs.length) return DecorationSet.empty;
  const marks: Decoration[] = [];
  doc.forEach((node, offset, index) => {
    if (runs.some(([from, to]) => index >= from && index < to)) marks.push(Decoration.node(offset, offset + node.nodeSize, { "data-across-columns": "" }));
  });
  return DecorationSet.create(doc, marks);
}

export const ChalkLeeTitleAcrossExtension = Extension.create({
  name: "chalkLeeTitleAcross",
  addProseMirrorPlugins: () => [new Plugin<DecorationSet>({
    key: new PluginKey("chalkLeeTitleAcross"),
    state: {
      init: (_config, state) => chalkLeeTitleAcrossDecorations(state.doc),
      apply: (transaction, decorations) => transaction.docChanged ? chalkLeeTitleAcrossDecorations(transaction.doc) : decorations
    },
    props: { decorations(state) { return this.getState(state); } }
  })]
});
