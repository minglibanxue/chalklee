import { CHALKLEE_BOX_LABEL_MAX_LENGTH, chalkLeeTitleText, chalkLeeCategoryName, chalkLeeDesignTableRules, chalkLeeParagraphLook, chalkLeeStyleKeyFor, chalkLeeGroupContinuesNumbers, isChalkLeeNumberedCategory, type ChalkLeeBlockNode, type ChalkLeeQuestionMaterialNode, type ChalkLeeColumns, type ChalkLeeDocument, type ChalkLeeTableStyle } from "@chalklee/format";
import { chalkLeeBoxGroup, chalkLeeBoxKindWord, chalkLeeBoxTitleWord, chalkLeeKindAttrsIn, chalkLeeKindName } from "../document/blockKinds";
import { chalkLeeTableOwnStyle, chalkLeeTableStylePatched } from "../document/tableLooks";
import { chalkLeeDocumentBoxStyle } from "../document/layouts";
import { chalkLeeColumnLayout } from "../document/columnLayout";
import { chalkLeeColumnsValue, chalkLeeIsColumnsRun, chalkLeeSetColumnsRuns } from "../document/columnRuns";
import { chalkLeeQuestionNumbers } from "../document/numbering";
import { conciseInline, hasConciseMarks } from "../conversion/inlineText";
import { questionPaperTypeCourse } from "../questionBank/search";
import { enterSection, nearestSections, questionShapeOf, questionTypeOf, readSectionLine } from "../questionBank/questionTypes";
import { knowledgeKindForTitle, knowledgeOnceFramed, withKnowledgeBlocks } from "../questionBank/knowledgeBlocks";
import { knowledgeItemsFrom, knowledgeOutline } from "../questionBank/knowledgeMarks";
import { chalkLeeMergeQuestions, chalkLeeSplitQuestionGroup, type ChalkLeeGroupingBlock } from "../document/questionGrouping";
import { chalkLeeMarksWith } from "../document/textMarks";
import { setAgentBlockLook, setAgentBoxLook, type AgentBlockLook } from "./looks";

/** Where new or moved content goes: next to an existing block or question, or at either end. */
export type AgentContentPosition = { after: string } | { before: string } | { at: "start" | "end" };

type Container = { nodes: any[]; parentId: string | null; kind: "body" | "group" | "box" };

/** What a box can hold: no headings or questions. */
const BOX_CONTENT = ["paragraph", "image", "graphic", "blockMath", "table", "answerLines", "question", "questionGroup"];

/** A blank as text: its box or circle, or a line. */
const blankText = (node: any) => node.attrs?.shape === "box" ? "□" : node.attrs?.shape === "circle" ? "○" : "____";

const plain = (node: any): string => node.type === "text" ? node.text ?? ""
  : ["mathInline", "blockMath"].includes(node.type) ? `$${node.attrs?.latex ?? ""}$`
  : node.type === "blank" ? blankText(node)
  : (node.content ?? []).map(plain).join(["paragraph", "heading", "answerLine"].includes(node.type) ? "" : " ");

function containers(document: ChalkLeeDocument): Container[] {
  const result: Container[] = [{ nodes: document.content.content, parentId: null, kind: "body" }];
  const visit = (nodes: any[]) => {
    for (const node of nodes) {
      if (node.type === "box") { result.push({ nodes: node.content, parentId: node.attrs.id, kind: "box" }); continue; }
      if (node.type !== "questionGroup") continue;
      const list = node.content.find((region: any) => region.type === "subQuestionList");
      if (list) { result.push({ nodes: list.content, parentId: node.attrs.id, kind: "group" }); visit(list.content); }
    }
  };
  visit(document.content.content);
  return result;
}

function locate(document: ChalkLeeDocument, id: string) {
  for (const container of containers(document)) {
    const index = container.nodes.findIndex(node => node.attrs?.id === id);
    if (index >= 0) return { container, index };
  }
  throw new Error(`找不到内容 ${id}，请重新读取文档结构。`);
}

const PICTURES = ["image", "imageInline", "graphic"];
const onlyPictures = (node: any) => (node.content ?? []).some((child: any) => PICTURES.includes(child.type))
  && (node.content ?? []).every((child: any) => PICTURES.includes(child.type) || child.type === "hardBreak" || child.type === "text" && !child.text?.trim());

/**
 * A picture by its own id, as figure_redraw gives it: where it is, and the line of the body it stands in when that line
 * holds pictures only, so that a row of pictures left on a line of its own goes, or moves, by any of their ids.
 */
function findPicture(document: ChalkLeeDocument, id: string) {
  let found: { parent: any; index: number; line?: string } | undefined;
  const lines = new Map<any, string>();
  for (const container of containers(document)) for (const node of container.nodes) if (node.type === "paragraph" && onlyPictures(node)) lines.set(node, node.attrs?.id);
  const visit = (node: any) => {
    (node.content ?? []).forEach((child: any, index: number) => {
      if (found) return;
      if (PICTURES.includes(child.type) && child.attrs?.id === id) found = { parent: node, index, line: lines.get(node) };
      else visit(child);
    });
  };
  visit(document.content);
  return found;
}

/** The id of the body's block a picture's id stands for, where its line holds only pictures; otherwise the id itself. */
function blockId(document: ChalkLeeDocument, id: string) {
  try { locate(document, id); return id; }
  catch (error) { return findPicture(document, id)?.line ?? id; }
}

const filled = (node: any): boolean => node.type === "text" ? Boolean(node.text?.trim())
  : ["image", "graphic", "mathInline", "blockMath", "table"].includes(node.type) || (node.content ?? []).some(filled);

