import { renderToString } from "katex";
import { chapterLabel, importPartKey, isImportAnswerHeading, testSetLabel } from "../../shared/conversion/answerSource";
import { importExampleLabel, importExampleNumber, importOptionAnchors, importPunctuatedQuestionStart, importQuestionAnchors } from "../../shared/conversion/questionAnchors";
import type { PreparedImport } from "../../shared/conversion/types";
import { isPlausibleImportFormula } from "../../shared/conversion/importDocument";
import { wordAnalysisLabel, wordAnswerLabel } from "../../shared/conversion/wordSource";
import { runImportAgent, type ImportCallObserver, type ImportCredentials } from "./model";
import { referenceSourceEntries } from "./referenceDraft";

type Entry = ReturnType<typeof referenceSourceEntries>[number];
type Region = "stem" | "analysis";

interface Line {
  entry: Entry;
  page: number;
  /** A picture or table, the small labels printed with it ("(a) (b)"), its caption ("图 1-4"), or words. */
  kind: "picture" | "label" | "caption" | "text";
  caption?: string;
}

interface Question { number: string; example: boolean; chapter: number; part: string; stem: Line[]; analysis: Line[] }

/** Numbers the book skips where it is read: the questions between `after` and the one at `ref`. */
export interface BookGap { part: string; missing: string[]; ref: string }

export interface BookOutline {
  fragments: { key: string; blocks: unknown[] }[];
  gaps: BookGap[];
  questions: number;
  /** Each exercise's fragment, with its part, so those the answers at the end leave out can be named. */
  exercises: { key: string; ref: string; part: string; number: string }[];
  /** Each worked example and what is printed after its question up to the next, as printed, before pictures are moved. */
  examples: { stem: string; lines: { ref: string; text: string; words: boolean }[] }[];
  /** The question each paragraph of the body is in, undefined for none: a "25" in a figure is not question 25. */
  numbers: Map<string, string | undefined>;
  /**
   * The roles the structure settles: its titles, whatever the lines around them made of them, and lines among the
   * answers that no number names, which stay where they are printed for the teacher to place.
   */
  roles: Map<string, "heading" | "body">;
}

