import { importSectionLabel, isImportAnswerHeading } from "../../shared/conversion/answerSource";
import { conversionServiceProblem, conversionServiceReason } from "../../shared/conversion/failure";
import { importPunctuatedQuestionStart } from "../../shared/conversion/questionAnchors";
import { runImportAgent, type ImportCallObserver, type ImportCredentials } from "./model";
import { leastThinking } from "./leastThinking";
import { paragraphNumbers, type ParagraphNumbers } from "./paragraphNumbers";
import { serviceTurns } from "./serviceTurns";
import { isOpeningTitle, openingTitle, sectionSeries } from "./sectionTitles";

/**
 * The first pass of reference assembly: the whole paper is organized in one reply per part,
 * the parts in parallel, without tools. Each part sees the complete source so a question that
 * crosses into the next part is still organized whole; a long one, more than a reply can be
 * given whole, sees its own paragraphs and those around them. What the program does not accept
 * goes back once with the exact reasons.
 */

export interface PlanEntry { ref: string; text: string; role: string; questionNumber?: string }
export interface PlannedFragment { key: string; blocks: unknown[]; continuesPrevious?: boolean; answerFor?: unknown }
export interface PlanReply { part: number; raw: string }
export interface ReferencePlan {
  /** Fragments in the order of the parts, each tagged with the part that wrote it. */
  fragments: (PlannedFragment & { part: number })[];
  /** Parts whose reply could not be used, with the reason. */
  failures: { part: number; from: string; to: string; error: string }[];
  ranges: { from: number; to: number }[];
  outputs: PlanReply[];
}

/** About how many paragraphs one reply organizes; a reply stays well inside the output limit and request timeout. */
const PART_SIZE = 160;
/** Of a long paper, the most characters one part holds. */
const PART_CHARACTERS = 30000;
const MAX_PARTS = 6;

/**
 * Longer than this, a reply is not given the whole source but the paragraphs it works on and those around them: the whole
 * of a long collection is more than a model takes in, and every part would pay for all of it. A long source has as many
 * parts as its length needs, so many under way at a time.
 */
export const LONG_SOURCE = 160000;
const isLong = (source: string) => source.length > LONG_SOURCE;
/** Paragraphs shown before and after those a part organizes: where a question begins before them, or goes on after. */
const CONTEXT = { before: { paragraphs: 20, characters: 4000 }, after: { paragraphs: 60, characters: 12000 } };
/** Around the places a repair is about: about a question either side. */
const NEAR = { before: { paragraphs: 10, characters: 2000 }, after: { paragraphs: 30, characters: 6000 } };
const isDeepSeek = (credentials: ImportCredentials) => credentials.provider === "deepseek" || /^https:\/\/api\.deepseek\.com(?:\/|$)/i.test(credentials.baseUrl);
/** Replies under way at once for a long source's many parts: DeepSeek does not limit requests at once, other services may. */
const repliesAtOnce = (credentials: ImportCredentials) => isDeepSeek(credentials) ? 24 : 8;
type Turn = <T>(task: () => Promise<T>) => Promise<T>;
/** Turns for the replies of a long source, so many at a time; none for a short one, whose parts are few. */
function turns(options: { source: string; credentials: ImportCredentials; signal: AbortSignal }): Turn | undefined {
  if (!isLong(options.source)) return undefined;
  const turnAt = serviceTurns(repliesAtOnce(options.credentials), error => !!conversionServiceProblem(error.message));
  return task => turnAt("replies", options.signal, task);
}

/** "【拓展运用】" before "(4)…": a title printed inside a question; a part cut there leaves the question's last parts to the next one. */
const titleInQuestion = (entry: PlanEntry, next: PlanEntry | undefined) => /^\s*【[^【】]{1,12}】\s*$/.test(entry.text)
  && !(next && (next.role === "heading" || importSectionLabel(next.text) || importPunctuatedQuestionStart(next.text)));
/**
 * Where a book or paper of no printed titles shows its parts all the same: its title printed again at the top of a page,
 * and titles of one series ("第 1 天打卡练习", "第 2 天打卡练习", …).
 */
function titledStarts(entries: PlanEntry[]): Set<number> {
  const title = openingTitle(entries.map(entry => ({ text: entry.text, question: entry.questionNumber !== undefined })));
  const first = entries.findIndex(entry => isOpeningTitle(title, entry.text));
  const short = entries.flatMap((entry, at) => ["body", "heading"].includes(entry.role) && entry.text.length <= 40 ? [{ at, text: entry.text }] : []);
  return new Set([...entries.flatMap((entry, at) => at > first && isOpeningTitle(title, entry.text) ? [at] : []), ...[...sectionSeries(short)].map(index => short[index].at)]);
}
const startsSection = (entries: PlanEntry[], index: number, titled: Set<number>) => {
  const entry = entries[index];
  return entry.role === "heading" && !titleInQuestion(entry, entries[index + 1]) || titled.has(index) || Boolean(importSectionLabel(entry.text)) || entry.role !== "answer" && isImportAnswerHeading(entry.text);
};
const startsQuestion = (entry: PlanEntry, previous: PlanEntry | undefined) =>
  entry.role === "body" && entry.questionNumber !== undefined && entry.questionNumber !== previous?.questionNumber;

