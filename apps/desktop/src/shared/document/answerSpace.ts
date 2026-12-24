import type { ChalkLeeDocument } from "@chalklee/format";
import { courseQuestionTypeName, questionShapeOf, questionTypeOf, questionTypeRole } from "../questionBank/questionTypes";
import { toldQuestionTypes } from "../questionBank/settleTypes";
import { questionPaperSubject } from "../questionBank/search";
import { outputAnswerSpaceByDefault, outputSolutionsPresent, type DocumentOutputOptions } from "./output";

type Node = { type: string; attrs?: Record<string, any>; content?: Node[]; text?: string };

/**
 * Rows a worked answer is given at least and at most: a question of the paper, and one of a group's subquestions. A
 * paper of worked questions also has to fit the pages its students are given, four for a 高中数学 paper.
 */
const QUESTION_ROWS = { least: 3, most: 12 }, SUBQUESTION_ROWS = { least: 2, most: 8 };

/** How much room the teacher wants the paper to give, `appearance.answerSpaceAmount`: less or more than it reckons. */
export type AnswerSpaceAmount = "less" | "more";
const AMOUNT_FACTORS: Record<AnswerSpaceAmount, number> = { less: .7, more: 1.4 };
export const answerSpaceAmountOf = (value: unknown): AnswerSpaceAmount | null => value === "less" || value === "more" ? value : null;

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
 * when it asks to mark on it, the lines or room it already has, or a subquestion that is a blank in its group's
 * passage. `material`: the passage of the group a subquestion is in, whose figure it may be marked on.
 */
