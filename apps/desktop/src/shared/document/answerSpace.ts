import { chalkLeePageSize, type ChalkLeeDocument, type ChalkLeeSourceAnchor } from "@chalklee/format";
import { courseQuestionTypeName, questionShapeOf, questionTypeOf, questionTypeRole } from "../questionBank/questionTypes";

type Node = { type: string; attrs?: Record<string, any>; content?: Node[]; text?: string };

/** One row of the room left to write in, as answer lines are spaced by default. */
const ROW_PT = 24;
/** Rows a worked answer is given at least and at most: a question of the paper, and one of a group's subquestions. */
const QUESTION_ROWS = { least: 3, most: 20 }, SUBQUESTION_ROWS = { least: 2, most: 12 };
/** Room the original printed that is kept as it is, at most a page and a bit. */
const MOST_PRINTED_ROWS = 30;
/** Space below a question in the original that is the paper's room to write in, not the gap before the next question. */
const LEAST_PRINTED_ROWS = 3;

/**
 * Types answered by choosing, filling in, matching or copying out, in the names every subject's papers use. Their
 * questions get no room below them: what is written goes in their brackets and blanks.
 */
const ANSWERED_IN_PLACE = new Set([
  "选择题", "单选题", "多选题", "单项选择", "单项选择题", "多项选择题", "不定项选择题", "语法选择", "判断题", "填空题", "连线题",
  "排序题", "改错题", "改错", "听力", "听力题", "字母题", "语音题", "句型转换", "匹配题", "信息匹配", "连词成句", "完形填空",
  "补全对话", "默写", "名篇名句默写", "短文还原", "七选五", "句子还原", "语法填空", "选词填空", "短文填空", "单词拼写", "词汇运用",
  "词形转换", "完成句子", "读写综合"
]);
/** A type whose questions get no room below them: answered in place, or an essay written on its own lines. */
const answeredByType = (type: string) => ANSWERED_IN_PLACE.has(type) || questionTypeRole(type) === "writing";

/**
 * Types answered by writing out the working or the reasons, in the names every subject's papers use. A copy of one
 * put into another paper gets room to write in when it has none.
 */
const WORKED_TYPES = new Set(["解答题", "计算题", "证明题", "简答题", "论述题", "材料题", "材料分析题", "辨析题"]);

const hasWords = (node: Node): boolean => node.type === "text" ? !!node.text?.trim()
  : ["mathInline", "blockMath", "image", "imageInline", "graphic", "table"].includes(node.type) || (node.content ?? []).some(hasWords);
const holds = (node: Node, types: readonly string[]): boolean => types.includes(node.type) || (node.content ?? []).some(child => holds(child, types));
const textOf = (node: Node): string => node.type === "text" ? node.text ?? "" : node.type === "mathInline" ? `$${node.attrs?.latex ?? ""}$` : (node.content ?? []).map(textOf).join("");
const regionOf = (question: Node, type: string) => question.content?.find(region => region.type === type);

/**
 * Brackets, a line or a box left in the words to write the answer in, as "我今年（　　）岁", a 判断题's "（ ）" or
 * "□+□=5", also when written as a formula ("$\\square$", "($\\quad$)"); a box or circle a question only names
 * ("在□里填数") is answered there too.
 */
const WRITTEN_IN_WORDS = /[（(][\s\u3000_~$]*(?:\\q?quad[\s~$]*)*[)）]|[_＿]{3,}|[□○]|\\(?:square|Box|bigcirc)(?![a-zA-Z])|\\underline\{(?:\s|~|\\q?quad)*\}/;
/**
 * Words that say the answer goes in the passage's lines or brackets, or in the boxes of a figure: "在横线处补写",
 * "在括号里写上名字", "填入文中", "涂黑". An underlined sentence ("画横线的句子") is the passage's, not a place to write.
 */
