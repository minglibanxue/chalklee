import type { ChalkLeePageAppearance } from "@chalklee/format";
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { chalkLeeTitleAcross, chalkLeeTitleRuns } from "../../../shared/document/titleAcross";

const isTitle = (node: ProseMirrorNode) => node.type.name === "heading" && node.attrs.level === 1;
type TitleAcrossState = { preview: boolean | null; decorations: DecorationSet };
const titleAcrossKey = new PluginKey<TitleAcrossState>("chalkLeeTitleAcross");

/** Preview the template's page without changing the document or its undo history. */
export function chalkLeeTitlePreviewTransaction(state: EditorState, page?: ChalkLeePageAppearance) {
  const preview = page ? chalkLeeTitleAcross(page) : null;
  return titlePreview(state, preview);
}

/** Each new measuring range starts with the saved page, even when the
 * visible editor is previewing different columns in the layout gallery. */
export function chalkLeeMeasurementTitlePreview(editor: EditorState, measure: EditorState) {
  return titlePreview(measure, titleAcrossKey.getState(editor)?.preview ?? null);
}

function titlePreview(state: EditorState, preview: boolean | null) {
  const current = titleAcrossKey.getState(state);
  if (!current || current.preview === preview) return null;
  return state.tr.setMeta(titleAcrossKey, preview).setMeta("addToHistory", false);
}

export const chalkLeeTitleAcrossDecorations = (state: EditorState) =>
  titleAcrossKey.getState(state)?.decorations ?? DecorationSet.empty;

/** Whether a title reaches across the columns of this paper, whose sheets then have columns of unequal heights. */
export const chalkLeeHasTitleAcross = (state: EditorState) => chalkLeeTitleAcrossDecorations(state) !== DecorationSet.empty;

/** Marks 大标题 and the lines that go with it where they reach across the paper's columns (paper.css draws them so). */
function titleDecorations(doc: ProseMirrorNode, preview: boolean | null): DecorationSet {
  if (!(preview ?? chalkLeeTitleAcross(doc.attrs.runtimePage))) return DecorationSet.empty;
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
  addProseMirrorPlugins: () => [new Plugin<TitleAcrossState>({
    key: titleAcrossKey,
    state: {
      init: (_config, state) => ({ preview: null, decorations: titleDecorations(state.doc, null) }),
      apply(transaction, current) {
        const next = transaction.getMeta(titleAcrossKey) as boolean | null | undefined;
        if (next === undefined && !transaction.docChanged) return current;
        const preview = next === undefined ? current.preview : next;
        return { preview, decorations: titleDecorations(transaction.doc, preview) };
      }
    },
    props: { decorations: chalkLeeTitleAcrossDecorations }
  })]
});