/** Compact structure for the model: every top-level block and sub-question, with ids for later edits. */
export function agentDocumentOutline(document: ChalkLeeDocument, textLimit = 80) {
  const blocks: Array<Record<string, unknown>> = [];
  // Numbers as the paper prints them: a box's questions continue the document's, a group's subquestions count from 1
  // unless the group continues the paper's numbers.
  const { places, names, boxes } = chalkLeeQuestionNumbers(document.content.content, document.appearance);
  // The type teachers see, as the question bank names it; subquestions take their group's.
  const course = questionPaperTypeCourse(document, "");
  const sections: string[] = [];
  const visit = (nodes: any[], depth: number, inGroup = false) => {
    for (const node of nodes) {
      const isQuestion = node.type === "question" || node.type === "questionGroup";
      if (node.type === "heading") enterSection(sections, node.attrs.level, plain(node));
      else if (node.type === "paragraph" && !inGroup) readSectionLine(sections, plain(node));
      const text = plain(node).replace(/\s+/g, " ").trim();
      const entry: Record<string, unknown> = { id: node.attrs?.id, type: node.type };
      if (depth) entry.depth = depth;
      if (node.type === "heading") entry.level = node.attrs.level;
      if (node.type === "heading" && node.attrs.omitFromContents) entry.inContents = false;
      if ((node.type === "paragraph" || node.type === "heading") && node.attrs.role) entry.role = node.attrs.role;
      if (node.type === "pageBreak" && node.attrs.column) entry.column = node.attrs.column;
      if (!depth && node.attrs?.knowledge && typeof node.attrs.knowledge === "object") entry.knowledge = node.attrs.knowledge;
      if (node.type === "box") {
        if (typeof node.attrs.kind === "string") entry.kind = node.attrs.kind;
        if (typeof node.attrs.label === "string") entry.label = node.attrs.label;
        if (node.attrs.styleRef) entry.style = node.attrs.styleRef;
        // Numbered by its title, as 例2: its single question goes by the same name.
        const numbered = boxes.get(node.attrs.id);
        if (numbered) entry.number = numbered.name;
      }
      if (isQuestion) {
        entry.number = names.get(node.attrs.id) ?? (node.attrs.number?.mode === "fixed" ? node.attrs.number.label : node.attrs.number?.mode === "none" ? "" : String(places.get(node.attrs.id) ?? ""));
        if (chalkLeeGroupContinuesNumbers(node)) entry.subquestionsContinueNumbers = true;
        if (!inGroup) entry.questionType = questionTypeOf({ ...questionShapeOf(node), typeName: node.attrs.typeName, number: entry.number as string }, nearestSections(sections), course);
        else if (typeof node.attrs.typeName === "string" && node.attrs.typeName) entry.questionType = node.attrs.typeName;
        if (node.attrs.score !== undefined) entry.score = node.attrs.score;
        if (node.attrs.difficulty) entry.difficulty = node.attrs.difficulty;
        // 例题, 练习…, as the paper calls them; 普通题 is left out.
        if (!inGroup && isChalkLeeNumberedCategory(node.attrs.category)) entry.category = chalkLeeCategoryName(document.appearance.styles, node.attrs.category);
        if (node.attrs.tags?.length) entry.tags = node.attrs.tags;
        if (typeof node.attrs.note === "string" && node.attrs.note) entry.note = node.attrs.note.length > textLimit ? `${node.attrs.note.slice(0, textLimit)}…` : node.attrs.note;
        if (typeof node.attrs.citation === "string" && node.attrs.citation) entry.citation = node.attrs.citation;
        if (typeof node.attrs.title === "string" && node.attrs.title) entry.title = node.attrs.title;
        // The editor keeps empty answer and analysis rows; only written ones count.
        const regions = node.content.filter((region: any) => region.type === "optionGroup" ? region.content?.length : filled(region)).map((region: any) => region.type);
        entry.has = ["optionGroup", "questionAnswer", "questionAnalysis"].filter(type => regions.includes(type)).map(type => ({ optionGroup: "options", questionAnswer: "answer", questionAnalysis: "analysis" })[type]);
      }
      // Headings and notes are short and edited whole, so they keep more of their text.
      const limit = isQuestion ? textLimit : textLimit * 3;
      entry.text = text.length > limit ? `${text.slice(0, limit)}…` : text;
      // A line of pictures only, as a row of figures left out of their question, still has an id to delete or move it by.
      if (node.type === "paragraph" && !text) {
        if (!onlyPictures(node)) continue;
        entry.text = "[图片]";
      }
      blocks.push(entry);
      // Each line in a box keeps its own id for edits and moves.
      if (node.type === "box") visit(node.content, depth + 1);
      if (node.type === "questionGroup") {
        const list = node.content.find((region: any) => region.type === "subQuestionList");
        if (list) visit(list.content, depth + 1, true);
      }
    }
  };
  visit(document.content.content, 0);
  return { title: document.metadata.title, page: document.appearance.page, ...(document.metadata.knowledgeMarked ? { knowledgeMarked: true } : {}), blocks };
}

const DOCUMENT_TEXT_LIMIT = 30_000;

/**
 * The whole document as text in reading order, for reading it through like a page: headings marked with #, questions
 * with the numbers the paper shows, then their options, answers and analyses; formulas as $LaTeX$.
 */
export function agentDocumentText(document: ChalkLeeDocument, limit = DOCUMENT_TEXT_LIMIT): { text: string; truncated?: true } {
  const { places, names } = chalkLeeQuestionNumbers(document.content.content, document.appearance);
  const inline = (nodes: any[] = []): string => nodes.map(node => node.type === "text" ? node.text ?? ""
    : node.type === "mathInline" ? `$${node.attrs?.latex ?? ""}$`
    : node.type === "blank" ? blankText(node)
    : node.type === "hardBreak" ? "\n"
    : node.type === "imageInline" ? "[图片]" : "").join("");
  const flat = (nodes: any[] = []) => lines(nodes).join(" ");
  const picture = (kind: string, attrs: any) => `[${kind}${attrs?.caption || attrs?.alt ? `：${attrs.caption || attrs.alt}` : ""}]`;
  const question = (node: any): string[] => {
    const number = names.get(node.attrs.id) ?? (node.attrs.number?.mode === "fixed" ? node.attrs.number.label : node.attrs.number?.mode === "none" ? "" : String(places.get(node.attrs.id) ?? ""));
    return node.content.flatMap((region: any): string[] => {
      if (region.type === "questionStem" || region.type === "questionMaterial") {
        const [first = "", ...rest] = lines(region.content);
        return number ? [`${number}. ${first}`.trimEnd(), ...rest] : first ? [first, ...rest] : [];
      }
      if (region.type === "optionGroup") return region.content.map((option: any) => `${option.attrs.label}. ${flat(option.content)}`);
      if (region.type === "subQuestionList" || region.type === "answerLines") return lines(region.type === "answerLines" ? [region] : region.content);
      const text = flat(region.content);
      return text && region.type === "questionAnswer" ? [`答案：${text}`] : text && region.type === "questionAnalysis" ? [`解析：${text}`] : [];
    });
  };
  const lines = (nodes: any[] = []): string[] => {
    let ordered = 0;
    return nodes.flatMap((node): string[] => {
      const list = node.type === "paragraph" ? node.attrs?.listType : undefined;
      if (list !== "ordered") ordered = 0;
      switch (node.type) {
        case "heading": return [`${"#".repeat(node.attrs.level)} ${inline(node.content).trim()}`];
        case "paragraph": {
          const text = inline(node.content).trim();
          if (!text) return [];
          if (list === "ordered") { ordered = node.attrs.listStart ?? ordered + 1; return [`${ordered}. ${text}`]; }
          return [list === "bullet" ? `- ${text}` : text];
        }
        case "blockMath": return [`$$${node.attrs?.latex ?? ""}$$`];
        case "table": return (node.content ?? []).map((row: any) => `| ${(row.content ?? []).map((cell: any) => flat(cell.content)).join(" | ")} |`);
        case "image": return [picture("图片", node.attrs)];
        case "graphic": return [picture("图形", node.attrs)];
        case "answerLines": {
          const written = (node.content ?? []).map((line: any) => inline(line.content).trim()).filter(Boolean);
          return written.length ? written : [node.attrs?.style === "blank" ? "（留白）" : "（答题线）"];
        }
        case "divider": return ["---"];
        case "pageBreak": return [];
        case "box": return [...typeof node.attrs?.label === "string" && node.attrs.label.trim() ? [`【${node.attrs.label.trim()}】`] : [], ...lines(node.content)];
        case "questionMaterial": return lines(node.content);
        case "question": case "questionGroup": return question(node);
        default: return lines(node.content);
      }
    });
  };
  const text = lines(document.content.content).join("\n");
  return text.length > limit ? { text: `${text.slice(0, limit)}…`, truncated: true } : { text };
}

