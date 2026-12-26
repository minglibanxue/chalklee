import { remapPictureAnchors } from "../document/pictureAnchor";
import type { ChalkLeeDocument, ChalkLeeManifest, ChalkLeeProvenance, ChalkLeeSourceAnchor } from "@chalklee/format";
import { chalkLeeKindAttrsIn } from "../document/blockKinds";
import { knowledgeKindOf, type KnowledgeSnapshot } from "./knowledge";
import type { QuestionSnapshot, QuestionSnapshotAsset } from "./search";

/** A question's content as ChalkLee JSON, the shape the editor's JSONContent also has. */
export interface QuestionCopyNode { type?: string; attrs?: Record<string, any>; content?: QuestionCopyNode[]; [key: string]: any }

export interface PreparedQuestionAsset { id: string; path: string; mediaType: string; sha256: string; data: Uint8Array }

export interface PreparedQuestionInsertion {
  /** Persisted ChalkLee JSON (no runtime attributes yet), one per snapshot. */
  nodes: QuestionCopyNode[];
  /** Images not already present in the target document. */
  assets: PreparedQuestionAsset[];
  provenance: ChalkLeeProvenance;
  questionIds: string[];
}

/** The question another one was copied from; `combined` where its file was merged or split rather than the question put in. */
export interface QuestionOrigin { relativePath: string; questionId: string; groupId?: string; combined?: true }

/** What a document says of where its question came from, as it is recorded; null when it came from no other document. */
export function questionOriginIn(provenance: ChalkLeeProvenance | undefined, questionId: string): QuestionOrigin | null {
  for (const { nodeId, sourceId, locator } of provenance?.anchors ?? []) {
    if (nodeId !== questionId || locator.kind !== "chalklee" || !locator.nodeId) continue;
    const source = provenance!.sources.find(item => item.id === sourceId);
    if (source?.type !== "chalklee" || !source.relativePath) return null;
    return { relativePath: source.relativePath, questionId: locator.nodeId, ...(locator.groupId ? { groupId: locator.groupId } : {}),
      ...(source.combined || locator.nodeId === nodeId ? { combined: true } : {}) };
  }
  return null;
}

/** A document's provenance with where these questions of it came from, one source for each file they were taken from. */
export function withQuestionOrigins(previous: ChalkLeeProvenance | undefined, taken: ReadonlyArray<{ nodeId: string; origin: QuestionOrigin }>, createId: () => string): ChalkLeeProvenance {
  const sources = [...(previous?.sources ?? [])];
  const renewed = new Set(taken.map(item => item.nodeId));
  const anchors = (previous?.anchors ?? []).filter(anchor => !(renewed.has(anchor.nodeId) && anchor.locator.kind === "chalklee"));
  for (const { nodeId, origin: { relativePath, questionId, groupId, combined } } of taken) {
    let source = sources.find(candidate => candidate.type === "chalklee" && candidate.relativePath === relativePath && Boolean(candidate.combined) === Boolean(combined));
    if (!source) {
      source = { id: createId(), type: "chalklee", fileName: relativePath.split("/").pop() ?? relativePath, relativePath, ...(combined ? { combined } : {}) };
      sources.push(source);
    }
    const locator: ChalkLeeSourceAnchor["locator"] = { kind: "chalklee", nodeId: questionId, ...(groupId ? { groupId } : {}) };
    anchors.push({ nodeId, sourceId: source.id, locator });
  }
  return { method: previous?.method ?? "manual", ...previous, sources, anchors };
}

const isWorkspaceChalkLee = (relativePath: string) => relativePath.toLowerCase().endsWith(".chalklee");

/** The questions among copied blocks, each with its ID where it was; `copies` stand as `nodes` do. */
function copiedQuestions(nodes: readonly QuestionCopyNode[], copies: readonly QuestionCopyNode[]): Array<{ from: string; to: string }> {
  return nodes.flatMap((node, index) => {
    const copy = copies[index];
    if (!copy) return [];
    if (node.type !== "question" && node.type !== "questionGroup") return copiedQuestions(node.content ?? [], copy.content ?? []);
    return typeof node.attrs?.id === "string" && typeof copy.attrs?.id === "string" ? [{ from: node.attrs.id, to: copy.attrs.id }] : [];
  });
}

