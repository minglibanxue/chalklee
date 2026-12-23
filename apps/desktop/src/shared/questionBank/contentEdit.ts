import type { ChalkLeeDocument } from "@chalklee/format";
import { lonePicture, type CardAnchorChange } from "./cardSources";
import { subQuestionRoleOf } from "./questionTypes";
import { chalkLeeMarkMeanings } from "../document/textMarks";

/** A question or a part of one, as saved in a document. */
export interface QuestionContentNode {
  type?: string;
  text?: string;
  attrs?: Record<string, any>;
  marks?: Array<{ type?: string; attrs?: Record<string, unknown> }>;
  content?: QuestionContentNode[];
}

/** Each picture's sha256 by asset id, so one picture in two documents counts as the same. */
export type QuestionAssetHashes = ReadonlyMap<string, string>;

/** A question opened for editing in the library, from what its document holds now. */
export interface QuestionForEdit {
  path: string;
  questionId: string;
  /** The document's look, holding only this question. */
  document: ChalkLeeDocument;
  node: QuestionContentNode;
  assets: Array<{ id: string; path: string; mediaType: string; data: ArrayBuffer }>;
  /** Documents an edit reaches, this one included. */
  syncPapers: number;
}

/** A picture made on a library card, sent to be saved with the edit. */
export interface QuestionCardPicture { id: string; mediaType: string; data: ArrayBuffer }

/** A picture's bytes, for a document that does not hold it yet. */
export interface QuestionPicture { id: string; path: string; mediaType: string; data: Uint8Array }

/**
 * One document's question before and after a library edit, so the edit can be put back. `pictures` are the ones the
 * edit took out of the question, which saving leaves out of the document: undoing brings them back.
 */
export interface QuestionContentChange {
  path: string;
  questionId: string;
  before: QuestionContentNode;
  after: QuestionContentNode;
  pictures?: QuestionPicture[];
  anchors?: CardAnchorChange[];
}

/** The pictures a question shows, by asset id. */
export function questionAssetIds(node: QuestionContentNode): Set<string> {
  const ids = new Set<string>();
  const collect = (part: QuestionContentNode) => { if (part.attrs?.assetId) ids.add(String(part.attrs.assetId)); part.content?.forEach(collect); };
  collect(node);
  return ids;
}

/** Where a picture is kept inside a document, by its kind. */
export function questionPicturePath(id: string, mediaType: string): string {
  const extension = mediaType === "image/jpeg" ? "jpg" : mediaType === "image/svg+xml" ? "svg" : mediaType === "image/webp" ? "webp" : mediaType === "image/gif" ? "gif" : "png";
  return `assets/${id}.${extension}`;
}

/** A content edit saved: documents changed, its undo, copies left alone because they read differently, and any failure. */
export interface QuestionContentSaveResult { papers: number; undoId: string | null; different: string[]; failed: string[]; error: string | null }

const CONTENT_ATTRS = ["latex", "label", "answer", "colspan", "rowspan", "svg", "origin"];
const FACE_REGIONS = ["questionMaterial", "questionStem", "optionGroup"];
const SOLUTION_REGIONS = ["questionAnswer", "questionAnalysis"];
const REGION_ORDER = ["questionMaterial", "questionStem", "optionGroup", "answerLines", "subQuestionList", ...SOLUTION_REGIONS];
const VISIBLE_ATOMS = new Set(["mathInline", "blockMath", "image", "imageInline", "graphic", "blank", "table"]);
/** Attributes that belong to a question's place in its document rather than to what it says. */
const PLACE_ATTRS = ["number", "score", "difficulty", "typeName", "tags", "note", "citation"];

const regionOf = (node: QuestionContentNode | undefined, type: string) => node?.content?.find(child => child.type === type);
const subQuestions = (node: QuestionContentNode) => (regionOf(node, "subQuestionList")?.content ?? []).filter(child => child.type === "question" || child.type === "questionGroup");
const hasContent = (node: QuestionContentNode | undefined): boolean => !node ? false
  : node.type === "text" ? Boolean(node.text?.trim())
  : VISIBLE_ATOMS.has(String(node.type)) || (node.content ?? []).some(hasContent);

