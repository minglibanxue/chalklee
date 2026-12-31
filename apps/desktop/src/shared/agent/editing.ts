import { arrangedSubquestions, groupSubquestionColumns, groupSubquestionsBesideStem, isSubquestionColumns, type SubquestionColumns } from "../document/subquestionColumns";
import { CHALKLEE_QUESTION_TITLE_MAX_LENGTH, chalkLeeTitleText, chalkLeeGraphicIssues, type ChalkLeeDifficulty, type ChalkLeeDocument, type ChalkLeeGraphicNode, type ChalkLeeQuestionContentBlock, type ChalkLeeQuestionNode, type ChalkLeeQuestionGroupNode } from "@chalklee/format";
import { questionNote } from "../document/note";
import { setSavedQuestionRoom } from "../document/questionRoom";
import { isQuestionRegion } from "../questionBank/regions";
import { questionCitation } from "../document/citation";
import { normalizeNumberedBlanks } from "../conversion/wordSource";
import { conciseInline } from "../conversion/inlineText";
import { chalkLeeNumberKeepingStart, chalkLeeQuestionNumbers } from "../document/numbering";
import { questionCategoryByName, questionPaperTypeCourse, questionContextChanges, type QuestionContextPatch } from "../questionBank/search";
import { enterSection, nearestSections, questionShapeOf, questionTypeOf, readSectionLine } from "../questionBank/questionTypes";
import type { ChalkLeeLayout } from "../document/layouts";
import { setAgentQuestionLook, type AgentQuestionLook } from "./looks";

export type AgentQuestion = ChalkLeeQuestionNode | ChalkLeeQuestionGroupNode;
export type AgentRegionContent = Array<string | ChalkLeeQuestionContentBlock>;
export const AGENT_OPTION_LAYOUTS = ["auto", "inline", "one-column", "two-column", "four-column"] as const;
export type AgentOptionLayout = typeof AGENT_OPTION_LAYOUTS[number];
export interface AgentQuestionPatch {
  stem?: AgentRegionContent;
  options?: Array<{ label: string; content: AgentRegionContent }>;
  answer?: AgentRegionContent;
  analysis?: AgentRegionContent;
  /** How the options sit on the page, as the inspector's 选项排列. */
  optionLayout?: AgentOptionLayout;
  /** 小题排列: how many subquestions go to a row. Parts (1)(2) written on in the stem become subquestions first. */
  subquestionColumns?: SubquestionColumns;
  /** Whether the first row of subquestions set side by side goes on the line of a short stem, as “计算：（1）…（2）…”. */
  subquestionsBesideStem?: boolean;
  /** 只这一道: the question drawn its own way, over its kind's look; null has it look as its kind again. */
  look?: AgentQuestionLook | null;
  /**
   * The answer and analysis written are the teacher's or the original's, moved or copied as they are. Without it they
   * are ChalkLee AI's own and show as “答案（AI）” until the teacher has checked them.
   */
  given?: boolean;
  attrs?: QuestionContextPatch & {
    score?: number | null;
    difficulty?: ChalkLeeDifficulty | null;
    /** The type teachers see (实验探究题); null goes back to the section heading's. */
    typeName?: string | null;
    /** null or an empty list clears them. */
    tags?: string[] | null;
    /** `start` begins the numbers again here, null counts on from the questions before; left out, that stays as it is. */
    number?: ({ mode: "auto" | "none" | "continue" } | { mode: "fixed"; label: string }) & { start?: number | null };
    /** Room left under the question (留白) in centimetres, lines to write on included; null leaves what the paper gives by itself. */
    roomCm?: number | null;
    /** A question style from appearance.questionStyles, for its spacing and page breaks; null returns to the document's default. */
    styleRef?: string | null;
    /** The teacher's note under a whole question; null or blank removes it. */
    note?: string | null;
    /** A whole question's citation. Null or blank clears it and stops inheritance from the paper. */
    citation?: string | null;
    region?: string | null;
    /** A heading of the question's own on its class's frame, as 整体代入求值; null or blank removes it. */
    title?: string | null;
    /** The kind of question by name (例题, 跟踪训练), added to the paper when it has none so called; null or 普通题 is ordinary. */
    category?: number | string | null;
  };
}
export interface AgentQuestionEdit { questionId: string; patch: AgentQuestionPatch }
export interface AgentTextSnapshot { text: string; revision: string; modifiedAt: number | null; dirty: boolean }
export interface AgentEditorSnapshot {
  document: ChalkLeeDocument; modifiedAt: number | null; dirty: boolean;
  assets?: Array<{ id: string; path: string; mediaType: string; dataBase64: string }>;
}
export interface AgentEditorRequest {
  editorId: string;
  requestId: string;
  action: "read" | "prepare" | "save" | "commit" | "release" | "renew";
  lockId?: string;
  document?: ChalkLeeDocument;
  text?: string;
  saved?: { modifiedAt: number; size: number };
  questionIds?: string[];
  /** "document": content and layout together, as a proofread changes them. */
  mutation?: "appearance" | "content" | "document";
  /** Pictures the committed document references that the editor does not have yet. */
  assets?: Array<{ id: string; path: string; mediaType: string; dataBase64: string }>;
  /** Shown in place of the usual "已更新…" line. */
  notice?: string;
  /** One run of ChalkLee AI: its commits to a paper undo in one step. */
  historyGroup?: string;
  includeResources?: boolean;
}
export interface AgentEditorReply { editorId: string; requestId: string; snapshot?: AgentEditorSnapshot; textSnapshot?: AgentTextSnapshot; error?: string }

