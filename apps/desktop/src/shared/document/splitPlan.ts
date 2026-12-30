import { chalkLeeQuestionCounter, chalkLeeQuestionLabelValue, type ChalkLeeDocument } from "@chalklee/format";
import { chalkLeeHeadingLevelName } from "./specialParagraphs";
import { startsChalkLeeColumn } from "./columnStart";

type Node = { type?: string; attrs?: Record<string, unknown>; content?: Node[]; text?: string };

/** A top-level block of a ChalkLee as the split dialog lists it. */
export interface SplitBlock {
  id: string;
  kind: "heading" | "divider" | "pageBreak" | "question" | "content";
  /** Heading level, 1–6. */
  level?: number;
  /** What the block says, shortened: a heading's words, a question's number and stem. */
  text: string;
  /** Questions in it: 1 for a question or group, those in a box. */
  questions: number;
  /** The first and last printed question numbers in it, when they are numbers. */
  numbers?: [string, string];
  /** The document's own title, the heading it opens with; not a place to split. */
  title?: boolean;
}

/** A part as it will be written: its blocks, name and what it holds. */
export interface SplitPartPlan {
  firstId: string;
  lastId: string;
  name: string;
  questions: number;
  numbers?: [string, string];
}

const plain = (node: Node | undefined): string => {
  if (!node) return "";
  if (node.type === "text") return String(node.text ?? "");
  if (node.type === "mathInline" || node.type === "mathBlock") return String(node.attrs?.latex ?? "");
  if (node.type === "blank") return "____";
  return (node.content ?? []).map(plain).join("");
};
const short = (text: string, length = 48) => {
  const line = text.replace(/\s+/g, " ").trim();
  return [...line].length > length ? `${[...line].slice(0, length - 1).join("")}…` : line;
};
const isEmpty = (node: Node) => node.type === "paragraph" && !plain(node).trim() && !(node.content ?? []).some(child => child.type !== "text");
const isQuestion = (node: Node) => node.type === "question" || node.type === "questionGroup";

/** The top-level blocks with what the dialog shows of them; empty paragraphs are left out. */
export function splitBlocks(document: ChalkLeeDocument): SplitBlock[] {
  const blocks = (document.content.content ?? []) as Node[];
  const counter = chalkLeeQuestionCounter(document.appearance);
  const numberOf = (question: Node): string => {
    const place = counter.next(question);
    const frame = counter.frame(question);
    // 题类 count their own questions, which a box around one prints the number of.
    counter.category(question);
    if (question.type === "questionGroup") { const next = counter.group(question); (question.content?.find(child => child.type === "subQuestionList")?.content ?? []).forEach(part => { if (part.type === "question") next(); }); }
    if (frame) return frame.name;
    const number = question.attrs?.number as { mode?: string; label?: string } | undefined;
    if (number?.mode === "none") return "";
    if (number?.mode === "fixed" && number.label?.trim()) return String(chalkLeeQuestionLabelValue(number.label) ?? number.label.trim());
    return place === null ? "" : String(place);
  };
  const result: SplitBlock[] = [];
  const shown = blocks.filter(block => !isEmpty(block));
  const levelOf = (block: Node | undefined) => block?.type === "heading" ? Number(block.attrs?.level ?? 1) : null;
  const levels = shown.map(levelOf).filter((level): level is number => level !== null);
  // The document's own title: the heading it opens with, when it is the only one of the top level, or another heading
  // of its level or above follows it at once (讲义 then 第一章).
  const opening = levelOf(shown[0]), next = levelOf(shown[1]);
  const titled = opening !== null && ((opening === Math.min(...levels) && levels.filter(level => level === opening).length === 1) || (next !== null && next <= opening));
  blocks.forEach(block => {
    const id = block.attrs?.id;
    if (typeof id !== "string" || isEmpty(block) || startsChalkLeeColumn(block)) return;
    if (block.type === "heading") {
      const level = Number(block.attrs?.level ?? 1);
      result.push({ id, kind: "heading", level, text: short(plain(block)) || "（空标题）", questions: 0, ...(titled && block === shown[0] ? { title: true } : {}) });
    } else if (block.type === "divider" || block.type === "pageBreak") {
      result.push({ id, kind: block.type, text: block.type === "divider" ? "分割线" : "分页符", questions: 0 });
    } else if (isQuestion(block)) {
      const label = numberOf(block);
      const stem = block.type === "questionGroup" ? block.content?.find(child => child.type === "questionMaterial") : block.content?.find(child => child.type === "questionStem");
      result.push({ id, kind: "question", text: short(`${label ? `${label}. ` : ""}${plain(stem)}`), questions: 1, ...(label ? { numbers: [label, label] as [string, string] } : {}) });
    } else {
      const boxNumber = block.type === "box" ? counter.box(block, block.content ?? []) : null;
      const inner = block.type === "box" ? (block.content ?? []).filter(isQuestion) : [];
      const labels = inner.map(numberOf).filter(Boolean);
      const text = block.type === "image" ? "图片" : block.type === "table" ? "表格" : block.type === "graphic" ? "图形" : block.type === "box" ? boxNumber?.name || String(block.attrs?.label ?? "") || "框" : short(plain(block)) || "公式";
      result.push({ id, kind: "content", text, questions: inner.length, ...(labels.length ? { numbers: [labels[0], labels.at(-1)!] as [string, string] } : {}) });
    }
  });
  return result;
}