/**
 * `redraws` also compares redrawn pictures, for telling whether one question was changed. Without it two documents'
 * copies count as the same question even when only one of them has its picture redrawn.
 */
function contentShape(node: QuestionContentNode, hashes: QuestionAssetHashes, redraws: boolean): unknown {
  const attrs: Array<[string, unknown]> = [];
  for (const name of CONTENT_ATTRS) {
    const value = node.attrs?.[name];
    if (value == null || value === "" || ((name === "colspan" || name === "rowspan") && value === 1)) continue;
    attrs.push([name, value]);
  }
  const assetId = node.attrs?.assetId;
  if (assetId) attrs.push(["asset", hashes.get(String(assetId)) ?? `id:${assetId}`]);
  if (node.attrs?.svgText) attrs.push(["svgText", node.attrs.svgText]);
  if (redraws && node.attrs?.redraw) attrs.push(["redraw", node.attrs.redraw.svg]);
  const marks = chalkLeeMarkMeanings(node.marks);
  // Empty answer lines are page layout; only words written on them are content.
  const children = (node.type === "answerLines" ? (node.content ?? []).filter(hasContent) : node.content ?? []);
  const shaped: unknown[] = [];
  let run = null as { text: string; marks: string } | null;
  for (const child of children) {
    if (child.type === "text") {
      const childMarks = chalkLeeMarkMeanings(child.marks).join(" ");
      if (run?.marks === childMarks) run.text += child.text ?? "";
      else { run = { text: child.text ?? "", marks: childMarks }; shaped.push(run); }
    } else { run = null; shaped.push(contentShape(child, hashes, redraws)); }
  }
  return [node.type ?? "", node.text ?? "", attrs, marks, shaped];
}

const regionKey = (node: QuestionContentNode | undefined, hashes: QuestionAssetHashes, redraws = false) => hasContent(node) ? JSON.stringify(contentShape(node!, hashes, redraws)) : "";
const regionKeys = (node: QuestionContentNode, hashes: QuestionAssetHashes, types: string[], redraws: boolean): unknown =>
  [types.map(type => regionKey(regionOf(node, type), hashes, redraws)), subQuestions(node).map(sub => regionKeys(sub, hashes, types, redraws))];

/** What students read: stem or material, options and subquestions, without answers and analysis. The same for a copy with a redrawn picture. */
export function questionFaceKey(node: QuestionContentNode, hashes: QuestionAssetHashes): string {
  return JSON.stringify(regionKeys(node, hashes, FACE_REGIONS, false));
}

/** The whole question's content, redrawn pictures included; alignment, fonts, spacing, ids and its number are not part of it. */
export function questionContentKey(node: QuestionContentNode, hashes: QuestionAssetHashes): string {
  return JSON.stringify([FACE_REGIONS, SOLUTION_REGIONS].map(types => regionKeys(node, hashes, types, true)));
}

/** The edited question for its own document: its number, score, difficulty and tags stay as the document holds them. */
export function editedQuestionNode(current: QuestionContentNode, after: QuestionContentNode): QuestionContentNode {
  const attrs: Record<string, any> = { ...current.attrs, ...after.attrs, id: current.attrs?.id };
  for (const name of PLACE_ATTRS) {
    if (current.attrs && name in current.attrs) attrs[name] = current.attrs[name];
    else delete attrs[name];
  }
  // The card numbers subquestions for display; the document keeps its own numbering.
  const numbers = new Map(subQuestions(current).map(sub => [String(sub.attrs?.id), sub]));
  const content = after.content?.map(part => part.type !== "subQuestionList" ? part : { ...part, content: part.content?.map(sub => {
    const own = numbers.get(String(sub.attrs?.id));
    return own ? editedQuestionNode(own, sub) : sub;
  }) });
  return { ...after, attrs, ...(content ? { content } : {}) };
}

