import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import type { QuestionSnapshot } from "../../../shared/questionBank/search";
import { prepareQuestionInsertion, type PreparedQuestionAsset } from "../../../shared/questionBank/questionCopy";

export { prepareQuestionInsertion, type PreparedQuestionAsset, type PreparedQuestionInsertion } from "../../../shared/questionBank/questionCopy";

/** Where inserted questions go next to a named top-level block; null once that block is gone. */
export function questionInsertionAnchorPosition(doc: ProseMirrorNode, placement: { afterId: string } | { beforeId: string }) {
  const after = "afterId" in placement;
  const id = after ? placement.afterId : placement.beforeId;
  let position: number | null = null;
  doc.forEach((node, offset) => {
    if (position === null && node.attrs.id === id) position = after ? offset + node.nodeSize : offset;
  });
  return position;
}

/**
 * What a question taken out keeps for the questions put in its place: its number, typed (例1) or left out, for the
 * first of them; with one in its place, its score and question style too, which belong to the paper's layout and
 * total. Tags, difficulty, citation and note describe the old question and go with it.
 */
export function keepReplacedQuestionPlace(nodes: JSONContent[], replaced: { type: string; attrs: Record<string, unknown> }) {
  const [first] = nodes;
  if (!first) return;
  const attrs: Record<string, unknown> = { ...first.attrs };
  const number = replaced.attrs.number as { mode?: string } | null | undefined;
  // Only a group can carry the paper's numbering on through its subquestions.
  if (number?.mode && number.mode !== "auto" && (number.mode !== "continue" || first.type === "questionGroup")) attrs.number = structuredClone(number);
  if (nodes.length === 1) {
    if (typeof replaced.attrs.score === "number" && replaced.type === "question" && first.type === "question") attrs.score = replaced.attrs.score;
    if (typeof replaced.attrs.styleRef === "string" && replaced.attrs.styleRef) attrs.styleRef = replaced.attrs.styleRef;
  }
  first.attrs = attrs;
}

/** A new paper with the questions in the given order under its title, prepared exactly as an insertion into an empty document. */
export function createQuestionPaper(
  title: string,
  snapshots: readonly QuestionSnapshot[],
  createId: () => string = () => `node_${crypto.randomUUID()}`,
  createAssetId?: () => string
): { document: ChalkLeeDocument; assets: PreparedQuestionAsset[]; questionIds: string[] } {
  const document = createEmptyChalkLeeDocument(title, createId);
  const prepared = prepareQuestionInsertion(snapshots, { document, manifest: { assets: [] } }, createId, createAssetId);
  // The empty paragraph after the questions stays, so the teacher can keep typing below them.
  const [heading, ...rest] = document.content.content;
  document.content.content = [heading, ...prepared.nodes, ...rest] as ChalkLeeDocument["content"]["content"];
  document.provenance = prepared.provenance;
  return { document, assets: prepared.assets, questionIds: prepared.questionIds };
}