function insertionIndex(document: ChalkLeeDocument, position: AgentContentPosition) {
  if ("at" in position) {
    const nodes: any[] = document.content.content;
    if (position.at === "start") return { container: { nodes, parentId: null, kind: "body" as const }, index: 0 };
    // Keep the editor's trailing typing row last.
    let index = nodes.length;
    while (index > 0 && nodes[index - 1].type === "paragraph" && !nodes[index - 1].content?.length) index--;
    return { container: { nodes, parentId: null, kind: "body" as const }, index };
  }
  const { container, index } = locate(document, "after" in position ? position.after : position.before);
  return { container, index: "after" in position ? index + 1 : index };
}

type Insertable = ChalkLeeBlockNode | ChalkLeeQuestionMaterialNode;

function assertPlacement(nodes: readonly Insertable[], container: Container) {
  if (container.kind === "group" && nodes.some(node => node.type !== "question" && node.type !== "questionMaterial")) throw new Error("题组内只能放入小题（question）或补充题干（questionMaterial）。");
  if (container.kind !== "group" && nodes.some(node => node.type === "questionMaterial")) throw new Error("补充题干只能放在题组的小题列表里。");
  if (container.kind === "box" && nodes.some(node => !BOX_CONTENT.includes(node.type))) throw new Error("框里只能放段落、公式、表格、图片、图形和题目；标题和其他框请放在框外。");
}

export function insertAgentBlocks(document: ChalkLeeDocument, nodes: Insertable[], position: AgentContentPosition): ChalkLeeDocument {
  if (!nodes.length) throw new Error("请提供要插入的内容。");
  const next = structuredClone(document);
  const { container, index } = insertionIndex(next, position);
  assertPlacement(nodes, container);
  container.nodes.splice(index, 0, ...structuredClone(nodes));
  return next;
}

export function removeAgentNodes(document: ChalkLeeDocument, ids: readonly string[]): ChalkLeeDocument {
  if (!ids.length) throw new Error("请指定要删除的内容。");
  const next = structuredClone(document);
  for (const given of new Set(ids)) {
    const id = blockId(next, given);
    // A picture among the words of its line, or in a question, goes alone; what it was in stays, never left empty.
    const picture = id === given ? findPicture(next, id) : undefined;
    if (picture && !containers(next).some(container => container.nodes.some(node => node.attrs?.id === id))) {
      picture.parent.content.splice(picture.index, 1);
      if (!picture.parent.content.length && picture.parent.type !== "paragraph") picture.parent.content.push({ type: "paragraph" });
      continue;
    }
    const { container, index } = locate(next, id);
    container.nodes.splice(index, 1);
  }
  dropEmptyBoxes(next);
  return pruneAnchors(next);
}

/** A box emptied by deleting or moving its last line goes with it. */
function dropEmptyBoxes(document: ChalkLeeDocument) {
  document.content.content = document.content.content.filter(node => node.type !== "box" || node.content.length > 0);
}

export function moveAgentNodes(document: ChalkLeeDocument, ids: readonly string[], position: AgentContentPosition): ChalkLeeDocument {
  const unique = [...new Set(ids.map(id => blockId(document, id)))];
  if (!unique.length) throw new Error("请指定要移动的内容。");
  if ("after" in position && unique.includes(position.after) || "before" in position && unique.includes(position.before)) throw new Error("不能以正在移动的内容作为目标位置。");
  const next = structuredClone(document);
  // Keep the moved items in their current document order.
  const order = new Map<string, number>();
  let counter = 0;
  const visit = (node: any) => { if (node.attrs?.id) order.set(node.attrs.id, counter++); node.content?.forEach(visit); };
  next.content.content.forEach(visit);
  const moving = unique.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)).map(id => {
    const { container, index } = locate(next, id);
    return container.nodes.splice(index, 1)[0];
  });
  const { container, index } = insertionIndex(next, position);
  assertPlacement(moving, container);
  container.nodes.splice(index, 0, ...moving);
  dropEmptyBoxes(next);
  return next;
}

/**
 * Replace a heading, paragraph or table, or change words inside any block (a question too, or the whole document without an id).
 * Boxes: wrap blocks that follow one another into a box, change a box's title or style, or unwrap it and keep its content.
 * Pictures: align them all, or those named, as their toolbar does; place those named as dragging does; take the white
 * from behind them or put it back.
 * Questions: merge material and the questions after it into one question, or split such a question again.
 */
export type AgentBlockEdit = { id: string; block: ChalkLeeBlockNode } | { id?: string; find: string; replace: string }
  | { wrap: string[]; kind?: string; label?: string; style?: string }
  | { pictures: "all" | string[]; align?: ChalkLeePictureAlign; place?: ChalkLeePicturePlace; background?: "clear" | "white";
      /** With `background`: the pictures made for it, by the asset each takes the place of. */ remade?: ReadonlyMap<string, string> }
  | { merge: string[] }
  | { id: string; split: true }
  | { id: string; kind?: string; label?: string | null; style?: string | null; unwrap?: boolean; role?: string | null; tableStyle?: ChalkLeeTableStyle | null; borderless?: boolean; align?: ChalkLeePictureAlign; look?: AgentBlockLook | null; beside?: "left" | "right" | null; widthPt?: number | null }
  | { id: string; inContents: boolean }
  | { knowledge: Array<{ start: string; end?: string; title?: string; points?: string[] }> }
  | { columns: { count: number; gapPt?: number; rule?: ChalkLeeColumns["rule"] | null } | null; id?: string; from?: string; to?: string };

const REPLACEABLE = ["heading", "paragraph", "table", "blockMath", "graphic"];
const hasImage = (node: any): boolean => node.type === "image" || (node.content ?? []).some(hasImage);