const PICTURES = /\[图片 [^\]]+\]/g;
const LABELS = /^(?:\s*[（(]\s*[a-zA-Z\d]{1,2}\s*[）)]\s*)+$/;
const CAPTION = /^[（(]?\s*图\s*(\d{1,2})\s*[-–—]\s*(\d{1,3})\s*[）)]?$/;
const MENTION = /图\s*(\d{1,2})\s*[-–—]\s*(\d{1,3})(?!\d)/g;
/** The worked solution printed under an example. */
const SOLUTION = /^\s*(?:分析与解答?|分析(?![下以图表])|解法\s*[一二三四五\d]|证明(?=[\s:：])|解答?(?=[\s:：（($\d]|$))/;
const CLOSING = /^\s*(?:小\s*结|归\s*纳|总\s*结)(?=[\s:：]|$)/;
const EXAMPLES = /^(?:[一二三四五六七八九十]+\s*[、.]\s*)?(?:(?:典型|经典)?例\s*题(?:\s*(?:精\s*讲|精\s*析|讲\s*解|解\s*析|分\s*析|选\s*讲))?|典\s*例(?:精\s*讲|精\s*析)?)$/;
/** More numbers than this missing in a row are not a line recognition lost, and the line is not the next question. */
const MAX_MISSING = 2;

const bare = (text: string) => text.normalize("NFKC").replace(/\s+/g, "");
const groupTitle = (text: string) => /^[A-C]组$/.test(bare(text));

function lineOf(entry: Entry, page: number, table: boolean): Line {
  const text = entry.text.trim(), words = text.replace(PICTURES, "").trim();
  if (table) return { entry, page, kind: "picture" };
  const caption = text.match(CAPTION);
  if (caption) return { entry, page, kind: "caption", caption: `${caption[1]}-${caption[2]}` };
  if (text !== words && (!words || LABELS.test(words))) return { entry, page, kind: "picture" };
  return { entry, page, kind: LABELS.test(text) ? "label" : "text" };
}

/**
 * A picture printed beside the words is read after them, wherever the column ends: under the next question, or between
 * the two halves of a sentence. Its caption says which one it is, and the words that name that caption say whose it is:
 * the question itself where the question names it, otherwise the solution, where the answer must not show in the question.
 */
function placeCaptioned(questions: Question[]): void {
  const mentions = new Map<string, { question: Question; region: Region; line: Line }>();
  const note = (question: Question, region: Region) => {
    for (const line of question[region]) if (line.kind === "text") for (const found of line.entry.text.matchAll(MENTION)) {
      const label = `${found[1]}-${found[2]}`, known = mentions.get(label);
      // Later questions may look back at a figure; it stays with the first that names it.
      if (!known) mentions.set(label, { question, region, line });
    }
  };
  for (const question of questions) { note(question, "stem"); note(question, "analysis"); }
  const groups: { from: Line[]; lines: Line[]; label: string }[] = [];
  for (const question of questions) for (const region of ["stem", "analysis"] as const) {
    const lines = question[region];
    let start = 0;
    lines.forEach((line, index) => {
      if (line.kind === "caption") {
        const group = lines.slice(start, index + 1);
        if (group.some(item => item.kind === "picture")) groups.push({ from: lines, lines: group, label: line.caption! });
        start = index + 1;
      } else if (line.kind === "text") start = index + 1;
    });
  }
  const last = new Map<Line, Line>();
  for (const group of groups) {
    const owner = mentions.get(group.label);
    if (!owner) continue;
    const target = owner.question[owner.region];
    if (group.from === target && owner.region === "stem") continue;
    group.from.splice(group.from.indexOf(group.lines[0]), group.lines.length);
    if (owner.region === "stem") target.push(...group.lines);
    else {
      const after = last.get(owner.line) ?? owner.line;
      target.splice(target.indexOf(after) + 1, 0, ...group.lines);
      last.set(owner.line, group.lines.at(-1)!);
    }
  }
}

/** A picture whose caption names its question ("第4题"), printed at the top of the next page, goes back to it. */
function placeNumbered(questions: Question[], owners: ReadonlyMap<string, string>): void {
  for (const [index, question] of questions.entries()) for (const region of ["stem", "analysis"] as const) for (const line of [...question[region]]) {
    const named = new Set([...line.entry.text.matchAll(/\[图片 ([^\]]+)\]/g)].map(found => owners.get(found[1])));
    const [number] = named;
    if (line.kind !== "picture" || named.size !== 1 || !number || question.example || number === question.number) continue;
    // Split off the end of a subquestion's line, it was printed in that subquestion, whatever number its reading gave it.
    const before = question[region][question[region].indexOf(line) - 1];
    if (before && line.entry.ref === `${before.entry.ref}_figure`) continue;
    const owner = questions.slice(Math.max(0, index - 5), index + 6).find(other => !other.example && other.part === question.part && other.number === number);
    if (!owner) continue;
    // A drawing after the words that go on with a question begun on an earlier page is part of what goes on. The page was
    // read on its own, and its reading may give such drawings the first number it saw, as 1 for the subquestions of
    // question 3. Drawings that open a page, or follow a question begun on it, may be captioned for the question before
    // ("（第4题）" over the page, "（第10题）" beside question 11's): those go to it.
    const at = question[region].indexOf(line);
    const goingOn = question.stem[0].page !== line.page && question[region].slice(0, at).some(other => other.kind === "text" && other.page === line.page);
    if (goingOn && owner.stem[0].page !== line.page) continue;
    question[region].splice(question[region].indexOf(line), 1);
    owner.stem.push(line);
  }
}

const ENDS = /[。．.！!？?；;：:…）)\]】”"』」]\s*$/;
/** The start of something of its own, never the rest of the line before. */
const OPENS = /^\s*(?:[（(]\s*\d{1,2}\s*[）)]|[①-⑳]|\d{1,3}\s*[.．、]|例\s*\d|分析|解(?=[\s:：])|思考|说明|小结|因为|所以|即(?=\s|$)|或者|从而|于是|由于|又|答[:：])/;

