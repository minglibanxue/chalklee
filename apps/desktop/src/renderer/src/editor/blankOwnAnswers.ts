import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { chalkLeeBlankOwnAnswer } from "../../../shared/document/answersInStem";

type OwnAnswer = { offset: number; size: number; answer: NonNullable<ReturnType<typeof chalkLeeBlankOwnAnswer>> };

/** The lines keeping an answer in each line of text; an unchanged line is the same node, read once while typing. */
const linesRead = new WeakMap<ProseMirrorNode, OwnAnswer[]>();
function answersIn(textblock: ProseMirrorNode): OwnAnswer[] {
  let found = linesRead.get(textblock);
  if (!found) {
    found = [];
    textblock.forEach((child, offset) => {
      const answer = child.type.name === "blank" ? chalkLeeBlankOwnAnswer(child.attrs.answer) : null;
      if (answer) found!.push({ offset, size: child.nodeSize, answer });
    });
    linesRead.set(textblock, found);
  }
  return found;
}

/**
 * A fill-in line in the explanation of a lesson, made from the words it stands for, keeps them as its answer: the
 * teacher's paper prints them on the line, the students' paper leaves it empty. A question's lines are filled from the
 * question's 答案 instead, when the paper says so (see answerBrackets.ts).
 */
function ownAnswers(doc: ProseMirrorNode) {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "question" || node.type.name === "questionGroup") return false;
    if (!node.isTextblock) return true;
    for (const { offset, size, answer } of answersIn(node)) {
      const from = pos + 1 + offset;
      decorations.push(Decoration.node(from, from + size, { "data-own-answer": "" }, { chalkLeeBlankAnswer: answer }));
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

const key = new PluginKey<DecorationSet>("chalkLeeBlankOwnAnswers");

export const ChalkLeeBlankOwnAnswersExtension = Extension.create({
  name: "chalkLeeBlankOwnAnswers",
  addProseMirrorPlugins: () => [new Plugin<DecorationSet>({
    key,
    state: {
      init: (_, state) => ownAnswers(state.doc),
      apply: (transaction, set) => transaction.docChanged ? ownAnswers(transaction.doc) : set
    },
    props: { decorations: state => key.getState(state) }
  })]
});