export function updateAgentBlocks(document: ChalkLeeDocument, edits: readonly AgentBlockEdit[]): { document: ChalkLeeDocument; replaced: number } {
  if (!edits.length || edits.length > 100) throw new Error("每次修改 1–100 处内容。");
  const next = structuredClone(document);
  let replaced = 0;
  for (const edit of edits) {
    if ("knowledge" in edit) {
      // Each piece becomes blocks of knowledge on the paper; what it already has stays as it is.
      const items = knowledgeItemsFrom(knowledgeOutline(next), edit, null, true);
      if (!items.length) throw new Error("knowledge 需要至少一段讲解；取消一块知识用 {id, unwrap:true}。");
      const marked = withKnowledgeBlocks(next, items, { rest: "keep" });
      next.content = marked.content;
      next.appearance = marked.appearance;
      replaced++;
      continue;
    }
    if ("wrap" in edit) {
      wrapAgentBox(next, edit);
      replaced++;
      continue;
    }
    if ("columns" in edit) {
      replaced += setAgentColumns(next, edit);
      continue;
    }
    if ("pictures" in edit) {
      if (edit.background) replaced += changeAgentPictureBackgrounds(next, edit.pictures, edit.background, edit.remade);
      if (edit.place) replaced += placeAgentPictures(next, edit.pictures, edit.place, edit.align);
      else if (edit.align) replaced += alignAgentPictures(next, edit.pictures, edit.align);
      else if (!edit.background) throw new Error("图片要写 align（对齐）、place（放到哪里）或 background（白底）。");
      continue;
    }
    if ("merge" in edit) {
      mergeAgentQuestions(next, edit.merge);
      replaced++;
      continue;
    }
    if ("inContents" in edit) {
      const heading = next.content.content.find(node => "id" in node.attrs && node.attrs.id === edit.id);
      if (heading?.type !== "heading") throw new Error(`${edit.id} 不是正文的标题，不能设置 inContents；目录只列标题。`);
      if (edit.inContents) delete heading.attrs.omitFromContents;
      else heading.attrs.omitFromContents = true;
      replaced++;
      continue;
    }
    if ("split" in edit) {
      splitAgentQuestion(next, edit.id);
      replaced++;
      continue;
    }
    if (!("block" in edit) && !("find" in edit)) {
      editAgentBox(next, edit);
      replaced++;
      continue;
    }
    if ("block" in edit) {
      const { container, index } = locate(next, edit.id);
      const current = container.nodes[index];
      if (!REPLACEABLE.includes(current.type)) throw new Error(`${edit.id} 是${current.type === "question" || current.type === "questionGroup" ? "题目，请用 question_update 修改" : "不能整块替换的内容"}；也可以用 find/replace 修改其中的文字。`);
      if (!["heading", "paragraph", "table", "box"].includes(edit.block.type)) throw new Error("block 只能是标题、段落、表格或框（box）。");
      if (container.kind === "box" && !BOX_CONTENT.includes(edit.block.type)) throw new Error("框里只能放段落、公式、表格、图片、图形和题目。");
      if (hasImage(current) && !hasImage(edit.block)) throw new Error(`${edit.id} 中有图片，整块替换会丢失图片；请用 find/replace 只改文字。`);
      const block = structuredClone(edit.block) as any;
      // Keep the id and any alignment or spacing the block already had; a new box keeps its own id.
      if (block.type !== "box") block.attrs = { ...(block.type === current.type ? current.attrs : {}), ...block.attrs, id: current.attrs.id };
      container.nodes[index] = block;
      replaced++;
      continue;
    }
    if (!edit.find) throw new Error("find 不能为空。");
    const scope = edit.id ? [locate(next, edit.id)].map(({ container, index }) => container.nodes[index]) : next.content.content;
    let count = 0;
    // A replacement may bold, italicise or underline the words ("not" → "<b>not</b>"); the text keeps its own marks.
    const formatted = hasConciseMarks(edit.replace);
    const visit = (node: any) => {
      if (formatted && Array.isArray(node.content)) {
        node.content = node.content.flatMap((child: any) => {
          if (child.type !== "text" || typeof child.text !== "string" || !child.text.includes(edit.find)) return [child];
          const own: any[] = child.marks ?? [], parts: string[] = child.text.split(edit.find);
          count += parts.length - 1;
          const inserted = conciseInline(edit.replace, { text: (value, marks) => {
            const all = marks.reduce<any[]>(chalkLeeMarksWith, own);
            return value ? [{ type: "text", text: value, ...(all.length ? { marks: all } : {}) }] : [];
          } });
          return parts.flatMap((part, index) => [...part ? [{ ...child, text: part }] : [], ...index < parts.length - 1 ? structuredClone(inserted) : []]);
        });
      } else if (!formatted && node.type === "text" && typeof node.text === "string" && node.text.includes(edit.find)) {
        count += node.text.split(edit.find).length - 1;
        node.text = node.text.split(edit.find).join(edit.replace);
      }
      node.content?.forEach(visit);
    };
    scope.forEach(visit);
    scope.forEach(pruneEmptyText);
    if (!count) {
      const text = scope.map(plain).join("\n");
      throw new Error(text.includes(edit.find) ? `“${edit.find}”跨越了不同格式或公式，请缩短要替换的文字，或整块替换。` : `找不到“${edit.find}”${edit.id ? `（在 ${edit.id} 中）` : ""}，请重新读取文档结构。`);
    }
    replaced += count;
  }
  return { document: next, replaced };
}

/** Text nodes may not be empty once a replacement removed their words. */
function pruneEmptyText(node: any) {
  if (!Array.isArray(node.content)) return;
  const kept = node.content.filter((child: any) => child.type !== "text" || child.text);
  if (kept.length !== node.content.length) {
    node.content = kept;
    if (!kept.length && ["paragraph", "heading"].includes(node.type)) delete node.content;
  }
  node.content?.forEach(pruneEmptyText);
}

function pruneAnchors(document: ChalkLeeDocument): ChalkLeeDocument {
  if (!document.provenance?.anchors) return document;
  const ids = new Set<string>();
  const visit = (node: any) => { if (node.attrs?.id) ids.add(node.attrs.id); node.content?.forEach(visit); };
  visit(document.content);
  document.provenance.anchors = document.provenance.anchors.filter(anchor => ids.has(anchor.nodeId));
  return document;
}

/** What a framed block is by its kind: the one named, else the one its title says, in the look the paper has for it. */
export type ChalkLeePictureAlign = "left" | "center" | "right";
const ALIGNED_REGIONS = ["questionStem", "questionMaterial", "questionAnswer", "questionAnalysis"];

/** The pictures a change of background is for: those named, or every one, in options and tables too. A redrawn one has none. */
export function agentBackgroundPictures(document: ChalkLeeDocument, pictures: "all" | readonly string[]): Array<{ attrs: Record<string, any> }> {
  const named = pictures === "all" ? null : new Set(pictures), found = new Set<string>(), nodes: Array<{ attrs: Record<string, any> }> = [];
  const visit = (node: any) => {
    if ((node.type === "image" || node.type === "imageInline") && (!named || named.has(node.attrs.id))) { found.add(node.attrs.id); if (node.attrs.assetId && !node.attrs.redraw) nodes.push(node); }
    node.content?.forEach(visit);
  };
  visit(document.content);
  const missing = named && [...named].find(id => !found.has(id));
  if (missing) throw new Error(`找不到图片 ${missing}，请重新读取文档；要改全部图片时 pictures 写 "all"。`);
  return nodes;
}

function changeAgentPictureBackgrounds(document: ChalkLeeDocument, pictures: "all" | readonly string[], to: "clear" | "white", remade?: ReadonlyMap<string, string>) {
  let changed = 0;
  for (const node of agentBackgroundPictures(document, pictures)) {
    const assetId = remade?.get(node.attrs.assetId);
    if (assetId) { node.attrs = { ...node.attrs, assetId }; changed++; }
  }
  if (!changed) throw new Error(to === "clear" ? "这些图片没有白底可去：照片铺满整张、已经透明或已重画的图不用处理。" : "这些图片都有底色，不用再加白底。");
  return changed;
}

