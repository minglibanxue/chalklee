import type { ChalkLeeArchiveReader, ChalkLeeDocument } from "@chalklee/format";
import { chalkLeeContentHasMath } from "../document/bodyFonts";
import { questionContentHash, type QuestionBankLocation, type QuestionSnapshot } from "./search";
import { findSubquestion, questionGroupPart } from "./groupPart";
import { standaloneQuestion, toldQuestionTypes } from "./settleTypes";

type JsonNode = { type?: string; attrs?: Record<string, unknown>; content?: JsonNode[] };

export function findQuestionNode(nodes: JsonNode[], questionId: string): JsonNode | null {
  for (const node of nodes) {
    if ((node.type === "question" || node.type === "questionGroup") && node.attrs?.id === questionId) return node;
    if (node.content) {
      const found = findQuestionNode(node.content, questionId);
      if (found) return found;
    }
  }
  return null;
}

export function collectAssetIds(node: JsonNode, ids: Set<string>, visibleIds?: Set<string>) {
  if ((node.type === "image" || node.type === "imageInline") && typeof node.attrs?.assetId === "string") {
    ids.add(node.attrs.assetId);
    visibleIds?.add(node.attrs.assetId);
  }
  const childVisibleIds = node.type === "questionAnswer" || node.type === "questionAnalysis" ? undefined : visibleIds;
  node.content?.forEach(child => collectAssetIds(child, ids, childVisibleIds));
}

/**
 * Subquestion `subId` of a paper taken by itself, as it goes into another document: its group's material and type,
 * the type its section heading gives and the paper's citation written on, with only this subquestion (see
 * groupPart). Null when it is no subquestion there or does not stand alone.
 */
export function standaloneSubquestion(document: ChalkLeeDocument, relativePath: string, subId: string): { node: JsonNode; groupId: string } | null {
  const found = findSubquestion(document.content.content as JsonNode[], subId);
  if (!found) return null;
  const groupId = typeof found.group.attrs?.id === "string" ? found.group.attrs.id : "";
  const settled = (groupId ? standaloneQuestion(document, relativePath, groupId) : null) ?? structuredClone(found.group);
  const node = questionGroupPart(settled, subId);
  return node ? { node, groupId } : null;
}

/** Both the on-disk reader and an already verified open paper supply the
 * same saved question, including section type, citations and image bytes.
 * `part` reads subquestion `questionId` by itself, with its group's material. */
export async function snapshotFromArchive(archive: ChalkLeeArchiveReader, source: Omit<QuestionBankLocation, "contentHash">,
  includeSolutionAssets = true, part = false): Promise<QuestionSnapshot> {
  const { questionId } = source;
  const taken = part ? standaloneSubquestion(archive.document, source.relativePath, questionId) : null;
  if (part && !taken) throw new Error("这道小题已不存在，可能已被删除或改动，请重新加入选题篮。");
  const node = taken?.node ?? findQuestionNode(archive.document.content.content as JsonNode[], questionId);
  if (!node) throw new Error("题目已不存在，可能已被删除，请重新搜索。");
  const contentHash = questionContentHash(node);
  const location = { path: source.path, relativePath: source.relativePath, documentTitle: source.documentTitle, questionId, number: source.number, contentHash };
  const assetIds = new Set<string>();
  const visibleAssetIds = includeSolutionAssets ? undefined : new Set<string>();
  collectAssetIds(node, assetIds, visibleAssetIds);
  const assets: QuestionSnapshot["assets"] = [];
  const deferredAssetIds: string[] = [];
  for (const asset of archive.manifest.assets) {
    if (!assetIds.has(asset.id)) continue;
    if (visibleAssetIds && !visibleAssetIds.has(asset.id)) { deferredAssetIds.push(asset.id); continue; }
    const data = await archive.readAsset(asset.id);
    assets.push({ id: asset.id, path: asset.path, mediaType: asset.mediaType, sha256: asset.sha256, data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer });
  }
  // A copy keeps the type its section heading gave it, wherever it is inserted.
  const copy = (taken ? structuredClone(taken.node) : standaloneQuestion(archive.document, location.relativePath, questionId) ?? structuredClone(node)) as QuestionSnapshot["node"];
  const { provenance: _provenance, ...shell } = archive.document;
  return {
    location,
    ...(taken?.groupId ? { groupId: taken.groupId } : {}),
    contentHash,
    node: copy,
    assets,
    document: { ...shell, content: { ...shell.content, content: [copy] } } as ChalkLeeDocument,
    paper: { fontFamilies: archive.document.appearance.body.fontFamilies, fontSizePt: archive.document.appearance.body.fontSizePt, hasMath: chalkLeeContentHasMath(archive.document.content) },
    typeGiven: toldQuestionTypes(archive.document, location.relativePath).has(taken?.groupId ?? questionId),
    ...(deferredAssetIds.length ? { deferredAssetIds } : {})
  };
}