/** Where a question and its parts find the style they name; a document must hold every style named in it. */
export const QUESTION_STYLE_TABLES: Record<string, keyof ChalkLeeDocument["appearance"]> = {
  question: "questionStyles",
  questionGroup: "questionStyles",
  optionGroup: "optionStyles",
  option: "optionStyles",
  questionAnswer: "answerStyles",
  questionAnalysis: "analysisStyles"
};

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/bmp": "bmp" };

/**
 * Copies saved blocks into a target document: fresh IDs, links kept only inside what is copied, pictures the target
 * already holds reused and the others added once, and styles the target lacks left to its defaults.
 */
function blockCopier(
  target: { document: ChalkLeeDocument; manifest: Pick<ChalkLeeManifest, "assets"> },
  createId: () => string,
  createAssetId: () => string
) {
  const appearance = target.document.appearance as unknown as Record<string, Record<string, unknown> | undefined>;
  const bySha = new Map<string, string>();
  for (const asset of target.manifest.assets) if (/^[0-9a-f]{64}$/.test(asset.sha256)) bySha.set(asset.sha256, asset.id);
  const assets: PreparedQuestionAsset[] = [];
  return {
    assets,
    /** `what` the copied blocks are, for saying a picture of theirs is missing: 题目 or 知识. */
    copy(nodes: readonly QuestionCopyNode[], snapshotAssets: readonly QuestionSnapshotAsset[], what: string): QuestionCopyNode[] {
      const ids = new Map<string, string>();
      const pairs = new Map<string, string>();
      const assetIds = new Map<string, string>();
      for (const asset of snapshotAssets) {
        const existing = bySha.get(asset.sha256);
        if (existing) { assetIds.set(asset.id, existing); continue; }
        const id = createAssetId();
        const data = new Uint8Array(asset.data.slice(0));
        assets.push({ id, path: `assets/${id}.${EXTENSIONS[asset.mediaType] ?? asset.path.split(".").pop() ?? "bin"}`, mediaType: asset.mediaType, sha256: asset.sha256, data });
        // Multiple pictures in an unsaved paper can have the same placeholder hash.
        if (/^[0-9a-f]{64}$/.test(asset.sha256)) bySha.set(asset.sha256, id);
        assetIds.set(asset.id, id);
      }
      const collectIds = (node: QuestionCopyNode) => {
        if (typeof node.attrs?.id === "string") ids.set(node.attrs.id, createId());
        node.content?.forEach(collectIds);
      };
      const rewrite = (node: QuestionCopyNode): QuestionCopyNode => {
        const next: QuestionCopyNode = { ...node };
        if (node.attrs) {
          const attrs: Record<string, unknown> = { ...node.attrs };
          if (typeof attrs.id === "string") attrs.id = ids.get(attrs.id);
          if (typeof attrs.sourceBlankId === "string") {
            // Links outside the copied question cannot survive the copy.
            if (ids.has(attrs.sourceBlankId)) attrs.sourceBlankId = ids.get(attrs.sourceBlankId);
            else delete attrs.sourceBlankId;
          }
          remapPictureAnchors(attrs, ids);
          if (typeof attrs.besideQuestionId === "string") {
            // Beside the question before its own, a picture stays so only if that question was copied with it.
            if (ids.has(attrs.besideQuestionId)) attrs.besideQuestionId = ids.get(attrs.besideQuestionId);
            else { delete attrs.besideQuestionId; delete attrs.offsetYPt; }
          }
          if (typeof attrs.imagePairId === "string") {
            if (!pairs.has(attrs.imagePairId)) pairs.set(attrs.imagePairId, createId());
            attrs.imagePairId = pairs.get(attrs.imagePairId);
          }
          if ((node.type === "image" || node.type === "imageInline") && typeof attrs.assetId === "string") {
            const assetId = assetIds.get(attrs.assetId);
            if (!assetId) throw new Error(`${what}图片缺失，请在${what}所在的文档中检查后重试。`);
            attrs.assetId = assetId;
          }
          const table = QUESTION_STYLE_TABLES[node.type ?? ""];
          if (table && typeof attrs.styleRef === "string" && !appearance[table]?.[attrs.styleRef]) delete attrs.styleRef;
          next.attrs = attrs;
        }
        if (node.content) next.content = node.content.map(rewrite);
        return next;
      };
      const sources = structuredClone(nodes) as QuestionCopyNode[];
      sources.forEach(collectIds);
      return sources.map(rewrite);
    }
  };
}