/**
 * Aligns pictures as the buttons on their toolbar do, on the picture or the line it stands in. "all" is the pictures on
 * lines of their own; those wrapped by text, shown side by side or dragged to a place keep it, and so do those in options
 * and table cells. Returns how many stood elsewhere.
 */
function alignAgentPictures(document: ChalkLeeDocument, pictures: "all" | readonly string[], align: ChalkLeePictureAlign, required = true, only?: ReadonlySet<string>) {
  const named = pictures === "all" ? null : new Set(pictures), found = new Set<string>();
  const width = chalkLeeColumnLayout(document.appearance.page).widthPt - 24;
  let eligible = 0, changed = 0;
  const set = (node: any, attrs: Record<string, unknown>) => {
    eligible++;
    if (!node.attrs.insetPt && Object.entries(attrs).every(([name, value]) => node.attrs[name] === value)) return;
    node.attrs = { ...node.attrs, ...attrs };
    // Back to the edge from where it was dragged to, as the buttons do.
    delete node.attrs.insetPt;
    changed++;
  };
  const ownLine = (node: any) => node.type === "paragraph" && onlyPictures(node) && !node.content.some((child: any) => child.type === "graphic");
  // Pictures one after another, left to the paper, are shown side by side where they fit.
  const beside = (nodes: any[], index: number) => {
    const loose = (node: any) => node?.type === "image" && node.attrs.layout == null && !node.attrs.imagePairId && (node.attrs.textAlign ?? "center") === "center"
      && node.attrs.spaceBeforePt == null && node.attrs.spaceAfterPt == null && node.attrs.widthPt > 0;
    return loose(nodes[index]) && [nodes[index - 1], nodes[index + 1]].some(other => loose(other) && other.attrs.widthPt + nodes[index].attrs.widthPt + 12 <= width);
  };
  const visit = (parent: any) => (parent.content ?? []).forEach((node: any, index: number) => {
    if (node.type === "image") {
      const { id, layout, imagePairId, insetPt } = node.attrs, wrapped = layout === "wrap-left" || layout === "wrap-right";
      if (named?.has(id)) {
        found.add(id);
        if (imagePairId) throw new Error(`图片 ${id} 与相邻几道题的图并排成一行，没有单独的对齐；要单独摆放时用 place。`);
        if (wrapped && align === "center") throw new Error(`图片 ${id} 是文字绕排，只能在左侧或右侧。`);
        set(node, wrapped ? { layout: `wrap-${align}`, ...node.attrs.pictureAnchor && {
          pictureAnchor: { ...node.attrs.pictureAnchor, side: align, insetPt: 0 }
        } } : { textAlign: align });
      } else if (!named && (!only || only.has(id)) && !imagePairId && !wrapped && !insetPt && !(ALIGNED_REGIONS.includes(parent.type) && beside(parent.content, index))) set(node, { textAlign: align });
      return;
    }
    if (named) {
      const inside = (node.content ?? []).filter((child: any) => child.type === "imageInline" && named.has(child.attrs.id)).map((child: any) => child.attrs.id);
      if (inside.length || named.has(node.attrs?.id) && ownLine(node)) {
        for (const id of [...inside, node.attrs?.id]) found.add(id);
        if (!ownLine(node)) throw new Error(`图片 ${inside[0]} 夹在文字里，没有单独的对齐。`);
        set(node, { textAlign: align });
        return;
      }
    } else if (node.type === "option" || node.type === "tableCell") return;
    else if (ownLine(node)) { if (!only || node.content.some((child: any) => only.has(child.attrs?.id))) set(node, { textAlign: align }); return; }
    visit(node);
  });
  visit(document.content);
  const missing = named && [...named].find(id => !found.has(id));
  if (missing) throw new Error(`找不到图片 ${missing}，请重新读取文档；要对齐全部图片时 pictures 写 "all"。`);
  if (!eligible && required) throw new Error("文档里没有单独成行的图片：文字绕排、并排、拖动过位置的和选项、表格里的图不在“全部”之内，要改时写图片 id。");
  return changed;
}

/**
 * The paper's 图片 and 表格 settings: every picture or table aligned along with the others stands as `align`; with
 * `only`, just those of these ids.
 */
export function alignAgentBlocks(document: ChalkLeeDocument, kind: "pictures" | "tables", align: ChalkLeePictureAlign, only?: ReadonlySet<string>) {
  if (kind === "pictures") return alignAgentPictures(document, "all", align, false, only);
  let changed = 0;
  const visit = (node: any) => (node.content ?? []).forEach((child: any) => {
    if (child.type !== "table") { visit(child); return; }
    if (child.attrs?.borderless === true || (only && !only.has(child.attrs?.id)) || (child.attrs.align ?? "left") === align) return;
    if (align === "left") delete child.attrs.align;
    else child.attrs.align = align;
    changed++;
  });
  visit(document.content);
  return changed;
}

/**
 * Pictures and tables an edit brings in stand as the paper's 图片 and 表格 settings say, as they do when put in by
 * hand; those already on the paper keep their place.
 */
export function alignNewAgentBlocks(before: ChalkLeeDocument, after: ChalkLeeDocument) {
  const { pictureAlign, tableAlign } = after.appearance;
  if (!pictureAlign && !tableAlign) return;
  const ids = (document: ChalkLeeDocument, types: string[]) => {
    const found = new Set<string>();
    const visit = (node: any) => { if (types.includes(node.type) && node.attrs?.id) found.add(String(node.attrs.id)); node.content?.forEach(visit); };
    visit(document.content);
    return found;
  };
  const fresh = (types: string[]) => { const old = ids(before, types); return new Set([...ids(after, types)].filter(id => !old.has(id))); };
  const pictures = pictureAlign ? fresh(["image", "imageInline"]) : null, tables = tableAlign ? fresh(["table"]) : null;
  if (pictureAlign && pictures?.size) alignAgentBlocks(after, "pictures", pictureAlign, pictures);
  if (tableAlign && tables?.size) alignAgentBlocks(after, "tables", tableAlign, tables);
}

/**
 * Where a picture goes, as the teacher would drag it: on a line of its own; wrapped by the words of its region; beside
 * its question's options and what follows them; beside the question before its own, from that one's top; in one row
 * with the pictures of the questions next to it. It stays in its own question all along.
 */
export type ChalkLeePicturePlace = "line" | "text" | "options" | "previous" | "row"
  | { blockId?: string; offsetPt?: number; insetPt?: number };
const PLACED_ATTRS = { insetPt: undefined, offsetYPt: undefined, freeFloat: undefined, pictureAnchor: undefined, studentAnchor: undefined, besideQuestionId: undefined, imagePairId: undefined };

