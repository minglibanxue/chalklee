import { CHALKLEE_ORDINARY_CATEGORY } from "@chalklee/format";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { compareQuestionTypes, courseQuestionTypeName, isChoiceTypeName, nearestSections, questionTypeChoices, questionTypeFromHeading, questionTypeOf, structuralQuestionType } from "../../../shared/questionBank/questionTypes";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeQuestionShape, chalkLeeQuestionTypeInput, readChalkLeeSection, type ChalkLeeQuestionTypeMark } from "./questionTypeMarks";

/**
 * 按题型排, in 整理: a paper put together from several, or written as the questions came, with its questions of each
 * type brought together under their section, 一、单选题 二、填空题 三、解答题.
 *
 * The paper is read in parts: a heading that names no type (第Ⅱ卷, 听力, 参考答案) at the level of the sections or above
 * ends one, and nothing moves from one part to another. In each, a section begins at a heading, or a short line such as
 * “一、选择题：本题共 8 小题”, that names a type; what follows it before its first question goes with it. The sections
 * a paper has keep their order, which differs from place to place, and so do the questions in them: a section's
 * heading says more of its questions than a type set on one, 综合题 under 解答题, or 七选五 under 阅读理解. Only a
 * question plainly answered another way leaves its section: a choice question under 解答题, as one taken from the
 * question basket into the end of a paper is, or one set as 填空题 there. Those, and the questions under no section,
 * go after the last question of the section of their type; where the part has none, one is added, written like the
 * others, before the first section whose type papers print after it. The words just before a question (阅读下面的材料)
 * go with it; a heading below the sections stays where it is. Sections typed with their numbers are numbered again.
 * A lecture keeps the order of its lesson.
 */
export type ChalkLeeTypeOrder = {
  /** The types as they will stand, first to last, each with its questions. */
  types: Array<{ type: string; count: number }>;
  /** How many questions change place: the fewest that, taken out and put back, give the new order. */
  moved: number;
  /** How many section headings are added. */
  added: number;
};

const QUESTIONS = new Set(["question", "questionGroup"]);
const CHOICE = "选择题", SINGLE_CHOICES = new Set(["单选题", "单项选择"]);
/** A line of text that opens a section as a heading would: 一、选择题：…, 第二部分 阅读理解. */
const SECTION_LINE = /^\s*(?:[一二三四五六七八九十]+\s*[、.．]|第[一二三四五六七八九十\d]+部分)/;
const CHINESE_NUMBER = /^(\s*)([一二三四五六七八九十]+)(\s*[、.．])/;
/** Level given to a section line, below every heading. */
const LINE_LEVEL = 7;

type Unit = { kind: "unit"; blocks: ProseMirrorNode[]; key: string; index: number };
type Anchor = { kind: "anchor"; block: ProseMirrorNode };
type Section = { type: string; header: ProseMirrorNode[]; stream: Array<Unit | Anchor>; level: number; added?: boolean; first?: boolean };
type Part = { head: ProseMirrorNode[]; sections: Section[]; loose: Unit[]; level: number | null };

/** How a question is answered, for the types where that tells a misplaced question: by choosing, 判断, filling in, or worked out. */
const WORKED = new Set(["解答题", "计算题", "证明题", "简答题", "论述题", "材料题", "材料分析题", "辨析题", "综合题", "应用题", "解决问题"]);
function answeredBy(type: string): string | null {
  if (isChoiceTypeName(type) || type === "不定项选择题") return CHOICE;
  return type === "判断题" || type === "填空题" ? type : WORKED.has(type) || WORKED.has(courseQuestionTypeName(type, null)) ? "解答题" : null;
}
const ownTypeOf = (node: ProseMirrorNode) => typeof node.attrs.typeName === "string" && node.attrs.typeName.trim() ? node.attrs.typeName.trim() : null;

const levelOf = (node: ProseMirrorNode) => node.type.name === "heading" ? Math.max(1, Math.min(6, Number(node.attrs.level) || 1)) : LINE_LEVEL;
/** Whether questions of type `type` belong in a section of `section`'s: 选择题 holds 单选题 and 多选题 alike. */
const fits = (section: string, type: string) => section === type || section === CHOICE && isChoiceTypeName(type);
const anchor = (block: ProseMirrorNode): Anchor => ({ kind: "anchor", block });
const unitsOf = (section: Section) => section.stream.filter((item): item is Unit => item.kind === "unit");