const WRITTEN_WHERE = /(?<![画划])(?:横线|括号|方框|圆圈|空格|空白)(?:处|上|里|内|中)[^，。；？！]{0,6}?[写填补]|补写|填入|填写|填上|填一填|涂黑/;
/** An answer that is only choice letters or a true-or-false mark: a choice or 判断题 whose options or brackets were not kept. */
const CHOSEN = /^[（(]?\s*(?:[A-H]{1,4}|[√×✓✗✔✘]|对|错|正确|错误)\s*[)）]?[。.]?$/;
/** What a student does on the figure itself: circle, shade, join, draw or mark on it. */
const MARKED_ON_FIGURE = /圈|涂|连一连|连线|画|描|标出|标上|在图中|在图上/;

/**
 * Where a question is answered on the paper itself: its choices, blanks, brackets or a table to fill in, its figure
 * when it asks to mark on it, the lines or room the original already gave it, or a subquestion that is a blank in its
 * group's passage. `material`: the passage of the group a subquestion is in, whose figure it may be marked on.
 */
function answeredInPlace(question: Node, stem: Node, material: Node | undefined, heading: string): boolean {
  if (question.attrs?.sourceBlankId) return true;
  if (regionOf(question, "optionGroup")?.content?.length) return true;
  if (CHOSEN.test(textOf(regionOf(question, "questionAnswer") ?? { type: "none" }).trim())) return true;
  if (holds(stem, ["blank", "answerLines"])) return true;
  const words = textOf(stem);
  // Only a picture: what it asks is drawn in it.
  if (!words.trim()) return true;
  if (WRITTEN_IN_WORDS.test(words) || WRITTEN_WHERE.test(words)) return true;
  // A row of sums to finish, as "1+4=5−2=5−5=": one sum straight after another's equals sign, not "a=1，b=2".
  if ((words.match(/(?=[=＝]\s*\d+\s*[+\-−×÷]\s*\d+\s*[=＝])/g)?.length ?? 0) >= 2) return true;
  // Marked on its figure, as the question or its section says ("在正确答案下面画“√”").
  if ([words, heading].some(text => MARKED_ON_FIGURE.test(text)) && [stem, material].some(part => part && holds(part, ["image", "imageInline", "graphic"]))) return true;
  // A table with cells to fill in; a data table may leave its corner empty.
  const tables = (stem.content ?? []).filter(block => block.type === "table");
  if (tables.some(table => (table.content ?? []).flatMap(row => row.content ?? []).filter(cell => !hasWords(cell)).length >= 2)) return true;
  return false;
}

/** How wide a run of words is handwritten, in characters a row holds: a Chinese character one, a letter or digit half. */
function writtenWidth(text: string): number {
  const plain = text.replace(/\$([^$]*)\$/g, (_, latex: string) => latex.replace(/\\[a-zA-Z]+/g, "x").replace(/[{}^_\s]/g, ""));
  let width = 0;
  for (const character of plain) width += /[\u3000-\u9fff\uff00-\uffef]/.test(character) ? 1 : /\s/.test(character) ? .3 : .5;
  return width;
}

/** Rows a student fills writing out these blocks by hand: about 30 characters a row across the page. */
function writtenRows(blocks: readonly Node[] | undefined): number {
  let rows = 0;
  for (const block of blocks ?? []) {
    if (block.type === "paragraph") { if (hasWords(block)) rows += Math.max(1, Math.ceil(writtenWidth(textOf(block)) / 30)); }
    else if (block.type === "blockMath") rows += 2;
    else if (block.type === "image" || block.type === "graphic") rows += 4;
    else if (block.type === "table") rows += block.content?.length ?? 1;
    else if (block.type !== "answerLines") rows += writtenRows(block.content);
  }
  return rows;
}

/** Parts a stem asks for, as "(1) … (2) …" or "① … ②": each needs its own working. */
function askedParts(stem: Node): number {
  const marks = new Set<string>();
  for (const match of textOf(stem).matchAll(/(?:^|[\s；;。．.：:，,])[（(]\s*(\d{1,2}|[ⅠⅡⅢⅣⅤ]|i{1,3}v?)\s*[)）]|([①②③④⑤⑥⑦⑧])/g)) marks.add(match[1] ?? match[2]);
  return marks.size;
}