/**
 * Parts of about equal size, cut where a section or answer area begins, else where a printed
 * question begins, so a question is rarely split between two replies.
 */
export function referencePlanRanges(entries: PlanEntry[], within: (index: number) => boolean = () => false, long = false): { from: number; to: number }[] {
  // A long paper is cut by its length as well, its paragraphs being of any length: each part is listed with what is
  // around it, and a part of a few very long paragraphs would be most of the paper.
  const upTo = [0];
  for (const entry of entries) upTo.push(upTo.at(-1)! + entry.text.length);
  const length = upTo.at(-1)!, byLength = long ? Math.ceil(length / PART_CHARACTERS) : 0;
  const parts = Math.min(long ? Infinity : MAX_PARTS, Math.max(1, Math.round(entries.length / PART_SIZE), byLength));
  const even = (part: number) => !long ? Math.round(entries.length * part / parts) : part >= parts ? entries.length : Math.max(1, upTo.findIndex(at => at >= length * part / parts));
  const cuts = [0], titled = titledStarts(entries);
  for (let part = 1; part < parts; part++) {
    const target = even(part), window = long ? Math.floor(Math.min(target - even(part - 1), even(part + 1) - target) / 2) : Math.floor(entries.length / parts / 2);
    let best: number | undefined, bestScore = Infinity;
    for (let index = Math.max(cuts.at(-1)! + 1, target - window); index <= Math.min(entries.length - 1, target + window); index++) {
      const kind = within(index) ? undefined : startsSection(entries, index, titled) ? 0 : startsQuestion(entries[index], entries[index - 1]) ? 1 : undefined;
      if (kind === undefined) continue;
      const score = kind * window + Math.abs(index - target);
      if (score < bestScore) { best = index; bestScore = score; }
    }
    // A long paper with no section or question beginning near a cut is cut there all the same, not left as a part
    // several times the size: its reply goes on with a question that runs past its paragraphs.
    if (best === undefined && long) best = target;
    if (best !== undefined && best > cuts.at(-1)!) cuts.push(best);
  }
  return cuts.map((from, index) => ({ from, to: cuts[index + 1] ?? entries.length }));
}

/** Where to halve a part that did not come back: at a section or question start nearest the middle. */
function splitPoint(entries: PlanEntry[], range: { from: number; to: number }, within: (index: number) => boolean = () => false): number {
  const target = Math.floor((range.from + range.to) / 2), window = Math.floor((range.to - range.from) / 4), titled = titledStarts(entries);
  let best = target, bestScore = Infinity;
  for (let index = Math.max(range.from + 1, target - window); index <= Math.min(range.to - 1, target + window); index++) {
    const kind = within(index) ? undefined : startsSection(entries, index, titled) ? 0 : startsQuestion(entries[index], entries[index - 1]) ? 1 : undefined;
    if (kind === undefined) continue;
    const score = kind * window + Math.abs(index - target);
    if (score < bestScore) { best = index; bestScore = score; }
  }
  return best;
}

/** Lines a page broke in the middle of a sentence are joined back: checked paragraph by paragraph. */
export const PLAN_JOIN_RULE = `- 逐段检查排版断行：上一段在句子中间断开、没有句末标点，下一段接着说的（如“…（共5小题，每小题2”和“分）”，“…选出最佳”和“选项，并在答题卡上…”），后一段加 join:true 接回。大题说明、材料、题干和选项都要检查，标为“首行缩进”的新段落不接。`;

export const REFERENCE_PLAN_OUTPUT = `## 输出

本次不使用工具，直接返回一个 JSON 对象：{"fragments":[{"key":"q1","blocks":[...]}]}

- 按一道完整题或题组一个片段，章节标题可以独立成片段；key 只用字母、数字、下划线和连字符，在本次回复中不重复。blocks 的写法见上面的“结构”和“段落的版式设置”。
- 只整理指定范围内的段落，范围内每个 ref 恰好使用一次。范围开头若接着上一部分的题目、题组、选项或答案（如同一篇材料的后续小题），这些段落由上一部分整理，你跳过它们，从范围内第一个新开始的标题、题目或题组开始。范围内开始的题目或题组延续到范围之后时，把它完整整理完，包括范围之后属于它的段落。
- 本次不做局部修订，内容一律按原样引用。
${PLAN_JOIN_RULE}
- 不输出解释、Markdown 或代码块。`;

