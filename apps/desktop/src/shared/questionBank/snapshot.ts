import type { ChalkLeeArchiveReader, ChalkLeeDocument } from "@chalklee/format";
import { chalkLeeContentHasMath } from "../document/bodyFonts";
import { questionContentHash, type QuestionBankLocation, type QuestionSnapshot } from "./search";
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

/** Both the on-disk reader and an already verified open paper supply the
 * same saved question, including section type, citations and image bytes. */
export async function snapshotFromArchive(archive: ChalkLeeArchiveReader, source: Omit<QuestionBankLocation, "contentHash">,
  includeSolutionAssets = true): Promise<QuestionSnapshot> {
  const { questionId } = source;
  const node = findQuestionNode(archive.document.content.content as JsonNode[], questionId);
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
  const copy = (standaloneQuestion(archive.document, location.relativePath, questionId) ?? structuredClone(node)) as QuestionSnapshot["node"];
  const { provenance: _provenance, ...shell } = archive.document;
  return {
    location,
    contentHash,
    node: copy,
    assets,
    document: { ...shell, content: { ...shell.content, content: [copy] } } as ChalkLeeDocument,
    paper: { fontFamilies: archive.document.appearance.body.fontFamilies, fontSizePt: archive.document.appearance.body.fontSizePt, hasMath: chalkLeeContentHasMath(archive.document.content) },
    typeGiven: toldQuestionTypes(archive.document, location.relativePath).has(questionId),
    ...(deferredAssetIds.length ? { deferredAssetIds } : {})
  };
}
