import { isChalkLeeNumberedCategory } from "@chalklee/format";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { markerMatch, type MarkerRuleSet, type RuleLine, type RuleLineKind } from "../../../shared/conversion/markerRules";
import { knowledgeKindOf } from "../../../shared/questionBank/knowledge";
import { CHALKLEE_ANSWERS_PLACED, chalkLeePlaceAnswersOfMade, chalkLeePlacedAnswers } from "./answerPlacing";
import { CHALKLEE_PRINTED_NUMBERS_KEPT } from "./fixedNumberRuns";
import { CHALKLEE_QUESTION_KIND_CHOSEN } from "./questionCategoryCursor";
import {
  chalkLeeJoinMarkedSolution, chalkLeeLineText, chalkLeeMakeMissedQuestions, chalkLeeMissedQuestions, chalkLeeQuestionAsWords, type ChalkLeeLineMark, type ChalkLeeLineMarks
} from "./questionMarking";
import { chalkLeeQuestionShownLabels } from "./questionNames";
import { followedBy, kindsNamed } from "./wordsToQuestions";

/**
 * 按规则识别: the teacher's markers applied to a document as it stands, whoever read it first. Only what a marker says
 * changes: words it opens become questions, a question holding another is parted, a solution left in a stem or after its
 * question goes where it belongs, and a title or a line that is no question stops being one. Everything else, with the
 * formulas, tags and edits already there, stays as it is; blocks are moved, not written again.
 */

const newId = () => `node_${crypto.randomUUID()}`;
const ORDER = ["heading", "ignore", "question", "answer", "analysis"] as const;
const isQuestion = (node: ProseMirrorNode | null | undefined) => node?.type.name === "question";
const isBlank = (node: ProseMirrorNode) => node.type.name === "paragraph" && !chalkLeeLineText(node).trim();

/** The markers as they read a line: one that says it is no question comes before those that say it is. */
function lineMarks(set: MarkerRuleSet): ChalkLeeLineMarks {
  const rules = ORDER.flatMap(kind => set.rules.filter(rule => rule.kind === kind));
  return text => {
    const words = text.trimStart(), skipped = text.length - words.length;
    const numbered = /^\d{1,3}\s*[.．、]\s*/.exec(words)?.[0].length ?? 0;
    for (const rule of rules) {
      const found = markerMatch(rule, words) ?? (rule.kind === "ignore" && numbered ? markerMatch(rule, words.slice(numbered)) : null);
      if (!found) continue;
      const mark: ChalkLeeLineMark = { kind: rule.kind, length: skipped + found.length };
      if (rule.kind === "heading") mark.level = rule.level ?? 2;
      if (rule.kind === "question" && !rule.prefix.trim() && rule.number !== "none") mark.bare = true;
      return mark;
    }
    return null;
  };
}

type Section = "stem" | "option" | "answer" | "analysis";
interface Entry { section: Section; node: ProseMirrorNode; option?: ProseMirrorNode; /** The first of its part. */ first: boolean }

const SECTIONS: Record<string, Section> = { questionStem: "stem", questionAnswer: "answer", questionAnalysis: "analysis" };

/** The blocks of a question in the order they are printed. */
function entriesOf(question: ProseMirrorNode): Entry[] {
  const entries: Entry[] = [];
  question.forEach(part => {
    if (part.type.name === "optionGroup") part.forEach(option => option.forEach((node, _offset, index) => { entries.push({ section: "option", node, option, first: index === 0 }); }));
    const section = SECTIONS[part.type.name];
    if (section) part.forEach((node, _offset, index) => { entries.push({ section, node, first: index === 0 }); });
  });
  return entries;
}

function prefixed(node: ProseMirrorNode, prefix: string): ProseMirrorNode[] {
  const { schema } = node.type;
  return node.type.name === "paragraph" ? [node.copy(Fragment.from(schema.text(prefix)).append(node.content))]
    : [schema.nodes.paragraph.create({ id: newId() }, schema.text(prefix)), node];
}