/** Ways to split the dialog offers at once, by what the document has. */
export interface SplitPreset { key: string; label: string; cuts: string[] }


/** Where the document's own dividers, page breaks or headings of one level would split it, for those it has. */
export function splitPresets(blocks: readonly SplitBlock[]): SplitPreset[] {
  const presets: SplitPreset[] = [];
  // What comes before the first question (the title, an introduction) goes with the first part, not into one of its own;
  // in a document without questions, what comes before the first heading of the level does.
  const asked = blocks.some(block => block.questions > 0);
  const holds = (block: SplitBlock) => asked ? block.questions > 0 : block.kind === "content" || (block.kind === "heading" && !block.title);
  const at = (match: (block: SplitBlock) => boolean) => blocks.filter((block, index) => !block.title && match(block) && blocks.slice(0, index).some(holds)).map(block => block.id);
  const levels = [...new Set(blocks.filter(block => block.kind === "heading" && !block.title).map(block => block.level!))].sort();
  for (const level of levels) {
    const cuts = at(block => block.kind === "heading" && block.level === level);
    // Splitting before the first heading of the level as well, when content comes before it.
    if (cuts.length >= 1 && blocks.filter(block => block.kind === "heading" && block.level === level && !block.title).length >= 2) presets.push({ key: `h${level}`, label: `按${chalkLeeHeadingLevelName(level)}`, cuts });
  }
  const dividers = at(block => block.kind === "divider");
  if (dividers.length) presets.push({ key: "divider", label: "按分割线", cuts: dividers });
  const breaks = at(block => block.kind === "pageBreak");
  if (breaks.length) presets.push({ key: "pageBreak", label: "按分页符", cuts: breaks });
  return presets;
}

/**
 * What the dialog starts with: the document's dividers, else its chapters (the top headings below its title that come
 * more than once), else page breaks; else nothing.
 */
export function suggestedSplit(blocks: readonly SplitBlock[]): string[] {
  const presets = splitPresets(blocks);
  return (presets.find(preset => preset.key === "divider") ?? presets.find(preset => preset.key.startsWith("h")) ?? presets.find(preset => preset.key === "pageBreak"))?.cuts ?? [];
}

/** How deep each block sits under the headings, for indenting the list: a heading by its level, the rest under the last heading. */
export function blockDepths(blocks: readonly SplitBlock[]): Map<string, number> {
  const levels = blocks.filter(block => block.kind === "heading").map(block => block.level ?? 1);
  const top = levels.length ? Math.min(...levels) : 1;
  const depths = new Map<string, number>();
  let under = 0;
  for (const block of blocks) {
    if (block.kind === "heading") { const depth = (block.level ?? 1) - top; depths.set(block.id, depth); under = depth + 1; }
    else depths.set(block.id, under);
  }
  return depths;
}

/** Names made unique in a list: the second 练习 becomes 练习 2. */
export function distinctNames(names: readonly string[]): string[] {
  const used = new Map<string, number>();
  const taken = new Set(names);
  return names.map(name => {
    const seen = used.get(name) ?? 0;
    used.set(name, seen + 1);
    if (!seen) return name;
    let index = seen + 1, candidate = `${name} ${index}`;
    while (taken.has(candidate)) candidate = `${name} ${++index}`;
    taken.add(candidate);
    return candidate;
  });
}

/**
 * The parts the cuts make: each runs from a cut to the block before the next. A part is named after the heading it
 * opens with (after the title and any introduction), else after the document and its place.
 */
export function splitParts(blocks: readonly SplitBlock[], cuts: ReadonlySet<string>, documentName: string): SplitPartPlan[] {
  const parts: SplitBlock[][] = [];
  for (const block of blocks) {
    if (!parts.length || (cuts.has(block.id) && parts.at(-1)!.length)) parts.push([]);
    parts.at(-1)!.push(block);
  }
  const names = parts.map((part, index) => {
    // Its first heading below the title, when no question comes before it: the first part may open with an introduction.
    const heading = part.findIndex(block => block.kind === "heading" && !block.title);
    if (heading >= 0 && !part.slice(0, heading).some(block => block.questions > 0)) return part[heading].text;
    // Numbered, the first too: on its own it would take the document's name, which the document keeps.
    return `${documentName} ${index + 1}`;
  });
  const unique = distinctNames(names);
  return parts.map((part, index) => {
    const numbered = part.filter(block => block.numbers);
    return {
      firstId: part[0].id, lastId: part.at(-1)!.id, name: unique[index],
      questions: part.reduce((sum, block) => sum + block.questions, 0),
      ...(numbered.length ? { numbers: [numbered[0].numbers![0], numbered.at(-1)!.numbers![1]] as [string, string] } : {})
    };
  });
}
