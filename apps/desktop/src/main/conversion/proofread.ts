import { createHash, randomUUID } from "node:crypto";
import { readFile, realpath, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { chalkLeeUsedAssets, createChalkLeeArchive, readChalkLeeArchive, validateChalkLeeSemantics } from "@chalklee/format";
import type { ChalkLeeArchiveAssetInput, ChalkLeeDocument, ChalkLeePageAppearance } from "@chalklee/format";
import type { ConvertedPageCount, ImportFollowUp, ImportFollowUpItem, ImportNotice, ImportPart, ImportRecord, ImportResult } from "../../shared/conversion/types";
import type { WorkspaceFileNode } from "../../shared/contracts";
import { associateQuestionNotices } from "../../shared/conversion/questionReview";
import type { AgentEditorBridge } from "../agent/editorBridge";
import { dedupeImportNotices } from "./documentImport";
import { composeConvertedPart, keepConvertedParts, mergePartRecord, renameFollowUp, separatePartAssets, type ComposedPages } from "./partMerge";
import { importText } from "../../shared/conversion/importDocument";
import { writePlainMathAsFormulas } from "../../shared/conversion/plainMath";
import { usableFormulaLatex } from "./formulaLatex";
import { pageRangesText, partlyConverted } from "../../shared/conversion/parts";
import { chalkLeeFixedNumbersFollowSequence, chalkLeeQuestionPlaces } from "../../shared/document/numbering";
import { withKnowledgeBlocksOf } from "../../shared/questionBank/knowledgeBlocks";
import { readWorkspaceDocument, writeWorkspaceDocument } from "../workspace/files";
import { workspaceStorageDirectory } from "../workspace/storage";

type Node = any;
type Bytes = (assetId: string) => Uint8Array | undefined;
/** One version of the paper, with the pictures its image nodes point to. */
export interface ProofreadSide { document: ChalkLeeDocument; bytes: Bytes }
export interface ProofreadMerge {
  document: ChalkLeeDocument;
  /** Pictures the merged paper needs that the teacher's file does not have yet. */
  assets: ChalkLeeArchiveAssetInput[];
  /** Blocks the proofread replaced, added or removed. */
  applied: number;
  /** Teacher's blocks left as they are although the proofread would have changed them. */
  kept: string[];
  /** Node ids of the proofread copy, as they are in the merged paper. */
  ids: Map<string, string>;
}

const digest = (data: Uint8Array | undefined) => data ? createHash("sha256").update(data).digest("hex") : "missing";
const stable = (value: unknown): string => JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const kept = (key: string, value: unknown) => key !== "id" && key !== "src" && !key.startsWith("runtime") && value !== null && value !== undefined;
const isQuestion = (node: Node) => node.type === "question" || node.type === "questionGroup";

/**
 * A node as content, the same however it was saved: no ids or editor-only attributes, empty values dropped, marks in one
 * order and neighbouring text runs joined. Pictures compare by their bytes, so a re-cropped figure counts as a change.
 */
function canonical(node: Node, bytes: Bytes): Node {
  const attrs = Object.fromEntries(Object.entries(node.attrs ?? {}).filter(([key, value]) => kept(key, value))
    .map(([key, value]) => [key, key === "assetId" && typeof value === "string" ? `sha:${digest(bytes(value))}` : value]));
  const marks = (node.marks ?? []).map((mark: Node) => {
    const markAttrs = Object.fromEntries(Object.entries(mark.attrs ?? {}).filter(([, value]) => value !== null && value !== undefined));
    return { type: mark.type, ...(Object.keys(markAttrs).length ? { attrs: markAttrs } : {}) };
  }).sort((left: Node, right: Node) => stable(left).localeCompare(stable(right)));
  const content: Node[] = [];
  for (const child of node.content ?? []) {
    if (child.type === "text" && !child.text) continue;
    const next = canonical(child, bytes), previous = content.at(-1);
    if (previous?.type === "text" && next.type === "text" && stable(previous.marks ?? []) === stable(next.marks ?? [])) previous.text += next.text;
    else content.push(next);
  }
  return { type: node.type, ...(node.text !== undefined ? { text: node.text } : {}), ...(Object.keys(attrs).length ? { attrs } : {}), ...(marks.length ? { marks } : {}), ...(content.length ? { content } : {}) };
}

/**
 * Whether `candidate` still says what `reference` says. Attributes only the candidate has are ignored: the editor fills
 * in defaults such as an image's layout when it saves, which is not a change by the teacher.
 */
function covers(reference: Node, candidate: Node): boolean {
  if (reference.type !== candidate.type || reference.text !== candidate.text) return false;
  const attrsCover = (left: Record<string, unknown> = {}, right: Record<string, unknown> = {}) => Object.keys(left).every(key => stable(left[key]) === stable(right[key]));
  if (!attrsCover(reference.attrs, candidate.attrs)) return false;
  const [leftMarks, rightMarks] = [reference.marks ?? [], candidate.marks ?? []];
  if (leftMarks.length !== rightMarks.length || leftMarks.some((mark: Node, index: number) => mark.type !== rightMarks[index].type || !attrsCover(mark.attrs, rightMarks[index].attrs))) return false;
  const [left, right] = [reference.content ?? [], candidate.content ?? []];
  return left.length === right.length && left.every((child: Node, index: number) => covers(child, right[index]));
}
function objectCovers(reference: unknown, candidate: unknown): boolean {
  if (!reference || typeof reference !== "object" || Array.isArray(reference)) return stable(reference) === stable(candidate);
  return Object.entries(reference).every(([key, value]) => value === null || value === undefined || objectCovers(value, (candidate as any)?.[key]));
}

/** Longest run of identical blocks the two versions share, as index pairs in order. */
function commonBlocks(left: string[], right: string[]): Array<[number, number]> {
  const table = Array.from({ length: left.length + 1 }, () => new Uint32Array(right.length + 1));
  for (let i = left.length - 1; i >= 0; i--) for (let j = right.length - 1; j >= 0; j--) {
    table[i][j] = left[i] === right[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  }
  const pairs: Array<[number, number]> = [];
  for (let i = 0, j = 0; i < left.length && j < right.length;) {
    if (left[i] === right[j]) { pairs.push([i, j]); i++; j++; }
    else if (table[i + 1][j] >= table[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

const walk = (node: Node, visit: (node: Node) => void) => { visit(node); node.content?.forEach((child: Node) => walk(child, visit)); };

const isSolution = (node: Node) => node.type === "questionAnswer" || node.type === "questionAnalysis";
const hasContent = (node: Node): boolean => node.type === "text" ? !!node.text?.trim() : ["mathInline", "blockMath", "image", "imageInline", "graphic", "blank"].includes(node.type) || !!node.content?.some(hasContent);

/**
 * When answers found later are all that a question gains, the teacher's version takes those it has none of, by the
 * question or part each is for. Null when anything else changed, or the teacher has written every one of them.
 */
function withAddedSolutions(drafted: Node, revised: Node, teacher: Node, bytes: { base: Bytes; theirs: Bytes }): Node | null {
  const additions = new Map<string, Node[]>();
  const same = (left: Node, right: Node) => stable(canonical(left, bytes.base)) === stable(canonical(right, bytes.theirs));
  const compare = (before: Node, after: Node): boolean => {
    if (same(before, after)) return true;
    if (!isQuestion(before) || before.type !== after.type || stable(before.attrs?.number) !== stable(after.attrs?.number)) return false;
    const rest = (after.content ?? []).filter((region: Node) => !isSolution(region) || before.content?.some((old: Node) => old.type === region.type));
    const added = (after.content ?? []).filter((region: Node) => !rest.includes(region));
    if (added.length) additions.set(before.attrs.id, added);
    return rest.length === (before.content ?? []).length && rest.every((region: Node, index: number) => {
      const old = before.content[index];
      return same(old, region) || old.type === "subQuestionList" && region.type === "subQuestionList" && old.content.length === region.content.length
        && old.content.every((child: Node, at: number) => compare(child, region.content[at]));
    });
  };
  if (!compare(drafted, revised) || !additions.size) return null;
  const next = structuredClone(teacher), order = ["questionStem", "questionMaterial", "optionGroup", "answerLines", "subQuestionList", "questionAnswer", "questionAnalysis"];
  let applied = false;
  walk(next, node => {
    if (!isQuestion(node)) return;
    for (const region of additions.get(node.attrs?.id) ?? []) {
      const own = node.content.find((item: Node) => item.type === region.type);
      if (own && hasContent(own)) continue;
      node.content = [...node.content.filter((item: Node) => item !== own), structuredClone(region)].sort((a: Node, b: Node) => order.indexOf(a.type) - order.indexOf(b.type));
      applied = true;
    }
  });
  return applied ? next : null;
}

/**
 * Brings a proofread into the teacher's copy of the draft. Blocks the proofread changed replace the teacher's only where
 * the teacher left them as drafted; a block both changed keeps the teacher's version. The teacher's own additions,
 * order and deletions stay.
 *
 * With `part`, the new side is the draft with some more pages put in (`composeConvertedPart`). Its blocks keep their ids,
 * which alone say what became of each: a book repeats its question numbers, so a number may be another chapter's. A
 * question the part completes (`extended`) is added whole after one the teacher changed, so its rest isn't lost.
 */
export function mergeProofread(base: ProofreadSide, theirs: ProofreadSide & { assets: ChalkLeeArchiveAssetInput[] }, ours: ProofreadSide, part?: { extended: ReadonlySet<string> }): ProofreadMerge {
  // A proofread reads the words alone: what the first copy has as blocks of knowledge is set so in it too.
  theirs = { ...theirs, document: withKnowledgeBlocksOf(theirs.document, base.document) };
  const drafted = base.document.content.content as Node[], proofread = theirs.document.content.content as Node[], current = ours.document.content.content as Node[];
  // The editor and every edit save a paper numbered 1, 2, 3… with automatic numbers, which print the same. Where the teacher's
  // question is numbered automatically, a 1, 2, 3… of the draft or the revision counts as that, not as the teacher's change.
  const sequential = (blocks: Node[]) => chalkLeeFixedNumbersFollowSequence(blocks.filter(isQuestion).map(node => node.attrs?.number));
  const [draftNumbered, proofreadNumbered] = [sequential(drafted), sequential(proofread)];
  const asShown = (node: Node, numbered: boolean, teacher: Node) => numbered && isQuestion(node) && node.attrs?.number?.mode === "fixed" && teacher.attrs?.number?.mode === "auto"
    ? { ...node, attrs: { ...node.attrs, number: { mode: "auto" } } } : node;
  const draftKeys = drafted.map(node => stable(canonical(node, base.bytes)));
  const proofreadKeys = proofread.map(node => stable(canonical(node, theirs.bytes)));
  // What became of each proofread block: unchanged, a revision of a drafted block, or new.
  const fate: Array<{ kind: "same"; draft: Node } | { kind: "revised"; draft: Node; stretch: number } | { kind: "added" }> = [];
  const removed: { draft: Node; stretch: number }[] = [];
  // Within a stretch that differs, a revision is the next block of the same kind (and question number).
  const alike = (left: Node, right: Node) => left.type === right.type && (!isQuestion(left) || stable(left.attrs?.number) === stable(right.attrs?.number));
  const pairStretch = (draftFrom: number, draftTo: number, proofreadFrom: number, proofreadTo: number) => {
    let next = proofreadFrom;
    for (let index = draftFrom; index < draftTo; index++) {
      let match = next;
      while (match < proofreadTo && !(part ? drafted[index].attrs?.id && drafted[index].attrs.id === proofread[match].attrs?.id : alike(drafted[index], proofread[match]))) match++;
      if (match === proofreadTo) { removed.push({ draft: drafted[index], stretch: proofreadFrom }); continue; }
      for (; next < match; next++) fate[next] = { kind: "added" };
      fate[match] = { kind: "revised", draft: drafted[index], stretch: proofreadFrom }; next = match + 1;
    }
    for (; next < proofreadTo; next++) fate[next] = { kind: "added" };
  };
  let draftAt = 0, proofreadAt = 0;
  for (const [draftIndex, proofreadIndex] of [...commonBlocks(draftKeys, proofreadKeys), [drafted.length, proofread.length] as [number, number]]) {
    pairStretch(draftAt, draftIndex, proofreadAt, proofreadIndex);
    if (draftIndex < drafted.length) fate[proofreadIndex] = { kind: "same", draft: drafted[draftIndex] };
    draftAt = draftIndex + 1; proofreadAt = proofreadIndex + 1;
  }

  const ids = new Map<string, string>();
  const mapIds = (node: Node, original: Node | undefined) => {
    if (node.attrs?.id && original?.type === node.type && original.attrs?.id) ids.set(node.attrs.id, original.attrs.id);
    node.content?.forEach((child: Node, index: number) => mapIds(child, original?.type === node.type ? original.content?.[index] : undefined));
  };
  // A revised block keeps the ids it had, so selections, links and the question basket still find it.
  const adopt = (revision: Node, original: Node, teacher: Node) => {
    const next = structuredClone(asShown(revision, proofreadNumbered, teacher));
    const carry = (node: Node, before: Node | undefined) => {
      if (node.attrs?.id) {
        const id = before?.type === node.type && before.attrs?.id ? before.attrs.id : node.attrs.id;
        ids.set(node.attrs.id, id); node.attrs.id = id;
      }
      node.content?.forEach((child: Node, index: number) => carry(child, before?.type === node.type ? before.content?.[index] : undefined));
    };
    carry(next, original);
    // Tags, a type, a difficulty, a frame label or a score added since the draft stay on the question. The draft this is
    // compared with has none of what the last conversion labelled, so the teacher's own cannot be told apart from
    // those: knowledge-point tags join the ones a new conversion gives, on the question and on each of its parts, and
    // any other value the paper holds stays rather than give way to a new guess.
    const keep = (node: Node, before: Node | undefined, mine: Node | undefined, top: boolean) => {
      if (!node?.attrs || mine?.type !== node.type) return;
      for (const [key, value] of Object.entries(mine.attrs ?? {})) {
        if (key in (before?.attrs ?? {}) || !top && key !== "tags") continue;
        if (key === "tags" && Array.isArray(value) && Array.isArray(node.attrs.tags)) node.attrs.tags = [...new Set([...value, ...node.attrs.tags])];
        else if (value !== null && value !== undefined) node.attrs[key] = value;
      }
      node.content?.forEach((child: Node, index: number) => keep(child, before?.type === node.type ? before.content?.[index] : undefined, mine.content?.[index], false));
    };
    keep(next, original, teacher, true);
    return next;
  };
  const byId = new Map(current.map(node => [node.attrs?.id, node]));
  const untouched = (original: Node, teacher: Node) => covers(canonical(asShown(original, draftNumbered, teacher), base.bytes), canonical(teacher, ours.bytes));
  const replaced = new Map<string, Node>(), dropped = new Set<string>(), teacherKept: string[] = [];
  // A changed marker can fold several draft blocks into a single revision.
  // If we cannot take it, keep the unmatched originals up to the next common
  // block. Deletions in independent stretches still apply.
  const skipped = new Set<number>();
  // Questions the part completes, whole, for after the teacher's changed version of their beginning.
  const completed = new Map<string, Node>();
  let applied = 0;
  proofread.forEach((node, index) => {
    const entry = fate[index];
    if (entry.kind === "same") { mapIds(node, entry.draft); return; }
    if (entry.kind === "added") return;
    const teacher = byId.get(entry.draft.attrs?.id);
    if (!teacher) { skipped.add(entry.stretch); return; }
    if (untouched(entry.draft, teacher)) { replaced.set(teacher.attrs.id, adopt(node, entry.draft, teacher)); applied++; return; }
    if (part?.extended.has(node.attrs?.id)) {
      const whole = structuredClone(node), suffix = randomUUID().slice(0, 8);
      walk(whole, child => { if (child.attrs?.id) { ids.set(child.attrs.id, `${child.attrs.id}_${suffix}`); child.attrs.id = `${child.attrs.id}_${suffix}`; } });
      walk(whole, child => { if (child.attrs?.sourceBlankId && ids.has(child.attrs.sourceBlankId)) child.attrs.sourceBlankId = ids.get(child.attrs.sourceBlankId); });
      completed.set(teacher.attrs.id, whole);
      teacherKept.push(teacher.attrs.id); applied++;
      return;
    }
    const answered = part && withAddedSolutions(entry.draft, node, teacher, { base: base.bytes, theirs: theirs.bytes });
    if (answered) { replaced.set(teacher.attrs.id, answered); applied++; return; }
    ids.set(node.attrs?.id, teacher.attrs.id);
    if (!covers(canonical(asShown(node, proofreadNumbered, teacher), theirs.bytes), canonical(teacher, ours.bytes))) {
      teacherKept.push(teacher.attrs.id);
      skipped.add(entry.stretch);
    }
  });
  for (const { draft: original, stretch } of removed) {
    const teacher = byId.get(original.attrs?.id);
    if (!teacher) continue;
    if (!untouched(original, teacher)) teacherKept.push(teacher.attrs.id);
    else if (!skipped.has(stretch)) { dropped.add(teacher.attrs.id); applied++; }
  }
  const merged = current.filter(node => !dropped.has(node.attrs?.id)).map(node => replaced.get(node.attrs?.id) ?? node);
  // New blocks follow the block that precedes them in the proofread copy, wherever the teacher has moved it.
  const present = new Set(merged.map(node => node.attrs?.id));
  const insertions = new Map<string | null, Node[]>();
  // Restoring a marker can split a question back into the very blocks the
  // teacher kept. Reuse only an identical neighbour of a rejected revision,
  // never a block already accounted for in the draft or a repeated question elsewhere.
  const neighbours = new Map<string, Node>();
  if (!part && skipped.size) {
    const draftedIds = new Set(drafted.map(node => node.attrs?.id));
    current.forEach((node, i) => {
      if (i && !draftedIds.has(node.attrs?.id)) neighbours.set(current[i - 1].attrs.id, node);
    });
  }
  let anchor: string | null = null;
  let split = false;
  proofread.forEach((node, index) => {
    const entry = fate[index];
    if (entry.kind !== "added") {
      split = entry.kind === "revised" && skipped.has(entry.stretch) && present.has(entry.draft.attrs.id) && !replaced.has(entry.draft.attrs.id);
      if (present.has(entry.draft.attrs?.id)) anchor = entry.draft.attrs.id;
      return;
    }
    const neighbour = split && anchor && neighbours.get(anchor);
    if (neighbour && covers(canonical(asShown(node, proofreadNumbered, neighbour), theirs.bytes), canonical(neighbour, ours.bytes))) {
      mapIds(node, neighbour);
      anchor = neighbour.attrs.id;
      return;
    }
    split = false;
    const block = structuredClone(node);
    walk(block, child => { if (child.attrs?.id) ids.set(child.attrs.id, child.attrs.id); });
    insertions.set(anchor, [...insertions.get(anchor) ?? [], block]); applied++;
  });
  const placed = [...insertions.get(null) ?? [], ...merged.flatMap(node => [node, ...completed.has(node.attrs?.id) ? [completed.get(node.attrs.id)!] : [], ...insertions.get(node.attrs?.id) ?? []])];

  // A question numbered 3 and saved as automatic still prints 3 with a new one before it that has no number of its own.
  // One the teacher's own changes had moved to another number goes on being counted.
  const before = chalkLeeQuestionPlaces(current, ours.document.appearance), after = chalkLeeQuestionPlaces(placed, ours.document.appearance), printed = new Map<string, string>();
  proofread.forEach((node, index) => {
    const entry = fate[index], number = isQuestion(node) ? node.attrs?.number : undefined;
    if (entry.kind !== "added" && number?.mode === "fixed" && stable(number) === stable(entry.draft.attrs?.number)) printed.set(entry.draft.attrs.id, String(number.label));
  });
  const content = placed.map(node => {
    const id = node.attrs?.id, label = isQuestion(node) && node.attrs?.number?.mode === "auto" ? printed.get(id) : undefined;
    return label !== undefined && label === String(before.get(id)) && after.get(id) !== before.get(id) ? { ...node, attrs: { ...node.attrs, number: { mode: "fixed", label } } } : node;
  });

  // Pictures of proofread blocks: new ones are added; a re-cropped one gets a new id rather than changing the teacher's.
  const fromProofread = [...replaced.values(), ...completed.values(), ...[...insertions.values()].flat()];
  for (const block of fromProofread) walk(block, node => {
    const blank = node.attrs?.sourceBlankId;
    if (blank && ids.has(blank)) node.attrs.sourceBlankId = ids.get(blank);
  });
  const assets: ChalkLeeArchiveAssetInput[] = [], renamed = new Map<string, string>();
  for (const id of new Set(fromProofread.flatMap(block => { const found: string[] = []; walk(block, node => { if (typeof node.attrs?.assetId === "string") found.push(node.attrs.assetId); }); return found; }))) {
    const asset = theirs.assets.find(item => item.id === id), data = theirs.bytes(id);
    if (!asset || !data) throw new Error(`校对结果缺少图片 ${id}。`);
    const existing = ours.bytes(id);
    if (existing && digest(existing) === digest(data)) continue;
    const nextId = existing ? `${id}_${digest(data).slice(0, 8)}` : id;
    if (existing) renamed.set(id, nextId);
    if (!ours.bytes(nextId)) assets.push({ ...asset, id: nextId, path: `assets/${nextId}${path.posix.extname(asset.path)}`, data });
  }
  if (renamed.size) for (const block of fromProofread) walk(block, node => { if (renamed.has(node.attrs?.assetId)) node.attrs.assetId = renamed.get(node.attrs.assetId); });

  const resultIds = new Set<string>();
  for (const block of content) walk(block, node => { if (node.attrs?.id) resultIds.add(node.attrs.id); });
  const anchors = [...ours.document.provenance?.anchors ?? [], ...(theirs.document.provenance?.anchors ?? []).map(item => ({ ...item, nodeId: ids.get(item.nodeId) ?? item.nodeId }))]
    .filter((item, index, all) => resultIds.has(item.nodeId) && all.findIndex(other => other.nodeId === item.nodeId) === index);
  // The proofread may adjust the paper's layout, unless the teacher already did.
  const appearance = objectCovers(base.document.appearance, ours.document.appearance)
    ? withStylesUsed(theirs.document.appearance, ours.document.appearance, content) : withStylesUsed(ours.document.appearance, theirs.document.appearance, content);
  const document: ChalkLeeDocument = { ...ours.document, appearance, content: { ...ours.document.content, content },
    ...(ours.document.provenance ? { provenance: { ...ours.document.provenance, anchors } } : {}) };
  return { document, assets, applied, kept: teacherKept, ids };
}

/** A conversion's variants of a question style: kept on one page, whole or with its figure. */
const STYLE_VARIANT = /\.(?:keep-together|with-figure)$/;
/**
 * The layout a merged paper takes, with the styles its blocks from the other side name and it does not have: without
 * them the paper could not be saved. A variant of a style the layout has follows that style.
 */
function withStylesUsed(own: ChalkLeeDocument["appearance"], other: ChalkLeeDocument["appearance"], content: readonly Node[]): ChalkLeeDocument["appearance"] {
  const used = new Set<string>();
  for (const block of content) walk(block, node => { if (typeof node.attrs?.styleRef === "string") used.add(node.attrs.styleRef); });
  const appearance = { ...own } as Record<string, any>, source = other as Record<string, any>;
  for (const table of ["questionStyles", "optionStyles", "answerStyles", "analysisStyles", "boxStyles"]) {
    const missing = [...used].filter(name => !appearance[table]?.[name] && source[table]?.[name]);
    if (!missing.length) continue;
    const styles = { ...appearance[table] };
    for (const name of missing) {
      const from = STYLE_VARIANT.test(name) && styles[name.replace(STYLE_VARIANT, "")];
      styles[name] = from ? { ...from, breakInside: source[table][name].breakInside } : source[table][name];
    }
    appearance[table] = styles;
  }
  return appearance as ChalkLeeDocument["appearance"];
}

/** Where a proofread lands: the teacher's copy of the draft, live in any open editor. `by` proofread it: "ChalkLee AI" or the agent's name. */
export interface ProofreadTarget {
  root: string;
  file: WorkspaceFileNode;
  by: string;
  /** Replaces the editor's line counting the changes, when something else tells the teacher. */
  notice?: string;
  editors?: AgentEditorBridge;
  changed(filePath: string, kind: "changed"): void;
}

/**
 * Writes a proofread into the converted document in place. The teacher's unsaved edits are saved first, the paper as it
 * was stays a version, and an open editor takes the change as one undoable step. The conversion record gains the
 * proofread's notes for the questions still to check.
 */
export async function applyProofread(target: ProofreadTarget, proofread: { document: ChalkLeeDocument; assets: ChalkLeeArchiveAssetInput[]; notices: ImportNotice[]; record: ImportRecord }): Promise<ImportResult & { applied: number; kept: number }> {
  const prepared = await target.editors?.prepare(target.file.path);
  try {
    await prepared?.save();
    const fresh = await readWorkspaceDocument(target.root, target.file.path).catch(error => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("这份初稿已被移出工作区或删除，校对结果没有写入。");
      throw error;
    });
    const archive = await readChalkLeeArchive(fresh.data);
    let history: string;
    try { history = await workspaceStorageDirectory(target.root, ["history", archive.document.id], false); }
    catch { throw new Error("找不到这份文档的转换记录，无法校对。"); }
    const [initial, existing] = await Promise.all([
      readFile(path.join(history, "initial.chalklee")).then(bytes => readChalkLeeArchive(bytes)),
      readFile(path.join(history, "import.json"), "utf8").then(text => JSON.parse(text) as ImportRecord)
    ]).catch(() => { throw new Error("找不到这份文档的初稿记录，无法校对。"); });
    const proofreadBytes = new Map(proofread.assets.map(asset => [asset.id, asset.data]));
    const merge = mergeProofread({ document: initial.document, bytes: id => initial.assets[id] },
      { document: proofread.document, bytes: id => proofreadBytes.get(id), assets: proofread.assets },
      { document: archive.document, bytes: id => archive.assets[id] });
    merge.document.metadata = { ...merge.document.metadata, updatedAt: new Date().toISOString() };
    // Pictures the merge replaced are left out; the version kept before writing still has them.
    const assets = chalkLeeUsedAssets(merge.document, [...archive.manifest.assets.map(asset => ({ ...asset, data: archive.assets[asset.id] })), ...merge.assets]);

    let file = { ...target.file, size: fresh.size, modifiedAt: fresh.modifiedAt };
    if (merge.applied) {
      const bytes = await createChalkLeeArchive(merge.document, assets);
      const written = await readChalkLeeArchive(bytes);
      const issues = validateChalkLeeSemantics(written.document, written.manifest);
      if (issues.length) throw new Error(`校对结果结构校验失败：${issues[0].message}`);
      prepared?.assertLease();
      const saved = await writeWorkspaceDocument(target.root, target.file.path, Uint8Array.from(bytes).buffer, fresh.modifiedAt, { reason: "proofread", by: target.by });
      await prepared?.commit(merge.document, saved, [], "document", {
        assets: merge.assets.map(asset => ({ id: asset.id, path: asset.path, mediaType: asset.mediaType, dataBase64: Buffer.from(asset.data).toString("base64") })),
        notice: target.notice ?? `${target.by}${/\w$/.test(target.by) ? " " : ""}校对已修改 ${merge.applied} 处${merge.kept.length ? `，你改过的 ${merge.kept.length} 处保留原样` : ""}，可撤销恢复`
      });
      target.changed(target.file.path, "changed");
      file = { ...file, size: saved.size, modifiedAt: saved.modifiedAt };
    }

    const record: ImportRecord = { ...existing, warnings: mergedNotices(merge, proofread.document, proofread.notices, `${target.by}${/\w$/.test(target.by) ? " " : ""}校对对这里有修改，因为你已经改过，保留了你的版本，请对照原稿核对。`), questionCount: proofread.record.questionCount,
      conversion: { ...proofread.record.conversion!, calls: [...existing.conversion?.calls ?? [], ...proofread.record.conversion?.calls ?? []], cachedUnits: existing.conversion?.cachedUnits ?? 0 } };
    const recordFile = path.join(history, "import.json"), temporary = `${recordFile}.${randomUUID()}.next`;
    await writeFile(temporary, JSON.stringify(record, null, 2), { mode: 0o600, flag: "wx" }); await rename(temporary, recordFile);
    return { file, record, applied: merge.applied, kept: merge.kept.length };
  } finally { await prepared?.release(); }
}

/**
 * The conversion's own copy keeps letters and expressions as they were typed, where the paper delivered has them as
 * formulas. Each block the paper still has just as that wrote it is taken so here too: it is not the teacher's change.
 */
function withFormulasWritten(base: { document: ChalkLeeDocument; assets: Record<string, Uint8Array> }, ours: { document: ChalkLeeDocument; assets: Record<string, Uint8Array> }): ChalkLeeDocument {
  const written = structuredClone(base.document);
  if (!writePlainMathAsFormulas(written, usableFormulaLatex)) return base.document;
  const teacher = new Map((ours.document.content.content as Node[]).map(node => [node.attrs?.id, node])), blocks = written.content.content as Node[];
  const words = (node: Node) => node.type === "question" || node.type === "questionGroup" ? { ...node, attrs: { ...node.attrs, number: undefined } } : node;
  return { ...base.document, content: { ...base.document.content, content: (base.document.content.content as Node[]).map((node, index) => {
    const own = teacher.get(node.attrs?.id), made = blocks[index];
    // Its number may be saved otherwise, which the merge tells apart itself.
    return own && covers(canonical(words(made), id => base.assets[id]), canonical(words(own), id => ours.assets[id])) ? made : node;
  }) } };
}

/**
 * Converted again by other markers, a place the teacher had changed may be divided otherwise now: the teacher's stays and
 * the new reading stands beside it, so the same words can be there twice. Each is a place to check.
 */
function withKeptPlaces(followUp: ImportFollowUp | undefined, merge: ProofreadMerge): ImportFollowUp | undefined {
  if (!merge.kept.length) return followUp;
  const kept = new Set(merge.kept), items: ImportFollowUpItem[] = [];
  walk(merge.document.content, node => {
    if (!node.attrs?.id || !kept.has(node.attrs.id)) return;
    const question = isQuestion(node) ? node.attrs.number?.label : undefined, words = importText(node).replace(/\s+/g, " ").trim().slice(0, 60);
    items.push({ ...(question ? { question } : {}), ...(words ? { sourceText: words } : {}), nodeId: node.attrs.id, ...(isQuestion(node) ? { whole: true } : {}), reason: "你改过这里，保留了你的版本，请看看后面有没有重复的内容" });
  });
  if (!items.length) return followUp;
  return { ...followUp, questions: [...new Set([...followUp?.questions ?? [], ...items.flatMap(item => item.question ?? [])])], pages: followUp?.pages ?? [], items: [...followUp?.items ?? [], ...items] };
}

/** Notes of the merged-in copy follow its blocks into the paper; a block the teacher kept is flagged with `keptMessage`. */
function mergedNotices(merge: ProofreadMerge, incoming: ChalkLeeDocument, notices: ImportNotice[], keptMessage: string): ImportNotice[] {
  const resultIds = new Set<string>(), topOf = new Map<string, string>();
  walk(merge.document.content, node => { if (node.attrs?.id) resultIds.add(node.attrs.id); });
  for (const block of incoming.content.content as Node[]) walk(block, node => { if (node.attrs?.id) topOf.set(node.attrs.id, block.attrs?.id); });
  const located: ImportNotice[] = notices.map(({ questionIds: _questionIds, ...notice }) => {
    if (!notice.nodeId) return notice;
    const target = [notice.nodeId, topOf.get(notice.nodeId)].map(id => id && (merge.ids.get(id) ?? id)).find(id => id && resultIds.has(id));
    const { nodeId: _nodeId, ...rest } = notice;
    return target ? { ...rest, nodeId: target } : rest;
  });
  const owners = new Set<string>();
  walk(merge.document.content, node => { if (isQuestion(node)) owners.add(node.attrs.id); });
  for (const id of merge.kept) located.push({ message: keptMessage, nodeId: id, ...(owners.has(id) ? { questionIds: [id] } : {}) });
  return dedupeImportNotices(associateQuestionNotices(located, merge.document));
}

/** The window's editors, so a paper open while its conversion is written back changes as one undoable step. */
const conversionWriteBack: { editors?: AgentEditorBridge; changed?(filePath: string, kind: "changed"): void } = {};
export function configureConversionWriteBack(options: typeof conversionWriteBack) { Object.assign(conversionWriteBack, options); }

/**
 * Writes a finished conversion into the ChalkLee it continues or converts again, so one paper stays one file. It merges as
 * a proofread does: blocks the teacher left as delivered take the new result, the teacher's edits stay and are flagged where
 * the new result differs, and the paper as it was stays a version. Null when the paper cannot take it: it is no longer
 * beside the original, cannot be read, or has no record of what was delivered to tell the teacher's edits apart. The
 * caller then saves a new ChalkLee instead.
 *
 * A `part` holds only some pages. It is first put in its place in the conversion as made so far, without any part the
 * teacher has undone, and that whole is merged: on its own, it would make all the other pages look deleted.
 */
export async function applyConversion(root: string, targetPath: string, directory: string, conversion: {
  /** The result as converted, before knowledge-point tags; later merges compare the paper with it. */
  initial: Uint8Array;
  delivered: Uint8Array;
  notices: ImportNotice[];
  record: ImportRecord;
  part?: { range: ImportPart; pageCount: number };
}): Promise<ImportResult | null> {
  const target = await realpath(targetPath).catch(() => null);
  if (!target || path.extname(target).toLowerCase() !== ".chalklee" || path.dirname(target) !== directory) return null;
  const prepared = await conversionWriteBack.editors?.prepare(target);
  try {
    await prepared?.save();
    const fresh = await readWorkspaceDocument(root, target).catch(() => null);
    const ours = fresh && await readChalkLeeArchive(fresh.data).catch(() => null);
    if (!fresh || !ours) return null;
    const history = await workspaceStorageDirectory(root, ["history", ours.document.id], false).catch(() => null);
    const base = history && await readFile(path.join(history, "initial.chalklee")).then(bytes => readChalkLeeArchive(bytes)).catch(() => null);
    if (!history || !base) return null;
    const previous = await readFile(path.join(history, "import.json"), "utf8").then(text => JSON.parse(text) as ImportRecord).catch(() => null);
    const [theirs, initial] = await Promise.all([readChalkLeeArchive(conversion.delivered), readChalkLeeArchive(conversion.initial)]);
    const assetsOf = (archive: typeof base) => archive.manifest.assets.map(asset => ({ ...asset, data: archive.assets[asset.id] }));
    let from = previous?.conversion?.plainMath ? withFormulasWritten(base, ours) : base.document, to = theirs.document, made = initial.document, notices = conversion.notices;
    let toAssets: ChalkLeeArchiveAssetInput[] = assetsOf(theirs), madeAssets: ChalkLeeArchiveAssetInput[] = assetsOf(initial);
    let composed: ComposedPages | undefined;
    const pictures = new Map<string, string>();
    const { part } = conversion;
    if (part) {
      const present = partlyConverted(ours.document.provenance, conversion.record.sourceHash)?.parts;
      if (!previous || !present) return null;
      const answers = previous.conversion?.answers, added = conversion.record.conversion?.answers;
      const before = keepConvertedParts({ document: base.document, pending: answers?.pending ?? [], keyTitles: answers?.keyTitles ?? [] }, present);
      const own = separatePartAssets([to, made], toAssets, id => base.assets[id]);
      toAssets.forEach((asset, index) => pictures.set(asset.id, own[index].id));
      const compose = (document: ChalkLeeDocument) => composeConvertedPart(before, { document, pending: added?.pending ?? [], keyTitles: added?.keyTitles ?? [] },
        part.range, part.pageCount, conversion.record.conversion?.status !== "draft");
      composed = compose(to);
      from = before.document; made = compose(made).document; to = composed.document;
      const known = new Set(own.map(asset => asset.id));
      toAssets = madeAssets = [...assetsOf(base).filter(asset => !known.has(asset.id)), ...own];
      notices = [...conversion.notices, ...composed.notices];
    }
    const toBytes = new Map(toAssets.map(asset => [asset.id, new Uint8Array(asset.data as ArrayLike<number>)]));
    const merge = mergeProofread({ document: from, bytes: id => base.assets[id] },
      { document: to, bytes: id => toBytes.get(id), assets: toAssets },
      { document: ours.document, bytes: id => ours.assets[id] }, composed && { extended: composed.extended });
    const document = composed ? partPaper(merge, ours.document, to) : convertedPaper(merge, ours.document, to);
    const bytes = await createChalkLeeArchive(document, chalkLeeUsedAssets(document, [...ours.manifest.assets.map(asset => ({ ...asset, data: ours.assets[asset.id] })), ...merge.assets]));
    const written = await readChalkLeeArchive(bytes);
    const issues = validateChalkLeeSemantics(written.document, written.manifest);
    if (issues.length) throw new Error(`转换结果结构校验失败：${issues[0].message}`);
    // Finishing a draft continues it; anything else converts the paper again.
    const action = part ? `转换第 ${pageRangesText([part.range])} 页` : previous?.conversion?.followUp ? "继续整理" : previous?.conversion?.status === "draft" ? "继续转换" : "重新转换";
    prepared?.assertLease();
    const saved = await writeWorkspaceDocument(root, target, Uint8Array.from(bytes).buffer, fresh.modifiedAt, { reason: "conversion", label: `${action}前` });
    await prepared?.commit(document, saved, [], "document", {
      assets: merge.assets.map(asset => ({ id: asset.id, path: asset.path, mediaType: asset.mediaType, dataBase64: Buffer.from(asset.data).toString("base64") })),
      notice: `${action}的结果已写入${merge.kept.length ? `，你改过的 ${merge.kept.length} 处保留原样` : ""}，可撤销恢复`
    });
    conversionWriteBack.changed?.(target, "changed");
    // The conversion under the paper's ids is what the next merge tells the teacher's edits apart from.
    // A part's base must hold all pages made so far: the part alone in its place would lose track of the others.
    const keepBase = deliveredBase(made, madeAssets, merge, document.id);
    await replaceFile(path.join(history, "initial.chalklee"), await (composed ? keepBase : keepBase.catch(() => conversion.initial)));
    const placed = (id: string) => { const own = composed?.renamed.get(id) ?? id; return merge.ids.get(own) ?? own; };
    const converted = conversion.record.conversion;
    const listed = converted?.followUp && renameFollowUp(converted.followUp, placed, id => pictures.get(id) ?? id);
    const followUp = converted?.strategy === "rules-v1" ? withKeptPlaces(listed, merge) : listed;
    const merged: ImportRecord = { ...conversion.record, documentId: document.id,
      ...(followUp ? { conversion: { ...converted!, followUp } } : {}),
      warnings: mergedNotices(merge, to, notices, part ? "这道题接到了新转换的页，因为你已经改过，保留了你的版本，完整的一份放在后面，请合并。"
        : `${action}对这里有不同结果，因为你已经改过，保留了你的版本，请对照原稿核对。`) };
    const record = part && composed ? mergePartRecord(previous!, merged, document, composed, part.range, merge.ids) : merged;
    await replaceFile(path.join(history, "import.json"), JSON.stringify(record, null, 2));
    return { file: { kind: "file", id: `file:${target}`, fileId: target, path: target, name: path.basename(target), extension: "chalklee", size: saved.size, modifiedAt: saved.modifiedAt, status: "editable" }, record };
  } finally { await prepared?.release(); }
}

/**
 * How far a document converted in parts has got, with the teacher's unsaved changes saved first: they may have undone a
 * part. Null when it wasn't converted in parts from this original.
 */
export async function readConvertedParts(root: string, filePath: string, sourceHash: string): Promise<ConvertedPageCount | null> {
  const target = await realpath(filePath).catch(() => null);
  if (!target) return null;
  const prepared = await conversionWriteBack.editors?.prepare(target);
  try {
    await prepared?.save();
    const file = await readWorkspaceDocument(root, target);
    const converted = partlyConverted((await readChalkLeeArchive(file.data)).document.provenance, sourceHash);
    return converted ? { count: converted.pageCount, parts: converted.parts } : null;
  } finally { await prepared?.release(); }
}

/** The paper a part is to go into is still there, with the record it needs. Returns the page it is laid out on. */
export async function partTargetPage(root: string, targetPath: string, sourceHash: string): Promise<ChalkLeePageAppearance | null> {
  const target = await realpath(targetPath).catch(() => null);
  const file = target && path.extname(target).toLowerCase() === ".chalklee" ? await readWorkspaceDocument(root, target).catch(() => null) : null;
  const archive = file && await readChalkLeeArchive(file.data).catch(() => null);
  if (!archive || !archive.document.provenance?.sources.some(source => source.sha256?.toLowerCase() === sourceHash.toLowerCase() && Array.isArray(source.convertedParts))) return null;
  const history = await workspaceStorageDirectory(root, ["history", archive.document.id], false).catch(() => null);
  const kept = history && await Promise.all(["initial.chalklee", "import.json"].map(name => readFile(path.join(history, name)))).catch(() => null);
  return kept ? archive.document.appearance.page : null;
}

/** The teacher's paper with a part in it. Only what the original's source says about the parts is new. */
function partPaper(merge: ProofreadMerge, ours: ChalkLeeDocument, composed: ChalkLeeDocument): ChalkLeeDocument {
  const updated = new Map((composed.provenance?.sources ?? []).filter(source => Array.isArray(source.convertedParts)).map(source => [source.sha256, source]));
  const provenance = merge.document.provenance!;
  const styles = { ...composed.appearance.questionStyles, ...merge.document.appearance.questionStyles };
  return { ...merge.document, metadata: { ...ours.metadata, updatedAt: new Date().toISOString() }, appearance: { ...merge.document.appearance, questionStyles: styles },
    provenance: { ...provenance, sources: provenance.sources.map(source => {
      const next = updated.get(source.sha256);
      return next ? { ...source, coverage: next.coverage, pageCount: next.pageCount, convertedParts: next.convertedParts } : source;
    }) } };
}

/** The merged paper keeps the teacher's identity and title; where its content came from is the new conversion's say. */
function convertedPaper(merge: ProofreadMerge, ours: ChalkLeeDocument, theirs: ChalkLeeDocument): ChalkLeeDocument {
  const resultIds = new Set<string>();
  walk(merge.document.content, node => { if (node.attrs?.id) resultIds.add(node.attrs.id); });
  const sources = new Set((theirs.provenance?.sources ?? []).map(source => source.id));
  const anchors = (theirs.provenance?.anchors ?? []).map(anchor => ({ ...anchor, nodeId: merge.ids.get(anchor.nodeId) ?? anchor.nodeId }))
    .filter((anchor, index, all) => resultIds.has(anchor.nodeId) && sources.has(anchor.sourceId) && all.findIndex(other => other.nodeId === anchor.nodeId) === index);
  // Older drafts carried their state in the title; a finished paper drops it unless the teacher renamed it.
  const title = ours.metadata.title === `${theirs.metadata.title}（待核对草稿）` ? theirs.metadata.title : ours.metadata.title;
  return { ...merge.document, metadata: { ...ours.metadata, title, updatedAt: new Date().toISOString(), ...(theirs.metadata.knowledgeMarked ? { knowledgeMarked: true } : {}) },
    ...(theirs.provenance ? { provenance: { ...theirs.provenance, anchors } } : {}) };
}

/** The conversion's own copy under the ids its blocks have in the paper. */
async function deliveredBase(made: ChalkLeeDocument, assets: ChalkLeeArchiveAssetInput[], merge: ProofreadMerge, documentId: string): Promise<Uint8Array> {
  const document = structuredClone(made);
  document.id = documentId;
  walk(document.content, node => {
    if (node.attrs?.id && merge.ids.has(node.attrs.id)) node.attrs.id = merge.ids.get(node.attrs.id);
    if (node.attrs?.sourceBlankId && merge.ids.has(node.attrs.sourceBlankId)) node.attrs.sourceBlankId = merge.ids.get(node.attrs.sourceBlankId);
  });
  if (document.provenance?.anchors) document.provenance.anchors = document.provenance.anchors.map(anchor => ({ ...anchor, nodeId: merge.ids.get(anchor.nodeId) ?? anchor.nodeId }));
  const used = new Set<string>();
  walk(document.content, node => { if (typeof node.attrs?.assetId === "string") used.add(node.attrs.assetId); });
  return createChalkLeeArchive(document, assets.filter(asset => used.has(asset.id)));
}

async function replaceFile(filePath: string, data: string | Uint8Array) {
  const temporary = `${filePath}.${randomUUID()}.next`;
  await writeFile(temporary, data, { mode: 0o600, flag: "wx" }); await rename(temporary, filePath);
}
