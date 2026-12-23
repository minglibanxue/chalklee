import { randomUUID } from "node:crypto";
import type { ChalkLeeBlockNode, ChalkLeeDocument, ChalkLeeSourceAnchor } from "@chalklee/format";
import { chalkLeeMergeQuestions, type ChalkLeeGroupingBlock } from "../../shared/document/questionGrouping";
import type { ImportFrameLook } from "../../shared/conversion/types";
import { boxImportFramedTables } from "./importBoxes";
import { numberImportPrintedLabels } from "./importNumbers";
import { arrangeItemRows } from "./itemRows";

type Node = { type: string; attrs?: Record<string, any>; content?: Node[]; text?: string };

/** A printed paper number: "6", "6." or "6、", not a subquestion's "(1)". */
const paperNumber = (number: { mode?: string; label?: string } | undefined) =>
  number?.mode === "fixed" && /^\s*\d{1,3}\s*[.．、]?\s*$/.test(number.label ?? "") ? Number(number.label!.match(/\d+/)![0]) : undefined;
const subquestions = (group: Node) => group.content?.find(region => region.type === "subQuestionList")?.content?.filter(node => node.type === "question") ?? [];

/**
 * A passage without a number of its own whose questions run on from the paper (shared material, then 6 and 7
 * after question 5) takes no number: its questions keep the paper's numbers as printed, instead of being
 * drawn as the group's (1) and (2). The run must continue the question before it, or lead into the next one,
 * so passages whose questions restart at 1 keep their own numbering.
 */
export function continueImportPaperNumbers(blocks: ChalkLeeBlockNode[]) {
  const items: { node: Node; first?: number; last?: number; subs?: (number | undefined)[] }[] = [];
  const collect = (nodes: Node[]) => {
    for (const node of nodes) {
      if (node.type === "question") items.push({ node, first: paperNumber(node.attrs?.number), last: paperNumber(node.attrs?.number) });
      else if (node.type === "questionGroup") items.push({ node, first: paperNumber(node.attrs?.number), last: paperNumber(node.attrs?.number), subs: subquestions(node).map(question => paperNumber(question.attrs?.number)) });
      else if (node.type === "box") collect(node.content ?? []);
    }
  };
  collect(blocks as Node[]);
  // A run of numberless groups (1–2, 3–4, … 15–16 before question 17) is settled one group at a time: a group
  // learns its neighbour's numbers only once that neighbour continues them, so passes repeat until none changes.
  for (let changed = true; changed;) {
    changed = false;
    items.forEach((item, index) => {
      const { node, subs } = item;
      if (node.type !== "questionGroup" || node.attrs?.number?.mode !== "none" || !subs?.length
        || subs.some((number, at) => number === undefined || (at > 0 && number !== subs[at - 1]! + 1))) return;
      const before = items.slice(0, index).reverse().find(other => other.last !== undefined)?.last;
      const after = items.slice(index + 1).find(other => other.first !== undefined)?.first;
      if (before !== undefined ? subs[0] !== before + 1 : after !== subs.at(-1)! + 1) return;
      node.attrs!.number = { mode: "continue" };
      item.first = subs[0]; item.last = subs.at(-1);
      changed = true;
    });
  }
}

const hasText = (node: Node): boolean => node.type === "text" ? !!node.text?.trim() : node.type === "mathInline" || node.type === "blockMath" || (node.content ?? []).some(hasText);

/**
 * Text printed directly above a numberless passage whose material holds only its figure belongs to that
 * material ("地球上的生物氮循环……完成下列小题。" then the figure, then 6 and 7). The paragraphs move into the
 * material unchanged; a section heading or another question ends the search.
 */