/** The end of a question as words again, its options' letters and the labels of its solution printed in them. */
const entriesAsWords = (entries: readonly Entry[]) => entries.filter(({ node }) => !isBlank(node)).flatMap(({ section, node, option, first }) =>
  first && section === "option" ? prefixed(node, `${String(option!.attrs.label ?? "")}．`)
    : first && section === "answer" ? prefixed(node, "【答案】")
    : first && section === "analysis" ? prefixed(node, "【解析】") : [node]);

/** A question with its blocks where the markers put them, and the words after it from the line that is no longer its own. */
function reparted(question: ProseMirrorNode, marks: ChalkLeeLineMarks, parting: boolean): { question: ProseMirrorNode; after: ProseMirrorNode[] } | null {
  const entries = entriesOf(question), { schema } = question.type;
  const markOf = ({ node }: Entry) => node.isTextblock ? marks(chalkLeeLineText(node)) : null;
  const opening = entries.findIndex(({ node }) => node.isTextblock && !isBlank(node));
  const cut = parting && opening >= 0 ? entries.findIndex((entry, index) => {
    const mark = index > opening ? markOf(entry) : null;
    return mark?.kind === "heading" || mark?.kind === "question" && (!mark.bare || entry.section === "stem" || entry.section === "option");
  }) : -1;
  const own = cut < 0 ? entries : entries.slice(0, cut);
  const options = new Map<ProseMirrorNode, ProseMirrorNode[]>();
  const parts: Record<"stem" | "answer" | "analysis", ProseMirrorNode[]> = { stem: [], answer: [], analysis: [] };
  let moved = cut >= 0, sent: "answer" | "analysis" | null = null, before: Entry | null = null;
  own.forEach((entry, index) => {
    if (before?.section !== entry.section || before.option !== entry.option) sent = null;
    before = entry;
    const mark = index > opening ? markOf(entry) : null;
    if (mark?.kind === "answer" || mark?.kind === "analysis") sent = mark.kind === entry.section ? null : mark.kind;
    if (entry.option && !options.has(entry.option)) options.set(entry.option, []);
    if (sent) { parts[sent].push(entry.node); moved = true; }
    else if (entry.option) options.get(entry.option)!.push(entry.node);
    else parts[entry.section as "stem"].push(entry.node);
  });
  if (!moved) return null;
  const filled = (nodes: readonly ProseMirrorNode[]) => {
    const kept = nodes.some(node => !isBlank(node)) ? nodes.filter(node => !isBlank(node)) : nodes;
    return kept.length ? [...kept] : [schema.nodes.paragraph.create({ id: newId() })];
  };
  const children: ProseMirrorNode[] = [], had = new Map<string, ProseMirrorNode>();
  question.forEach(part => { had.set(part.type.name, part); });
  children.push(had.get("questionStem")!.copy(Fragment.fromArray(filled(parts.stem))));
  if (options.size) children.push(had.get("optionGroup")!.copy(Fragment.fromArray([...options].map(([option, nodes]) => option.copy(Fragment.fromArray(filled(nodes)))))));
  if (had.has("answerLines")) children.push(had.get("answerLines")!);
  for (const [section, type] of [["answer", "questionAnswer"], ["analysis", "questionAnalysis"]] as const) {
    const nodes = parts[section];
    if (nodes.length) children.push(had.has(type) ? had.get(type)!.copy(Fragment.fromArray(filled(nodes))) : schema.nodes[type].create({ id: newId() }, filled(nodes)));
  }
  const made = question.copy(Fragment.fromArray(children));
  made.check();
  return { question: made, after: cut < 0 ? [] : entriesAsWords(entries.slice(cut)) };
}

interface Place { node: ProseMirrorNode; position: number; previous: ProseMirrorNode | null }

/** The blocks of the document and of its frames, from the last one back, so a change leaves those before it in place. */
function blocksBackward(doc: ProseMirrorNode): Place[] {
  const places: Place[] = [];
  const visit = (parent: ProseMirrorNode, start: number) => {
    let previous: ProseMirrorNode | null = null;
    parent.forEach((node, offset) => {
      places.push({ node, position: start + offset, previous });
      if (node.type.name === "box") visit(node, start + offset + 1);
      if (!isBlank(node)) previous = node;
    });
  };
  visit(doc, 0);
  return places.reverse();
}

