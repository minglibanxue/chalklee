import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { printedCitation, questionCitation } from "../../../shared/document/citation";

const isQuestion = (node: ProseMirrorNode) => node.type.name === "question" || node.type.name === "questionGroup";

/** Each question of the paper itself, at the top or in a box, with where it starts. */
function eachPaperQuestion(doc: ProseMirrorNode, visit: (node: ProseMirrorNode, position: number) => void) {
  doc.forEach((node, offset) => {
    if (isQuestion(node)) visit(node, offset);
    else if (node.type.name === "box") node.forEach((child, childOffset) => { if (isQuestion(child)) visit(child, offset + 1 + childOffset); });
  });
}

/** Whether any question of the paper has a citation, for offering to hide them. */
export function chalkLeeDocumentHasCitations(doc: ProseMirrorNode) {
  let found = false;
  eachPaperQuestion(doc, node => { if (!found && questionCitation(node.attrs.citation)) found = true; });
  return found;
}

/**
 * A question's citation printed right after its number, as “1.（2018 蛟川二模）若……”: drawn at the start of the
 * stem's or material's first line, not typed into it, so the stem still reads as the question itself. A stem that
 * opens with a table or formula block has no line to put it on and shows it nowhere.
 */
export function chalkLeeCitationDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  eachPaperQuestion(doc, (node, position) => {
    const citation = questionCitation(node.attrs.citation);
    const line = node.firstChild?.firstChild;
    if (!citation || line?.type.name !== "paragraph") return;
    const text = printedCitation(citation);
    decorations.push(Decoration.widget(position + 3, () => {
      const span = document.createElement("span");
      span.className = "chalklee-question-citation";
      span.contentEditable = "false";
      span.dataset.chalkleeCitation = "";
      span.textContent = text;
      return span;
    }, { side: -1, ignoreSelection: true, marks: [], key: `citation:${node.attrs.id}:${text}` }));
  });
  return DecorationSet.create(doc, decorations);
}

const citationsKey = new PluginKey<DecorationSet>("chalkLeeQuestionCitations");

export const ChalkLeeQuestionCitationExtension = Extension.create({
  name: "chalkLeeQuestionCitations",
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: citationsKey,
      state: {
        init: (_config, state) => chalkLeeCitationDecorations(state.doc),
        apply: (transaction, current) => transaction.docChanged ? chalkLeeCitationDecorations(transaction.doc) : current
      },
      props: { decorations: state => citationsKey.getState(state) }
    })];
  }
});