export function gatherImportGroupLeadIns(blocks: ChalkLeeBlockNode[]) {
  const visit = (nodes: Node[]) => {
    for (let index = 0; index < nodes.length; index++) {
      const node = nodes[index];
      if (node.type === "box") { visit(node.content ?? []); continue; }
      if (node.type !== "questionGroup" || !["none", "continue"].includes(node.attrs?.number?.mode)) continue;
      const material = node.content?.find(region => region.type === "questionMaterial");
      if (!material || hasText(material)) continue;
      let start = index;
      while (start > 0 && nodes[start - 1].type === "paragraph" && hasText(nodes[start - 1])) start--;
      if (start === index || index - start > 6) continue;
      const leadIn = nodes.splice(start, index - start);
      material.content = [...leadIn, ...(material.content ?? []).filter(block => block.type !== "paragraph" || (block.content ?? []).length)];
      index = start;
    }
  };
  visit(blocks as Node[]);
}

const ROUTE_ARROW = /^\s*\\(?:xrightarrow|xleftarrow|xrightleftharpoons|xleftrightharpoons|xlongequal|longrightarrow|rightarrow|to)(?![a-zA-Z])/;

/**
 * A synthesis route or process chain is printed in rows, structure → structure. A recognizer can return each
 * structure image and each arrow as a paragraph of its own; the route is put back on one line (it still wraps
 * like text). Nothing is added or removed, and runs without at least two pictures and an arrow are left alone.
 */
export function joinImportRouteLines(blocks: ChalkLeeBlockNode[]) {
  const single = (paragraph: Node) => {
    if (paragraph.type !== "paragraph") return undefined;
    const parts = (paragraph.content ?? []).filter(node => node.type !== "text" || node.text?.trim());
    if (parts.length !== 1) return undefined;
    if (parts[0].type === "imageInline") return "image";
    if (parts[0].type === "mathInline") return ROUTE_ARROW.test(parts[0].attrs?.latex ?? "") ? "arrow" : "formula";
    return undefined;
  };
  const visit = (nodes: Node[]) => {
    for (let index = 0; index < nodes.length; index++) {
      let end = index;
      while (end < nodes.length && single(nodes[end])) end++;
      // A route runs from a picture to a picture, with an arrow somewhere between them.
      const kinds = nodes.slice(index, end).map(single);
      const first = kinds.indexOf("image"), last = kinds.lastIndexOf("image");
      if (first >= 0 && last > first && kinds.slice(first, last).includes("arrow")) {
        const parts = nodes.slice(index + first, index + last + 1).flatMap((paragraph, at) => [...(at ? [{ type: "text", text: " " }] : []),
          ...(paragraph.content ?? []).filter(node => node.type !== "text" || node.text?.trim())]);
        nodes.splice(index + first, last - first + 1, { ...nodes[index + first], content: parts });
        index += first;
        continue;
      }
      if (nodes[index]?.content && !["paragraph", "heading"].includes(nodes[index].type)) visit(nodes[index].content!);
    }
  };
  visit(blocks as Node[]);
}

/** "一、光", "二   汽车智能化", "空间科技", "二、磷酸亚铁锂（14 分）": a part of the paper named for what its questions are about. */
const THEMED_SECTION = /^\s*([一二三四五六七八九十]+\s*[、.．]|[一二三四五六七八九十]+\s+)?\s*(.+?)\s*(?:[（(][^（）()]*[）)])?\s*$/;
/** The paper's own title, a part named for a kind of question, a skill or a stage of a lesson is no theme: "高一物理期中考试", "二、填空题", "三、课后练习". */
const NO_THEME = /题|节|章|考|期中|期末|模拟|学年|学期|阅读|写作|作文|听力|语言|运用|积累|默写|翻译|诗|文言|名著|完形|填空|选择|判断|计算|解答|简答|探究|作图|改错|单元|课时|基础|综合|实验|选做|必做|选考|必考|部分|卷|练习|测试|检测|知识|考点|梳理|复习|巩固|提升|拓展|例|专题|答案|解析|参考|附加|[。！？；，,;:：]|\b(?:unit|lesson|module|grammar|vocabulary|listening|reading|writing|cloze|section|part|test|exercises?|revision|review)\b/i;
/** What a part says about answering it is not what its questions are about: "本大题共 5 小题，每小题 3 分。" */
const INSTRUCTIONS = /本大题|本题共|本部分|本卷|本试卷|注意事项|满分|共\s*\d+\s*小?题|每小?题\s*\d|每空\s*\d|答题[纸卡]|写在|作答|涂黑|符合题目要求|选出最佳|听(?:下面|第)|directions?\s*[:：]/i;
/** A lesson's explanation, "考点一：不定代词" or "知识点 2", is no scene of the questions after it. */
const EXPLANATION = /^\s*(?:模块\s*[一二三四五六七八九十\d]|考点|知识点|知识梳理|要点|难点|方法|技巧|归纳|总结|规律|(?:常见|典型)?(?:误区|易错|错因))/;
/** A material ends before a label such as "练习：" or "【典型例题】" that leads into exercises. */
const EXERCISE_LABEL = /^\s*(?:【[^】]{1,10}】|[^。！？]{0,8}(?:练习|例题|习题|训练|检测|作业|测试)[^。！？]{0,4})\s*[:：]?\s*$/;