/**
 * Rows of room for a question from its written answer, for a copy printed without answers: as much as its answer
 * takes to write out, or its analysis when the answer gives only the result; with only the result, by the parts its
 * stem asks for. None without an answer or analysis, unless `unanswered` asks for the parts' rows then too. `short`:
 * a subquestion answered in a few lines, as a reading passage's are.
 */
function answerRows(question: Node, stem: Node, { subquestion, short = false, unanswered = false }: { subquestion: boolean; short?: boolean; unanswered?: boolean }): number {
  const { least, most } = subquestion ? SUBQUESTION_ROWS : QUESTION_ROWS;
  const [answer, analysis] = ["questionAnswer", "questionAnalysis"].map(type => regionOf(question, type));
  if (!unanswered && ![answer, analysis].some(region => region && hasWords(region))) return 0;
  const answered = writtenRows(answer?.content), analysed = Math.round(writtenRows(analysis?.content) * .6);
  const written = answered >= 2 ? answered : Math.max(answered, analysed);
  const parts = askedParts(stem);
  const asked = parts >= 2 ? 4 * parts + (subquestion ? 0 : 2) : subquestion ? (short ? 3 : 5) : 6;
  const rows = written >= 2 ? Math.round(written * 1.2) : asked;
  return Math.max(least, Math.min(most, rows));
}

type Place = { page: number; box: [number, number, number, number] };
/**
 * Where the original printed the paper's blocks: `places` by block id, where it says; `pages` the pages it says a
 * block is on, also without a place there; `printed` the blocks with a place on each page. `bottom`: the lowest any
 * of its blocks reaches on a page.
 */
type Sheet = {
  places: ReadonlyMap<string, Place[]>; pages: ReadonlyMap<string, ReadonlySet<number>>;
  printed: ReadonlyMap<number, { leaf: Node; box: Place["box"] }[]>; bottom: number; pageHeightPt: number;
};

/**
 * Rows of room the original printed below a question's stem, when its pages say where the stem's last block is: down
 * to the nearest block printed under it in the same column of the same page, or, `last`, to the bottom of the page's
 * text when nothing is. Room no more than the gap between two questions counts as none, as does the line or two to
 * the question's own answer when the original printed it there. `next`: the block that follows the stem in the paper;
 * unless it is on another page, the room is not known without its place.
 */
function printedRows(stem: Node, next: Node | undefined, sheet: Sheet): { rows: number; last: boolean } | undefined {
  const leaves = leafBlocks(stem);
  const last = leaves.length ? sheet.places.get(leaves[leaves.length - 1].attrs?.id) : undefined;
  if (!last?.length) return undefined;
  const page = Math.max(...last.map(place => place.page));
  const nextPages = next && sheet.pages.get(next.attrs?.id);
  if (next && !sheet.places.has(next.attrs?.id) && (!nextPages || nextPages.has(page))) return undefined;
  const boxes = leaves.flatMap(leaf => sheet.places.get(leaf.attrs?.id)?.filter(place => place.page === page).map(place => place.box) ?? []);
  const bottom = Math.max(...boxes.map(box => box[1] + box[3]));
  // The stem's column: as wide as its lines, and at least as wide as a column of a paper printed in two.
  const left = Math.min(...boxes.map(box => box[0])), right = Math.max(left + 400, ...boxes.map(box => box[0] + box[2]));
  const own = new Set(leaves);
  let top: number | undefined;
  for (const { leaf, box } of sheet.printed.get(page) ?? []) if (!own.has(leaf) && box[1] >= bottom - 5 && box[0] < right && box[0] + box[2] > left) top = Math.min(top ?? box[1], box[1]);
  const rows = Math.floor((((top ?? sheet.bottom) - bottom) / 1000 * sheet.pageHeightPt - ROW_PT / 2) / ROW_PT);
  return { rows: rows >= LEAST_PRINTED_ROWS ? Math.min(MOST_PRINTED_ROWS, rows) : 0, last: top === undefined };
}

