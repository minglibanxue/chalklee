import type { JSONContent } from "@tiptap/core";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { chalkLeeNumberStart, type ChalkLeeArchive, type ChalkLeeDocument, type ChalkLeeRootNode } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { chalkLeeNumberKeepingStart } from "../../../shared/document/numbering";
import { snapshotFromArchive } from "../../../shared/questionBank/snapshot";
import { chalkLeeTitleFromContent, sanitizeChalkLeeEditorJson, snapshotChalkLeeEditorContent } from "./editing";
import { questionIdentity } from "../../../shared/questionBank/questionFace";
import { extractQuestionBankEntries, keptQuestionTags, questionPaperName, type DeletedQuestionCopy, questionContentHash, questionOrigins, type QuestionBankLocation, type QuestionSnapshot, type ReplacementQuestion } from "../../../shared/questionBank/search";
import type { QuestionContentNode } from "../../../shared/questionBank/contentEdit";
import { prepareBasketInsertion, prepareQuestionInsertion, type BasketInsertionPart, type PreparedQuestionAsset } from "../../../shared/questionBank/questionCopy";
import { knowledgeInsertLevel, withKnowledgeLevel } from "../../../shared/questionBank/knowledgeMarks";

export { prepareBasketInsertion, prepareQuestionInsertion, type BasketInsertionPart, type PreparedQuestionAsset, type PreparedQuestionInsertion } from "../../../shared/questionBank/questionCopy";

/** The question bank reads the paper opening up to the first question,
 * headings (also inside boxes), and whether the paper contains math. Keep
 * that context but skip serializing the bodies of unrelated single questions.
 * Keep groups intact for their solution links. Nested sources use the full paper. */
function paperQuestionContext(doc: ProseMirrorNode, id: string) {
  if (!doc.content.content.some(block => block.attrs.id === id && (block.type.name === "question" || block.type.name === "questionGroup"))) return doc;
  let first = true, math = false;
  const blocks = doc.content.content.filter(block => {
    if (block.type.name !== "question" || block.attrs.runtimeAuto != null) return true;
    let keep = first || block.attrs.id === id;
    first = false;
    if (!math) block.descendants(node => {
      if (math || node.attrs.runtimeAuto != null || node.type.name === "outputAppendix") return false;
      if (node.type.name === "mathInline" || node.type.name === "blockMath") {
        math = true;
        keep = true;
        return false;
      }
    });
    return keep;
  });
  return blocks.length === doc.childCount ? doc : doc.copy(Fragment.fromArray(blocks));
}

/** Take the question from one full editor revision, including unsaved pictures,
 * the surrounding headings used for type and citation, and grouped solutions. */
export async function snapshotPaperQuestion(doc: ProseMirrorNode, archive: ChalkLeeArchive, source: QuestionBankLocation) {
  const content = await snapshotChalkLeeEditorContent(paperQuestionContext(doc, source.questionId)) as ChalkLeeRootNode;
  content.content ??= [];
  const { metadata } = archive.document;
  return snapshotFromArchive({
    document: { ...archive.document, metadata: { ...metadata, title: chalkLeeTitleFromContent(content, metadata.title) }, content },
    manifest: archive.manifest,
    readAsset: async id => archive.assets[id]
  }, source);
}

/** The immutable revision from before the deletion, even if autosave or another edit has already run. */
export async function snapshotDeletedQuestion(doc: ProseMirrorNode, archive: ChalkLeeArchive, path: string, relativePath: string,
  questionId: string): Promise<DeletedQuestionCopy> {
  const content = await snapshotChalkLeeEditorContent(doc) as ChalkLeeRootNode;
  const document = { ...archive.document, content };
  const file = { path, relativePath, documentTitle: questionPaperName(relativePath) };
  const snapshot = await snapshotFromArchive({ document, manifest: archive.manifest, readAsset: async id => archive.assets[id] },
    { ...file, questionId, number: "" });
  // Newly pasted images may not have been saved yet. Compare the actual bytes.
  for (const asset of snapshot.assets) {
    const hash = await crypto.subtle.digest("SHA-256", asset.data);
    asset.sha256 = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
  }
  const assetHashes = new Map(snapshot.assets.map(asset => [asset.id, asset.sha256]));
  const entry = extractQuestionBankEntries(document, { ...file, assetHashes }).find(q => q.questionId === questionId);
  if (!entry?.archiveKey) throw new Error("无法读取删除前的题目。");
  snapshot.location.number = entry.number;
  delete snapshot.document;
  return { snapshot, tags: keptQuestionTags(entry.tags, entry.years, entry.grades), archiveKey: entry.archiveKey };
}