/** Stable across JSON key order, saves, and the editor's trailing typing row. */
export async function agentDocumentRevision(document: ChalkLeeDocument): Promise<string> {
  const copy = structuredClone(document);
  copy.metadata.updatedAt = "";
  while (copy.content.content.length) {
    const last = copy.content.content.at(-1)!;
    if (last.type !== "paragraph" || last.content?.length || Object.keys(last.attrs).some(key => key !== "id")) break;
    copy.content.content.pop();
  }
  const stable = (value: any): any => Array.isArray(value) ? value.map(stable)
    : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, stable(value[key])])) : value;
  const hash = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(stable(copy))));
  return `sha256:${Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("")}`;
}

export function agentQuestionInventory(document: ChalkLeeDocument) {
  // questionType: the type teachers see, as the question bank names it; a subquestion has one only when set on it.
  const questions: Array<{ id: string; type: AgentQuestion["type"]; number: string; parentId?: string; section: string; questionType?: string; text: string; node: AgentQuestion }> = [];
  let section = "";
  const sections: string[] = [];
  const course = questionPaperTypeCourse(document, "");
  const text = (node: any): string => node.type === "text" ? node.text ?? ""
    : ["mathInline", "blockMath"].includes(node.type) ? `$${node.attrs?.latex ?? ""}$`
    : (node.content ?? []).map(text).join(node.type === "paragraph" ? "" : " ");
  // Numbers as the paper prints them (shared/document/numbering.ts).
  const { places, names } = chalkLeeQuestionNumbers(document.content.content, document.appearance);
  const visit = (nodes: any[], parentId?: string) => {
    for (const node of nodes) {
      if (node.type === "heading" && !parentId) {
        section = text(node);
        enterSection(sections, node.attrs?.level, section);
      } else if (node.type === "paragraph" && !parentId) readSectionLine(sections, text(node));
      if (node.type === "question" || node.type === "questionGroup") {
        const own = typeof node.attrs.typeName === "string" && node.attrs.typeName.trim() ? node.attrs.typeName.trim() : undefined;
        const number = names.get(node.attrs.id) ?? (node.attrs.number?.mode === "fixed" ? node.attrs.number.label : node.attrs.number?.mode === "none" ? "" : String(places.get(node.attrs.id) ?? ""));
        const questionType = parentId ? own : questionTypeOf({ ...questionShapeOf(node), typeName: node.attrs.typeName, number }, nearestSections(sections), course);
        questions.push({ id: node.attrs.id, type: node.type, number,
          ...(parentId ? { parentId } : {}), section, ...(questionType ? { questionType } : {}), text: text(node), node });
        for (const region of node.content) if (region.type === "subQuestionList") visit(region.content, node.attrs.id);
      } else if (node.type === "box") visit(node.content, parentId);
    }
  };
  visit(document.content.content);
  return questions;
}

const PICTURE_PARTS: Record<string, string> = { questionStem: "题干", questionMaterial: "材料", questionAnswer: "答案", questionAnalysis: "解析" };

/**
 * The pictures of a question in reading order, each with the part it stands in (题干, 选项A, 答案…; a sub-question's
 * number in front). `materialOnly` keeps a group's shared material, for a sub-question read without its group.
 */
