import { collectSourceRefs } from "./referenceDraft";
import { importPrintedExampleLabel } from "../../shared/conversion/questionAnchors";
import { normalizeImportNumber } from "../../shared/conversion/answerSource";
import { wordPrefixLength } from "../../shared/conversion/wordSource";
import { mayOmit } from "./wordPlan";

/**
 * What the program puts right in the structure the model wrote for an original, and what it compares with the rules'
 * reading of the same paragraphs. Each fix moves whole paragraphs only, never their words, and leaves alone anything it
 * cannot read one way.
 */

type Item = Record<string, any>;
const isQuestion = (block: any) => block?.type === "question" || block?.type === "questionGroup";
/** A part as written: a question, or its number and words with no type, which the compile takes for a question. */
const isPart = (value: any) => isQuestion(value) || !!value && typeof value === "object" && !value.type && typeof value.number === "string" && Array.isArray(value.stem);
const plainRef = (item: any) => typeof item?.ref === "string" && !item.type;

/** A line beginning with a printed part or question number: "(1)", "⑵", "12.". */
const NUMBERED_LINE = /^\s*(?:[（(]\s*\d{1,2}\s*[）)]|[⑴-⒇]|\d{1,3}\s*[.．、])/;

/** What a paragraph's reference may carry besides the reference itself. */
const REF_SETTINGS = new Set(["ref", "stripPrefix", "as", "level", "align", "join", "omit", "blanks"]);

/**
 * A paragraph cited as a block of its kind, {"type":"heading","ref":…,"level":2}, written as the citation it means,
 * {"ref":…,"as":"heading","level":2}: the same paragraph set out the same way. One carrying anything a citation cannot,
 * or set out as another kind, is left for the checks to send back.
 */
export function citedBlocks<T>(value: T): T {
  if (Array.isArray(value)) return value.map(citedBlocks) as T;
  if (!value || typeof value !== "object") return value;
  const { type, ...rest } = value as Record<string, unknown>;
  if (typeof rest.ref === "string" && (type === "heading" || type === "paragraph") && (rest.as === undefined || rest.as === type) && Object.keys(rest).every(key => REF_SETTINGS.has(key)))
    return { ...rest, as: type } as T;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, citedBlocks(item)])) as T;
}

/**
 * A paragraph left out that may not be, as one longer than a running header, a table or a figure: kept where the model
 * wrote it, as printed. Left out, it would only be refused and sent back to be put back.
 */
function keptLines<T>(value: T, lineOf: (ref: string) => { type: string; text: string } | undefined): T {
  if (Array.isArray(value)) return value.map(item => keptLines(item, lineOf)) as T;
  if (!value || typeof value !== "object") return value;
  const { omit, ...kept } = value as Record<string, unknown>;
  const line = typeof kept.ref === "string" && omit === true ? lineOf(kept.ref) : undefined;
  if (line) return (mayOmit(line, value) ? value : kept) as T;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, keptLines(item, lineOf)])) as T;
}

/**
 * What the model wrote, in the one form the checks take where it can mean only one thing: a paragraph cited as a block
 * of its kind, a line it may not leave out kept where written, and a table made only to hold lines set out again.
 */
export function asCited<T>(value: T, lineOf: (ref: string) => { type: string; text: string } | undefined, originalTables: ReadonlySet<string>): T {
  return unwrapWrittenTables(keptLines(citedBlocks(value), lineOf), originalTables, ref => lineOf(ref)?.text);
}

/**
 * A table the model made, one paragraph to a row, only to hold lines it could not otherwise place: one of the original's
 * own tables in a cell, or a run of numbered parts. Its paragraphs are set out as they were, so the parts are read as
 * parts again. A table the model made of other lines, as a legend set out in rows, is its layout and stays; the
 * original's own tables and boxes are referenced as paragraphs of their own and are never touched.
 */