/** What the markers say of a question's first line, read as the paper prints it, with its number, or its words alone. */
function openingMark(question: ProseMirrorNode, label: string | null | undefined, marks: ChalkLeeLineMarks) {
  const first = entriesOf(question).find(({ section, node }) => section === "stem" && node.isTextblock && !isBlank(node));
  const words = first ? chalkLeeLineText(first.node).trimStart() : "";
  return label ? marks(`${label}${/^\d+$/.test(label) ? "．" : " "}${words}`) ?? marks(words) : marks(words);
}

const asHeading = (node: ProseMirrorNode, level: number | undefined) =>
  node.type.schema.nodes.heading.create({ ...node.attrs, level, listType: null, listStart: null }, node.content, node.marks);

/** Questions parted, and those a marker says are none written out as words. */
function questionsReparted(state: EditorState, marks: ChalkLeeLineMarks) {
  const transaction = state.tr, labels = chalkLeeQuestionShownLabels(state.doc);
  for (const { node, position, previous } of blocksBackward(state.doc)) {
    if (node.type.name === "questionGroup") {
      // What a passage's questions hold is put in its place; the group itself stays whole.
      const inner: Array<{ child: ProseMirrorNode; at: number }> = [];
      node.descendants((child, offset) => {
        if (isQuestion(child)) inner.push({ child, at: position + 1 + offset });
        return !child.isTextblock && !isQuestion(child);
      });
      for (const { child, at } of inner.reverse()) {
        const made = reparted(child, marks, false);
        if (made) transaction.replaceWith(at, at + child.nodeSize, made.question);
      }
      continue;
    }
    if (!isQuestion(node)) continue;
    const label = labels.get(String(node.attrs.id)), mark = openingMark(node, label, marks);
    // A line numbered as no question, or an unnumbered one that is the solution of the question before it.
    if (mark?.kind === "heading" || mark?.kind === "ignore" || !label && isQuestion(previous) && (mark?.kind === "answer" || mark?.kind === "analysis")) {
      const words = chalkLeeQuestionAsWords(node, labels);
      if (words && mark.kind === "heading" && words[0].type.name === "paragraph") words[0] = asHeading(words[0], mark.level);
      if (words) transaction.replaceWith(position, position + node.nodeSize, words);
      continue;
    }
    const made = reparted(node, marks, true);
    if (made) transaction.replaceWith(position, position + node.nodeSize, [made.question, ...made.after]);
  }
  return transaction;
}

/** Titles set. A frame holds none: they come out of words set as knowledge, and stay words in a frame with its own title. */
function headingsSet(state: EditorState, marks: ChalkLeeLineMarks, frames: ReadonlySet<string>) {
  const transaction = state.tr;
  const heading = (node: ProseMirrorNode) => {
    const mark = node.type.name === "paragraph" ? marks(chalkLeeLineText(node)) : null;
    return mark?.kind === "heading" ? asHeading(node, mark.level) : null;
  };
  const places: Array<{ node: ProseMirrorNode; position: number }> = [];
  state.doc.forEach((node, position) => { places.push({ node, position }); });
  for (const { node, position } of places.reverse()) {
    const made = frames.has(String(node.attrs.id)) ? partedFrame(node, heading) : heading(node);
    if (made) transaction.replaceWith(position, position + node.nodeSize, made);
  }
  return transaction;
}

function solutionsJoined(state: EditorState, marks: ChalkLeeLineMarks) {
  const transaction = state.tr;
  for (const { node, position } of blocksBackward(state.doc)) if (isQuestion(node)) chalkLeeJoinMarkedSolution(transaction, position, marks);
  return transaction;
}

