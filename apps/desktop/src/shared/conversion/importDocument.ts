import { CHALKLEE_STANDARD_APPEARANCE, chalkLeeSchemaErrors, createChalkLeeArchive, createChalkLeeManifest, readChalkLeeArchive, validateChalkLeeSemantics } from "@chalklee/format";
import type { ChalkLeeAppearance, ChalkLeeArchiveAssetInput, ChalkLeeBlockNode, ChalkLeeDocument, ChalkLeeManifest, ChalkLeePageAppearance } from "@chalklee/format";
import { settleQuestionKinds } from "../questionBank/settleTypes";
import { questionNote } from "../document/note";
import { CHALKLEE_SOLUTION_LABELS } from "../document/solutionLabels";

export function importAppearance(page?: ChalkLeePageAppearance): ChalkLeeAppearance {
  return {
    page: page ?? {
      size: "A4", orientation: "portrait", marginsPt: { top: 45, right: 45, bottom: 45, left: 45 },
      background: { type: "solid", color: "#FFFFFF" }, printBackground: false
    },
    body: { fontFamilies: [...CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies], fontSizePt: 10.5, lineHeight: 1.5, color: "#000000" },
    defaults: { questionStyleRef: "question.exam", optionStyleRef: "option.exam", answerStyleRef: "answer.standard", analysisStyleRef: "analysis.standard" },
    questionStyles: { "question.exam": { gapPt: 6, breakInside: "auto" } },
    optionStyles: {
      "option.exam": { marker: "label", layout: "auto", columnGapPt: 16, rowGapPt: 2, labelGapPt: 4 },
      "option.checkbox": { marker: "square-after", layout: "auto", columnGapPt: 16, rowGapPt: 2, labelGapPt: 6 },
      "option.plain": { marker: "none", layout: "auto", columnGapPt: 16, rowGapPt: 2, labelGapPt: 4 }
    },
    answerStyles: { "answer.standard": { label: CHALKLEE_SOLUTION_LABELS.answer, paddingPt: { top: 18, right: 0, bottom: 4, left: 0 } } },
    analysisStyles: { "analysis.standard": { label: CHALKLEE_SOLUTION_LABELS.analysis, paddingPt: { top: 18, right: 0, bottom: 4, left: 0 } } }
  };
}

export function parseImportReply(text: string): { blocks: unknown[]; warnings: string[]; continuesPrevious: boolean } {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const value = JSON.parse(cleaned) as Record<string, unknown>;
  if (!value || !Array.isArray(value.blocks) || !value.blocks.length || value.blocks.length > 3000) {
    throw new Error("模型没有返回完整的文档内容，请重试当前部分。");
  }
  if (value.warnings !== undefined && (!Array.isArray(value.warnings) || value.warnings.some(warning => typeof warning !== "string"))) {
    throw new Error("模型返回的校对说明格式不正确。");
  }
  return { blocks: value.blocks, warnings: (value.warnings as string[] | undefined) ?? [], continuesPrevious: value.continuesPrevious === true };
}

/** `onId`: told each node's id before and after, as which node a block of the original became. */
export function regenerateImportIds(value: unknown, createId: () => string = () => `node_${crypto.randomUUID()}`, onId?: (before: string, after: string) => void): unknown {
  if (Array.isArray(value)) return value.map(item => regenerateImportIds(item, createId, onId));
  if (!value || typeof value !== "object") return value;
  const node = value as Record<string, unknown>;
  const result = { ...node };
  if (typeof node.type === "string" && !["text", "hardBreak", "mathInline"].includes(node.type)) {
    result.attrs = { ...(node.attrs && typeof node.attrs === "object" ? node.attrs : {}), id: createId() };
    const before = (node.attrs as { id?: unknown } | undefined)?.id;
    if (onId && typeof before === "string") onId(before, (result.attrs as { id: string }).id);
  }
  if (Array.isArray(node.content)) result.content = node.content.filter(child => !(child && typeof child === "object" && child.type === "text" && child.text === "")).map(child => regenerateImportIds(child, createId, onId));
  if (["mathInline", "blockMath", "image", "imageInline", "blank", "hardBreak"].includes(String(node.type)) && Array.isArray(result.content) && result.content.length === 0) delete result.content;
  return result;
}

/**
 * Document shells and blocks seen to pass the schema, as their JSON with the program's node ids made alike: a paper is
 * checked again and again while it is organized, mostly unchanged. The schema puts nothing on a document's blocks
 * together, so a paper passes when its shell and each of its blocks do; one that does not is checked whole, for the
 * errors as they are.
 */