/** The rules' reading as it is listed, and the shorthand that cites what they have right; `name` begins a paragraph's name in the listing. */
const rulesShorthand = (name: string) => `## 程序的整理

程序已按原稿印的题号、选项、【答案】【解析】和老师设的标记把原稿整理了一遍，标在清单的方括号里：“R5题干”“R5选项A”“R5答案”“R5解析”表示这一段被整理进程序的第 R5 项（一道题），“R3标题”是程序整理出的标题；没有 R 编号的段落，程序留作了题外的正文。“规则存疑”是程序自己拿不准的地方。程序的整理可能有误，以原稿实际内容为准。程序只看编号认题，讲义里编号的知识要点、公式、例句和说明也会被它认成题目：本身和所在大题都没有要学生作答的内容（问题、空、选项或作答要求）的，按正文写出。

整理对的部分用简写原样引用，不必逐段写出：

- {"rules":"R21~R25"}：依次原样使用程序的第 R21 到 R25 项，只用一项写 {"rules":"R7"}。可以放在 blocks 或题组的 questions 里。
- {"refs":"${name}40~${name}46"}：依次引用从 ${name}40 到 ${name}46 的每一段，两头写清单中完整的 ref，不带任何设置，可以放在任何写 ref 的地方。要设置版式、去前缀或 join 的段落单独写。
- {"blanks":"41~50"}：在题组的 questions 里依次生成第 41 到 50 题，题干为 []，用于短文中的编号填空。

例如把短文和 R21～R25 做成阅读题组：{"key":"reading_a","blocks":[{"type":"questionGroup","number":"","kind":"reading","material":[{"refs":"${name}40~${name}46"}],"questions":[{"rules":"R21~R25"}]}]}

写法要求：

- 程序整理对的题一律用 {"rules":…} 引用，连续几道都对时合成一条，如 {"rules":"R2~R11"}；不要把程序整理对的题逐段重写。
- 只有程序整理错或没整理的地方（标题版式、题组、没认出的题、放错位置的答案和解析、规则存疑处），才按上面的“结构”逐段写出。
- 简写展开后，范围内每个 ref 仍须恰好使用一次。`;
/** For an external AI application, which reads the listing with the paper's own names. */
export const REFERENCE_RULES_SHORTHAND = rulesShorthand("source_");

/** The output of a plan written over the rules' reading: the whole structure as in the plan, the rules' items available as shorthand. */
export const REFERENCE_PLAN_RULES_OUTPUT = `${REFERENCE_PLAN_OUTPUT}

${rulesShorthand("s")}`;

const sourcePrompt = (sourceName: string, count: number, source: string) => `原稿《${sourceName}》共 ${count} 段：\n\n<source>\n${source}\n</source>`;

type Range = { from: number; to: number };
/**
 * The source as one reply is given it: whole, or for a long one the lines of `ranges` with the paragraphs `around` them,
 * saying how many are left out between. Its lines are its paragraphs, one each; where they are not, it goes whole.
 */
function sourceFor(options: { source: string; sourceName: string; entries: PlanEntry[] }, ranges: Range[], around = CONTEXT): string {
  const { source, sourceName, entries } = options;
  const lines = isLong(source) ? source.split("\n") : [];
  if (lines.length !== entries.length || !ranges.length) return sourcePrompt(sourceName, entries.length, source);
  const spans = ranges.map(range => {
    let from = range.from, to = range.to, before = 0, after = 0;
    while (from > 0 && range.from - from < around.before.paragraphs && before + lines[from - 1].length <= around.before.characters) before += lines[--from].length;
    while (to < lines.length && to - range.to < around.after.paragraphs && after + lines[to].length <= around.after.characters) after += lines[to++].length;
    return { from, to };
  }).sort((one, other) => one.from - other.from);
  const merged: Range[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to); else merged.push({ ...span });
  }
  const pieces: string[] = [];
  let at = 0;
  for (const span of merged) {
    if (span.from > at) pieces.push(`（此处省略 ${span.from - at} 段）`);
    pieces.push(lines.slice(span.from, span.to).join("\n"));
    at = span.to;
  }
  if (at < lines.length) pieces.push(`（此处省略 ${lines.length - at} 段）`);
  return `原稿《${sourceName}》共 ${entries.length} 段，篇幅较长，下面只附上这次要处理的段落和前后的几段，省略的地方注明了段数：\n\n<source>\n${pieces.join("\n")}\n</source>`;
}

