import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { printedCitation, questionCitation } from "../../../shared/document/citation";
import { CHALKLEE_DIFFICULTY_COLORS, CHALKLEE_DIFFICULTY_LOOKS, chalkLeeDifficultyStep, printedDifficulty } from "../../../shared/document/printedDifficulty";
import { blockDecorationSet } from "./blockDecorations";
import { changesOnlyPictures } from "./blockContent";
import { onlyQuestionNumbersChanged } from "./questionNumberStep";
import { chalkLeeInlineProseEdit, placedPictureLine } from "./paragraphEdits";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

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

/** Whether any question of the paper has a difficulty, for offering to print them. */
export function chalkLeeDocumentHasDifficulty(doc: ProseMirrorNode) {
  let found = false;
  eachPaperQuestion(doc, node => { if (!found && printedDifficulty(node.attrs.difficulty)) found = true; });
  return found;
}

/** What is drawn after a number, in the order printed: the stars, then the citation. */
function marker(className: string, text: string) {
  const span = document.createElement("span");
  span.className = className;
  span.contentEditable = "false";
  span.textContent = text;
  return span;
}

/**
 * The difficulty, printed in every look the paper may take: the paper says which (`data-difficulty-look`), so a look
 * pointed at in 排版 shows at once and the document need not be drawn again.
 */
function difficultyMarker(difficulty: unknown) {
  const span = marker("chalklee-question-difficulty", "");
  for (const { id } of CHALKLEE_DIFFICULTY_LOOKS) span.dataset[id] = printedDifficulty(difficulty, id) ?? "";
  // How far the bar fills, and the difficulty's own colours for a paper coloured by it.
  const step = chalkLeeDifficultyStep(difficulty);
  span.style.setProperty("--chalklee-difficulty-step", String(step));
  // What is left of the five, for the looks that draw it paler beside the part reached.
  if (step) Object.assign(span.dataset, { restStars: "★".repeat(5 - step), filledDots: "●".repeat(step), restDots: "●".repeat(5 - step) });
  const colors = CHALKLEE_DIFFICULTY_COLORS[difficulty as keyof typeof CHALKLEE_DIFFICULTY_COLORS];
  if (colors) {
    span.style.setProperty("--chalklee-difficulty-level-mark", colors.mark);
    span.style.setProperty("--chalklee-difficulty-level-ink", colors.ink);
  }
  return span;
}

/**
 * A question's citation printed right after its number, as “1.（2018 蛟川二模）若……”, and, on a paper that shows
 * difficulty, its stars before it, as “1.★★★（2018 蛟川二模）”: drawn at the start of the stem's or material's first
 * line, not typed into it, so the stem still reads as the question itself. A stem that opens with a table or formula
 * block has no line to put them on and shows them nowhere.
 */
export function chalkLeeCitationDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  const showDifficulty = Boolean((doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.showDifficulty);
  eachPaperQuestion(doc, (node, position) => {
    const citation = questionCitation(node.attrs.citation);
    const stars = showDifficulty ? printedDifficulty(node.attrs.difficulty) : null;
    const line = node.firstChild?.firstChild;
    if ((!citation && !stars) || line?.type.name !== "paragraph") return;
    if (stars) {
      decorations.push(Decoration.widget(position + 3, () => difficultyMarker(node.attrs.difficulty),
        { side: -2, ignoreSelection: true, marks: [], key: `difficulty:${node.attrs.id}:${stars}` }));
    }
    if (citation) {
      const text = printedCitation(citation);
      decorations.push(Decoration.widget(position + 3, () => {
        // The words alone: the paper's look draws the brackets, or a label or outline around them.
        const span = marker("chalklee-question-citation", citation);
        span.dataset.chalkleeCitation = "";
        return span;
      }, { side: -1, ignoreSelection: true, marks: [], key: `citation:${node.attrs.id}:${text}` }));
    }
  });
  return blockDecorationSet(doc, decorations);
}

const citationsKey = new PluginKey<DecorationSet>("chalkLeeQuestionCitations");

export const ChalkLeeQuestionCitationExtension = Extension.create({
  name: "chalkLeeQuestionCitations",
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: citationsKey,
      state: {
        init: (_config, state) => chalkLeeCitationDecorations(state.doc),
        apply: (transaction, current) => {
          if (changesOnlyPictures(transaction) || onlyQuestionNumbersChanged(transaction)) return current;
          // Inserting prose at the start of a stem leaves its prefix widgets
          // on the left. Neither the owner nor the first block type changes.
          return chalkLeeInlineProseEdit(transaction) || placedPictureLine(transaction)?.index()
            ? current.map(transaction.mapping, transaction.doc)
            : chalkLeeCitationDecorations(transaction.doc);
        }
      },
      props: { decorations: state => citationsKey.getState(state) }
    })];
  }
});