const passing = { document: new Set<string>(), fragment: new Set<string>() };
let passingLength = 0;
const NODE_ID = /node_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
export function importSchemaErrors(document: ChalkLeeDocument, fragment = false): string[] {
  const blocks = document.content?.content;
  if (!Array.isArray(blocks) || blocks.length < 2) return chalkLeeSchemaErrors(document, { fragment });
  const seen = passing[fragment ? "fragment" : "document"];
  if (passingLength > 40_000_000) { passing.document.clear(); passing.fragment.clear(); passingLength = 0; }
  const shell = { ...document, content: { ...document.content, content: [] } };
  const bare = { ...shell, ...document.provenance ? { provenance: { ...document.provenance, anchors: [] } } : {} };
  const passes = (value: ChalkLeeDocument, key: string) => {
    if (seen.has(key)) return true;
    if (chalkLeeSchemaErrors(value, { fragment }).length) return false;
    seen.add(key); passingLength += key.length;
    return true;
  };
  const whole = passes(shell, JSON.stringify(shell).replace(NODE_ID, "node_"))
    && blocks.every(block => passes({ ...bare, content: { ...bare.content, content: [block] } }, JSON.stringify(block).replace(NODE_ID, "node_")));
  return whole ? [] : chalkLeeSchemaErrors(document, { fragment });
}

export function assertImportDocument(document: ChalkLeeDocument, fragment = false, subject = "转换内容"): void {
  // A page can end in the middle of a stem or reading material. Keep those
  // fragments unmodified until their continuation arrives; the saved file must
  // still pass the complete ChalkLee schema.
  const errors = importSchemaErrors(document, fragment);
  if (errors.length) throw new Error(`${subject}未通过格式校验：${errors.join("；")}`);
  const issues = validateChalkLeeSemantics(document).filter(issue => !fragment || !["missing-question-stem", "missing-question-material", "missing-subquestion-list"].includes(issue.code));
  if (issues.length) throw new Error(`${subject}未通过结构校验：${issues.slice(0, 4).map(issue => issue.message).join("；")}`);
}

function checkedDocument(made: ChalkLeeDocument) {
  const document = settleChalkLeeWordMarks(settleQuestionKinds(made));
  assertImportDocument(document);
  return document;
}

function assertImportReferences(document: ChalkLeeDocument, manifest: ChalkLeeManifest) {
  const issues = validateChalkLeeSemantics(document, manifest);
  if (issues.length) throw new Error(`转换内容的素材或引用不完整：${issues.map(issue => issue.message).join("；")}`);
}

/** Check a submission before any repairs can remove a faulty reference.
 * Anything actually previewed or written still goes through a full round trip. */
export async function checkImportSubmission(made: ChalkLeeDocument, assets: ChalkLeeArchiveAssetInput[]) {
  const document = checkedDocument(made);
  assertImportReferences(document, await createChalkLeeManifest(document, assets));
}

/** The paper a conversion or agent made, as it is saved: converters' kinds have become types where they tell one. */
export async function validatedImportArchive(made: ChalkLeeDocument, assets: ChalkLeeArchiveAssetInput[]): Promise<Uint8Array> {
  const document = checkedDocument(made);
  // A book's pictures are packed several times, including for the version before tagging.
  // Keep the original PNG/JPEG streams for large collections. Text and SVG still use DEFLATE.
  const storeCompressedImages = assets.reduce((sum, asset) => sum + asset.data.byteLength, 0) >= 16 * 1024 * 1024;
  const bytes = await createChalkLeeArchive(document, assets, { storeCompressedImages });
  const archive = await readChalkLeeArchive(bytes);
  assertImportReferences(document, archive.manifest);
  return bytes;
}

/** What marks an answer or analysis ChalkLee AI wrote at its start, once the reader took its label off: see `wordAiSolutionLabel`. */
const AI_MARK = /^\s*[（(]\s*AI\s*[)）]\s*/;
/** What opens a question's note in ChalkLee's Word. */
const NOTE_MARK = /^\s*【\s*备\s*注\s*】\s*/;

/**
 * What ChalkLee's Word marks, read back as it was: an answer or analysis ChalkLee AI wrote, not yet checked, under
 * 【答案（AI）】 is ChalkLee AI's again, the paper marking it as before; the lines after 【备注】 under a question are its
 * note again, which a student version leaves out. The marks are no part of the words.
 */