// Pending pictures share a placeholder hash and cannot establish a match across papers.
function savedImageHashes(archive: ChalkLeeArchive) {
  return new Map(archive.manifest.assets.filter(asset => /^[0-9a-f]{64}$/.test(asset.sha256)).map(asset => [asset.id, asset.sha256]));
}

export function liveQuestionFace(node: ProseMirrorNode, archive: ChalkLeeArchive) {
  return questionIdentity(sanitizeChalkLeeEditorJson(node.toJSON()), savedImageHashes(archive), "archive").faceKey;
}

/** Copies inside one paper stay separate in search. Check them on the live paper, including
 * a copy not saved yet, before asking the library about other documents. */
export function replacementQuestion(
  content: JSONContent, archive: ChalkLeeArchive, path: string, relativePath: string, id: string,
  incoming: readonly QuestionSnapshot[], removed: (id: string) => boolean
): ReplacementQuestion | null {
  const whole: JSONContent[] = [];
  const visit = (node: JSONContent) => {
    if (node.type === "question" || node.type === "questionGroup") whole.push(node);
    else node.content?.forEach(visit);
  };
  visit(content);
  const node = whole.find(item => item.attrs?.id === id);
  if (!node) throw new Error("找不到要替换的题目，请重新选择。");
  if (removed(id)) return null;
  const hashes = savedImageHashes(archive);
  const face = questionIdentity(node, hashes, "local");
  const versionKey = questionIdentity(node, hashes, "archive").faceKey;
  if (face.faceKey) {
    if (whole.some(other => other !== node && !removed(other.attrs?.id) && questionIdentity(other, hashes, "archive").faceKey === versionKey)) return null;
    for (const item of incoming) {
      const own = item.location.path === path || item.location.relativePath === relativePath;
      const source = new Map(item.assets.filter(asset => !own || /^[0-9a-f]{64}$/.test(asset.sha256)).map(asset => [asset.id, asset.sha256]));
      if (questionIdentity(item.node as QuestionContentNode, source, own ? "local" : "face").faceKey === face.faceKey &&
        questionIdentity(item.node as QuestionContentNode, source, "archive").faceKey === versionKey) return null;
    }
  }
  const copiedFrom = questionOrigins(archive.document.provenance).get(id) ?? null;
  return { path, relativePath, questionId: id, copiedFrom, group: node.type === "questionGroup", versionKey, revisionHash: questionContentHash(node), ...face };
}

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
  // A section numbered from 1 again still is with another question first.
  else if (chalkLeeNumberStart(number) !== null) attrs.number = chalkLeeNumberKeepingStart((attrs.number ?? { mode: "auto" }) as object, number);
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

/**
 * A new document with the basket's questions and knowledge in its order under its title, prepared as an insertion into
 * an empty document: each piece of knowledge a section under the title, one piece wherever it goes.
 */
export function createBasketPaper(
  title: string,
  parts: readonly BasketInsertionPart[],
  createId: () => string = () => `node_${crypto.randomUUID()}`,
  createAssetId?: () => string
): { document: ChalkLeeDocument; assets: PreparedQuestionAsset[]; questionIds: string[] } {
  if (!parts.some(part => part.kind === "knowledge")) return createQuestionPaper(title, parts.map(part => part.snapshot as QuestionSnapshot), createId, createAssetId);
  const document = createEmptyChalkLeeDocument(title, createId);
  const prepared = prepareBasketInsertion(parts, { document, manifest: { assets: [] } }, createId, createAssetId);
  const [heading, ...rest] = document.content.content;
  const level = knowledgeInsertLevel([heading] as never, 1, new Set());
  const nodes = prepared.parts.flatMap(part => part.kind === "question" ? [part.node] : withKnowledgeLevel(part.nodes, level));
  document.content.content = [heading, ...nodes, ...rest] as ChalkLeeDocument["content"]["content"];
  document.provenance = prepared.provenance;
  // Marked, so each piece is what its mark says rather than what its headings would make of it.
  document.metadata = { ...document.metadata, knowledgeMarked: true };
  return { document, assets: prepared.assets, questionIds: prepared.questionIds };
}