/** The type a block between questions opens a section of, or null. */
function sectionType(node: ProseMirrorNode, course: string | null): string | null {
  if (node.type.name === "heading") return questionTypeFromHeading(node.textContent, course);
  if (node.type.name !== "paragraph") return null;
  const text = node.textContent;
  return text.length <= 80 && SECTION_LINE.test(text) ? questionTypeFromHeading(text, course) : null;
}

/** Whether a block is, or holds, a question of a kind such as 例题. */
function kinded(node: ProseMirrorNode) {
  let found = false;
  const look = (child: ProseMirrorNode) => {
    if (found) return false;
    if (!QUESTIONS.has(child.type.name)) return true;
    const category = child.attrs.category;
    if (typeof category === "number" && category !== CHALKLEE_ORDINARY_CATEGORY) found = true;
    return false;
  };
  if (look(node)) node.descendants(look);
  return found;
}

/** A piece of knowledge on the paper, by the ids of its first and last top-level block. */
export type ChalkLeeTypeOrderKnowledge = { id: string; lastId: string };

/**
 * Whether the document is a lecture: its knowledge, or a question of a kind such as 例题, stands in its lesson, outside
 * the sections of a type. A paper may set a few of its questions apart with a kind of their own, or put a 注意 among
 * them, and stays a paper.
 */
function isLecture(doc: ProseMirrorNode, parts: Part[], knowledge: readonly ChalkLeeTypeOrderKnowledge[]) {
  const sectioned = new Set<ProseMirrorNode>();
  for (const part of parts) for (const section of part.sections) {
    if (!section.type) continue;
    for (const block of section.header) sectioned.add(block);
    for (const item of section.stream) for (const block of item.kind === "unit" ? item.blocks : [item.block]) sectioned.add(block);
  }
  const blocks: ProseMirrorNode[] = [], index = new Map<string, number>();
  doc.forEach(node => {
    if (typeof node.attrs.id === "string") index.set(node.attrs.id, blocks.length);
    blocks.push(node);
  });
  const outside = (node: ProseMirrorNode) => !sectioned.has(node);
  return blocks.some(node => outside(node) && kinded(node)) || knowledge.some(piece => {
    const from = index.get(piece.id), to = index.get(piece.lastId);
    return from !== undefined && to !== undefined && blocks.slice(from, to + 1).some(outside);
  });
}

/** Reads a paper into its parts, each question with its type. */
function readParts(doc: ProseMirrorNode, course: string | null, marks: ReadonlyMap<string, ChalkLeeQuestionTypeMark> | null) {
  let part: Part = { head: [], sections: [], loose: [], level: null };
  const parts = [part];
  const sections: string[] = [];
  let pending: ProseMirrorNode[] = [];
  let index = 0;
  // A heading numbered as the sections are, 二、填数与算式谜, is a section of a type not known: its questions stay.
  const levels = new Set<number>();
  doc.forEach(node => { if (sectionType(node, course)) levels.add(levelOf(node)); });
  const opens = (node: ProseMirrorNode): string | null => {
    const type = sectionType(node, course), text = node.textContent;
    if (type || !levels.has(levelOf(node)) || !CHINESE_NUMBER.test(text)) return type;
    return node.type.name === "heading" || node.type.name === "paragraph" && text.length <= 40 ? "" : null;
  };
  const section = () => part.sections[part.sections.length - 1] ?? null;
  // Whether the place being read, the last section or the part before its sections, has a question yet.
  const started = () => { const last = section(); return last ? unitsOf(last).length > 0 : part.loose.length > 0; };
  // What came after the last question stays after it.
  const settle = () => {
    if (!pending.length) return;
    const last = section();
    if (last) last.stream.push(...pending.map(anchor));
    else part.loose[part.loose.length - 1].blocks.push(...pending);
    pending = [];
  };
  const typeOf = (node: ProseMirrorNode) => marks?.get(String(node.attrs.id ?? ""))?.type ?? questionTypeOf(chalkLeeQuestionTypeInput(node, doc), nearestSections(sections), course);
  // Under no section a question goes with the others of its type; a group whose type is only that it has parts goes
  // with the worked questions.
  const looseKey = (node: ProseMirrorNode) => {
    const type = typeOf(node), grouped = courseQuestionTypeName("综合题", course);
    return !ownTypeOf(node) && type === grouped ? courseQuestionTypeName("解答题", course) : type;
  };
  // In a section, a question stays unless it is plainly answered another way.
  // In a section, a question stays unless it is plainly answered another way: one with choices under 填空题, 判断题
  // or the worked questions. A type set on it by a model, 填空题 for a worked question with blanks, does not say so.
  const keyIn = (section: string, node: ProseMirrorNode) => {
    const here = answeredBy(section), own = ownTypeOf(node), shape = chalkLeeQuestionShape(node);
    if (node.type.name === "questionGroup" || !here || here === CHOICE || !shape.options || own && !isChoiceTypeName(own)) return section;
    return own ? courseQuestionTypeName(own, course) : structuralQuestionType(shape, course);
  };
  const open = (type: string, node: ProseMirrorNode, level: number) => {
    part.level ??= level;
    part.sections.push({ type, header: [node], stream: [], level });
  };
  doc.forEach(node => {
    const name = node.type.name;
    if (name === "heading" || name === "paragraph") readChalkLeeSection(sections, node);
    else if (name === "box") node.forEach(child => readChalkLeeSection(sections, child));
    if (QUESTIONS.has(name)) {
      const last = section();
      const unit: Unit = { kind: "unit", blocks: [...pending, node], key: last ? keyIn(last.type, node) : looseKey(node), index: index++ };
      pending = [];
      if (last) last.stream.push(unit); else part.loose.push(unit);
      return;
    }
    const type = opens(node), level = levelOf(node);
    const deeper = part.level !== null && level > part.level;
    if (!started()) {
      // Before the first question of a section, what follows its heading is its own: 本题共 8 小题.
      if (type !== null && !deeper) open(type, node, level);
      else (section()?.header ?? part.head).push(node);
      return;
    }
    if (type !== null && !deeper) { settle(); open(type, node, level); return; }
    if (name === "heading" && !deeper) {
      // A heading naming no type at the sections' level or above ends the part.
      settle();
      part = { head: [node], sections: [], loose: [], level: null };
      parts.push(part);
      return;
    }
    if (name === "heading") { settle(); section()!.stream.push(anchor(node)); return; }
    pending.push(node);
  });
  settle();
  return parts;
}