/** References in order, a sentence broken by the page or by a picture beside it joined again with the picture after it. */
function references(lines: Line[], first?: { stripPrefix?: string }): unknown[] {
  const rest = [...lines], out: Record<string, unknown>[] = [];
  const add = (line: Line, extra: Record<string, unknown> = {}) => out.push({
    ref: line.entry.ref, ...(line === lines[0] && first?.stripPrefix ? { stripPrefix: first.stripPrefix } : {}),
    ...(line.entry.role === "heading" ? { as: "paragraph" } : {}), ...extra
  });
  while (rest.length) {
    const line = rest.shift()!;
    add(line);
    if (line.kind !== "text") continue;
    let broken = line;
    for (;;) {
      const text = broken.entry.text.trim(), next = rest.findIndex(item => item.kind === "text");
      if (next < 0 || ENDS.test(text) || /\]$|\$\s*$/.test(text) || !/[㐀-鿿，,、]$/.test(text)) break;
      const following = rest[next], between = rest.slice(0, next);
      const overPage = following.page === broken.page + 1, pastPicture = following.page === broken.page && between.some(item => item.kind === "picture");
      if (!overPage && !pastPicture || following.entry.role === "heading" || OPENS.test(following.entry.text) || /^\s*(?:\$\$|\[图片)/.test(following.entry.text)) break;
      rest.splice(next, 1);
      add(following, { join: true });
      broken = following;
    }
  }
  return out;
}

/** A book has more pages than this, and at least so many chapters; a paper, a unit's worksheet or a lesson plan does not. */
export const BOOK_PAGES = 20;
const BOOK_CHAPTERS = 3;

/**
 * Whether a long scan's pages, line by line as first read, are a chaptered book's: at least so many of its chapters have
 * examples, exercises or numbered questions of their own. A contents page names chapters with nothing under them.
 * The first pages of a scan of `count` pages can be enough to tell that it is a book, never that it is not.
 * Exam papers, worksheets and textbooks are long too, and are read the usual way with all of its checks.
 */