/** A piece of knowledge to copy: its blocks as saved and, when known, the knowledge points it is about and where its questions are from. */
export type KnowledgeCopySource = Pick<KnowledgeSnapshot, "nodes" | "assets"> & { tags?: readonly string[]; location?: Pick<KnowledgeSnapshot["location"], "relativePath"> };

/** One thing of a batch going into a document in order, as the question basket holds them. */
export type BasketInsertionPart = { kind: "question"; snapshot: QuestionSnapshot } | { kind: "knowledge"; snapshot: KnowledgeCopySource };

export interface PreparedBasketInsertion {
  /** In order: each question as one node, each piece of knowledge as its blocks. */
  parts: Array<{ kind: "question"; node: QuestionCopyNode } | { kind: "knowledge"; nodes: QuestionCopyNode[] }>;
  assets: PreparedQuestionAsset[];
  provenance: ChalkLeeProvenance;
  questionIds: string[];
}

/**
 * Copies questions and knowledge into another document together, in order, with one set of pictures: each picture
 * the target lacks is added once, however many of them show it.
 *
 * A question becomes an independent snapshot: fresh IDs, auto numbering, the target's own styles, and a provenance
 * anchor back to the source question. Blank room to write in is not written into the file on copy: the paper lays it
 * out dynamically when shown or exported without solutions under the questions, matching converted papers while
 * keeping any authored lines intact.
 *
 * A piece of knowledge is copied as it is: its heading or box first, the rest after. Questions in it keep the paper's
 * numbering of their new place. It stays one piece there, by its kind or by a mark on its first block that keeps its
 * range; its name where its own words do not say it and the knowledge points it is about go with it, so it pairs with
 * the same questions wherever it goes.
 */
export function prepareBasketInsertion(
  items: readonly BasketInsertionPart[],
  target: { document: ChalkLeeDocument; manifest: Pick<ChalkLeeManifest, "assets"> },
  createId: () => string = () => `node_${crypto.randomUUID()}`,
  createAssetId: () => string = () => `asset_${crypto.randomUUID()}`
): PreparedBasketInsertion {
  const copier = blockCopier(target, createId, createAssetId);
  const taken: Array<{ nodeId: string; origin: QuestionOrigin }> = [];
  const parts: PreparedBasketInsertion["parts"] = [];
  const questionIds: string[] = [];

  for (const item of items) {
    if (item.kind === "knowledge") {
      const nodes = copier.copy(item.snapshot.nodes as QuestionCopyNode[], item.snapshot.assets, "知识");
      const relativePath = item.snapshot.location?.relativePath;
      // The questions explained with it are put in along with it.
      if (relativePath && isWorkspaceChalkLee(relativePath)) for (const { from, to } of copiedQuestions(item.snapshot.nodes as QuestionCopyNode[], nodes)) {
        taken.push({ nodeId: to, origin: { relativePath, questionId: from } });
      }
      markKnowledgeCopy(nodes, item.snapshot.tags);
      // A block that is knowledge by its kind is the same kind here, in this document's look for it.
      for (const node of nodes) {
        const kind = knowledgeKindOf(node);
        if (kind === null) continue;
        const { styleRef: _style, ownStyle: _own, label, ...attrs } = node.attrs!;
        node.attrs = { ...attrs, ...chalkLeeKindAttrsIn(target.document, kind, label) };
      }
      if (nodes.length) parts.push({ kind: "knowledge", nodes });
      continue;
    }
    const snapshot = item.snapshot;
    const [copy] = copier.copy([snapshot.node as QuestionCopyNode], snapshot.assets, "题目");
    // It looks as its kind does here, whatever look or room it alone had where it was.
    const { ownLook: _own, roomPt: _room, solvedRoomPt: _solvedRoom, ...attrs } = copy.attrs ?? {};
    copy.attrs = { ...attrs, number: { mode: "auto" } };
    parts.push({ kind: "question", node: copy });
    const questionId = String(copy.attrs.id);
    questionIds.push(questionId);

    // Standalone snapshots (such as AI-generated similar questions) become first-class questions with no paper anchor.
    if (isWorkspaceChalkLee(snapshot.location.relativePath)) taken.push({ nodeId: questionId, origin: {
      relativePath: snapshot.location.relativePath, questionId: snapshot.location.questionId, ...(snapshot.groupId ? { groupId: snapshot.groupId } : {})
    } });
  }

  return { parts, assets: copier.assets, provenance: withQuestionOrigins(target.document.provenance, taken, createId), questionIds };
}