/** 一 … 九十九. */
function chineseNumber(value: number): string {
  const digits = "零一二三四五六七八九";
  if (value < 10) return digits[value];
  const tens = Math.floor(value / 10), ones = value % 10;
  return `${tens === 1 ? "" : digits[tens]}十${ones ? digits[ones] : ""}`;
}
function chineseValue(text: string): number | null {
  const digits = "零一二三四五六七八九";
  if (/^[一二三四五六七八九]$/.test(text)) return digits.indexOf(text);
  const match = /^([二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(text);
  return match ? (match[1] ? digits.indexOf(match[1]) : 1) * 10 + (match[2] ? digits.indexOf(match[2]) : 0) : null;
}

/** Which of two types papers of the course print first: in the order the course lists them, else the usual order. */
function printedBefore(left: string, right: string, course: string | null) {
  const listed = questionTypeChoices(course), at = listed.indexOf(left), other = listed.indexOf(right);
  return at >= 0 && other >= 0 ? at - other : compareQuestionTypes(left, right);
}

/**
 * Places each question of a part in its section, adding the sections it lacks. New sections stand as their questions
 * first came, those answered by choosing, 判断, filling in or working out in the order of the course; among the
 * sections the part has, before the first of these that the course prints after them, or where their questions were.
 */
function arrange(part: Part, level: number, course: string | null): Section[] {
  const sections = part.sections.map(section => ({ ...section, stream: [...section.stream] }));
  const moving: Unit[] = [...part.loose];
  const loose = new Set(part.loose);
  for (const section of sections) section.stream = section.stream.filter(item => {
    if (item.kind === "unit" && item.key !== section.type) { moving.push(item); return false; }
    return true;
  });
  moving.sort((left, right) => left.index - right.index);
  // A choice question that does not say whether one choice is correct or several makes the section 选择题, which
  // holds both; where the paper has only a 单选题 section, it goes there.
  const open = moving.some(unit => unit.key === CHOICE);
  const fresh: Section[] = [];
  const place = (section: Section, unit: Unit) => {
    // After the section's last question, before what follows it.
    let at = section.stream.length;
    if (unitsOf(section).length) while (section.stream[at - 1]?.kind === "anchor") at--;
    section.stream.splice(at, 0, unit);
  };
  for (const unit of moving) {
    const named = open && isChoiceTypeName(unit.key) ? CHOICE : unit.key, by = answeredBy(unit.key);
    let home = sections.find(section => section.type === unit.key) ?? sections.find(section => fits(section.type, unit.key))
      ?? (unit.key === CHOICE ? sections.find(section => SINGLE_CHOICES.has(section.type)) : undefined)
      ?? (by && by !== CHOICE ? sections.find(section => answeredBy(section.type) === by) : undefined)
      ?? fresh.find(section => section.type === named);
    if (!home) fresh.push(home = { type: named, header: [], stream: [], level: part.level ?? level, added: true, first: loose.has(unit) });
    place(home, unit);
  }
  const slots = fresh.flatMap((section, at) => answeredBy(section.type) ? [at] : []);
  const ordered = slots.map(at => fresh[at]).sort((left, right) => printedBefore(left.type, right.type, course));
  slots.forEach((at, index) => { fresh[at] = ordered[index]; });
  let start = 0;
  for (const section of fresh) {
    let at = -1;
    if (answeredBy(section.type)) {
      at = sections.findIndex(other => !other.added && answeredBy(other.type) && printedBefore(section.type, other.type, course) < 0);
      if (at < 0) {
        const last = sections.map(other => !other.added && answeredBy(other.type) !== null).lastIndexOf(true);
        if (last >= 0) at = last + 1;
      }
    }
    if (at < 0) at = section.first ? start : sections.length;
    sections.splice(at, 0, section);
    if (at <= start) start = at + 1;
  }
  return sections;
}

/** The fewest questions to take out and put back for `indexes` to read in order: all but the longest run that already does. */
function movedCount(indexes: readonly number[]) {
  const tails: number[] = [];
  for (const value of indexes) {
    let low = 0, high = tails.length;
    while (low < high) { const middle = (low + high) >> 1; if (tails[middle] < value) low = middle + 1; else high = middle; }
    tails[low] = value;
  }
  return indexes.length - tails.length;
}

type Planned = { order: ChalkLeeTypeOrder; build(createId: () => string): ProseMirrorNode[] };

function plan(doc: ProseMirrorNode, course: string | null, marks: ReadonlyMap<string, ChalkLeeQuestionTypeMark> | null,
  knowledge: readonly ChalkLeeTypeOrderKnowledge[]): Planned | null {
  const parts = readParts(doc, course, marks);
  if (!parts.some(part => part.loose.length || part.sections.some(section => unitsOf(section).length)) || isLecture(doc, parts, knowledge)) return null;
  const arranged = parts.map(part => {
    const boundary = part.head.find(block => block.type.name === "heading");
    return arrange(part, boundary ? Math.min(6, levelOf(boundary) + 1) : 2, course);
  });
  // A part whose questions already stand by type is left as it is, even without section headings.
  const partMoved = arranged.map(sections => movedCount(sections.flatMap(section => unitsOf(section).map(unit => unit.index))));
  const moved = partMoved.reduce((sum, count) => sum + count, 0);
  const types: ChalkLeeTypeOrder["types"] = [];
  for (const section of arranged.flat()) {
    const count = unitsOf(section).length, listed = types.find(item => item.type === section.type);
    if (!count || !section.type) continue;
    if (listed) listed.count += count; else types.push({ type: section.type, count });
  }
  const added = arranged.reduce((sum, sections, at) => sum + (partMoved[at] ? sections.filter(section => section.added).length : 0), 0);
  return { order: { types, moved, added }, build: createId => build(doc, parts, arranged.map((sections, at) => partMoved[at] ? sections : null), createId) };
}

/** The paper's blocks with each part that changes, `arranged`, in its new order; null keeps a part as it is. */
function build(doc: ProseMirrorNode, parts: Part[], arranged: Array<Section[] | null>, createId: () => string) {
  // New sections are written as the paper writes its others: a heading of their level, typed with a number unless
  // headings of that level are numbered by themselves.
  const template = parts.flatMap(part => part.sections)[0]?.header[0] ?? null;
  const numbering = (doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.headingNumbering;
  const numberOf = (section: Section) => {
    const match = section.header[0] ? CHINESE_NUMBER.exec(section.header[0].textContent) : null;
    return match ? chineseValue(match[2]) : null;
  };
  // Numbers typed by hand, 一、 二、, are written again in the new order: across the paper where they ran on from part
  // to part, else part by part.
  const original = parts.map(part => part.sections.map(numberOf).filter((value): value is number => value !== null));
  const all = original.flat();
  const across = all.every((value, at) => at === 0 || value === all[at - 1] + 1);
  let next = all[0] ?? 1;
  const blocks: ProseMirrorNode[] = [];
  parts.forEach((part, at) => {
    blocks.push(...part.head);
    if (!across) next = original[at][0] ?? 1;
    const sections = arranged[at];
    if (!sections) for (const unit of part.loose) blocks.push(...unit.blocks);
    const level = sections?.find(section => section.added)?.level ?? 2;
    const numbered = part.sections.length ? original[at].length > 0
      : template ? CHINESE_NUMBER.test(template.textContent) : !(numbering && level >= (numbering.fromLevel ?? 2));
    for (const section of sections ?? part.sections) {
      let header = section.header;
      const counted = numbered && (section.added || numberOf(section) !== null);
      if (section.added) header = [newHeader(doc, section, template, counted ? chineseNumber(next) : null, createId)];
      else if (counted) header = [renumbered(doc, header[0], chineseNumber(next)), ...header.slice(1)];
      if (counted) next++;
      blocks.push(...header);
      for (const item of section.stream) blocks.push(...(item.kind === "unit" ? item.blocks : [item.block]));
    }
  });
  return blocks;
}

/** A section heading for a type the part lacks, written as its others are. */
function newHeader(doc: ProseMirrorNode, section: Section, template: ProseMirrorNode | null, number: string | null, createId: () => string) {
  const schema = doc.type.schema;
  const words = `${number ? `${number}、` : ""}${section.type}`;
  if (template) {
    const marks = template.firstChild?.isText ? template.firstChild.marks : [];
    const attrs = { ...template.attrs, id: createId(), ...("numberLength" in template.attrs ? { numberLength: null } : {}) };
    return template.type.create(attrs, schema.text(words, marks));
  }
  return schema.nodes.heading.create({ id: createId(), level: Math.max(1, Math.min(6, section.level)) }, schema.text(words));
}

/** A section heading whose number is typed by hand, written anew: 三、 → 二、. */
function renumbered(doc: ProseMirrorNode, node: ProseMirrorNode, number: string) {
  const first = node.firstChild, match = CHINESE_NUMBER.exec(node.textContent);
  if (!first?.isText || !match || match[2] === number || first.text!.length < match[1].length + match[2].length) return node;
  const content = Fragment.from(doc.type.schema.text(`${match[1]}${number}`, first.marks)).append(node.content.cut(match[1].length + match[2].length));
  const split = node.attrs.numberLength;
  const attrs = typeof split === "number" && split > 0 ? { ...node.attrs, numberLength: split + number.length - match[2].length } : node.attrs;
  return node.type.create(attrs, content, node.marks);
}

const orders = new WeakMap<ProseMirrorNode, Map<string, ChalkLeeTypeOrder | null>>();

/** What 按题型排 would do to the paper; null for a lecture or a paper without questions. */
export function chalkLeeTypeOrder(doc: ProseMirrorNode, course: string | null, marks: ReadonlyMap<string, ChalkLeeQuestionTypeMark> | null = null,
  knowledge: readonly ChalkLeeTypeOrderKnowledge[] = []): ChalkLeeTypeOrder | null {
  let byCourse = orders.get(doc);
  if (!byCourse) orders.set(doc, byCourse = new Map());
  const key = `${course ?? ""}\n${knowledge.map(piece => `${piece.id} ${piece.lastId}`).join("\n")}`;
  if (!byCourse.has(key)) byCourse.set(key, plan(doc, course, marks, knowledge)?.order ?? null);
  return byCourse.get(key)!;
}

/** The paper with its questions brought together by type, in one step that a single undo takes back; null when nothing moves. */
export function chalkLeeTypeOrderTransaction(state: EditorState, course: string | null, marks: ReadonlyMap<string, ChalkLeeQuestionTypeMark> | null = null,
  knowledge: readonly ChalkLeeTypeOrderKnowledge[] = [], createId: () => string = () => `node_${crypto.randomUUID()}`): Transaction | null {
  const planned = plan(state.doc, course, marks, knowledge);
  if (!planned?.order.moved) return null;
  const before: ProseMirrorNode[] = [];
  state.doc.forEach(node => { before.push(node); });
  const after = planned.build(createId);
  let start = 0, from = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) from += before[start++].nodeSize;
  let endBefore = before.length, endAfter = after.length, to = state.doc.content.size;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) to -= before[--endBefore].nodeSize, endAfter--;
  // The caret stays in the question it was in, wherever that goes.
  const { $head } = state.selection;
  const holder = $head.depth > 0 ? $head.node(1) : null, offset = $head.depth > 0 ? $head.pos - $head.before(1) : 0;
  const transaction = state.tr.replaceWith(from, to, Fragment.fromArray(after.slice(start, endAfter)));
  let caret: number | null = null;
  if (holder) transaction.doc.forEach((node, at) => { if (caret === null && node === holder) caret = at + offset; });
  const $caret = transaction.doc.resolve(Math.min(caret ?? from, transaction.doc.content.size));
  transaction.setSelection($caret.parent.inlineContent ? TextSelection.create(transaction.doc, $caret.pos) : Selection.near($caret));
  return closeHistory(transaction);
}