export function unwrapWrittenTables<T>(value: T, originalTables: ReadonlySet<string>, textOf: (ref: string) => string | undefined): T {
  const wrapper = (rows: unknown[]) => {
    // A cell is a list of items; written as one item, it is that item alone.
    const cells = rows.every(row => Array.isArray(row) && row.length === 1) ? rows.map(row => { const cell = (row as unknown[])[0]; return Array.isArray(cell) ? cell : [cell]; }) : undefined;
    if (!cells?.length || !cells.every(cell => Array.isArray(cell) && cell.length && cell.every(plainRef))) return undefined;
    const refs = cells.flatMap(cell => (cell as Item[]).map(item => item.ref as string));
    const numbered = cells.filter(cell => NUMBERED_LINE.test(textOf((cell as Item[])[0].ref) ?? "")).length;
    return refs.some(ref => originalTables.has(ref)) || cells.length >= 2 && numbered >= 2 && numbered >= cells.length - 1 ? cells.flat() : undefined;
  };
  const visit = (node: any): any => {
    if (Array.isArray(node)) return node.flatMap(item => {
      const unwrapped = item?.type === "table" && Array.isArray(item.rows) ? wrapper(item.rows) : undefined;
      return unwrapped ?? [visit(item)];
    });
    if (!node || typeof node !== "object") return node;
    return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, key === "rows" ? child : visit(child)]));
  };
  return visit(value);
}

/** The part a line of a solution begins with, after its question's number if printed: "15.⑴ 一，" and "（2）解：". */
function partMarker(text: string): { number: number; prefix: string } | undefined {
  const match = text.match(/^\s*(?:\d{1,3}\s*[.．、]\s*)?(?:([⑴-⒇])|[（(]\s*(\d{1,2})\s*[）)])/);
  if (!match) return undefined;
  return { number: match[1] ? match[1].charCodeAt(0) - 0x2473 : Number(match[2]), prefix: match[0].trim() };
}

/**
 * The lines of a solution divided at the parts they print, in order from the first: "15.⑴ 一，…", "⑵解不等式①得…" and
 * the lines after each. Lines before the first part are the whole question's. Undefined unless the parts printed are
 * exactly 1 to `parts`, each starting a line of its own.
 */
function divide(list: unknown, parts: number, textOf: (ref: string) => string | undefined) {
  if (!Array.isArray(list) || !list.length) return undefined;
  const lead: Item[] = [], divided: Item[][] = [];
  for (const item of list) {
    const text = plainRef(item) ? textOf(item.ref) : undefined;
    const marker = text === undefined ? undefined : partMarker(text);
    if (!marker) { (divided.at(-1) ?? lead).push(item); continue; }
    if (marker.number !== divided.length + 1) return undefined;
    // The part's own number goes with its question's, as a part's stem drops its number. Its first line starts a
    // paragraph of its own, not joined to the line before, which is now another part's.
    const { join: _join, ...own } = item as Item & { join?: boolean };
    let stripped: Item = own;
    try { wordPrefixLength(text!, marker.prefix); stripped = { ...own, stripPrefix: marker.prefix }; } catch { /* Kept as it was. */ }
    divided.push([stripped]);
  }
  return divided.length === parts ? { lead, divided } : undefined;
}

/** A line opening with a part's number in brackets, "(2)" or "（2）", and that number. */
const PART_LINE = /^\s*[（(][ \t]*(\d{1,2})[ \t]*[）)]/;

/**
 * The parts a question written whole will be divided into when it is compiled: lines of its words opening (1), (2)… in
 * order, as an original prints its parts. A first line numbered as the question itself, "(16)", is its own number.
 */
export function stemParts(block: any, textOf: (ref: string) => string | undefined): number | undefined {
  if (!isQuestion(block) || block.questions?.length || block.options?.length || !Array.isArray(block.stem) || !block.stem.every((item: any) => typeof item?.ref === "string")) return undefined;
  const numbers = block.stem.flatMap((item: any) => textOf(item.ref)?.match(PART_LINE)?.[1] ?? []).map(Number);
  if (numbers[0] !== 1 && numbers[0] === Number(normalizeImportNumber(String(block.number ?? "")))) numbers.shift();
  return numbers.length >= 2 && numbers.every((number: number, index: number) => number === index + 1) ? numbers.length : undefined;
}

/** The parts of a question numbered (1) to (n) in order, none with a solution of its own yet. */
function partsOf(block: any, textOf: (ref: string) => string | undefined): number | undefined {
  const parts = Array.isArray(block?.questions) ? block.questions : [];
  if (!parts.length) return stemParts(block, textOf);
  if (parts.length < 2 || parts.some((part: any, index: number) => !isPart(part) || part.type && part.type !== "question" || normalizeImportNumber(String(part.number ?? "")) !== String(index + 1)
    || part.answer?.length || part.analysis?.length || part.questions?.length)) return undefined;
  return parts.length;
}