/** The mark on a copied piece of knowledge's first block: its range, its name where its heading does not say it, its knowledge points. */
function markKnowledgeCopy(nodes: QuestionCopyNode[], tagsGiven?: readonly string[]) {
  const first = nodes[0];
  if (!first) return;
  const given = first.attrs?.knowledge && typeof first.attrs.knowledge === "object" && !Array.isArray(first.attrs.knowledge) ? first.attrs.knowledge as { title?: unknown; tags?: unknown } : {};
  const words = (node: QuestionCopyNode): string => typeof node.text === "string" ? node.text : (node.content ?? []).map(words).join("");
  // A heading already saying its name keeps none of its own.
  const title = typeof given.title === "string" && given.title && !(first.type === "heading" && words(first).trim() === given.title) ? given.title : null;
  const tags = tagsGiven?.length ? [...tagsGiven] : Array.isArray(given.tags) ? given.tags.filter((tag): tag is string => typeof tag === "string") : [];
  const mark = { ...(title ? { title } : {}), ...(tags.length ? { tags: tags.slice(0, 6) } : {}) };
  const { knowledge: _mark, ...attrs } = first.attrs ?? {};
  const single = nodes.length === 1 && knowledgeKindOf(first) !== null;
  first.attrs = single && !Object.keys(mark).length ? attrs : { ...attrs, knowledge: single ? mark : { ...mark, lastBlockId: String(nodes[nodes.length - 1].attrs?.id ?? "") } };
}

/** Saved questions copied into another document, as {@link prepareBasketInsertion} copies them. */
export function prepareQuestionInsertion(
  snapshots: readonly QuestionSnapshot[],
  target: { document: ChalkLeeDocument; manifest: Pick<ChalkLeeManifest, "assets"> },
  createId: () => string = () => `node_${crypto.randomUUID()}`,
  createAssetId: () => string = () => `asset_${crypto.randomUUID()}`,
  _options: { answerSpace?: boolean } = {}
): PreparedQuestionInsertion {
  const prepared = prepareBasketInsertion(snapshots.map(snapshot => ({ kind: "question" as const, snapshot })), target, createId, createAssetId);
  return { nodes: prepared.parts.map(part => part.kind === "question" ? part.node : part.nodes[0]), assets: prepared.assets, provenance: prepared.provenance, questionIds: prepared.questionIds };
}

/** A piece of knowledge copied into another document, as {@link prepareBasketInsertion} copies it. */
export function prepareKnowledgeInsertion(
  snapshot: KnowledgeCopySource,
  target: { document: ChalkLeeDocument; manifest: Pick<ChalkLeeManifest, "assets"> },
  createId: () => string = () => `node_${crypto.randomUUID()}`,
  createAssetId: () => string = () => `asset_${crypto.randomUUID()}`
): { nodes: QuestionCopyNode[]; assets: PreparedQuestionAsset[]; provenance: ChalkLeeProvenance; blockIds: string[] } {
  const prepared = prepareBasketInsertion([{ kind: "knowledge", snapshot }], target, createId, createAssetId);
  const nodes = prepared.parts.flatMap(part => part.kind === "knowledge" ? part.nodes : []);
  return { nodes, assets: prepared.assets, provenance: prepared.provenance, blockIds: nodes.map(node => String(node.attrs?.id ?? "")) };
}