/** A frame of words with the blocks `out` gives taken out of it, what is left before and after them still framed; null where it gives none. */
function partedFrame(frame: ProseMirrorNode, out: (child: ProseMirrorNode) => ProseMirrorNode | null): ProseMirrorNode[] | null {
  const parts: Array<ProseMirrorNode | ProseMirrorNode[]> = [];
  frame.forEach(child => {
    const alone = out(child), last = parts[parts.length - 1];
    if (alone) parts.push(alone);
    else if (Array.isArray(last)) last.push(child);
    else parts.push([child]);
  });
  if (!parts.some(part => !Array.isArray(part))) return null;
  let framed = 0;
  return parts.flatMap(part => !Array.isArray(part) ? [part]
    : part.every(isBlank) ? [] : [frame.type.create({ ...frame.attrs, ...(framed++ ? { id: newId() } : {}) }, part)]);
}

/** Words set as knowledge with no title of their own, which now turn out to hold questions: the questions come out. */
function questionsUnframed(state: EditorState, frames: ReadonlySet<string>) {
  const transaction = state.tr;
  for (const { node, position } of blocksBackward(state.doc)) {
    const made = frames.has(String(node.attrs.id)) ? partedFrame(node, child => isQuestion(child) || child.type.name === "questionGroup" ? child : null) : null;
    if (made) transaction.replaceWith(position, position + node.nodeSize, made);
  }
  return transaction;
}

/**
 * The questions counted by their place keep the number they printed: one without a number, put in before them, takes a
 * place too. Those of a kind numbered apart go on counting.
 */
function numbersKept(before: ProseMirrorNode, state: EditorState) {
  const transaction = state.tr, was = chalkLeeQuestionShownLabels(before), now = chalkLeeQuestionShownLabels(state.doc);
  for (const { node, position } of blocksBackward(state.doc)) {
    if (!isQuestion(node) && node.type.name !== "questionGroup" || node.attrs.number?.mode !== "auto" || isChalkLeeNumberedCategory(node.attrs.category)) continue;
    const id = String(node.attrs.id), label = was.get(id);
    if (label && now.get(id) !== label) transaction.setNodeMarkup(position, undefined, { ...node.attrs, number: { ...node.attrs.number, mode: "fixed", label } });
  }
  return transaction;
}

/** What the markers make of a document, in one undoable step; null where they change nothing. */
export function chalkLeeRulesTransaction(state: EditorState, set: MarkerRuleSet): Transaction | null {
  const marks = lineMarks(set), transaction = state.tr;
  const frames = new Set<string>();
  state.doc.forEach(node => {
    if (node.type.name === "box" && !String(node.attrs.label ?? "").trim() && knowledgeKindOf(node.toJSON()) !== null) frames.add(String(node.attrs.id));
  });
  // Each stage reads the document the one before it left.
  const now = () => EditorState.create({ doc: transaction.doc });
  const then = (next: Transaction | null) => { for (const step of next?.steps ?? []) transaction.step(step); };
  if (set.rules.length) {
    then(questionsReparted(now(), marks));
    then(headingsSet(now(), marks, frames));
    then(solutionsJoined(now(), marks));
  }
  const reading = now(), making = reading.tr;
  const made = chalkLeeMakeMissedQuestions(making, chalkLeeMissedQuestions(reading.doc, undefined, marks), undefined, marks);
  then(making);
  // An answer the conversion left waiting for one of them goes into it.
  const placing = now().tr;
  if (chalkLeePlaceAnswersOfMade(placing, made)) {
    then(placing);
    transaction.setMeta(CHALKLEE_ANSWERS_PLACED, chalkLeePlacedAnswers(placing));
  }
  // The words after a question just made can be its solution as well.
  if (made.length && set.rules.length) then(solutionsJoined(now(), marks));
  if (made.length && frames.size) then(questionsUnframed(now(), frames));
  if (made.length) {
    const after = EditorState.create({ doc: transaction.doc, selection: transaction.selection });
    followedBy(transaction, kindsNamed(state.doc, after, new Set(made)));
  }
  then(numbersKept(state.doc, now()));
  if (!transaction.docChanged || transaction.doc.eq(state.doc)) return null;
  return closeHistory(transaction).setMeta(CHALKLEE_PRINTED_NUMBERS_KEPT, true).setMeta(CHALKLEE_QUESTION_KIND_CHOSEN, true);
}