/**
 * Answers and analyses printed part by part ("15.⑴ …", "⑵ …") and written for the whole question, in the question or as
 * an answer entry for its number: each part's lines go to that part, where the parts printed match its parts one to
 * one. What comes before the first part, as an analysis of the whole question, stays with the question. A number two
 * questions share, or parts that do not match, leave the solution as it is.
 */
export function splitPartAnswers<F extends { blocks: unknown[] }>(fragments: F[], textOf: (ref: string) => string | undefined): F[] {
  const counts = new Map<string, number | null>();
  for (const fragment of fragments) for (const block of fragment.blocks as any[]) {
    const number = isQuestion(block) ? normalizeImportNumber(String(block.number ?? "")) : "";
    if (number) counts.set(number, counts.has(number) ? null : partsOf(block, textOf) ?? null);
  }
  const split = (block: any, parts: number) => {
    const answer = divide(block.answer, parts, textOf), analysis = divide(block.analysis, parts, textOf);
    return answer || analysis ? { answer, analysis } : undefined;
  };
  /** Each part's lines as an answer entry under the question's number. */
  const entries = (number: unknown, found: NonNullable<ReturnType<typeof split>>, parts: number) => Array.from({ length: parts }, (_, index) => ({ type: "answerEntry", number: `(${index + 1})`,
    parentNumbers: [String(number)], ...(found.answer ? { answer: found.answer.divided[index] } : {}), ...(found.analysis ? { analysis: found.analysis.divided[index] } : {}) }));
  let changed = false;
  const out = fragments.map(fragment => {
    const blocks = (fragment.blocks as any[]).flatMap((block: any) => {
      if (isQuestion(block)) {
        const parts = partsOf(block, textOf), found = parts && split(block, parts);
        if (!found) return [block];
        changed = true;
        const own = (key: "answer" | "analysis") => found[key] ? found[key]!.lead : block[key];
        const kept = (item: any) => Object.fromEntries(Object.entries(item).filter(([key, value]) => !["answer", "analysis"].includes(key) || Array.isArray(value) && value.length));
        // Parts still in the question's words have no place for their lines yet: these go after it, under its number.
        if (!block.questions?.length) return [kept({ ...block, answer: own("answer"), analysis: own("analysis") }), ...entries(block.number, found, parts)];
        return [kept({ ...block, answer: own("answer"), analysis: own("analysis"), questions: block.questions.map((part: any, index: number) => ({ ...part,
          ...(found.answer ? { answer: found.answer.divided[index] } : {}), ...(found.analysis ? { analysis: found.analysis.divided[index] } : {}) })) })];
      }
      if (block?.type !== "answerEntry" || block.parentNumbers?.length) return [block];
      const parts = counts.get(normalizeImportNumber(String(block.number ?? ""))), found = parts && split(block, parts);
      if (!found) return [block];
      changed = true;
      const lead = { ...(found.answer ? found.answer.lead.length ? { answer: found.answer.lead } : {} : block.answer?.length ? { answer: block.answer } : {}),
        ...(found.analysis ? found.analysis.lead.length ? { analysis: found.analysis.lead } : {} : block.analysis?.length ? { analysis: block.analysis } : {}) };
      return [...Object.keys(lead).length ? [{ type: "answerEntry", number: block.number, ...lead }] : [], ...entries(block.number, found, parts)];
    });
    return { ...fragment, blocks };
  });
  return changed ? out : fragments;
}

/** One of the rules' questions, as the model is shown it ("R5") and may cite it. */
export interface RuleQuestion { id: string; number: string; refs: string[]; block: any }

/**
 * Whether one of the rules' questions asks the student for something: choices, parts, a solution, a blank, a question,
 * or a worked example's label. A numbered point of knowledge asks nothing and may well be text.
 */
export function asksForAnswer(item: RuleQuestion, textOf: (ref: string) => string | undefined): boolean {
  const block = item.block;
  if (block?.options?.length || block?.questions?.length || block?.answer?.length || block?.analysis?.length) return true;
  // An example, and a question of printed parts (1) to (n) to work, ask for answers however their words end: “1. 计算：”.
  if (importPrintedExampleLabel(item.number) || stemParts(block, textOf)) return true;
  const words = collectSourceRefs([block]).map(ref => textOf(ref) ?? "").join("\n");
  return /_{2,}|＿{2,}|[（(]\s*[）)]|[？?]/.test(words);
}