const plainText = (node: Node): string => node.text ?? (node.content ?? []).map(plainText).join("");
const pictured = (node: Node): boolean => ["image", "imageInline", "graphic", "table"].includes(node.type) || (node.content ?? []).some(pictured);
const emptyLine = (node: Node) => node.type === "paragraph" && !hasText(node) && !pictured(node);
const MATERIAL_BLOCKS = new Set(["paragraph", "image", "graphic", "blockMath", "table"]);
const isQuestion = (block: Node) => block.type === "question" || block.type === "questionGroup";
/**
 * Blocks that set the scene of the questions after them: a passage, or a figure, with nothing about how to answer and no
 * label leading into exercises. `passage`: one that sets another scene after questions, which a figure or a line alone
 * there would not, as it may be the question's before it.
 */
function setsScene(material: readonly Node[], passage = false) {
  const lines = material.map(block => plainText(block).trim()).filter(Boolean), words = lines.join("").length;
  return material.length > 0 && material.every(block => MATERIAL_BLOCKS.has(block.type)) && !lines.some(line => INSTRUCTIONS.test(line) || EXPLANATION.test(line))
    && !EXERCISE_LABEL.test(lines.at(-1) ?? "") && (words >= 30 || !passage && material.some(pictured));
}

/**
 * Some papers (Shanghai's among them) are made of parts each named for a theme, "一、光" or "二、磷酸亚铁锂":
 * under the title a passage or a figure sets the scene, and the questions numbered on after it are all about it.
 * The passage and those questions are one question, as a teacher picks them for a new paper together; they become a
 * group whose questions keep the paper's numbers. A part may set another scene further on, as "二、磷酸亚铁锂" a
 * battery's after its process's: each passage and the questions after it are one question. It is done only where the
 * paper has two such parts or more, and only for a part that holds nothing but scenes and questions numbered one after
 * another; a scene with a question in parts of its own besides is left as it is, since one question cannot hold another
 * with parts.
 */