export function agentQuestionPictures(question: AgentQuestion, numbers: ReadonlyMap<string, string>, materialOnly = false) {
  const found: Array<{ assetId: string; part: string }> = [];
  const walk = (node: any, part: string) => {
    if ((node.type === "image" || node.type === "imageInline") && node.attrs?.assetId) found.push({ assetId: String(node.attrs.assetId), part });
    else node.content?.forEach((child: any) => walk(child, part));
  };
  const list = (nodes: any[], prefix: string) => {
    for (const node of nodes) {
      if (node.type === "question" || node.type === "questionGroup") visitQuestion(node, `${prefix}${numbers.get(node.attrs.id) || "小题"} `);
      else if (node.type === "box") list(node.content ?? [], prefix);
    }
  };
  const visitQuestion = (node: any, prefix: string) => {
    for (const region of node.content ?? []) {
      if (region.type === "subQuestionList") list(region.content ?? [], prefix);
      else if (region.type === "optionGroup") for (const option of region.content ?? []) walk(option, `${prefix}选项${option.attrs?.label ?? ""}`);
      else walk(region, `${prefix}${PICTURE_PARTS[region.type] ?? "题干"}`);
    }
  };
  if (!materialOnly) visitQuestion(question, "");
  else for (const region of question.content) if (region.type === "questionStem" || region.type === "questionMaterial") walk(region, "材料");
  return found;
}

/** A graphic as the model writes it, {type, svg, printSvg?, widthPercent?, …}, as its node; its SVG is checked here. */
export function agentGraphicNode(item: Record<string, any>): ChalkLeeGraphicNode {
  if (item.attrs) return item as ChalkLeeGraphicNode;
  if (typeof item.svg !== "string") throw new Error("图形需要 svg：一张完整的 <svg viewBox=…>…</svg>。");
  const attrs: ChalkLeeGraphicNode["attrs"] = { id: "", svg: item.svg.trim(),
    ...(typeof item.printSvg === "string" && item.printSvg.trim() ? { printSvg: item.printSvg.trim() } : {}),
    ...(typeof item.widthPercent === "number" && item.widthPercent !== 100 ? { widthPercent: Math.round(item.widthPercent) } : {}),
    ...(["left", "center", "right"].includes(item.textAlign) ? { textAlign: item.textAlign } : {}),
    ...(typeof item.caption === "string" && item.caption.trim() ? { caption: item.caption.trim() } : {}),
    ...(typeof item.alt === "string" && item.alt.trim() ? { alt: item.alt.trim() } : {}),
    ...(item.beside === "left" || item.beside === "right" ? { layout: item.beside === "left" ? "wrap-left" as const : "wrap-right" as const } : {}) };
  const issues = chalkLeeGraphicIssues(attrs);
  if (issues.length) throw new Error(issues.join(""));
  return { type: "graphic", attrs };
}

const isImage = (node: any) => node?.type === "image" || node?.type === "imageInline";

/** Native content as a model reads it: a redrawn picture's drawing stays out, as it is long and not for the model to rewrite. */
export function agentReadableContent<T>(content: T): T {
  return JSON.parse(JSON.stringify(content, (_key, value) => isImage(value) && value.attrs?.redraw ? { ...value, attrs: { ...value.attrs, redraw: undefined } } : value)) as T;
}