export function settleChalkLeeWordMarks(document: ChalkLeeDocument): ChalkLeeDocument {
  type Node = { type?: string; text?: string; attrs?: Record<string, unknown>; content?: Node[] };
  const solution = (node: Node) => node.type === "questionAnswer" || node.type === "questionAnalysis";
  const opening = (paragraph: Node | undefined) => { const first = paragraph?.type === "paragraph" ? paragraph.content?.[0] : undefined; return first?.type === "text" ? first : undefined; };
  const aiMarked = (region: Node) => AI_MARK.test(opening(region.content?.[0])?.text ?? "");
  const noteAt = (region: Node) => (region.content ?? []).findIndex(block => NOTE_MARK.test(opening(block)?.text ?? ""));
  const question = (node: Node) => node.type === "question" || node.type === "questionGroup";
  const find = (nodes: Node[] = []): boolean => nodes.some(node => solution(node) && aiMarked(node) || question(node) && !node.attrs?.note && (node.content ?? []).some(region => noteAt(region) >= 0) || find(node.content));
  if (!find(document.content.content as Node[])) return document;
  const settled = structuredClone(document);
  const plain = (block: Node): string => block.type === "text" ? block.text ?? "" : block.type === "hardBreak" ? "\n" : (block.content ?? []).map(plain).join("");
  const visit = (nodes: Node[] = []) => {
    for (const node of nodes) {
      if (solution(node) && aiMarked(node)) {
        const paragraph = node.content![0], first = opening(paragraph)!;
        first.text = first.text!.replace(AI_MARK, "");
        if (!first.text) paragraph.content!.shift();
        if (!paragraph.content!.length && node.content!.length > 1) node.content!.shift();
        node.attrs = { ...node.attrs, origin: "ai" };
      }
      if (question(node) && !node.attrs?.note) {
        for (const region of node.content ?? []) {
          const at = noteAt(region);
          if (at < 0) continue;
          const lines = region.content!.splice(at).map(plain);
          lines[0] = lines[0].replace(NOTE_MARK, "");
          const note = questionNote(lines.join("\n"));
          if (note) node.attrs = { ...node.attrs, note };
          // A region the note was all of keeps an empty paragraph, as an empty one does.
          if (!region.content!.length) region.content!.push({ type: "paragraph", attrs: { id: `${String(region.attrs?.id ?? "region")}_text` }, content: [] });
          break;
        }
      }
      visit(node.content);
    }
  };
  visit(settled.content.content as Node[]);
  return settled;
}

export function importText(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const node = value as { type?: string; text?: string; attrs?: { latex?: string }; content?: unknown[] };
  if (node.type === "text") return node.text ?? "";
  if (node.type === "mathInline" || node.type === "blockMath") return node.attrs?.latex ?? "";
  return node.content?.map(importText).join(" ") ?? "";
}

/**
 * Questions that point at a figure ("如图", "见下图") and show none, in their own words or in the material of the group
 * they are in: each by its printed label ("" for one without a number) and its first words. A part printed "(1)" goes
 * with its question; an `unfinished` question, which may get its figure on the next page, is not looked at yet.
 */