/** The blocks a part of the paper prints, in order: paragraphs, formulas, pictures, tables and headings. */
function leafBlocks(node: Node): Node[] {
  if (["paragraph", "heading"].includes(node.type)) return hasWords(node) ? [node] : [];
  if (["blockMath", "image", "graphic", "table", "answerLines"].includes(node.type)) return [node];
  return (node.content ?? []).flatMap(leafBlocks);
}

let created = 0;
const newId = () => `node_answer_space_${Date.now().toString(36)}_${(created++).toString(36)}`;
const addRoom = (stem: Node, rows: number) => {
  stem.content = [...stem.content ?? [], { type: "answerLines", attrs: { id: newId(), style: "blank" },
    content: Array.from({ length: rows }, () => ({ type: "answerLine", attrs: { id: newId() } })) }];
};

/**
 * Room to write a worked answer in, under each question answered by writing it out: blank rows at the end of its
 * stem, as many as the original printed below it when its pages say so. A question the original gave no room to
 * measure gets as much as its written answer takes, for a copy printed without answers; without an answer it gets
 * none, as an original that leaves no room is answered elsewhere. Questions answered on the paper itself (choices,
 * blanks, brackets, essays with their own lines) get none, nor do questions that already have room. The teacher can
 * switch the room off, resize it or rule it.
 */
export function reserveImportAnswerSpace(document: ChalkLeeDocument): number {
  // The paper's own original: an answer file converted with it numbers its pages from 1 too.
  const original = document.provenance?.sources?.[0]?.id ?? "original";
  const places = new Map<string, Place[]>(), pages = new Map<string, Set<number>>();
  for (const anchor of (document.provenance?.anchors ?? []) as ChalkLeeSourceAnchor[]) {
    const { page, box } = anchor.locator ?? {};
    if (anchor.sourceId !== original || anchor.locator?.kind !== "pdf" || typeof page !== "number") continue;
    pages.set(anchor.nodeId, (pages.get(anchor.nodeId) ?? new Set()).add(page));
    if (box) places.set(anchor.nodeId, [...places.get(anchor.nodeId) ?? [], { page, box }]);
  }
  const order = (document.content.content as Node[]).flatMap(leafBlocks);
  const printed = new Map<number, { leaf: Node; box: Place["box"] }[]>();
  let bottom = 0;
  for (const leaf of order) for (const { page, box } of places.get(leaf.attrs?.id) ?? []) {
    printed.set(page, [...printed.get(page) ?? [], { leaf, box }]);
    bottom = Math.max(bottom, box[1] + box[3]);
  }
  const sheet: Sheet = { places, pages, printed, bottom, pageHeightPt: chalkLeePageSize(document.appearance.page).height };
  /** The block printed after a question's stem: its answer and analysis are passed over unless printed on the same page. */
  const position = new Map(order.map((leaf, at) => [leaf, at]));
  const nextOf = (question: Node, stem: Node) => {
    const last = leafBlocks(stem).at(-1), at = last ? position.get(last) : undefined;
    if (at === undefined) return undefined;
    const solutions = new Set(["questionAnswer", "questionAnalysis"].flatMap(type => leafBlocks(regionOf(question, type) ?? { type: "none" })));
    const page = Math.max(...sheet.pages.get(last!.attrs?.id) ?? [0]);
    for (let index = at + 1; index < order.length; index++) {
      const leaf = order[index];
      if (!solutions.has(leaf) || sheet.pages.get(leaf.attrs?.id)?.has(page)) return leaf;
    }
  };
  const asked: { question: Node; stem: Node; group?: { short: boolean }; printed?: { rows: number; last: boolean } }[] = [];
  /** `group`: the subquestion's group, and whether its type is answered in a few lines, as a reading passage's questions are. */
  const reserve = (question: Node, stem: Node, group?: { material?: Node; short: boolean }) => {
    if (answeredInPlace(question, stem, group?.material, headings.filter(Boolean).at(-1) ?? "")) return;
    asked.push({ question, stem, group, printed: printedRows(stem, nextOf(question, stem), sheet) });
  };
  const headings: string[] = [];
  const typeOf = (question: Node) => questionTypeOf({ ...questionShapeOf(question), typeName: question.attrs?.typeName }, [...headings].reverse().filter(Boolean), null);
  const visit = (nodes: readonly Node[]) => {
    for (const node of nodes) {
      if (node.type === "heading") {
        const level = Math.max(1, Number(node.attrs?.level) || 1);
        headings.length = level - 1;
        headings[level - 1] = textOf(node);
      } else if (node.type === "box") visit(node.content ?? []);
      else if (node.type === "question") {
        const stem = regionOf(node, "questionStem");
        if (stem && !answeredByType(typeOf(node))) reserve(node, stem);
      } else if (node.type === "questionGroup") {
        const type = typeOf(node);
        if (answeredByType(type)) continue;
        // Questions on a passage or source material are answered in a few lines; a worked problem's parts each need working.
        const group = { material: regionOf(node, "questionMaterial"), short: /阅读|材料|资料/.test(type) };
        for (const child of regionOf(node, "subQuestionList")?.content ?? []) {
          const stem = regionOf(child, "questionStem"), own = typeof child.attrs?.typeName === "string" ? child.attrs.typeName.trim() : "";
          if (stem && !(own && answeredByType(own))) reserve(child, stem, group);
        }
      }
    }
  };
  visit(document.content.content as Node[]);
  // The original is written on when most of the questions it prints another block under leave room above that block:
  // its room is then the paper's own, also at the foot of a page or column. Else the odd gap, and the foot of a page
  // where the next question did not fit, are only how it was laid out.
  const measured = asked.filter(({ printed }) => printed && !printed.last);
  const writtenOn = measured.length > 0 && measured.filter(({ printed }) => printed!.rows).length * 2 >= measured.length;
  let reserved = 0;
  for (const { question, stem, group, printed } of asked) {
    const rows = (writtenOn ? printed?.rows : 0) || answerRows(question, stem, { subquestion: !!group, short: group?.short });
    if (!rows) continue;
    addRoom(stem, rows);
    reserved++;
  }
  return reserved;
}