function placeAgentPictures(document: ChalkLeeDocument, pictures: "all" | readonly string[], place: ChalkLeePicturePlace, align?: ChalkLeePictureAlign) {
  if (pictures === "all") throw new Error("place 要写图片 id 的数组，“全部”只能对齐。");
  const top = document.content.content as any[];
  // Where each named picture is: the block holding it, as a picture standing on its own (a figure line becomes one).
  const located = pictures.map(id => {
    let found: { parent: any; node: any; path: any[] } | null = null;
    const visit = (parent: any, path: any[]) => (parent.content ?? []).forEach((node: any) => {
      if (found) return;
      if (node.type === "image" && node.attrs?.id === id) found = { parent, node, path };
      else if (node.type === "paragraph" && (node.content ?? []).some((child: any) => child.type === "imageInline" && child.attrs?.id === id)) {
        if (!onlyPictures(node) || node.content.length !== 1) throw new Error(`图片 ${id} 夹在文字里，先用图片上的“排版”改成单独一行。`);
        node.type = "image"; node.attrs = { ...node.content[0].attrs }; delete node.content;
        found = { parent, node, path };
      } else visit(node, [...path, node]);
    });
    visit(document.content, []);
    if (!found) throw new Error(`找不到图片 ${id}，请重新读取文档。`);
    return { id, ...(found as { parent: any; node: any; path: any[] }) };
  });
  const set = (node: any, attrs: Record<string, unknown>) => {
    node.attrs = { ...node.attrs, ...PLACED_ATTRS, ...attrs };
    for (const [name, value] of Object.entries(node.attrs)) if (value === undefined || value === null) delete node.attrs[name];
  };
  // The question a picture of a stem or a group's material belongs to, and where that is among the top-level blocks.
  const question = (item: typeof located[number]) => {
    const owner = item.path[0], region = item.path[1];
    const ok = item.path.length === 2 && (owner.type === "question" && region.type === "questionStem" || owner.type === "questionGroup" && region.type === "questionMaterial") && owner.content[0] === region;
    return ok ? { owner, region, index: top.indexOf(owner) } : null;
  };
  const side = align === "left" ? "left" : "right";
  if (place === "row") {
    if (located.length < 2 || located.length > 4) throw new Error("并排成一行写 2～4 张图，每道题一张。");
    const owners = located.map(item => { const found = question(item); if (!found || found.owner.type !== "question") throw new Error(`图片 ${item.id} 不在一道题的题干里，不能和别的题并排。`); return found; })
      .sort((a, b) => a.index - b.index);
    if (owners.some((owner, i) => i && owner.index !== owners[i - 1].index + 1)) throw new Error("并排的图要来自前后相连的几道题，每道题一张。");
    const id = `pair_${crypto.randomUUID()}`;
    // One row per question: the questions' other pictures leave theirs.
    for (const { region } of owners) for (const node of region.content) if (node.type === "image" && node.attrs?.imagePairId) delete node.attrs.imagePairId;
    for (const item of located) set(item.node, { layout: "block", imagePairId: id });
    return located.length;
  }
  for (const item of located) {
    const node = item.node;
    if (place === "line") { set(node, { layout: "block", textAlign: align ?? "center" }); continue; }
    if (typeof place === "object") {
      const { blockId, insetPt = 0, offsetPt = 0 } = place;
      if (item.path.length && !question(item)) throw new Error(`图片 ${item.id} 只能在所在区域里调整。`);
      const contains = (part: any): boolean => {
        if (part.type === "table" || part.type === "option") return false;
        if (part.attrs?.id === blockId) return ["question", "questionGroup", "paragraph", "optionGroup", "questionAnswer", "questionAnalysis", "answerLines"].includes(part.type);
        return part.content?.some(contains) ?? false;
      };
      if (blockId && !top.some(root => ["question", "questionGroup", "paragraph"].includes(root.type) && contains(root))) {
        throw new Error("请用卷面上的段落、题目、选项组、小题、答案或解析的 id。");
      }
      if (!Number.isFinite(insetPt) || insetPt < 0 || !Number.isFinite(offsetPt)) throw new Error("请用磅填写图片位置，离版心边缘的距离不能为负。");
      set(node, { layout: `wrap-${side}`, textAlign: align ?? side, freeFloat: true, insetPt: insetPt || undefined,
        pictureAnchor: { ...blockId && { blockId }, insetPt, offsetPt, side: align ?? side } });
      continue;
    }
    if (align === "center") throw new Error(`图片 ${item.id} 放在文字旁边时只能在左侧或右侧。`);
    if (place === "text") {
      set(node, { layout: `wrap-${side}`, textAlign: side });
      // Before the words it wraps, as the toolbar puts it.
      const index = item.parent.content.indexOf(node), before = item.parent.content[index - 1];
      if (before?.type === "paragraph") item.parent.content.splice(index - 1, 2, node, before);
      continue;
    }
    const found = question(item);
    if (!found) throw new Error(`图片 ${item.id} 不在一道题的题干或材料里，只能留在原处的段落间。`);
    const previous = top[found.index - 1];
    if (place === "previous" && !(previous?.type === "question" || previous?.type === "questionGroup")) throw new Error(`图片 ${item.id} 所在的题上面不是一道题，不能放到上一题旁边。`);
    // From the end of its stem, beside the options and the questions after it; beside the one before, from its top.
    const options = place === "options" && found.owner.content.find((part: any) => part.type === "optionGroup");
    set(node, { layout: `wrap-${side}`, textAlign: side, freeFloat: true,
      pictureAnchor: options ? { blockId: options.attrs.id, offsetPt: 0, insetPt: 0, side } : undefined,
      besideQuestionId: place === "previous" ? previous.attrs.id : undefined });
    found.region.content.splice(found.region.content.indexOf(node), 1);
    found.region.content.push(node);
  }
  return located.length;
}

function boxKindAttrs(document: ChalkLeeDocument, named: string | undefined, label: string | undefined) {
  const kind = named === undefined ? null : chalkLeeKindName(named);
  if (named !== undefined && !kind) throw new Error("kind 用 1–20 个字的名称，如 知识要点、方法、注意、学习目标。");
  const title = chalkLeeBoxTitleWord(label ?? "");
  return chalkLeeKindAttrsIn(document, kind ?? (title && chalkLeeBoxGroup(title) === "body" ? title : knowledgeKindForTitle(title)), label);
}

function wrapAgentBox(document: ChalkLeeDocument, edit: { wrap: string[]; kind?: string; label?: string; style?: string }) {
  const ids = [...new Set(edit.wrap)];
  if (!ids.length) throw new Error("wrap 需要至少一个内容 id。");
  const nodes = document.content.content as any[];
  const indexes = ids.map(id => {
    const index = nodes.findIndex(node => node.attrs?.id === id);
    if (index < 0) throw new Error(`${id} 不在正文最外层（可能已在框或题组里），不能放进框；请重新读取文档结构。`);
    if (!BOX_CONTENT.includes(nodes[index].type)) throw new Error(`${id} 是${nodes[index].type === "heading" ? "标题" : "框"}，框里只能放段落、公式、表格、图片、图形和题目。`);
    return index;
  }).sort((a, b) => a - b);
  const first = indexes[0], last = indexes[indexes.length - 1];
  // Empty lines between the chosen blocks go in too; anything else would be swallowed silently.
  for (let index = first; index <= last; index++) {
    const node = nodes[index];
    if (indexes.includes(index) || node.type === "paragraph" && !(node.content ?? []).length) continue;
    throw new Error(`要放进框的内容需要前后相连，${node.attrs?.id ?? "中间的内容"} 没有列在 wrap 中。`);
  }
  const box: any = { type: "box", attrs: { id: `node_${crypto.randomUUID()}` }, content: nodes.slice(first, last + 1) };
  const label = typeof edit.label === "string" ? chalkLeeTitleText(edit.label, CHALKLEE_BOX_LABEL_MAX_LENGTH) : undefined;
  if (box.content.some((node: any) => node.type === "question" || node.type === "questionGroup")) { if (label !== undefined) box.attrs.label = label; }
  else {
    Object.assign(box.attrs, boxKindAttrs(document, edit.kind, label));
    // Older knowledge marked from its heading on is the box now, named and tagged as it was.
    const { frames, starts } = knowledgeOnceFramed(nodes, [{ id: box.attrs.id, from: first, to: last }], box.attrs.kind ?? "");
    const marked = (node: any, mark: unknown) => { const { knowledge: _old, ...attrs } = node.attrs; node.attrs = mark ? { ...attrs, knowledge: mark } : attrs; };
    for (const node of nodes) if (starts.has(node.attrs?.id)) marked(node, starts.get(node.attrs.id));
    if (frames.has(box.attrs.id)) box.attrs.knowledge = frames.get(box.attrs.id);
  }
  nodes.splice(first, last - first + 1, box);
  if (edit.style) setAgentBoxLook(document, box, edit.style);
}