export function questionsWithoutFigures(blocks: readonly unknown[], unfinished?: unknown): { label: string; words: string; id?: string }[] {
  const missing: { label: string; words: string; id?: string }[] = [];
  const pictured = (value: any): boolean => ["image", "imageInline"].includes(value?.type) || (value?.content ?? []).some(pictured);
  const visit = (node: any, shared: boolean, deferred: boolean) => {
    deferred ||= node === unfinished;
    if (node?.type === "question" || node?.type === "questionGroup") {
      const regions = (node.content ?? []).filter((region: any) => !["subQuestionList", "questionAnswer", "questionAnalysis"].includes(region?.type));
      const own = regions.some(pictured), label = String(node.attrs?.number?.mode === "fixed" ? node.attrs.number.label ?? "" : "").trim();
      const words = importText({ content: regions });
      if (!deferred && !own && !shared && !/^[（(]/.test(label) && /如图|见图|下图|右图|左图/.test(words)) missing.push({ label, words: words.replace(/\s+/g, "").slice(0, 20), id: node.attrs?.id });
      shared ||= node.type === "questionGroup" && own;
    }
    for (const child of node?.content ?? []) visit(child, shared, deferred);
  };
  blocks.forEach(block => visit(block, false, false));
  return missing;
}

/** A conservative corruption check, not a mathematical correctness test. */
export function isPlausibleImportFormula(latex: string): boolean {
  // Check before trimming: JSON's \f, \t and \b can consume the first letter
  // of a LaTeX command. Trimming then turns a broken \frac into plausible "rac".
  if (!latex.trim() || /[\u0000-\u0009\u000b-\u001f\u007f\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]|APAPAE.*[%!]/u.test(latex)) return false;
  // HTML styling inside LaTeX is printed as literal letters and brackets.
  if (/<\/(?:u|b|strong|i|em|span|wave|dot)\s*>|<br\s*\/?>/i.test(latex)) return false;
  let braces = 0;
  for (let index = 0; index < latex.length; index++) {
    if (latex[index] === "\\") { index++; continue; }
    if (latex[index] === "{") braces++;
    if (latex[index] === "}" && --braces < 0) return false;
  }
  return braces === 0;
}

export function importContinuationTarget(blocks: ChalkLeeBlockNode[]): ChalkLeeBlockNode | undefined {
  for (let index = blocks.length - 1; index >= 0; index--) {
    const block = blocks[index];
    if (block.type === "question" || block.type === "questionGroup") return block;
    if (block.type === "heading" || block.type === "pageBreak") return undefined;
  }
  return undefined;
}

export function appendImportBlocks(target: ChalkLeeBlockNode[], next: ChalkLeeBlockNode[], continuesPrevious: boolean): boolean {
  let previous = importContinuationTarget(target);
  const first = next[0];
  // The first page may contain only shared prose. A later page supplies the
  // printed children that establish this same numbered question as a group.
  if (continuesPrevious && previous?.type === "question" && first?.type === "questionGroup"
    && previous.attrs.number.mode === "fixed" && first.attrs.number.mode === "fixed" && previous.attrs.number.label === first.attrs.number.label
    && previous.content.length === 1 && previous.content[0].type === "questionStem"
    && first.content.some(region => region.type === "subQuestionList" && region.content.length > 0)) {
    const group: ChalkLeeBlockNode = { type: "questionGroup", attrs: { ...previous.attrs, kind: first.attrs.kind }, content: [{ ...previous.content[0], type: "questionMaterial" }] };
    target[target.indexOf(previous)] = group; previous = group;
  }
  if (continuesPrevious && previous && first && previous.type === first.type && (previous.type === "question" || previous.type === "questionGroup")) {
    const right = first as typeof previous;
    const leftNumber = previous.attrs.number;
    const rightNumber = right.attrs.number;
    if (leftNumber.mode === rightNumber.mode && (leftNumber.mode !== "fixed" || (rightNumber.mode === "fixed" && leftNumber.label === rightNumber.label))) {
      for (const region of right.content) {
        const existing = previous.content.find(candidate => candidate.type === region.type);
        if (existing && existing.type === region.type) {
          if (existing.type === "optionGroup" && region.type === "optionGroup") {
            for (const option of region.content) {
              const old = existing.content.find(item => item.attrs.label === option.attrs.label);
              if (old) old.content.push(...option.content);
              else existing.content.push(option);
            }
          } else if (existing.type === "subQuestionList" && region.type === "subQuestionList") {
            // A passage separates questions even across a source page boundary.
            const children = existing.content;
            const pending = region.content.filter(child => {
              if (child.type === "questionMaterial") return true;
              const number = child.attrs.number;
              if (number.mode !== "fixed") return true;
              const placeholder = existing.content.find(old => old.type === "question" && old.attrs.number.mode === "fixed" && old.attrs.number.label === number.label && old.content.length === 1 && old.content[0].type === "questionStem" && old.content[0].content.every(block => block.type === "paragraph" && !block.content?.length));
              if (!placeholder) return true;
              // A printed blank can precede its question's text/options on the
              // next page. Fill that source-backed child instead of duplicating
              // the entire number sequence after the last placeholder.
              placeholder.attrs = { ...placeholder.attrs, ...child.attrs, id: placeholder.attrs.id };
              placeholder.content = child.content;
              return false;
            });
            const last = children.at(-1), opening = pending[0];
            if (last?.type === "question" && opening?.type === "question" && appendImportBlocks([last], [opening], true)) pending.shift();
            children.push(...pending);
          } else {
            (existing.content as unknown[]).push(...region.content ?? []);
          }
        } else (previous.content as unknown[]).push(region);
      }
      const order = ["questionStem", "questionMaterial", "optionGroup", "answerLines", "subQuestionList", "questionAnswer", "questionAnalysis"];
      previous.content.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
      target.push(...next.slice(1));
      return true;
    }
  }
  target.push(...next);
  return !continuesPrevious;
}