/**
 * Room to write in, for a question copied into another paper from the question bank, the basket or the ticked
 * questions: a question, or each subquestion of a group, of a type answered by writing out the working (解答题,
 * 计算题, 证明题 …) that is not answered on the paper itself and has no room yet gets blank rows at the end of its
 * stem, as many as its written answer takes, else by the parts it asks for. Its original may have left it none,
 * being answered on a separate sheet; a paper made of copies is mostly printed to be written on. `typeGiven`: whether
 * the type was set on the question or named by its section heading. A type its shape alone suggests adds none:
 * every question without choices or blanks reads as a 解答题, also one answered by circling or joining on its figure.
 * Returns how many blocks of room were added.
 */
export function reserveInsertedAnswerSpace(copy: { type?: string; attrs?: Record<string, unknown> | null; content?: unknown[] }, typeGiven: boolean): number {
  if (!typeGiven) return 0;
  const question = copy as Node;
  const type = questionTypeOf({ ...questionShapeOf(question), typeName: question.attrs?.typeName }, [], null);
  if (!WORKED_TYPES.has(type) && !WORKED_TYPES.has(courseQuestionTypeName(type, null))) return 0;
  const asked: { question: Node; stem: Node; group?: { material?: Node; short: boolean } }[] = [];
  if (question.type === "question") {
    const stem = regionOf(question, "questionStem");
    if (stem) asked.push({ question, stem });
  } else if (question.type === "questionGroup") {
    const group = { material: regionOf(question, "questionMaterial"), short: /阅读|材料|资料/.test(type) };
    for (const child of regionOf(question, "subQuestionList")?.content ?? []) {
      const stem = regionOf(child, "questionStem"), own = typeof child.attrs?.typeName === "string" ? child.attrs.typeName.trim() : "";
      if (child.type === "question" && stem && !(own && answeredByType(own))) asked.push({ question: child, stem, group });
    }
  }
  let reserved = 0;
  for (const { question, stem, group } of asked) {
    if (answeredInPlace(question, stem, group?.material, "")) continue;
    addRoom(stem, answerRows(question, stem, { subquestion: !!group, short: group?.short, unanswered: true }));
    reserved++;
  }
  return reserved;
}