/**
 * Carries an edit onto another document's copy: a part found in `targets` by its id in the edit keeps the copy's own
 * id, alignment and fonts and takes the new content; a new part takes a new id. Pictures map to the copy's own by what
 * they show; `added` collects those the copy's document does not have yet (by their id in the edited document, and the
 * id they take in the copy's).
 */
function editCarrier(before: QuestionContentNode, sourceHashes: QuestionAssetHashes, copyHashes: QuestionAssetHashes, createId: () => string) {
  const assetsByHash = new Map([...copyHashes].map(([id, hash]) => [hash, id]));
  const originals = new Map<string, QuestionContentNode>();
  const remember = (node: QuestionContentNode) => { if (node.attrs?.id) originals.set(String(node.attrs.id), node); node.content?.forEach(remember); };
  remember(before);
  const added = new Map<string, string>();
  /** The copy's parts by the id of the same part in what was edited, where the two read alike part for part. */
  const pairIds = (left: QuestionContentNode | undefined, right: QuestionContentNode | undefined, pairs = new Map<string, QuestionContentNode>()) => {
    if (!left || !right) return pairs;
    if (left.attrs?.id && right.attrs?.id) pairs.set(String(left.attrs.id), right);
    const named = (node: QuestionContentNode) => (node.content ?? []).filter(child => child.type !== "text");
    const leftChildren = named(left), rightChildren = named(right);
    if (leftChildren.length === rightChildren.length) leftChildren.forEach((child, index) => pairIds(child, rightChildren[index], pairs));
    return pairs;
  };
  const carry = (node: QuestionContentNode, targets: ReadonlyMap<string, QuestionContentNode>): QuestionContentNode => {
    const next: QuestionContentNode = { ...node };
    if (node.attrs) {
      const target = node.attrs.id ? targets.get(String(node.attrs.id)) : undefined;
      if (target && target.type === node.type) {
        // A part that stays keeps this document's look and takes only the new content.
        const attrs: Record<string, any> = { ...target.attrs };
        for (const name of CONTENT_ATTRS) {
          if (node.attrs[name] != null) attrs[name] = node.attrs[name];
          else delete attrs[name];
        }
        if (node.attrs.assetId) attrs.assetId = node.attrs.assetId;
        // A copy keeps its own redrawing, or none, unless this edit changed the redrawing or the picture itself.
        const original = originals.get(String(node.attrs.id))?.attrs;
        if (original?.assetId !== node.attrs.assetId || JSON.stringify(original?.svgText) !== JSON.stringify(node.attrs.svgText)) {
          if (node.attrs.svgText) attrs.svgText = node.attrs.svgText.slice();
          else delete attrs.svgText;
        }
        if (original?.assetId !== node.attrs.assetId || original?.redraw?.svg !== node.attrs.redraw?.svg) {
          if (node.attrs.redraw) attrs.redraw = node.attrs.redraw;
          else delete attrs.redraw;
        }
        // Another picture, as when cropped, keeps the copy's own size but changes it as much as the edited one changed.
        if (original && original.assetId !== node.attrs.assetId) {
          const was = Number(original.widthPt), now = Number(node.attrs.widthPt), own = Number(attrs.widthPt);
          if (was > 0 && now > 0 && own > 0) attrs.widthPt = Math.round(own * now / was * 10) / 10;
          if (node.attrs.heightPt == null) delete attrs.heightPt;
        }
        next.attrs = attrs;
      } else next.attrs = { ...node.attrs, ...(node.attrs.id ? { id: createId() } : {}) };
      if (next.attrs.assetId) {
        const source = String(next.attrs.assetId), hash = sourceHashes.get(source);
        const local = hash ? assetsByHash.get(hash) : undefined;
        if (local) next.attrs.assetId = local;
        else {
          // A picture new to this document keeps its id, unless the document already uses that id for another.
          if (!added.has(source)) added.set(source, copyHashes.has(source) ? `asset_${crypto.randomUUID()}` : source);
          next.attrs.assetId = added.get(source);
        }
      }
    }
    if (node.content) next.content = node.content.map(child => carry(child, targets));
    return next;
  };
  return { pairIds, carry, pictures: () => [...added].map(([source, id]) => ({ source, id })) };
}