export function readsAsBook(pages: readonly (readonly string[])[], count = pages.length): boolean {
  if (count <= BOOK_PAGES) return false;
  const worked = new Set<string>();
  let chapter: string | undefined, questions = 0, lettered = 0;
  for (const line of pages.flat()) {
    const text = line.replace(/^\s*#{1,6}\s+/, "").trim();
    const label = text.length <= 30 && !/[，。；？！,;?!]/.test(text) ? chapterLabel(text) : undefined;
    if (label) { chapter = label; continue; }
    if (importOptionAnchors(text).length >= 2) lettered++;
    const question = importExampleNumber(text) !== undefined || importPunctuatedQuestionStart(text) !== undefined;
    if (question) questions++;
    if (chapter && (question || text.length <= 40 && (EXAMPLES.test(text) || !!importPartKey(text)))) worked.add(chapter);
  }
  return worked.size >= BOOK_CHAPTERS && lettered <= Math.max(2, questions * 0.05);
}

/**
 * Whether a page's lettered choices may be drawings: which drawing is which choice's is checked only the usual way. Such
 * a letter has no words after it, in a row or on its own line. A drawing's own points are letters without a mark.
 */
export function drawnChoices(lines: readonly string[], pictures: number): boolean {
  const alone = (letter: string) => lines.some(line => new RegExp(`^\\s*[（(]?${letter}\\s*[.．、:：)）]\\s*$`).test(line));
  return pictures > 0 && (lines.some(line => /^\s*[（(]?A\s*[.．、:：)）]?\s+[（(]?B(?:\s*[.．、:：)）]|\s+C)/.test(line)) || alone("A") && alone("B"));
}

/**
 * The structure a chaptered book prints: its chapters, the examples, exercises and tests in each, and the numbers that
 * run on in every part. The program reads it without a model, every paragraph by its reference. Anything printed
 * otherwise, such as an examination paper ("期中测试卷"), one unit's worksheet or a workbook of multiple-choice
 * questions, gets undefined and is organized as before.
 */
export function bookOutline(input: PreparedImport, remarks: ReadonlySet<string> = new Set()): BookOutline | undefined {
  if (input.units.length <= BOOK_PAGES) return undefined;
  const entries = referenceSourceEntries(input);
  const blocks = new Map(input.units.flatMap(unit => unit.blocks.map(block => [block.attrs.id, block] as const)));
  const pages = new Map(input.units.map((unit, index) => [unit.id, unit.page ?? index + 1]));
  type Item = { line: Line; level?: number } | { question: Question } | { answers: Line[] };
  const items: Item[] = [], questions: Question[] = [], gaps: BookGap[] = [];
  let chapter = 0, chapterName = "", partName = "", part: "examples" | "exercises" | undefined;
  let last = 0, lastSub = 0, restarts = false, open: Question | undefined, region: Region = "stem", key = false, answered = 0, lettered = 0, unread = 0;
  const chapters = new Set<string>();
  const start = (number: number, line: Line, sub = 0) => {
    // "例1-3" after "例1-1", or "例2-2" after "例1-2".
    const from = number === last ? lastSub : 0;
    const missing = [...Array.from({ length: Math.max(0, number - last - 1) }, (_, index) => String(last + 1 + index)),
      ...Array.from({ length: Math.max(0, sub - from - 1) }, (_, index) => `${number}-${from + 1 + index}`)];
    if (missing.length) gaps.push({ part: [chapterName, partName].filter(Boolean).join(" "), missing, ref: line.entry.ref });
    last = number; lastSub = sub;
    begin(number, line);
  };
  /** A question of its own, whatever its number: the practice after an example is numbered with it, or on its own. */
  const begin = (number: number, line: Line) => {
    restarts = false;
    region = "stem";
    open = { number: String(number), example: part === "examples", chapter, part: `${chapter} ${partName}`, stem: [line], analysis: [] };
    questions.push(open);
    items.push({ question: open });
  };
  // "9 如图，…": a number printed or read without its point, told from a count by the numbers on either side of it.
  const pointless = (text: string) => Number(text.match(/^\s*(\d{1,2})[^\S\r\n]+(?=[\u3400-\u9fff])/)?.[1] ?? NaN);
  const followedBy = (at: number, number: number) => {
    for (const later of entries.slice(at + 1, at + 40)) {
      const found = importPunctuatedQuestionStart(later.text);
      if (found) return Number(found) === number;
      if (later.role === "heading") return false;
    }
    return false;
  };
  for (const [at, entry] of entries.entries()) {
    const text = entry.text.trim(), line = lineOf(entry, pages.get(entry.unitId)!, blocks.get(entry.ref)?.type === "table");
    const short = text.length <= 40 && line.kind === "text";
    if (short && isImportAnswerHeading(text)) { key = true; open = part = undefined; items.push({ line, level: 1 }); continue; }
    const set = short ? testSetLabel(text) : undefined, titled = entry.role === "heading" || short && text.length <= 30 && !/[，。；？！,;?!]/.test(text);
    const label = titled ? chapterLabel(text) : undefined;
    if (label || set) {
      chapter++;
      if (label && !key) chapters.add(label);
      chapterName = label ?? set!; partName = "";
      open = undefined; last = lastSub = 0; restarts = false;
      part = set ? "exercises" : undefined;
      items.push({ line, level: key ? 3 : 1 });
      continue;
    }
    if (key) {
      const previous = items.at(-1);
      if (entry.role === "heading" || short && importPartKey(text)) items.push({ line, level: 4 });
      else if (previous && "answers" in previous) previous.answers.push(line);
      else items.push({ answers: [line] });
      if (entry.role === "answer" && entry.questionNumber) answered++;
      continue;
    }
    if (short && EXAMPLES.test(text)) { part = "examples"; partName = ""; last = lastSub = 0; open = undefined; items.push({ line, level: 2 }); continue; }
    if (short && groupTitle(text)) { restarts = true; open = undefined; items.push({ line, level: 3 }); continue; }
    if (short && importPartKey(text)) { part = "exercises"; partName = bare(text); last = lastSub = 0; open = undefined; items.push({ line, level: 2 }); continue; }
    const named = chapter ? importExampleLabel(text) : undefined;
    if (named?.kind === "practice" && part === "examples" && last) { begin(named.number, line); continue; }
    const example = named?.kind === "example" ? String(named.number) : undefined, sub = named?.kind === "example" ? named.sub ?? 0 : 0;
    const printed = example ?? (part === "exercises" ? importPunctuatedQuestionStart(text) : undefined);
    const number = printed ? Number(printed) : NaN;
    if (!printed && part === "exercises" && last && pointless(text) === last + 1 && followedBy(at, last + 2)) { start(last + 1, line); continue; }
    if (printed && (example !== undefined) === (part === "examples" || part === undefined && example !== undefined)) {
      if (example !== undefined && part === undefined) { part = "examples"; last = lastSub = 0; }
      if (number === 1 && restarts) last = lastSub = 0;
      const follows = number > last && number <= last + 1 + MAX_MISSING && sub <= 1 + MAX_MISSING;
      if (follows || number === last && sub > lastSub && sub <= lastSub + 1 + MAX_MISSING) { start(number, line, sub); continue; }
    }
    if (line.kind === "text" && importOptionAnchors(text).length >= 2) lettered++;
    if (entry.role === "heading" && !(open?.example && SOLUTION.test(text))) { open = undefined; items.push({ line }); continue; }
    if (open?.example && (CLOSING.test(text) || remarks.has(entry.ref))) open = undefined;
    if (!open && importPunctuatedQuestionStart(text) !== undefined) unread++;
    if (!open) { items.push({ line }); continue; }
    // What an example's lines are follows its own labels: the solution before it has nothing to say about its question.
    if (open.example ? SOLUTION.test(text) || wordAnalysisLabel.test(text) || wordAnswerLabel.test(text) : entry.role === "analysis" || entry.role === "answer") region = "analysis";
    (open as Question)[region].push(line);
  }
  // A paper has no chapters, or the one it is for; a workbook of lettered choices needs its options told apart, which is not done here.
  // Nor is this the outline of a book whose questions it leaves as text, numbered outside any part it reads, more of them
  // than it reads: a compilation of topics, each numbered under its title and keyed after it, is read the usual way.
  if (chapters.size < BOOK_CHAPTERS || questions.length + answered < 5 || lettered > Math.max(2, questions.length * 0.05) || unread > questions.length) return undefined;

  const examples = questions.filter(question => question.example).map(question => ({
    stem: question.stem.map(line => line.entry.text).join("\n"), lines: question.analysis.map(line => ({ ref: line.entry.ref, text: line.entry.text, words: line.kind === "text" }))
  }));
  const owners = new Map(input.units.flatMap(unit => unit.images.flatMap(image => image.questionNumber ? [[image.id, image.questionNumber] as const] : [])));
  placeNumbered(questions, owners);
  for (let at = 1; at <= chapter; at++) placeCaptioned(questions.filter(question => question.chapter === at));
  const fragments = items.map((item, index) => {
    const blocks = (() => {
      if ("answers" in item) return item.answers.map(line => ({ ref: line.entry.ref }));
      if ("line" in item) return [{ ref: item.line.entry.ref, ...(item.level ? { as: "heading", level: item.level } : {}) }];
      const { question } = item, opening = question.stem[0].entry.text;
      const stripPrefix = question.example ? undefined : importQuestionAnchors(opening).find(match => match.index === 0)?.[0].trim() ?? opening.match(/^\s*(\d{1,2})(?=\s)/)?.[1];
      const words = question.stem.map(line => line.entry.text).join("\n");
      return [{
        type: "question", number: question.example ? "" : question.number, kind: /_{2,}/.test(words) ? "fill-blank" : "free-response",
        stem: references(question.stem, { stripPrefix }), ...(question.analysis.length ? { analysis: references(question.analysis) } : {})
      }];
    })();
    return { key: `book_${index + 1}`, blocks };
  });
  const exercises = items.flatMap((item, index) => "question" in item && !item.question.example
    ? [{ key: fragments[index].key, ref: item.question.stem[0].entry.ref, part: item.question.part, number: item.question.number }] : []);
  const numbers = new Map<string, string | undefined>();
  for (const item of items) {
    if ("line" in item) numbers.set(item.line.entry.ref, undefined);
    else if ("question" in item) for (const line of [...item.question.stem, ...item.question.analysis]) numbers.set(line.entry.ref, item.question.example ? undefined : item.question.number);
  }
  const roles = new Map<string, "heading" | "body">();
  for (const item of items) {
    if ("line" in item && item.level) roles.set(item.line.entry.ref, "heading");
    else if ("answers" in item) for (const { entry } of item.answers) if (["answer", "analysis"].includes(entry.role) && !entry.questionNumber) roles.set(entry.ref, "body");
  }
  return { fragments, gaps, questions: questions.length, exercises, examples, numbers, roles };
}

/** The paragraphs with a formula that KaTeX cannot set. The editor may still show it, so it is kept as it is. */
export function unshownFormulas(input: PreparedImport): string[] {
  const shown = (node: any): boolean => {
    if (node.type === "mathInline" || node.type === "blockMath") {
      try { renderToString(String(node.attrs.latex), { throwOnError: true, strict: "ignore", displayMode: node.type === "blockMath", output: "html" }); } catch { return false; }
    }
    return (node.content ?? []).every(shown);
  };
  return input.units.flatMap(unit => unit.blocks.filter(block => !shown(block)).map(block => block.attrs.id));
}

/**
 * A formula read wrong that cannot be set would turn a whole original away. It becomes the words it has, and its
 * paragraph is given back so the teacher is told.
 */
export function plainBrokenFormulas(input: PreparedImport): string[] {
  const signs: Record<string, string> = { times: "×", div: "÷", equiv: "≡", square: "□", bigcirc: "○", leq: "≤", geq: "≥", neq: "≠", rightarrow: "→", cdots: "…", ldots: "…", triangle: "△", angle: "∠", pm: "±", circ: "°", xlongequal: "=" };
  const plain = (latex: string) => latex.replace(/\\([a-zA-Z]+)\s?/g, (_, name: string) => signs[name] ?? " ").replace(/\\_/g, "_").replace(/[{}\\$&\p{Co}]/gu, " ").replace(/\s+/g, " ").trim();
  const broken: string[] = [];
  for (const unit of input.units) unit.blocks = unit.blocks.map(block => {
    let found = false;
    const mend = (node: any): any => {
      if ((node.type === "mathInline" || node.type === "blockMath") && !isPlausibleImportFormula(node.attrs.latex)) {
        found = true;
        const text = { type: "text", text: plain(node.attrs.latex) || "[待核对]" };
        return node.type === "mathInline" ? text : { type: "paragraph", attrs: { ...(node.attrs.id ? { id: node.attrs.id } : {}) }, content: [text] };
      }
      return node.content ? { ...node, content: node.content.map(mend) } : node;
    };
    const mended = mend(block);
    if (found) broken.push(block.attrs.id);
    return found ? mended : block;
  });
  return broken;
}

const REMARKS_PROMPT = `教辅书的例题解答后面，有时紧接着不属于这道题的讲解：总结前面几道例题的方法，给出后面要用的性质、公式或图，或引出下一类问题。stem是一道例题的题目，paragraphs是印在它后面、下一道例题之前的各段，[图片]表示图。找出从第几段开始不再是这道例题的分析或解答，后面各段都不属于它。本题的分析、解答、另一种解法、验算、答语、对本题的说明和注意、留给学生的思考，都属于本题；只要还在解这道题的任何一小题，就属于本题。只返回JSON：{"from":段号}；全部属于本题返回{"from":0}。`;

/**
 * Where, after a worked example, the book goes on to something else: a word on the method, the property the next
 * example uses. Nothing is printed to tell the two apart, so each example is asked about on its own. A quick answer
 * takes the end of some solutions for such a remark, so each place it names is thought over once more, and only where
 * both say the same is it taken out. The model only says where; what plainly belongs to the solution is never taken.
 */
export async function bookRemarks(book: BookOutline, credentials: ImportCredentials, signal: AbortSignal, observe?: ImportCallObserver, ask = runImportAgent): Promise<Set<string>> {
  type Example = BookOutline["examples"][number];
  // Slow replies do not hold up the book: what is not settled in time stays with its example.
  const inTime = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  const startOf = async (example: Example, using: ImportCredentials, within = signal): Promise<number> => {
    const plain = (text: string) => text.replace(/\[图片 [^\]]+\]/g, "[图片]");
    try {
      const raw = await ask(using, JSON.stringify({ stem: plain(example.stem).slice(0, 600), paragraphs: example.lines.map((line, index) => `[${index + 1}] ${plain(line.text).slice(0, 240)}`) }),
        [], within, REMARKS_PROMPT, observe, "book-remarks", "json");
      const from = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""))?.from;
      return Number.isInteger(from) && from >= 2 && from <= example.lines.length ? from : 0;
    } catch { signal.throwIfAborted(); return 0; /* The example keeps everything printed after it. */ }
  };
  const each = async <T>(items: readonly T[], work: (item: T) => Promise<void>) => {
    const queue = [...items];
    await Promise.all(Array.from({ length: Math.min(24, queue.length) }, async () => { for (let item = queue.shift(); item; item = queue.shift()) await work(item); }));
  };
  const named = new Map<Example, number>(), remarks = new Set<string>();
  await each(book.examples.filter(example => example.lines.length > 1), async example => {
    const from = await startOf(example, credentials, inTime), rest = from ? example.lines.slice(from - 1) : [];
    // A picture, or the caption of one, is never where the book starts on something else.
    if (!rest.length || !rest[0].words || /^\s*(?:\$|\[图片|答|[=（(])/.test(rest[0].text) || rest.some(line => SOLUTION.test(line.text) || /^\s*(?:答\s*[:：]|思考|方法[一二三四])/.test(line.text))) return;
    named.set(example, from);
  });
  await each([...named], async ([example, from]) => {
    if (await startOf(example, { ...credentials, reasoningEffort: credentials.reasoningEffort ?? "low" }, inTime) === from) remarks.add(example.lines[from - 1].ref);
  });
  return remarks;
}