/** Where each paragraph is in what the model wrote: as text, in a question's own words, in a part, or in a solution. */
function regions(blocks: unknown[], textOf: (ref: string) => string | undefined) {
  const at = new Map<string, "text" | "stem" | "part" | "solution">();
  const mark = (value: unknown, region: "text" | "stem" | "part" | "solution") => { for (const ref of collectSourceRefs([value])) if (!at.has(ref)) at.set(ref, region); };
  const question = (block: any, part: boolean) => {
    mark(block.answer, "solution"); mark(block.analysis, "solution");
    for (const child of Array.isArray(block.questions) ? block.questions : []) if (isPart(child)) question(child, true); else mark(child, "part");
    // Parts printed in its words are divided when it is compiled: they are parts.
    mark([block.stem, block.material, block.options], part || stemParts(block, textOf) ? "part" : "stem");
  };
  for (const block of blocks as any[]) {
    if (isQuestion(block)) question(block, false);
    else if (block?.type === "answerEntry") mark(block, "solution");
    else mark(block, "text");
  }
  return at;
}

/** A difference from the rules' reading the model is asked about once, and the teacher told of if it keeps it. */
export interface FloorDifference { id: string; kind: "text" | "parts" | "solution"; item: RuleQuestion; refs: string[] }

/**
 * Where what the model wrote takes away structure the rules found by the printed labels: one of their questions that
 * asks for an answer set out as text, its printed parts written into its words, or its answer or analysis into words
 * the students are given. Only the paragraphs these blocks use are compared.
 */
export function floorDifferences(blocks: unknown[], floor: readonly RuleQuestion[], textOf: (ref: string) => string | undefined): FloorDifference[] {
  const at = regions(blocks, textOf), found: FloorDifference[] = [];
  for (const item of floor) {
    const own = item.refs.filter(ref => at.has(ref));
    if (!own.length) continue;
    if (own.length === item.refs.length && own.every(ref => at.get(ref) === "text") && asksForAnswer(item, textOf)) { found.push({ id: item.id, kind: "text", item, refs: own }); continue; }
    const parts = (Array.isArray(item.block?.questions) ? item.block.questions : []).flatMap((part: any) => collectSourceRefs([part.stem ?? []]).slice(0, 1));
    const lost = parts.filter((ref: string) => at.get(ref) === "stem" || at.get(ref) === "text");
    if (parts.length >= 2 && lost.length >= 2) found.push({ id: item.id, kind: "parts", item, refs: lost });
    const solution = collectSourceRefs([item.block?.answer ?? [], item.block?.analysis ?? [], ...(Array.isArray(item.block?.questions) ? item.block.questions.map((part: any) => [part.answer ?? [], part.analysis ?? []]) : [])]);
    const shown = solution.filter(ref => at.get(ref) === "stem" || at.get(ref) === "part");
    if (shown.length) found.push({ id: item.id, kind: "solution", item, refs: shown });
  }
  return found;
}

/** What a difference asks the model, the first time it is written. */
export function floorQuestion(difference: FloorDifference): string {
  const { id, item, refs } = difference, name = /^\d+$/.test(item.number) ? `第${item.number}题` : item.number;
  if (difference.kind === "text") return `程序按印的题号认出的 ${id}（${name}）在这里写成了正文。是题目就整理成题目，可以直接用 {"rules":"${id}"}；确实不是题目（如知识清单、编号的说明）时原样再写一次`;
  if (difference.kind === "parts") return `程序按印的小问号把 ${id}（${name}）分成了小问，这里写进了题干：${refs.join("、")}。分开作答的小问写成 questions，可以直接用 {"rules":"${id}"}；确实不是小问时原样再写一次`;
  return `${id}（${name}）的答案或解析 ${refs.join("、")} 在这里写进了题干，学生版会印出来。答案、解析放进 answer、analysis，可以直接用 {"rules":"${id}"}；确实是题干时原样再写一次`;
}

/** What the teacher is told of a difference the model kept. */
export function floorReminder(difference: FloorDifference): string {
  const { item } = difference, name = /^\d+$/.test(item.number) ? `第${item.number}题` : item.number;
  if (difference.kind === "text") return `${name}写成了正文，原稿印着题号，请核对是否是题目`;
  if (difference.kind === "parts") return `${name}的小问写在了题干里，没有分开`;
  return `${name}的答案或解析写进了题干，学生版会印出来`;
}