const agentId = () => `node_${crypto.randomUUID()}`;

/**
 * 分栏: a box set in columns, or taken out of them, a run of only columns going back to the body; or the top-level
 * blocks from `from` to `to` set in columns, each run between headings and boxes a block of 分栏.
 */
function setAgentColumns(document: ChalkLeeDocument, edit: { columns: { count: number; gapPt?: number; rule?: ChalkLeeColumns["rule"] | null } | null; id?: string; from?: string; to?: string }) {
  const columns = chalkLeeColumnsValue(edit.columns);
  if ((document.appearance.page.columnCount ?? 1) > 1) throw new Error("整份文档已经分栏，其中的内容不再单独分栏；先用 document_style_update 的 page.columnCount:1 改回一栏。");
  const nodes = document.content.content as any[];
  if (edit.id !== undefined) {
    if (edit.from !== undefined || edit.to !== undefined) throw new Error("columns 配 id（一个框）或 from、to（一段正文）其中之一。");
    const index = nodes.findIndex(node => node.attrs?.id === edit.id);
    const box = nodes[index];
    if (box?.type !== "box") throw new Error(`${edit.id} 不是正文最外层的框；正文中的一段用 from、to。`);
    if (columns) box.attrs.columns = columns;
    else if (chalkLeeIsColumnsRun(document, box)) nodes.splice(index, 1, ...box.content);
    else delete box.attrs.columns;
    return 1;
  }
  if (edit.from === undefined) throw new Error("columns 需要 id（一个框）或 from、to（一段正文的第一块和最后一块）。");
  if (!columns) throw new Error("去掉一块的分栏用 {id, columns:null}。");
  const index = (id: string) => {
    const found = nodes.findIndex(node => node.attrs?.id === id);
    if (found < 0) throw new Error(`${id} 不在正文最外层（可能在框或题组里）；请重新读取文档结构。`);
    return found;
  };
  const first = index(edit.from), last = edit.to === undefined ? first : index(edit.to);
  if (last < first) throw new Error("from 要在 to 前面。");
  const runs = chalkLeeSetColumnsRuns(document, first, last, columns, agentId);
  if (!runs) throw new Error("from 到 to 之间没有能分栏的段落、题目、图片或表格；标题和框不分栏。");
  return runs;
}

/** How the paper names a question, as 第 7 题, from the numbers it prints. */
function agentQuestionLabels(document: ChalkLeeDocument) {
  const { places, names } = chalkLeeQuestionNumbers(document.content.content, document.appearance);
  return (block: ChalkLeeGroupingBlock) => {
    const id = String(block.attrs?.id ?? ""), number = block.attrs?.number as { mode?: string; label?: string } | undefined;
    const label = names.get(id) ?? (number?.mode === "fixed" ? number.label?.trim() : number?.mode === "none" ? "" : places.has(id) ? String(places.get(id)) : "");
    return label ? (names.has(id) ? label : `第 ${label.replace(/^[（(]\s*(.+?)\s*[)）]$/, "$1").replace(/(.)[.．、]$/, "$1")} 题`) : null;
  };
}

/** 合成一道题: the listed material and questions, one after another in the body or a box, become one question. */
function mergeAgentQuestions(document: ChalkLeeDocument, listed: readonly string[]) {
  const ids = [...new Set(listed)];
  if (ids.length < 2) throw new Error("merge 需要至少两个 id：材料和题目，或几道题。");
  const places = ids.map(id => locate(document, id));
  const container = places[0].container;
  if (container.kind === "group" || places.some(place => place.container.nodes !== container.nodes)) {
    throw new Error("要合成的材料和题目须在正文（或同一个框）的同一层，不能是题组里的小题；请重新读取文档结构。");
  }
  const indexes = places.map(place => place.index).sort((a, b) => a - b);
  const first = indexes[0], last = indexes[indexes.length - 1];
  for (let index = first; index <= last; index++) {
    const node = container.nodes[index];
    if (indexes.includes(index) || node.type === "paragraph" && !(node.content ?? []).length) continue;
    throw new Error(`要合成的内容需要前后相连，${node.attrs?.id ?? "中间的内容"} 没有列在 merge 中。`);
  }
  const result = chalkLeeMergeQuestions(container.nodes.slice(first, last + 1), { createId: agentId, label: agentQuestionLabels(document) });
  if ("reason" in result) throw new Error(`不能合成：${result.reason}。`);
  container.nodes.splice(first, last - first + 1, result.group);
}

/** 拆开: a question made of material and questions numbered on from the paper goes back to them. */
function splitAgentQuestion(document: ChalkLeeDocument, id: string) {
  const { container, index } = locate(document, id);
  const result = chalkLeeSplitQuestionGroup(container.nodes[index], { createId: agentId });
  if ("reason" in result) throw new Error(`不能拆开：${result.reason}。`);
  container.nodes.splice(index, 1, ...result.blocks);
}