/** Only supplied regions are replaced; all other content, IDs and resources survive. */
export function patchAgentQuestions(document: ChalkLeeDocument, edits: AgentQuestionEdit[], createId = () => `node_${crypto.randomUUID()}`, template?: ChalkLeeLayout): ChalkLeeDocument {
  if (!edits.length || edits.length > 30 || new TextEncoder().encode(JSON.stringify(edits)).byteLength > 500_000) throw new Error("每批修改 1–30 道题，内容不超过 500 KB。");
  const next = structuredClone(document), questions = agentQuestionInventory(next), seen = new Set<string>();
  const images = new Map<string, any>();
  const collectImages = (node: any) => { if (isImage(node)) images.set(node.attrs.id, node.attrs); node.content?.forEach(collectImages); };
  collectImages(document.content);
  const blocks = (content: AgentRegionContent): ChalkLeeQuestionContentBlock[] => content.flatMap(item => {
    if (typeof item !== "string") {
      if (!item || !["paragraph", "image", "graphic", "blockMath", "table", "answerLines"].includes(item.type)) throw new Error("题目内容仅支持文本、段落、图片、图形、公式、表格和作答横线。");
      // Answer lines in the concise format give only how many lines to leave.
      if (item.type === "answerLines" && !Array.isArray((item as any).content)) {
        const count = Math.max(1, Math.min(40, Math.round(Number((item as any).count)) || 3));
        return [{ type: "answerLines", attrs: { id: createId(), ...((item as any).style === "blank" ? { style: "blank" } : {}) }, content: Array.from({ length: count }, () => ({ type: "answerLine", attrs: { id: createId() } })) } as unknown as ChalkLeeQuestionContentBlock];
      }
      const assignIds = (node: any): any => {
        if (!node || typeof node !== "object" || Array.isArray(node)) throw new Error("内容节点格式无效。");
        const result = structuredClone(node.type === "graphic" ? agentGraphicNode(node) : node);
        if (!["text", "hardBreak", "mathInline"].includes(result.type)) result.attrs = { ...result.attrs, id: result.attrs?.id || createId() };
        if (isImage(result)) {
          // A model never sees redrawings, so a picture it writes back gets its own again.
          const own = images.get(result.attrs.id);
          delete result.attrs.redraw;
          if (own?.redraw && own.assetId === result.attrs.assetId) result.attrs.redraw = structuredClone(own.redraw);
        }
        if (result.content) result.content = result.content.map(assignIds);
        return result;
      };
      return [assignIds(item)];
    }
    return item.split(/\r?\n/).map(line => {
      const formula = line.match(/^\s*\$\$([\s\S]+)\$\$\s*$/);
      if (formula) return { type: "blockMath", attrs: { id: createId(), latex: formula[1].trim() } } as ChalkLeeQuestionContentBlock;
      // The same inline format as new content: formulas, bold, italic and underline. Escaped dollars remain
      // ordinary text; unmatched dollars are preserved.
      const content: any[] = conciseInline(line, { text: (value, marks) => value ? [{ type: "text", text: value, ...(marks.length ? { marks } : {}) }] : [] });
      // Underscores are blanks, as when ChalkLee AI writes new content or the teacher types them.
      return { type: "paragraph", attrs: { id: createId() }, ...(content.length ? { content: normalizeNumberedBlanks(content, createId, true) } : {}) } as ChalkLeeQuestionContentBlock;
    });
  });
  for (const { questionId, patch } of edits) {
    if (seen.has(questionId)) throw new Error("同一批不能重复修改同一道题。");
    seen.add(questionId);
    const matches = questions.filter(question => question.id === questionId);
    if (matches.length !== 1) throw new Error(`题目 ${questionId} 不存在或 ID 不唯一，请重新读取题目。`);
    if (!Object.keys(patch).length) throw new Error("请提供要修改的题目内容或属性。");
    const question = matches[0].node;
    // A note speaks for a whole question; a group's speaks for its subquestions.
    if (matches[0].parentId && patch.attrs?.note != null && questionNote(patch.attrs.note)) throw new Error("小题不能单独加备注，请写在所在题组上。");
    if (patch.attrs?.region != null) {
      if (matches[0].parentId) throw new Error("小题跟随题组的地区，请在题组上设置。");
      if (patch.attrs.region !== "" && !isQuestionRegion(patch.attrs.region)) throw new Error("地区无效，请填写省份或省份/城市，如浙江/杭州。");
    }
    if (matches[0].parentId && patch.attrs?.citation !== undefined) throw new Error("小题不能单独写出处，请写在所在题组上。");
    if (matches[0].parentId && patch.attrs && "category" in patch.attrs) throw new Error("小题跟着所在的大题，种类请设在题组上。");
    if (matches[0].parentId && typeof patch.attrs?.title === "string" && patch.attrs.title.trim()) throw new Error("小题没有自己的小标题，请写在所在题组上。");
    const attrs: NonNullable<AgentQuestionPatch["attrs"]> = { ...patch.attrs, ...questionContextChanges(question.attrs, patch.attrs ?? {}) };
    if (matches[0].parentId && (attrs.yearUnset !== undefined || attrs.gradeUnset !== undefined)) {
      throw new Error("小题跟随题组的年份和年级，请在题组上设置。");
    }
    if (typeof attrs.category === "string") {
      const named = questionCategoryByName(next, { categoryName: attrs.category })!;
      next.appearance = named.document.appearance;
      attrs.category = named.set.category;
    }
    // The ordinary question is written as none.
    if (attrs.category === 1) attrs.category = null;
    // As in the editor, a question given another kind looks as that kind does, and one numbered apart is numbered by
    // it: the number written by hand gives way to 例1 unless the edit gives one itself.
    if (attrs.category !== undefined && (attrs.category ?? null) !== (question.attrs.category ?? null)) {
      delete question.attrs.ownLook;
      if (attrs.category !== null && attrs.number === undefined && question.attrs.number?.mode === "fixed") attrs.number = { mode: "auto" };
    }
    if (attrs.number) {
      const { start, ...number } = attrs.number;
      if (matches[0].parentId && start != null) throw new Error("题组的小题不能重新编号，请写在所在题组上。");
      attrs.number = start === undefined ? chalkLeeNumberKeepingStart(number, question.attrs.number) : start === null ? number : { ...number, start };
    }
    if (attrs.roomCm !== undefined) {
      setSavedQuestionRoom(question as never, attrs.roomCm === null ? null : attrs.roomCm / 2.54 * 72);
      delete attrs.roomCm;
    }
    for (const [key, value] of Object.entries(attrs)) {
      const kept = key === "note" ? questionNote(value) : key === "citation" ? questionCitation(value) ?? ""
        : key === "title" ? (typeof value === "string" && value.replace(/\s+/g, " ").trim() ? chalkLeeTitleText(value.replace(/\s+/g, " ").trim(), CHALKLEE_QUESTION_TITLE_MAX_LENGTH) : null) : value;
      if (kept === null) delete (question.attrs as any)[key];
      else (question.attrs as any)[key] = structuredClone(kept);
    }
    if (patch.look !== undefined) {
      if (matches[0].parentId) throw new Error("小题跟着所在的大题，单独的样子请设在题组上。");
      setAgentQuestionLook(next, question as never, patch.look, template);
    }
    const regions: any[] = question.content;
    const region = (type: string, content: any[], required = false) => {
      const previous = regions.find(node => node.type === type);
      if (!content.length && !required) {
        if (previous) regions.splice(regions.indexOf(previous), 1);
        return;
      }
      const attrs = { ...(previous?.attrs ?? { id: createId() }) };
      // An answer or analysis an agent writes is its own unless it says it is the teacher's or the original's.
      if (type === "questionAnswer" || type === "questionAnalysis") {
        if (patch.given) delete attrs.origin;
        else attrs.origin = "ai";
      }
      const replacement = { type, attrs, content: content.length ? content : blocks([""]) };
      if (previous) regions[regions.indexOf(previous)] = replacement;
      else regions.push(replacement);
    };
    if (patch.stem !== undefined) region(question.type === "questionGroup" ? "questionMaterial" : "questionStem", blocks(patch.stem), true);
    if (patch.answer !== undefined) region("questionAnswer", blocks(patch.answer));
    if (patch.analysis !== undefined) region("questionAnalysis", blocks(patch.analysis));
    if (patch.options !== undefined) {
      const previous = regions.find(node => node.type === "optionGroup");
      region("optionGroup", patch.options.map(option => ({ type: "option", attrs: previous?.content.find((node: any) => node.attrs.label === option.label)?.attrs ?? { id: createId(), label: option.label }, content: blocks(option.content) })));
    }
    if (patch.optionLayout !== undefined) {
      if (!AGENT_OPTION_LAYOUTS.includes(patch.optionLayout)) throw new Error("选项排列只能是 auto、inline、one-column、two-column 或 four-column。");
      const group = regions.find(node => node.type === "optionGroup");
      if (!group?.content?.length) throw new Error(`题目 ${questionId} 没有选项，不能设置选项排列。`);
      group.attrs = { ...group.attrs, layout: patch.optionLayout };
    }
    const order = question.type === "questionGroup" ? ["questionMaterial", "optionGroup", "subQuestionList", "questionAnswer", "questionAnalysis"] : ["questionStem", "optionGroup", "answerLines", "questionAnswer", "questionAnalysis"];
    regions.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
    if (patch.subquestionColumns !== undefined || patch.subquestionsBesideStem !== undefined) {
      const columns = patch.subquestionColumns ?? groupSubquestionColumns(question) ?? 1;
      if (!isSubquestionColumns(columns)) throw new Error("小题每行只能排 1–4 个。");
      const arranged = arrangedSubquestions(question, columns, createId, patch.subquestionsBesideStem);
      if (arranged && patch.subquestionsBesideStem && groupSubquestionsBesideStem(arranged) === null) throw new Error(columns === 1 ? "题干与小题同行要先用 subquestionColumns 让小题并排。" : `题目 ${questionId} 的题干不是一句短话，不能与小题同行。`);
      if (!arranged) throw new Error(`题目 ${questionId} 没有可以排列的小题：题组要有两道以上小题且不共用选项，单独的题要在题干中写有 (1)(2)…。`);
      Object.assign(question, arranged);
    }
  }
  // Keep conversion anchors for nodes that still exist, including unchanged figures.
  const ids = new Set<string>();
  const visitIds = (node: any) => { if (node.attrs?.id) ids.add(node.attrs.id); node.content?.forEach(visitIds); };
  visitIds(next.content);
  if (next.provenance?.anchors) next.provenance.anchors = next.provenance.anchors.filter(anchor => ids.has(anchor.nodeId));
  return next;
}