/** A line of the document as the markers leave it. `id` is its block's, which the paper before the change has too. */
export interface ChalkLeeRuleLine extends RuleLine { id: string; changed?: boolean }

/** The words of a line as the list shows them: formulas as $…$, a picture or a table by its name. */
function shownWords(node: ProseMirrorNode): string {
  if (node.isTextblock) {
    let text = "";
    node.forEach(child => {
      text += child.isText ? child.text! : child.type.name === "mathInline" ? `$${child.attrs.latex}$` : child.type.name === "imageInline" ? "［图片］"
        : child.type.name === "blank" ? "____" : child.type.name === "hardBreak" ? " " : "";
    });
    return text.trim();
  }
  return node.type.name === "blockMath" ? `$${node.attrs.latex}$` : node.type.name === "table" ? "［表格］" : node.type.name === "image" || node.type.name === "graphic" ? "［图片］" : "";
}

/** Every line of a document with what it is, in order, as the panel lists an original's. */
export function chalkLeeRuleLines(doc: ProseMirrorNode, set?: MarkerRuleSet): ChalkLeeRuleLine[] {
  const lines: ChalkLeeRuleLine[] = [], labels = chalkLeeQuestionShownLabels(doc), marks = set && lineMarks(set);
  const add = (node: ProseMirrorNode, kind: RuleLineKind, more: Partial<ChalkLeeRuleLine> = {}, prefix = "") => {
    const text = shownWords(node);
    if (text || prefix) lines.push({ id: String(node.attrs.id ?? ""), text: `${prefix}${text}`, kind, ...more });
  };
  const question = (node: ProseMirrorNode) => {
    let opened = false;
    const label = labels.get(String(node.attrs.id)) ?? "";
    for (const { section, node: block, option, first } of entriesOf(node)) {
      const opening: boolean = !opened && section === "stem" && Boolean(shownWords(block));
      opened ||= opening;
      add(block, opening ? "question" : section, opening ? { label } : {}, section === "option" && first ? `${String(option!.attrs.label ?? "")}．` : "");
    }
  };
  const visit = (parent: ProseMirrorNode) => parent.forEach(node => {
    const name = node.type.name;
    if (name === "question") question(node);
    else if (name === "questionGroup") node.forEach(part => {
      if (part.type.name === "questionMaterial") part.forEach(block => add(block, "stem"));
      else if (part.type.name === "subQuestionList") part.forEach(child => child.type.name === "questionMaterial" ? child.forEach(block => add(block, "stem")) : question(child));
      else if (part.type.name === "optionGroup") part.forEach(option => option.forEach((block, _offset, index) => add(block, "option", {}, index ? "" : `${String(option.attrs.label ?? "")}．`)));
      else part.forEach(block => add(block, part.type.name === "questionAnswer" ? "answer" : "analysis"));
    });
    else if (name === "box") visit(node);
    else add(node, name === "heading" ? "heading" : node.isTextblock && marks?.(chalkLeeLineText(node))?.kind === "ignore" ? "ignore" : "paragraph");
  });
  visit(doc);
  return lines;
}

/** The document as the markers would leave it: its lines, which of them change, and how many questions it then has. */
export function chalkLeeRulesPreview(state: EditorState, set: MarkerRuleSet): { lines: ChalkLeeRuleLine[]; questions: number } {
  const transaction = chalkLeeRulesTransaction(state, set);
  const doc = transaction ? state.applyTransaction(transaction).state.doc : state.doc;
  const before = new Map(chalkLeeRuleLines(state.doc, set).map(line => [line.id, line.kind]));
  const lines = chalkLeeRuleLines(doc, set).map(line => transaction && before.get(line.id) !== line.kind ? { ...line, changed: true } : line);
  let questions = 0;
  const count = (parent: ProseMirrorNode) => parent.forEach(node => { if (node.type.name === "box") count(node); else if (isQuestion(node) || node.type.name === "questionGroup") questions++; });
  count(doc);
  return { lines, questions };
}