/**
 * The same edit on another document's copy, or null when that copy reads differently from what
 * was edited. Stem, options and subquestions change only on a copy where they all read the same;
 * an answer or analysis only where that part read the same. Parts that stay keep the copy's own
 * ids, alignment and fonts, and `partial` says some part was left as it was. `pictures` are the
 * edited question's pictures the copy's document does not have yet (by their id in the edited
 * document, and the id they take in the copy's): they must be added to it with the copy.
 */
export function questionCopyWithEdit(
  before: QuestionContentNode,
  after: QuestionContentNode,
  copy: QuestionContentNode,
  sourceHashes: QuestionAssetHashes,
  copyHashes: QuestionAssetHashes,
  createId: () => string = () => `node_${crypto.randomUUID()}`
): { node: QuestionContentNode; partial: boolean; pictures: Array<{ source: string; id: string }> } | null {
  if (questionFaceKey(before, sourceHashes) !== questionFaceKey(copy, copyHashes)) return null;
  const { pairIds, carry, pictures } = editCarrier(before, sourceHashes, copyHashes, createId);
  let partial = false;
  const merge = (left: QuestionContentNode, edited: QuestionContentNode, target: QuestionContentNode): QuestionContentNode => ({
    ...target,
    content: REGION_ORDER.flatMap(type => {
      const was = regionOf(left, type), now = regionOf(edited, type), own = regionOf(target, type);
      const keep = own ? [own] : [];
      if (type === "subQuestionList") {
        if (!now || !was || !own) return keep;
        const places = new Map((was.content ?? []).map((sub, index) => [String(sub.attrs?.id), index]));
        return [{ ...own, content: (now.content ?? []).map(sub => {
          const index = places.get(String(sub.attrs?.id));
          return index === undefined ? carry(sub, new Map()) : merge(was.content![index], sub, own.content![index]);
        }) }];
      }
      if (regionKey(was, sourceHashes, true) === regionKey(now, sourceHashes, true)) return keep;
      // Room to write in is each paper's own layout: a copy keeps its own.
      if (type === "answerLines") return keep;
      if (SOLUTION_REGIONS.includes(type) && regionKey(was, sourceHashes) !== regionKey(own, copyHashes)) { partial = true; return keep; }
      return now ? [carry(now, pairIds(was, own))] : [];
    })
  });

  const node = merge(before, after, copy);
  return { node, partial, pictures: pictures() };
}

/** What a run of top-level blocks says, as {@link questionContentKey} reads a question: ids, look and spacing aside. */
export function blocksContentKey(blocks: readonly QuestionContentNode[], hashes: QuestionAssetHashes): string {
  return JSON.stringify(blocks.filter(hasContent).map(block => contentShape(block, hashes, true)));
}

/** For deciding whether to sync an edit, compare independent pictures within their own region
 * regardless of the line they sit on. Pictures embedded in a sentence stay part of that sentence. */
export function onlyPictureLayoutChanged(before: readonly QuestionContentNode[], after: readonly QuestionContentNode[], hashes: QuestionAssetHashes) {
  const ordered = (parts: readonly QuestionContentNode[]): QuestionContentNode[] => {
    const flow: QuestionContentNode[] = [], pictures: QuestionContentNode[] = [];
    for (const part of parts) {
      const picture = part.type === "image" ? part : lonePicture(part);
      if (picture) pictures.push({ ...picture, type: "image" });
      else flow.push(part.content ? { ...part, content: ordered(part.content) } : part);
    }
    return flow.concat(pictures.sort((a, b) => String(a.attrs?.id).localeCompare(String(b.attrs?.id))));
  };
  return blocksContentKey(ordered(before), hashes) === blocksContentKey(ordered(after), hashes);
}

/**
 * The same edit of a run of blocks, as a piece of knowledge, on another document's copy that reads the same; null when
 * it reads differently. Blocks that stay keep the copy's ids and look; `pictures` as for {@link questionCopyWithEdit}.
 */