/** Paragraphs further apart than this are shown as two places, not as everything between. */
const APART = 40;
/** The places of the paper the paragraphs `refs` are in, those near each other together. */
function placesOfRefs(entries: PlanEntry[], refs: Iterable<string>): Range[] {
  const at = new Map(entries.map((entry, index) => [entry.ref, index]));
  const sorted = [...new Set([...refs].flatMap(ref => at.get(ref) ?? []))].sort((one, other) => one - other), ranges: Range[] = [];
  for (const place of sorted) {
    const last = ranges.at(-1);
    if (last && place - last.to < APART) last.to = place + 1; else ranges.push({ from: place, to: place + 1 });
  }
  return ranges;
}
/** The paragraphs an issue, a reason or a fragment as written names. */
const namedRefs = (text: string) => [...new Set([...text.matchAll(/"ref":"([^"]+)"/g)].map(match => match[1]).concat(text.match(/(?<![\w-])[\w-]*(?:source|line|formula|figure)_[\w-]+|pdf_[\w-]+|page_[\w-]+/g) ?? []))];

/** How long the source is given to be read before the parts go out without it. */
const SOURCE_READ_MS = 20000;

/**
 * Has the service read the source once before requests that all begin with it are sent together. A prompt cache holds a
 * beginning only once a request with it has been read, so parts sent at the same moment each paid for the whole source:
 * a 20-page scan's twelve parts sent half a million tokens. After one short request DeepSeek reads it again from its
 * cache, at a fiftieth of the price. Only DeepSeek's cache was measured. Not read, the parts go out all the same.
 */
async function readSourceFirst(options: { source: string; sourceName: string; entries: PlanEntry[]; systemPrompt: string; credentials: ImportCredentials; signal: AbortSignal; observe?: ImportCallObserver }, requests: number, numbers: ParagraphNumbers) {
  const { credentials, signal } = options;
  // A long source is given in pieces, and no two requests begin alike.
  if (requests < 2 || isLong(options.source) || !isDeepSeek(credentials)) return;
  try {
    await runImportAgent({ ...credentials, maxOutputTokens: 16 }, numbers.shown(`${sourcePrompt(options.sourceName, options.entries.length, options.source)}\n\n先读完原稿，只回复“好”。`), [],
      AbortSignal.any([signal, AbortSignal.timeout(SOURCE_READ_MS)]), options.systemPrompt, options.observe, "reference-source", "text");
  } catch {
    signal.throwIfAborted();
  }
}

/** Fragments from a reply; anything not shaped like one is left out rather than failing the reply. */
function parseFragments(raw: string): PlannedFragment[] {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const value = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  if (!Array.isArray(value?.fragments)) throw new Error("缺少 fragments 数组");
  return value.fragments.filter((fragment: any) => fragment && typeof fragment === "object" && Array.isArray(fragment.blocks) && fragment.blocks.length)
    .map((fragment: any, index: number) => ({ key: typeof fragment.key === "string" && /^[a-zA-Z0-9_-]{1,60}$/.test(fragment.key) ? fragment.key : `f${index + 1}`, blocks: fragment.blocks,
      ...(fragment.continuesPrevious === true ? { continuesPrevious: true } : {}), ...(fragment.answerFor !== undefined ? { answerFor: fragment.answerFor } : {}) }));
}

/**
 * Output allowed for one reply: a paragraph takes about 25 tokens to place, so this leaves ample room,
 * while a reply that keeps going past the paragraphs it was given (a runaway) ends within seconds. A model that cannot
 * go without thinking spends output on that too, and is not held to it.
 */
const replyTokens = (paragraphs: number) => Math.min(8000, 1500 + paragraphs * 60);
/** This many paragraphs left at the end of a part are more than one question, and more than the repair is for. */
const STOPPED_EARLY = 10;

/**
 * Where a part is to be gone on with, when its reply stopped long before the end: a reply can be whole, with nothing
 * wrong in it, and have only the first few questions. What was left out went to the agent, which took minutes. The last
 * fragment may not be whole, so that is where; undefined when the reply got to the end.
 */
function stoppedAt(entries: PlanEntry[], range: { from: number; to: number }, fragments: PlannedFragment[], refsOf?: (fragment: PlannedFragment) => string[]): number | undefined {
  const at = new Map(entries.slice(range.from, range.to).map((entry, index) => [entry.ref, range.from + index]));
  const spans = fragments.map(fragment => placesOf(fragment, at, refsOf)).filter(places => places.length).map(places => ({ first: Math.min(...places), last: Math.max(...places) }));
  if (!spans.length) return range.to - range.from >= STOPPED_EARLY ? range.from : undefined;
  const last = spans.reduce((one, other) => other.last > one.last ? other : one);
  return range.to - 1 - last.last >= STOPPED_EARLY ? last.first : undefined;
}
/** The places of a fragment's paragraphs, of those in `at`. */
const placesOf = (fragment: PlannedFragment, at: ReadonlyMap<string, number>, refsOf?: (fragment: PlannedFragment) => string[]) =>
  (refsOf ? refsOf(fragment) : [...JSON.stringify(fragment.blocks).matchAll(/"ref":"([^"]+)"/g)].map(match => match[1])).flatMap(ref => at.get(ref) ?? []);

/**
 * One reply, asked again once with the reason when it cannot be read. A reply that ran past its length is not
 * asked again as it was: the caller gives half the paragraphs to each of two replies instead (`smaller`).
 * When the service itself fails (balance, key, connection), asking again or in halves would fail the same way.
 */
async function reply(options: { prompt: string; systemPrompt: string; credentials: ImportCredentials; signal: AbortSignal; observe?: ImportCallObserver; stage: string; paragraphs: number; turn?: Turn; numbers: ParagraphNumbers },
  outputs: PlanReply[], part: number): Promise<{ fragments: PlannedFragment[] } | { error: string; smaller?: boolean }> {
  let error = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    options.signal.throwIfAborted();
    let raw: string;
    try {
      // Plain text: a JSON-only response format sometimes ran on with blank output until the limit.
      const asked = options.numbers.shown(options.prompt);
      const prompt = attempt ? `${asked}\n\n上次的回复无法使用：${error}。请修正后重新返回完整 JSON。` : asked;
      const ask = () => runImportAgent({ ...options.credentials, ...(leastThinking(options.credentials) ? {} : { maxOutputTokens: replyTokens(options.paragraphs) }) }, prompt, [], options.signal,
        options.systemPrompt, options.observe, options.stage, "text");
      raw = options.numbers.named(await (options.turn ? options.turn(ask) : ask()));
    } catch (failure) {
      options.signal.throwIfAborted();
      const message = (failure instanceof Error ? failure.message : String(failure)).slice(0, 300);
      const partial = (failure as { partialText?: unknown })?.partialText;
      if (typeof partial === "string") outputs.push({ part, raw: `[超出长度，共 ${partial.length} 字，以下为开头和结尾]${partial.slice(0, 1500)}\n……\n${partial.slice(-2500)}` });
      return { error: message, ...(/超过模型输出长度/.test(message) ? { smaller: true } : {}) };
    }
    outputs.push({ part, raw });
    try { return { fragments: parseFragments(raw) }; }
    catch (failure) { error = (failure instanceof Error ? failure.message : String(failure)).slice(0, 300); }
  }
  return { error, smaller: true };
}

/**
 * The rules' items of a part, and that those they have right are cited. Said only in the instructions, a third of the
 * parts of a book wrote every question out again, just as the rules had them.
 */
function rulesIn(source: string, entries: PlanEntry[], range: Range): string {
  const lines = source.split("\n");
  if (lines.length !== entries.length) return "";
  const items = lines.slice(range.from, range.to).flatMap(line => /^\[[^\]]*? R(\d+)/.exec(line)?.[1] ?? []).map(Number);
  if (!items.length) return "";
  const first = Math.min(...items), last = Math.max(...items);
  return `这部分程序整理的是 ${first === last ? `R${first}` : `R${first} 到 R${last}`}：整理对的用 {"rules":"…"} 引用，连续几项合成一条，不逐段重写；只逐段写出程序整理错的和没整理的。`;
}

export async function planReferenceFragments(options: {
  entries: PlanEntry[]; source: string; sourceName: string; systemPrompt: string;
  credentials: ImportCredentials; signal: AbortSignal; observe?: ImportCallObserver;
  /** Whether the listing names the rules' items, for a reply to cite. */
  items?: boolean;
  /** The paragraphs a fragment uses, where it may name them in shorthand. */
  refsOf?: (fragment: PlannedFragment) => string[];
  /** Whether a paragraph is inside a group or a question of parts, where the paper is not divided between replies. */
  within?: (index: number) => boolean;
}): Promise<ReferencePlan> {
  const { entries, refsOf, within } = options;
  const plan: ReferencePlan = { fragments: [], failures: [], ranges: [], outputs: [] }, numbers = paragraphNumbers(entries);
  const ranges = referencePlanRanges(entries, within, isLong(options.source)), turn = turns(options);
  const whole = ranges.length === 1;
  type Result = { range: { from: number; to: number }; fragments: PlannedFragment[]; error?: string };
  const positions = new Map(entries.map((entry, index) => [entry.ref, index]));
  const halves = async (range: { from: number; to: number }, splits: number): Promise<Result[]> => {
    const middle = splitPoint(entries, range, within);
    return (await Promise.all([organize({ from: range.from, to: middle }, splits), organize({ from: middle, to: range.to }, splits)])).flat();
  };
  /** A part that does not come back is halved, and a half once more; so is what one that stopped early left. */
  const organize = async (range: { from: number; to: number }, splits: number): Promise<Result[]> => {
    const from = entries[range.from].ref, to = entries[range.to - 1].ref;
    const scope = whole && range.from === 0 && range.to === entries.length ? `整理全部 ${entries.length} 段。`
      : `全卷分成几部分同时整理，你负责从 [${from}] 到 [${to}] 的 ${range.to - range.from} 段。其余部分由别人整理，只用来理解上下文。`;
    const ruled = options.items ? rulesIn(options.source, entries, range) : "";
    // The source comes first and is the same in every part, so the parts share the service's prompt cache.
    const result = await reply({ ...options, prompt: `${sourceFor(options, [range])}\n\n${scope}${ruled}`, stage: "reference-plan", paragraphs: range.to - range.from, turn, numbers }, plan.outputs, -1);
    if ("fragments" in result) {
      const from = splits ? stoppedAt(entries, range, result.fragments, refsOf) : undefined;
      if (from === undefined) return [{ range, fragments: result.fragments }];
      // One that goes on past there is organized again with the rest of it.
      const kept = result.fragments.filter(fragment => placesOf(fragment, positions, refsOf).every(place => place < from));
      const rest = { from, to: range.to };
      return [...(from > range.from ? [{ range: { from: range.from, to: from }, fragments: kept }] : []), ...await (rest.to - rest.from >= 20 ? halves(rest, splits - 1) : organize(rest, splits - 1))];
    }
    if (result.smaller && splits && range.to - range.from >= 20) return halves(range, splits - 1);
    return [{ range, fragments: [], error: result.error }];
  };
  await readSourceFirst(options, ranges.length, numbers);
  const results = (await Promise.all(ranges.map(range => organize(range, 2)))).flat();
  // Keys stay unique across parts, so a later write can replace exactly one fragment.
  const keys = new Set<string>();
  results.forEach((result, part) => {
    plan.ranges.push(result.range);
    if (result.error !== undefined) plan.failures.push({ part, from: entries[result.range.from].ref, to: entries[result.range.to - 1].ref, error: result.error });
    for (const fragment of result.fragments) {
      let key = fragment.key;
      for (let suffix = 2; keys.has(key); suffix++) key = `${fragment.key}-${suffix}`;
      keys.add(key);
      plan.fragments.push({ ...fragment, key, part });
    }
  });
  return plan;
}

/**
 * The second and last tool-free reply: the fragments the program refused, with each reason, the paragraphs no fragment
 * placed, and what the checks of the whole paper find. It returns replacements for those, and may write a saved
 * fragment again whole under its key. Large repairs go out in parallel batches of about a hundred paragraphs; each saved
 * fragment that may be written again is given to one batch only, the one whose work names it, so no two replies rewrite
 * the same place.
 */
export async function repairReferenceFragments(options: {
  entries: PlanEntry[]; source: string; sourceName: string; systemPrompt: string; accepted: string[];
  refused: { fragment: PlannedFragment; error: string }[]; missing: string[];
  credentials: ImportCredentials; signal: AbortSignal; observe?: ImportCallObserver; outputs: PlanReply[];
  /** What the checks of the whole draft find; the fragments that put it right may replace saved ones by their keys. */
  issues?: string[];
  /** Where each placed paragraph is: the saved fragment and the number of the question it is in. */
  owners?: ReadonlyMap<string, { key: string; number?: string }>;
  /** A saved fragment as it now is, for one that may be written again. */
  current?: (key: string) => unknown[] | undefined;
  /** The paragraphs a fragment uses, where it may name them in shorthand. */
  refsOf?: (fragment: PlannedFragment) => string[];
}): Promise<{ fragments: PlannedFragment[]; service?: string }> {
  const long = isLong(options.source), at = new Map(options.entries.map((entry, index) => [entry.ref, index]));
  const fragmentRefs = (fragment: PlannedFragment) => options.refsOf?.(fragment) ?? namedRefs(JSON.stringify(fragment.blocks));
  // Many refused fragments in one reply ran past its length (13 cloze passages of a practice set), and all of them went
  // to ChalkLee AI one by one; batches of about a hundred paragraphs are repaired side by side instead.
  const size = ({ fragment }: { fragment: PlannedFragment }) => long ? Math.max(1, fragmentRefs(fragment).length) : JSON.stringify(fragment.blocks).split('"ref"').length - 1;
  const batches: { refused: typeof options.refused; missing: string[]; issues: string[]; paragraphs: number; keys: Set<string> }[] = [];
  const open = () => { const batch = { refused: [] as typeof options.refused, missing: [] as string[], issues: [] as string[], paragraphs: 0, keys: new Set<string>() }; batches.push(batch); return batch; };
  let batch = open();
  // A refused fragment's paragraphs go with it: given to another batch as well, both wrote them.
  const refusedRefs = new Set(options.refused.flatMap(({ fragment }) => [...JSON.stringify(fragment.blocks).matchAll(/"ref":"([^"]+)"/g)].map(match => match[1])));
  if (long) {
    // A long paper's are repaired near each other, so each batch is shown a few places of it.
    const first = (refs: string[]) => Math.min(...refs.map(ref => at.get(ref) ?? Infinity), Infinity);
    type Part = typeof batch;
    const items: { place: number; size: number; add: (part: Part) => void }[] = [
      ...options.refused.map(item => ({ place: first([...fragmentRefs(item.fragment), ...namedRefs(item.error)]), size: size(item), add: (part: Part) => { part.refused.push(item); } })),
      ...options.missing.filter(ref => !refusedRefs.has(ref)).map(ref => ({ place: at.get(ref) ?? Infinity, size: 1, add: (part: Part) => { part.missing.push(ref); } })),
      ...(options.issues ?? []).map(issue => ({ place: first(namedRefs(issue)), size: 20, add: (part: Part) => { part.issues.push(issue); } }))
    ].sort((one, other) => one.place - other.place);
    for (const item of items) {
      if (batch.paragraphs && batch.paragraphs + item.size > REPAIR_PARAGRAPHS) batch = open();
      item.add(batch); batch.paragraphs += item.size;
    }
  } else {
    for (const item of options.refused) {
      if (batch.paragraphs && batch.paragraphs + size(item) > REPAIR_PARAGRAPHS) batch = open();
      batch.refused.push(item); batch.paragraphs += size(item);
    }
    for (const ref of options.missing.filter(ref => !refusedRefs.has(ref))) {
      if (batch.paragraphs >= REPAIR_PARAGRAPHS) batch = open();
      batch.missing.push(ref); batch.paragraphs++;
    }
    for (const issue of options.issues ?? []) { batches[0].issues.push(issue); batches[0].paragraphs += 20; }
  }
  const owners = options.owners ?? new Map<string, { key: string; number?: string }>();
  const saved = new Set(options.accepted);
  // The saved fragments each batch's work is about: those holding a paragraph it names, or next to one it is to place.
  const named = (part: typeof batch) => {
    const refs = [...part.refused.flatMap(({ fragment, error }) => [...JSON.stringify(fragment.blocks).matchAll(/"ref":"([^"]+)"/g)].map(match => match[1]).concat(error.match(/[\w-]*source_[\w-]+|pdf_[\w-]+|page_[\w-]+/g) ?? [])),
      ...part.issues.flatMap(issue => issue.match(/(?<![\w-])[\w-]*(?:source|line|formula|figure)_[\w-]+/g) ?? [])];
    // An issue that names a question by its number gives the fragment holding it, where one or two questions have it.
    const numbered = part.issues.flatMap(issue => [...issue.matchAll(/第\s*([^\s第题，。；]{1,8}?)\s*题/g)].flatMap(match => {
      const holders = [...new Set([...owners.values()].filter(owner => owner.number === match[1]).map(owner => owner.key))];
      return holders.length <= 2 ? holders : [];
    }));
    const keys = new Set([...refs.flatMap(ref => owners.get(ref)?.key ?? []), ...part.issues.flatMap(issue => [...issue.matchAll(/片段\s*([\w-]+)/g)].map(match => match[1])), ...numbered]);
    for (const ref of part.missing) {
      for (const step of [-1, 1]) {
        const key = owners.get(options.entries[(at.get(ref) ?? -2) + step]?.ref ?? "")?.key;
        if (key) keys.add(key);
      }
      const number = options.entries[at.get(ref) ?? -1]?.questionNumber, found = number ? nearestQuestion(options.entries, owners, number, at.get(ref)!) : undefined;
      if (found) keys.add(found.key);
    }
    return [...keys].filter(key => saved.has(key));
  };
  const given = new Set<string>();
  for (const part of batches) for (const key of named(part)) if (!given.has(key)) { given.add(key); part.keys.add(key); }
  const others = batches.length > 1 ? ["其余没通过或没整理的段落由别人同时处理，只用来理解上下文，不要输出。"] : [];
  // The plan's requests began with the same source, so the service has it cached: it is not read again first.
  const work = batches.filter(part => part.paragraphs), turn = turns(options), numbers = paragraphNumbers(options.entries);
  const results = await Promise.all(work.map(async part => {
    const rewritable = [...part.keys];
    const written = rewritable.flatMap(key => { const blocks = options.current?.(key); return blocks ? [JSON.stringify({ key, blocks })] : []; });
    // Fragments too long to show are not shown, nor is the reply shown their paragraphs.
    const shown = written.join("").length <= 30000 ? written : [];
    // A fragment it may write again is written whole: its paragraphs count towards how long the reply may be.
    const rewritten = shown.join("").split('"ref"').length - 1;
    // Of a long paper a reply is shown only where it is to look; with nowhere named, there is nothing it could be shown.
    const focus = long ? placesOfRefs(options.entries, [...part.refused.flatMap(({ fragment, error }) => [...fragmentRefs(fragment), ...namedRefs(error)]), ...part.missing,
      ...part.issues.flatMap(namedRefs), ...shown.flatMap(namedRefs)]) : [];
    if (long && !focus.length) return { fragments: [] };
    const rewrite = rewritable.length ? `其中 ${rewritable.join("、")} 可以用原来的 key 输出改好的完整片段，它会整段替换原来的片段，片段里其余的内容照原样写上；其余已保存的片段不要输出。` : "已保存的片段不要输出。";
    const task = [
      long ? `其他段落已经整理保存。${rewrite}` : `已保存的片段（其中的 ref 已经使用）：${options.accepted.join("、") || "无"}。${rewrite}`,
      ...(shown.length ? [`可以改写的片段现在是：\n${shown.join("\n")}`] : []),
      ...(part.refused.length ? [`下面的片段没有通过程序校验，按原因修正后重新输出完整片段，key 不变：\n${part.refused.map(({ fragment, error }) => `原因：${error}\n${JSON.stringify({ key: fragment.key, blocks: fragment.blocks })}`).join("\n\n")}`] : []),
      ...(part.missing.length ? [missingWhere(options.entries, part.missing, owners)] : []),
      ...(part.issues.length ? [`整卷检查还有下面的问题，输出解决它们的片段：\n${part.issues.map(issue => `- ${issue}`).join("\n")}`] : []),
      ...others,
      `只输出修正、补写和需要整段改写的片段。这次不限范围：上面列出的段落都由你整理。`
    ].join("\n\n");
    return reply({ ...options, prompt: `${long ? sourceFor(options, focus, NEAR) : sourcePrompt(options.sourceName, options.entries.length, options.source)}\n\n${task}`, stage: "reference-plan-repair", paragraphs: part.paragraphs + rewritten, turn, numbers }, options.outputs, -1);
  }));
  // A saved fragment written again by a batch it was not given to is left as it was.
  const fragments = results.flatMap((result, index) => "fragments" in result ? result.fragments.filter(fragment => !saved.has(fragment.key) || work[index].keys.has(fragment.key)) : []);
  const service = results.map(result => "error" in result ? conversionServiceReason(result.error) : undefined).find(Boolean);
  return { fragments, service };
}

/** The paragraphs left out, each run with what is either side of it and the question its lines are read as part of:
 *  most belong to a question saved already, which is written again whole under its fragment's key. The question a
 *  number names is the one with that number nearest the run, as numbers start again in each chapter of some papers. */
function nearestQuestion(entries: PlanEntry[], owners: ReadonlyMap<string, { key: string; number?: string }>, number: string, index: number) {
  const at = new Map(entries.map((entry, place) => [entry.ref, place]));
  let best: { key: string; distance: number } | undefined;
  for (const [ref, owner] of owners) {
    if (owner.number !== number || !at.has(ref)) continue;
    const distance = Math.abs(at.get(ref)! - index);
    if (!best || distance < best.distance) best = { key: owner.key, distance };
  }
  return best;
}

function missingWhere(entries: PlanEntry[], missing: string[], owners: ReadonlyMap<string, { key: string; number?: string }>): string {
  const left = new Set(missing), at = new Map(entries.map((entry, index) => [entry.ref, index]));
  const where = (owner: { key: string; number?: string } | undefined) => owner && (owner.number ? `片段 ${owner.key} 的第${owner.number}题` : `片段 ${owner.key}`);
  const nearest = (number: string, index: number) => nearestQuestion(entries, owners, number, index);
  const runs: PlanEntry[][] = [];
  for (const entry of entries) if (left.has(entry.ref)) {
    const last = runs.at(-1)?.at(-1);
    // A run is cut where the question its lines are read as part of changes, so each question's lines are named apart.
    if (last && at.get(last.ref)! + 1 === at.get(entry.ref) && (last.questionNumber ?? "") === (entry.questionNumber ?? "")) runs.at(-1)!.push(entry); else runs.push([entry]);
  }
  const lines = runs.map(run => {
    const first = at.get(run[0].ref)!, before = where(owners.get(entries[first - 1]?.ref ?? "")), after = where(owners.get(entries[at.get(run.at(-1)!.ref)! + 1]?.ref ?? ""));
    const numbers = [...new Set(run.flatMap(entry => entry.questionNumber ? [entry.questionNumber] : []))];
    const said = [before && `前一段在${before}`, after && `后一段在${after}`, ...numbers.flatMap(number => { const found = nearest(number, first); return found ? [`第${number}题在片段 ${found.key}`] : []; })].filter(Boolean).join("，");
    const text = run[0].text.replace(/\s+/g, " ").slice(0, 24);
    return `- ${run.length > 2 ? `${run[0].ref}~${run.at(-1)!.ref}` : run.map(entry => entry.ref).join("、")}（${run.length > 1 ? "开头是" : ""}“${text}”${said ? `；${said}` : ""}）`;
  });
  return `还没有片段使用的段落，按原稿结构整理进片段。属于已保存的某道题时，按上面的说明改写那个片段：\n${lines.join("\n")}`;
}

/** Paragraphs one repair reply takes on, well within its output limit. */
const REPAIR_PARAGRAPHS = 100;