function editAgentBox(document: ChalkLeeDocument, edit: { id: string; kind?: string; label?: string | null; style?: string | null; unwrap?: boolean; role?: string | null; tableStyle?: ChalkLeeTableStyle | null; borderless?: boolean; align?: ChalkLeePictureAlign; look?: AgentBlockLook | null; beside?: "left" | "right" | null; widthPt?: number | null }) {
  if (edit.borderless !== undefined) {
    // A table without lines, setting a few items out in columns, or drawn again.
    let table: any;
    const visit = (node: any) => { for (const child of node.content ?? []) { if (table) return; if (child.type === "table" && child.attrs?.id === edit.id) table = child; else if (child.content) visit(child); } };
    visit(document.content);
    if (!table) throw new Error(`${edit.id} 不是表格，不能设置 borderless；请重新读取文档结构。`);
    if (edit.borderless) table.attrs.borderless = true;
    else delete table.attrs.borderless;
    if (edit.align === undefined && edit.tableStyle === undefined && edit.role === undefined && edit.label === undefined && edit.style === undefined && !edit.unwrap && edit.look === undefined && edit.kind === undefined) return;
  }
  if (edit.align !== undefined) {
    // Where one table narrower than the line stands.
    let table: any;
    const visit = (node: any) => { for (const child of node.content ?? []) { if (table) return; if (child.type === "table" && child.attrs?.id === edit.id) table = child; else if (child.content) visit(child); } };
    visit(document.content);
    if (!table) throw new Error(`${edit.id} 不是表格，不能设置 align；图片用 {pictures:[id], align}。`);
    if (edit.align === "left") delete table.attrs.align;
    else table.attrs.align = edit.align;
    if (edit.tableStyle === undefined && edit.role === undefined && edit.label === undefined && edit.style === undefined && !edit.unwrap && edit.look === undefined && edit.kind === undefined) return;
  }
  if (edit.tableStyle !== undefined) {
    // One table drawn its own way, wherever it is: in the body, a box, a question. What is not written stays as it is
    // drawn now; the document's look itself leaves the table following the document.
    let table: any;
    const visit = (node: any) => { for (const child of node.content ?? []) { if (table) return; if (child.type === "table" && child.attrs?.id === edit.id) table = child; else if (child.content) visit(child); } };
    visit(document.content);
    if (!table) throw new Error(`${edit.id} 不是表格，不能设置 tableStyle；请重新读取文档结构。`);
    const own = edit.tableStyle && chalkLeeTableOwnStyle(chalkLeeTableStylePatched(table.attrs.style ?? document.appearance.tableStyle, edit.tableStyle), document.appearance.tableStyle, Boolean(chalkLeeDesignTableRules(document.appearance.design?.css).own));
    if (own) table.attrs.style = own;
    else delete table.attrs.style;
    if (edit.role === undefined && edit.label === undefined && edit.style === undefined && !edit.unwrap) return;
  }
  if (edit.look !== undefined) {
    // One heading or paragraph formatted by itself, wherever it is: in the body, a box, a question.
    let block: any;
    const visit = (node: any) => { for (const child of node.content ?? []) { if (block) return; if (["heading", "paragraph"].includes(child.type) && child.attrs?.id === edit.id) block = child; else if (child.content) visit(child); } };
    visit(document.content);
    if (!block) throw new Error(`${edit.id} 不是标题或段落，不能设置 look；一道题用 question_update 的 look，一张表格用 tableStyle，一块知识用 style。`);
    const { styles, body } = document.appearance, key = chalkLeeStyleKeyFor(block);
    setAgentBlockLook(block, edit.look, (key && chalkLeeParagraphLook(styles, key).fontSizePt) || body.fontSizePt);
    if (edit.role === undefined && edit.label === undefined && edit.style === undefined && !edit.unwrap) return;
  }
  if (edit.role !== undefined) {
    // A role names what a paragraph or heading is for; it can be anywhere in the body or in a box.
    const { container, index } = locate(document, edit.id);
    const node = container.nodes[index];
    if (node.type !== "paragraph" && node.type !== "heading") throw new Error(`${edit.id} 不是段落或标题，不能设置 role。`);
    if (edit.role === null || edit.role === "") delete node.attrs.role;
    else if (!/^[a-z][a-z0-9-]{0,31}$/.test(edit.role)) throw new Error("role 用小写英文、数字和短横，如 subtitle、byline、key。");
    else node.attrs.role = edit.role;
    if (edit.label === undefined && edit.style === undefined && !edit.unwrap) return;
  }
  const nodes = document.content.content as any[];
  const index = nodes.findIndex(node => node.attrs?.id === edit.id);
  const box = nodes[index];
  // A drawing beside the lines explaining it, as a graph beside its definition or the steps of a method in a box not
  // set in columns; its width stays its share of the text.
  const drawing = box?.type === "graphic" ? box
    : nodes.flatMap(node => node.type === "box" && !node.attrs?.columns ? node.content ?? [] : []).find((node: any) => node.type === "graphic" && node.attrs?.id === edit.id);
  if (drawing && edit.beside !== undefined && edit.kind === undefined && edit.label === undefined && edit.style === undefined && !edit.unwrap) {
    if (edit.beside === null) delete drawing.attrs.layout;
    else drawing.attrs.layout = `wrap-${edit.beside}`;
    return;
  }
  if (box?.type !== "box") throw new Error(`${edit.id} 不是框；修改文字用 find/replace，整块替换用 block。`);
  if (edit.unwrap) { nodes.splice(index, 1, ...box.content); return; }
  if (edit.kind === undefined && edit.label === undefined && edit.style === undefined && edit.beside === undefined && edit.widthPt === undefined) throw new Error("请提供框的 kind、label、style、beside 或 unwrap。");
  if (edit.beside !== undefined || edit.widthPt !== undefined) {
    // Beside the text after it: a note next to a list. A block in columns spans the column already.
    if (box.attrs.columns) throw new Error(`${edit.id} 分了栏，不能放在文字旁边。`);
    if (edit.beside === null) { delete box.attrs.layout; delete box.attrs.widthPt; }
    else if (edit.beside) box.attrs.layout = `wrap-${edit.beside}`;
    if (edit.widthPt !== undefined && edit.beside !== null) {
      if (!box.attrs.layout) throw new Error(`${edit.id} 没有放在文字旁边，widthPt 和 beside 一起写。`);
      if (edit.widthPt === null) delete box.attrs.widthPt;
      else box.attrs.widthPt = Math.round(Math.min(600, Math.max(36, edit.widthPt)));
    }
    if (edit.kind === undefined && edit.label === undefined && edit.style === undefined) return;
  }
  if (edit.kind !== undefined) {
    if (box.content.some((node: any) => node.type === "question" || node.type === "questionGroup")) throw new Error(`${edit.id} 里有题目，不能设为知识或正文的一种。`);
    // Its old kind's title goes with it; one of its own, cleared included, stays.
    const was = chalkLeeBoxKindWord({ kind: box.attrs.kind, label: box.attrs.label }), own = box.attrs.label;
    const { kind: _kind, label: _label, styleRef: _style, ownStyle: _own, ...rest } = box.attrs;
    box.attrs = { ...rest, ...boxKindAttrs(document, edit.kind, typeof own === "string" && chalkLeeBoxTitleWord(own) !== was ? own : undefined) };
  }
  if (edit.label !== undefined && edit.kind === undefined && !box.attrs.kind && !box.content.some((node: any) => node.type === "question" || node.type === "questionGroup")) {
    // In an older document only the title says the kind: whatever the block prints now, it stays the kind it was.
    const word = chalkLeeBoxKindWord(box.attrs, chalkLeeDocumentBoxStyle(document.appearance, box.attrs.styleRef).frame?.label ?? "");
    if (word) box.attrs.kind = word;
  }
  if (edit.label === null) delete box.attrs.label;
  else if (edit.label !== undefined) box.attrs.label = chalkLeeTitleText(edit.label, CHALKLEE_BOX_LABEL_MAX_LENGTH);
  if (edit.style !== undefined) setAgentBoxLook(document, box, edit.style);
}