export function blocksCopyWithEdit(
  before: readonly QuestionContentNode[],
  after: readonly QuestionContentNode[],
  copy: readonly QuestionContentNode[],
  sourceHashes: QuestionAssetHashes,
  copyHashes: QuestionAssetHashes,
  createId: () => string = () => `node_${crypto.randomUUID()}`
): { blocks: QuestionContentNode[]; pictures: Array<{ source: string; id: string }> } | null {
  if (blocksContentKey(before, sourceHashes) !== blocksContentKey(copy, copyHashes)) return null;
  const wrap = (content: readonly QuestionContentNode[]): QuestionContentNode => ({ type: "doc", content: [...content] });
  const { pairIds, carry, pictures } = editCarrier(wrap(before), sourceHashes, copyHashes, createId);
  const blocks = carry(wrap(after), pairIds(wrap(before), wrap(copy))).content ?? [];
  return { blocks, pictures: pictures() };
}

/**
 * Strips `origin: "ai"` from a question's answers and analyses (and its subquestions').
 * Returns null when the question has no unchecked AI solutions.
 */
export function clearQuestionAiOrigin(node: QuestionContentNode): QuestionContentNode | null {
  let changed = false;
  const strip = (current: QuestionContentNode): QuestionContentNode => {
    let attrs = current.attrs;
    if ((current.type === "questionAnswer" || current.type === "questionAnalysis") && attrs?.origin === "ai") {
      changed = true;
      const { origin: _origin, ...rest } = attrs;
      attrs = rest;
    }
    const content = current.content?.map(strip);
    if (attrs === current.attrs && (!content || content.every((child, index) => child === current.content![index]))) return current;
    return { ...current, ...(attrs ? { attrs } : {}), ...(content ? { content } : {}) };
  };
  const next = strip(node);
  return changed ? next : null;
}

/**
 * Reuses non-AI answers/analyses from another copy whose face (stem/material, options, subquestions and figures)
 * matches exactly. Existing solutions on `target` are never overwritten, compositions are skipped, and regions
 * referencing images absent from `target` are left out instead of producing broken figures.
 */