function answeredInPlace(question: Node, stem: Node, material: Node | undefined): boolean {
  if (question.attrs?.sourceBlankId) return true;
  if (regionOf(question, "optionGroup")?.content?.length) return true;
  if (CHOSEN.test(textOf(regionOf(question, "questionAnswer") ?? { type: "none" }).trim())) return true;
  if (holds(stem, ["blank", "answerLines"]) || regionOf(question, "answerLines")) return true;
  const words = textOf(stem);
  // Only a picture: what it asks is drawn in it.
  if (!words.trim()) return true;
  if (WRITTEN_IN_WORDS.test(words) || WRITTEN_WHERE.test(words)) return true;
  // A row of sums to finish, as "1+4=5−2=5−5=": one sum straight after another's equals sign, not "a=1，b=2".
  if ((words.match(/(?=[=＝]\s*\d+\s*[+\-−×÷]\s*\d+\s*[=＝])/g)?.length ?? 0) >= 2) return true;
  // Marked on its figure, as the question says ("在正确答案下面画“√”").
  if (MARKED_ON_FIGURE.test(words) && [stem, material].some(part => part && holds(part, ["image", "imageInline", "graphic"]))) return true;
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
 * Rows of room for a question: as many as its written answer takes to write out by hand, or its analysis when the
 * answer gives only the result; with only the result or none, by the parts its stem asks for. A question worth few
 * marks takes about a row a mark. `short`: a subquestion answered in a few lines, as a passage's are. `amount`: the
 * teacher's less or more, after the rows are kept within the least and most.
 */
function answerRows(question: Node, stem: Node, subquestion: boolean, short: boolean, amount: AnswerSpaceAmount | null = null): number {
  const { least, most } = subquestion ? SUBQUESTION_ROWS : QUESTION_ROWS;
  const [answer, analysis] = ["questionAnswer", "questionAnalysis"].map(type => regionOf(question, type));
  const answered = writtenRows(answer?.content), analysed = Math.round(writtenRows(analysis?.content) * .6);
  const written = answered >= 2 ? answered : Math.max(answered, analysed);
  const parts = askedParts(stem);
  const asked = parts >= 2 ? 3 * parts + (subquestion ? 0 : 1) : subquestion ? (short ? 3 : 4) : 5;
  let rows = written >= 2 ? written : asked;
  const score = Number(question.attrs?.score);
  if (Number.isFinite(score) && score > 0) rows = Math.min(rows, Math.max(2, Math.ceil(score)));
  rows = Math.max(least, Math.min(most, rows));
  return amount ? Math.max(2, Math.round(rows * AMOUNT_FACTORS[amount])) : rows;
}

/** Explicit working lead-ins in an answer ("解：", "证明：", "答：") that mark a worked question even without a type label. */
const WORKED_ANSWER_LEAD = /^(?:解|证明|证|答)\s*[：:]/;

/**
 * Whether an untyped question (such as under a handout heading like 例题精讲 or 变式训练) clearly requires worked space
 * based on its written solution, while never touching in-place or short-answer questions.
 */
function hasWorkedSolution(question: Node): boolean {
  const answer = regionOf(question, "questionAnswer");
  const analysis = regionOf(question, "questionAnalysis");
  const answerRowsCount = writtenRows(answer?.content);
  if (answerRowsCount >= 2) return true;
  if (answerRowsCount >= 1 && WORKED_ANSWER_LEAD.test(textOf(answer!).trim())) return true;
  if (!answerRowsCount && writtenRows(analysis?.content) >= 3) return true;
  return false;
}

export type AnswerSpaceStyle = "blank" | "lines";

/** Subjects answered in sentences, whose papers rule lines to write on; the others leave blank room for working. */
const RULED_SUBJECTS = new Set(["语文", "英语", "历史", "地理", "道德与法治", "思想政治"]);

/** The style most of a document's own answer areas take, from how many are ruled and how many blank; null when even. */
export const answerSpaceStyleOfCount = (lines: number, blank: number): AnswerSpaceStyle | null =>
  lines > blank ? "lines" : blank > lines ? "blank" : null;

/**
 * The style of the room the paper gives worked questions, and of a document's first area added by hand: the one the
 * teacher chose on such room (`appearance.answerSpaceStyle`), else the one most of the document's own areas take, so
 * an English paper ruled for its composition stays ruled, else ruled lines for subjects answered in sentences and
 * blank room for the rest.
 */
export function autoAnswerSpaceStyle(chosen: unknown, own: AnswerSpaceStyle | null, subject: string | null): AnswerSpaceStyle {
  if (chosen === "lines" || chosen === "blank") return chosen;
  return own ?? (subject && RULED_SUBJECTS.has(subject) ? "lines" : "blank");
}

/** `autoAnswerSpaceStyle` for a saved document; its subject as the paper or document properties name it. */
export function documentAnswerSpaceStyle(document: Pick<ChalkLeeDocument, "appearance" | "metadata" | "content">): AnswerSpaceStyle {
  const count = { lines: 0, blank: 0 };
  const visit = (node: Node) => {
    if (node.type === "answerLines") count[node.attrs?.style === "blank" ? "blank" : "lines"]++;
    else node.content?.forEach(visit);
  };
  visit(document.content as Node);
  return autoAnswerSpaceStyle(document.appearance.answerSpaceStyle, answerSpaceStyleOfCount(count.lines, count.blank), questionPaperSubject(document, ""));
}

let created = 0;
const newId = () => `node_answer_space_${Date.now().toString(36)}_${(created++).toString(36)}`;
const addRoom = (stem: Node, rows: number, style: AnswerSpaceStyle = "blank") => {
  stem.content = [...stem.content ?? [], { type: "answerLines", attrs: { id: newId(), ...(style === "blank" ? { style: "blank" } : {}) },
    content: Array.from({ length: rows }, () => ({ type: "answerLine", attrs: { id: newId() } })) }];
};

/** Subquestions set side by side are given as many rows each, so the room of a row ends level. */
function giveRooms(question: Node, given: { stem: Node; rows: number }[], added: ((stem: Node, rows: number) => void) | undefined, apply: boolean, style: AnswerSpaceStyle): number {
  const level = Number(regionOf(question, "subQuestionList")?.attrs?.columns) > 1 ? Math.max(0, ...given.map(room => room.rows)) : 0;
  for (const { stem, rows } of given) {
    if (apply) addRoom(stem, level || rows, style);
    added?.(stem, level || rows);
  }
  return given.length;
}

/**
 * Gives a question of `type`, or each subquestion of a group of it, room at the end of its stem when the type is
 * answered by writing out the working (解答题, 计算题, 证明题 …) and the question is not answered on the paper itself
 * and has no room yet: as many as its written answer takes, else by the parts it asks for. `added` hears of each.
 */
function reserveAnswerSpace(question: Node, type: string, added?: (stem: Node, rows: number) => void, apply = true, style: AnswerSpaceStyle = "blank", amount: AnswerSpaceAmount | null = null): number {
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
  const given: { stem: Node; rows: number }[] = [];
  for (const { question, stem, group } of asked) {
    // The teacher took away the room the paper gave it.
    if (question.attrs?.answerSpace === "none" || answeredInPlace(question, stem, group?.material)) continue;
    given.push({ stem, rows: answerRows(question, stem, !!group, group?.short ?? false, amount) });
  }
  return giveRooms(question, given, added, apply, style);
}

/**
 * Gives room to an untyped question (or its subquestions) when it is not answered in place and carries a worked
 * multi-line solution, as in lecture handouts headed 例题精讲 or 变式训练.
 */
function reserveUntypedWorkedSpace(question: Node, added?: (stem: Node, rows: number) => void, apply = true, style: AnswerSpaceStyle = "blank", amount: AnswerSpaceAmount | null = null): number {
  const asked: { question: Node; stem: Node; group?: { material?: Node; short: boolean } }[] = [];
  if (question.type === "question") {
    const stem = regionOf(question, "questionStem");
    if (stem && hasWorkedSolution(question)) asked.push({ question, stem });
  } else if (question.type === "questionGroup") {
    const group = { material: regionOf(question, "questionMaterial"), short: false };
    for (const child of regionOf(question, "subQuestionList")?.content ?? []) {
      const stem = regionOf(child, "questionStem"), own = typeof child.attrs?.typeName === "string" ? child.attrs.typeName.trim() : "";
      if (child.type === "question" && stem && !(own && answeredByType(own)) && hasWorkedSolution(child)) asked.push({ question: child, stem, group });
    }
  }
  const given: { stem: Node; rows: number }[] = [];
  for (const { question, stem, group } of asked) {
    if (question.attrs?.answerSpace === "none" || answeredInPlace(question, stem, group?.material)) continue;
    given.push({ stem, rows: answerRows(question, stem, !!group, false, amount) });
  }
  return giveRooms(question, given, added, apply, style);
}

/**
 * Room to write in, for a question copied into another paper from the question bank, the basket or the ticked
 * questions: a paper made of copies is mostly printed to be written on, and seen on screen it can be adjusted
 * question by question. Conversion keeps only the lines an original prints, so a converted question has none.
 * `typeGiven`: whether the type was set on the question or named by its section heading. A type its shape alone
 * suggests adds none: every question without choices or blanks reads as a 解答题, also one answered by circling or
 * joining on its figure. Returns how many blocks of room were added.
 */
export function reserveInsertedAnswerSpace(copy: { type?: string; attrs?: Record<string, unknown> | null; content?: unknown[] }, typeGiven: boolean): number {
  if (!typeGiven) return 0;
  const question = copy as Node;
  return reserveAnswerSpace(question, questionTypeOf({ ...questionShapeOf(question), typeName: question.attrs?.typeName }, [], null));
}

/**
 * The paper a student writes on, in PDF, Word or from the printer: room to write in, and no answers or analysis under
 * the questions (left out, collected at the end, or never written). Its worked questions that have no room in the
 * document get blank rows as a question put into another paper does, so the student has somewhere to write even under
 * a converted paper's questions, which keep only the lines their original prints. The document itself is not changed:
 * on screen it stays as the teacher keeps it, and the room it holds, added by the teacher or with the questions, is
 * used as it is. Returns the document to print, the same one when nothing was added, and where the rows went, by stem.
 */
export function studentAnswerSpace<T extends ChalkLeeDocument>(document: T, options: DocumentOutputOptions): { document: T; rooms: { stemId: string; rows: number }[] } {
  const unchanged = { document, rooms: [] };
  if (!studentAnswerSpaceApplies(document, options)) return unchanged;
  const copy = structuredClone(document);
  const rooms = reserveStudentAnswerSpace(copy, true);
  return rooms.length ? { document: copy, rooms } : unchanged;
}

/** Whether a paper put out with these options gives its worked questions room: see studentAnswerSpace. */
function studentAnswerSpaceApplies(document: ChalkLeeDocument, options: DocumentOutputOptions) {
  return options.answerSpace !== false && outputAnswerSpaceByDefault(outputSolutionsPresent(document.content), options);
}

function reserveStudentAnswerSpace(document: ChalkLeeDocument, apply: boolean): { stemId: string; rows: number }[] {
  const told = toldQuestionTypes(document, "");
  // Only rooms written into the copy take a style: on screen the editor draws them (see transientAnswerSpace.ts).
  const style = apply ? documentAnswerSpaceStyle(document) : "blank", amount = answerSpaceAmountOf(document.appearance.answerSpaceAmount);
  const rooms: { stemId: string; rows: number }[] = [];
  const push = (stem: Node, rows: number) => { if (typeof stem.attrs?.id === "string") rooms.push({ stemId: stem.attrs.id, rows }); };
  const visit = (nodes: readonly Node[]) => {
    for (const node of nodes) {
      if (node.type === "question" || node.type === "questionGroup") {
        const type = typeof node.attrs?.id === "string" ? told.get(node.attrs.id) : undefined;
        if (type) reserveAnswerSpace(node, type, push, apply, style, amount);
        else reserveUntypedWorkedSpace(node, push, apply, style, amount);
      } else if (node.content) visit(node.content);
    }
  };
  visit(document.content.content as Node[]);
  return rooms;
}

/**
 * Where the paper on screen shows the room studentAnswerSpace gives, by stem, without copying the document: the
 * student's paper and any other that prints no solutions under its questions shows what it puts out.
 */
export function studentAnswerRooms(document: ChalkLeeDocument, options: DocumentOutputOptions): { stemId: string; rows: number }[] {
  return studentAnswerSpaceApplies(document, options) ? reserveStudentAnswerSpace(document, false) : [];
}