export function groupImportThemedSections(document: ChalkLeeDocument) {
  const blocks = document.content.content as unknown as Node[];
  const anchors = document.provenance?.anchors;
  type Part = { material: number; end: number };
  const parts: Part[] = [];
  for (let index = 0; index < blocks.length; index++) {
    const title = blocks[index].type === "heading" ? plainText(blocks[index]).normalize("NFKC") : "";
    const [, ordinal, theme] = title.match(THEMED_SECTION) ?? [];
    // A theme is said in Chinese words: "光" after its number, two characters or more without one; not "A" over a passage.
    // Its score after it, "（本大题共16分）", says nothing of how to answer.
    if (!theme || theme.length > 20 || NO_THEME.test(theme) || EXPLANATION.test(theme)
      || INSTRUCTIONS.test(title.replace(/[（(][^（）()]*[）)]\s*$/, "")) || (theme.match(/\p{Script=Han}/gu)?.length ?? 0) < (ordinal ? 1 : 2)) continue;
    let end = index + 1;
    while (end < blocks.length && blocks[end].type !== "heading") end++;
    const first = blocks.findIndex((block, at) => at > index && at < end && (block.type === "question" || block.type === "questionGroup"));
    if (!setsScene(blocks.slice(index + 1, first < 0 ? end : first).filter(block => !emptyLine(block)))) continue;
    parts.push({ material: index + 1, end: first < 0 ? -1 : end });
    index = end - 1;
  }
  if (parts.length < 2) return;
  // From the last part up, so that the places of those before it stay where they were.
  for (const { material, end } of parts.reverse()) {
    if (end < 0) continue;
    const run = blocks.slice(material, end).filter(block => !emptyLine(block));
    // Each scene and the questions after it, up to the next scene.
    const scenes: Node[][] = [];
    for (const block of run) {
      const last = scenes.at(-1);
      if (!last || !isQuestion(block) && isQuestion(last.at(-1)!)) scenes.push([block]);
      else last.push(block);
    }
    if (scenes.slice(1).some(scene => !setsScene(scene.filter(block => !isQuestion(block)), true))) continue;
    // The questions run on from one number to the next over the part; a single one of a scene is put together only where it has parts.
    const numbersOf = (questions: Node[]) => questions.flatMap(block => block.type === "question" ? [paperNumber(block.attrs?.number)]
      : block.attrs?.number?.mode === "continue" ? subquestions(block).map(question => paperNumber(question.attrs?.number)) : []);
    const numbers = numbersOf(run.filter(isQuestion));
    if (numbers.some((number, at) => number === undefined || at > 0 && number !== numbers[at - 1]! + 1)) continue;
    const made = scenes.map(scene => {
      const questions = scene.filter(isQuestion);
      if (numbersOf(questions).length < 2 && !(questions[0]?.type === "questionGroup" && questions[0].attrs?.number?.mode === "fixed")) return undefined;
      const result = chalkLeeMergeQuestions(scene as ChalkLeeGroupingBlock[], { createId: () => `node_${randomUUID()}` });
      return "reason" in result ? undefined : result.group as Node;
    });
    if (!made.some(Boolean)) continue;
    blocks.splice(material, end - material, ...scenes.flatMap((scene, at) => made[at] ? [made[at]!] : scene));
    if (anchors) scenes.forEach((scene, at) => { if (made[at]) placeGroup(anchors, made[at]!, scene); });
  }
}

/** Where a question made of a scene is printed: the new question, its material and its list of questions where what they hold was. */
function placeGroup(anchors: ChalkLeeSourceAnchor[], group: Node, scene: Node[]) {
  const first = scene.findIndex(isQuestion);
  const copy = (from: readonly Node[], to: string | undefined) => {
    if (!to) return;
    const ids = new Set(from.map(block => block.attrs?.id)), seen = new Set(anchors.filter(anchor => anchor.nodeId === to).map(anchor => JSON.stringify(anchor)));
    anchors.push(...anchors.filter(anchor => ids.has(anchor.nodeId) && !anchor.locator.note).flatMap(anchor => {
      const copied = { ...anchor, nodeId: to }, key = JSON.stringify(copied);
      if (seen.has(key)) return [];
      seen.add(key);
      return [copied];
    }));
  };
  const region = (type: string) => group.content?.find(part => part.type === type)?.attrs?.id;
  copy(scene, group.attrs?.id);
  copy(scene.slice(0, first), region("questionMaterial"));
  copy(scene.slice(first), region("subQuestionList"));
}

/** Structure the printed paper shows but a recognizer can lose; applied to every converted document. */
export function applyImportLayoutRules(document: ChalkLeeDocument, frameLooks?: Record<string, ImportFrameLook>) {
  groupImportThemedSections(document);
  continueImportPaperNumbers(document.content.content);
  gatherImportGroupLeadIns(document.content.content);
  joinImportRouteLines(document.content.content);
  boxImportFramedTables(document, frameLooks);
  numberImportPrintedLabels(document);
  arrangeItemRows(document);
}