export function reuseExistingSolutions(
  target: QuestionContentNode,
  donor: QuestionContentNode,
  targetHashes: QuestionAssetHashes,
  donorHashes: QuestionAssetHashes,
  part: "answer" | "analysis" | "both",
  createId: () => string = () => `node_${crypto.randomUUID()}`
): { node: QuestionContentNode; reusedItems: number } | null {
  if (questionFaceKey(target, targetHashes) !== questionFaceKey(donor, donorHashes)) return null;
  const assetsByHash = new Map([...targetHashes].map(([id, hash]) => [hash, id]));
  const wantAnswer = part === "answer" || part === "both";
  const wantAnalysis = part === "analysis" || part === "both";

  const cloneSolutionRegion = (source: QuestionContentNode | undefined): QuestionContentNode | null => {
    if (!source || source.attrs?.origin === "ai" || !hasContent(source)) return null;
    let missingPicture = false;
    const copyNode = (current: QuestionContentNode, root: boolean): QuestionContentNode => {
      let attrs = current.attrs ? { ...current.attrs } : undefined;
      if (attrs) {
        if (root) delete attrs.origin;
        if (attrs.id) attrs.id = createId();
        if (attrs.assetId) {
          const hash = donorHashes.get(String(attrs.assetId));
          const local = hash ? assetsByHash.get(hash) : undefined;
          if (local) attrs.assetId = local;
          else missingPicture = true;
        }
      }
      const content = current.content?.map(child => copyNode(child, false));
      return { ...current, ...(attrs ? { attrs } : {}), ...(content ? { content } : {}) };
    };
    const cloned = copyNode(source, true);
    return missingPicture ? null : cloned;
  };

  const replaceRegions = (node: QuestionContentNode, additions: Map<string, QuestionContentNode>): QuestionContentNode => {
    const kept = (node.content ?? []).filter(child => !additions.has(String(child.type)));
    const byType = new Map<string, QuestionContentNode[]>();
    for (const child of kept) {
      const key = String(child.type);
      const list = byType.get(key) ?? [];
      list.push(child);
      byType.set(key, list);
    }
    for (const [type, region] of additions) byType.set(type, [region]);
    const ordered: QuestionContentNode[] = [];
    for (const type of REGION_ORDER) {
      const list = byType.get(type);
      if (list) { ordered.push(...list); byType.delete(type); }
    }
    for (const list of byType.values()) ordered.push(...list);
    return { ...node, content: ordered };
  };

  const fillOne = (
    own: QuestionContentNode,
    source: QuestionContentNode,
    inherited: { answer: boolean; analysis: boolean }
  ): { node: QuestionContentNode; changed: boolean } => {
    if (subQuestionRoleOf(own.attrs) === "writing") return { node: own, changed: false };
    const additions = new Map<string, QuestionContentNode>();
    if (wantAnswer && !inherited.answer && !hasContent(regionOf(own, "questionAnswer"))) {
      const copied = cloneSolutionRegion(regionOf(source, "questionAnswer"));
      if (copied) additions.set("questionAnswer", copied);
    }
    if (wantAnalysis && !inherited.analysis && !hasContent(regionOf(own, "questionAnalysis"))) {
      const copied = cloneSolutionRegion(regionOf(source, "questionAnalysis"));
      if (copied) additions.set("questionAnalysis", copied);
    }
    if (!additions.size) return { node: own, changed: false };
    return { node: replaceRegions(own, additions), changed: true };
  };

  if (target.type !== "questionGroup") {
    const filled = fillOne(target, donor, { answer: false, analysis: false });
    return filled.changed ? { node: filled.node, reusedItems: 1 } : null;
  }

  const targetSubs = subQuestions(target);
  const donorSubs = subQuestions(donor);
  if (targetSubs.length !== donorSubs.length) return null;

  let groupHasAnswer = hasContent(regionOf(target, "questionAnswer"));
  let groupHasAnalysis = hasContent(regionOf(target, "questionAnalysis"));
  const gradable = targetSubs.filter(sub => subQuestionRoleOf(sub.attrs) !== "writing");
  const groupAdditions = new Map<string, QuestionContentNode>();
  let reusedItems = 0;

  if (wantAnswer && !groupHasAnswer && gradable.some(sub => !hasContent(regionOf(sub, "questionAnswer")))) {
    const copied = cloneSolutionRegion(regionOf(donor, "questionAnswer"));
    if (copied) {
      groupAdditions.set("questionAnswer", copied);
      groupHasAnswer = true;
      reusedItems += gradable.filter(sub => !hasContent(regionOf(sub, "questionAnswer"))).length;
    }
  }
  if (wantAnalysis && !groupHasAnalysis && gradable.some(sub => !hasContent(regionOf(sub, "questionAnalysis")))) {
    const copied = cloneSolutionRegion(regionOf(donor, "questionAnalysis"));
    if (copied) {
      groupAdditions.set("questionAnalysis", copied);
      groupHasAnalysis = true;
      if (!groupAdditions.has("questionAnswer")) reusedItems += gradable.filter(sub => !hasContent(regionOf(sub, "questionAnalysis"))).length;
    }
  }

  let next = groupAdditions.size ? replaceRegions(target, groupAdditions) : target;
  let subChanged = false;
  const subList = regionOf(next, "subQuestionList");
  if (subList?.content) {
    let subIndex = 0;
    const updatedSubs = subList.content.map(child => {
      if (child.type !== "question" && child.type !== "questionGroup") return child;
      const donorSub = donorSubs[subIndex++];
      const filled = fillOne(child, donorSub, { answer: groupHasAnswer, analysis: groupHasAnalysis });
      if (filled.changed) { subChanged = true; reusedItems++; }
      return filled.node;
    });
    if (subChanged) {
      next = {
        ...next,
        content: (next.content ?? []).map(partNode => partNode.type === "subQuestionList" ? { ...partNode, content: updatedSubs } : partNode)
      };
    }
  }
  return groupAdditions.size || subChanged ? { node: next, reusedItems: Math.max(1, reusedItems) } : null;
}
