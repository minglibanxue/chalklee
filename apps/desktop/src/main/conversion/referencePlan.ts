import { importSectionLabel, isImportAnswerHeading } from "../../shared/conversion/answerSource";
import { importPunctuatedQuestionStart } from "../../shared/conversion/questionAnchors";
import { runImportAgent, type ImportCallObserver, type ImportCredentials } from "./model";

/**
 * The first pass of reference assembly: the whole paper is organized in one reply per part,
 * the parts in parallel, without tools. Each part sees the complete source so a question that
 * crosses into the next part is still organized whole. What the program does not accept goes
 * back once with the exact reasons; whatever is still left is for the assembling agent, which
 * then only fixes what is left.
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
const PART_SIZE = 110;
const MAX_PARTS = 6;

/** "【拓展运用】" before "(4)…": a title printed inside a question; a part cut there leaves the question's last parts to the next one. */
const titleInQuestion = (entry: PlanEntry, next: PlanEntry | undefined) => /^\s*【[^【】]{1,12}】\s*$/.test(entry.text)
  && !(next && (next.role === "heading" || importSectionLabel(next.text) || importPunctuatedQuestionStart(next.text)));
const startsSection = (entries: PlanEntry[], index: number) => {
  const entry = entries[index];
  return entry.role === "heading" && !titleInQuestion(entry, entries[index + 1]) || Boolean(importSectionLabel(entry.text)) || entry.role !== "answer" && isImportAnswerHeading(entry.text);
};
const startsQuestion = (entry: PlanEntry, previous: PlanEntry | undefined) =>
  entry.role === "body" && entry.questionNumber !== undefined && entry.questionNumber !== previous?.questionNumber;

/**
 * Parts of about equal size, cut where a section or answer area begins, else where a printed
 * question begins, so a question is rarely split between two replies.
 */
export function referencePlanRanges(entries: PlanEntry[]): { from: number; to: number }[] {
  const parts = Math.min(MAX_PARTS, Math.max(1, Math.round(entries.length / PART_SIZE)));
  const cuts = [0];
  for (let part = 1; part < parts; part++) {
    const target = Math.round(entries.length * part / parts), window = Math.floor(entries.length / parts / 2);
    let best: number | undefined, bestScore = Infinity;
    for (let index = Math.max(cuts.at(-1)! + 1, target - window); index <= Math.min(entries.length - 1, target + window); index++) {
      const kind = startsSection(entries, index) ? 0 : startsQuestion(entries[index], entries[index - 1]) ? 1 : undefined;
      if (kind === undefined) continue;
      const score = kind * window + Math.abs(index - target);
      if (score < bestScore) { best = index; bestScore = score; }
    }
    if (best !== undefined && best > cuts.at(-1)!) cuts.push(best);
  }
  return cuts.map((from, index) => ({ from, to: cuts[index + 1] ?? entries.length }));
}

/** Where to halve a part that did not come back: at a section or question start nearest the middle. */
function splitPoint(entries: PlanEntry[], range: { from: number; to: number }): number {
  const target = Math.floor((range.from + range.to) / 2), window = Math.floor((range.to - range.from) / 4);
  let best = target, bestScore = Infinity;
  for (let index = Math.max(range.from + 1, target - window); index <= Math.min(range.to - 1, target + window); index++) {
    const kind = startsSection(entries, index) ? 0 : startsQuestion(entries[index], entries[index - 1]) ? 1 : undefined;
    if (kind === undefined) continue;
    const score = kind * window + Math.abs(index - target);
    if (score < bestScore) { best = index; bestScore = score; }
  }
  return best;
}

export const REFERENCE_PLAN_OUTPUT = `## 输出

本次不使用工具，直接返回一个 JSON 对象：{"fragments":[{"key":"q1","blocks":[...]}]}

- 按一道完整题或题组一个片段，章节标题可以独立成片段；key 只用字母、数字、下划线和连字符，在本次回复中不重复。blocks 的写法见上面的“结构”和“段落的版式设置”。
- 只整理指定范围内的段落，范围内每个 ref 恰好使用一次。范围开头若接着上一部分的题目、题组、选项或答案（如同一篇材料的后续小题），这些段落由上一部分整理，你跳过它们，从范围内第一个新开始的标题、题目或题组开始。范围内开始的题目或题组延续到范围之后时，把它完整整理完，包括范围之后属于它的段落。
- 本次不做局部修订，内容一律按原样引用。
- 逐段检查排版断行：上一段在句子中间断开、没有句末标点，下一段接着说的（如“…（共5小题，每小题2”和“分）”，“…选出最佳”和“选项，并在答题卡上…”），后一段加 join:true 接回。大题说明、材料、题干和选项都要检查，标为“首行缩进”的新段落不接。
- 不输出解释、Markdown 或代码块。`;

/** Rules first: the model checks the program's organization and writes only what is wrong (see ruleReview.ts). */
export const REFERENCE_REVIEW_OUTPUT = `## 输出

本次不使用工具，直接返回一个 JSON 对象：{"fragments":[{"key":"q1","blocks":[...]}]}

程序已按原稿印的题号、选项、【答案】【解析】和老师设的标记把原稿整理了一遍。方括号里的“R5题干”“R5选项A”“R5答案”“R5解析”表示这一段被整理进程序的第 R5 项（一道题），“R3标题”是程序整理出的标题；没有 R 编号的段落，程序留作了题外的正文。“规则存疑”是程序自己拿不准的地方。

你逐段核对程序的整理，只输出需要改的地方，程序整理对的不要输出：

- 每个片段是一道完整题、一个完整题组，或相邻的几个标题、段落，写法见上面的“结构”和“段落的版式设置”；key 只用字母、数字、下划线和连字符，在本次回复中不重复。片段替换程序对其中各段的整理；程序的某一项只被用到一部分时，其余段落由程序重新整理。
- 片段里可以用简写，省去逐段书写：
  - {"rules":"R21~R25"}：依次原样使用程序的第 R21 到 R25 项，只用一项写 {"rules":"R7"}。可以放在 blocks 或题组的 questions 里。
  - {"refs":"source_40~source_46"}：依次引用从 source_40 到 source_46 的每一段，两头写清单中完整的 ref，不带任何设置，可以放在任何写 ref 的地方。要设置版式、去前缀或 join 的段落单独写。
  - {"blanks":"41~50"}：在题组的 questions 里依次生成第 41 到 50 题，题干为 []，用于短文中的编号填空。
  例如把短文和 R21～R25 做成阅读题组：{"key":"reading_a","blocks":[{"type":"questionGroup","number":"","kind":"reading","material":[{"refs":"source_40~source_46"}],"questions":[{"rules":"R21~R25"}]}]}
- 常见要改的：
  - 试卷名、卷首信息、大题和小节标题、阅读理解篇号的版式。
  - 短文或材料与后面的小题做成题组：短文放 material，大题的答题说明留在题组外；七选五、信息匹配等的共用选项放题组的 options。
  - 程序没认出的题（如程序不认识的标记开头的例题、练习），以及题号、选项、答案、解析放错的段落。题干里按 (1)(2) 印的小问程序会自动拆开，不用改，拆不开的标着“规则存疑”；小问被放进解析等别处时要改。
  - 被拆断的句子用 join 接回，页码、页眉页脚用 omit。
- 分值由程序按“每题3分”“（12分）”等原文填写，不用写 score。
- 只改结构和版式，内容一律按原样引用，不做局部修订。只核对指定范围内的段落：范围开头接着上一部分的题目由上一部分负责；范围内开始的题目或题组延续到范围之后时，由你完整写出。
- 程序全部整理对了就返回 {"fragments":[]}。不输出解释、Markdown 或代码块。`;

const sourcePrompt = (sourceName: string, count: number, source: string) => `原稿《${sourceName}》共 ${count} 段：\n\n<source>\n${source}\n</source>`;

/** How long the source is given to be read before the parts go out without it. */
const SOURCE_READ_MS = 20000;

/**
 * Has the service read the source once before requests that all begin with it are sent together. A prompt cache holds a
 * beginning only once a request with it has been read, so parts sent at the same moment each paid for the whole source:
 * a 20-page scan's twelve parts sent half a million tokens. After one short request DeepSeek reads it again from its
 * cache, at a fiftieth of the price. Only DeepSeek's cache was measured. Not read, the parts go out all the same.
 */
async function readSourceFirst(options: { source: string; sourceName: string; entries: PlanEntry[]; systemPrompt: string; credentials: ImportCredentials; signal: AbortSignal; observe?: ImportCallObserver }, requests: number) {
  const { credentials, signal } = options;
  if (requests < 2 || !(credentials.provider === "deepseek" || /^https:\/\/api\.deepseek\.com(?:\/|$)/i.test(credentials.baseUrl))) return;
  try {
    await runImportAgent({ ...credentials, maxOutputTokens: 16 }, `${sourcePrompt(options.sourceName, options.entries.length, options.source)}\n\n先读完原稿，只回复“好”。`, [],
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
 * while a reply that keeps going past the paragraphs it was given (a runaway) ends within seconds.
 */
const replyTokens = (paragraphs: number) => Math.min(8000, 1500 + paragraphs * 60);
/** This many paragraphs left at the end of a part are more than one question, and more than the repair is for. */
const STOPPED_EARLY = 10;

/**
 * Where a part is to be gone on with, when its reply stopped long before the end: a reply can be whole, with nothing
 * wrong in it, and have only the first few questions. What was left out went to the agent, which took minutes. The last
 * fragment may not be whole, so that is where; undefined when the reply got to the end.
 */
function stoppedAt(entries: PlanEntry[], range: { from: number; to: number }, fragments: PlannedFragment[]): number | undefined {
  const at = new Map(entries.slice(range.from, range.to).map((entry, index) => [entry.ref, range.from + index]));
  const spans = fragments.map(fragment => placesOf(fragment, at)).filter(places => places.length).map(places => ({ first: Math.min(...places), last: Math.max(...places) }));
  if (!spans.length) return range.to - range.from >= STOPPED_EARLY ? range.from : undefined;
  const last = spans.reduce((one, other) => other.last > one.last ? other : one);
  return range.to - 1 - last.last >= STOPPED_EARLY ? last.first : undefined;
}
/** The places of a fragment's paragraphs, of those in `at`. */
const placesOf = (fragment: PlannedFragment, at: ReadonlyMap<string, number>) =>
  [...JSON.stringify(fragment.blocks).matchAll(/"ref":"([^"]+)"/g)].flatMap(match => at.get(match[1]) ?? []);

/**
 * One reply, asked again once with the reason when it cannot be read. A reply that ran past its length is not
 * asked again as it was: the caller gives half the paragraphs to each of two replies instead (`smaller`).
 * When the service itself fails (balance, key, connection), asking again or in halves would fail the same way.
 */
async function reply(options: { prompt: string; systemPrompt: string; credentials: ImportCredentials; signal: AbortSignal; observe?: ImportCallObserver; stage: string; paragraphs: number },
  outputs: PlanReply[], part: number): Promise<{ fragments: PlannedFragment[] } | { error: string; smaller?: boolean }> {
  let error = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    options.signal.throwIfAborted();
    let raw: string;
    try {
      // Plain text: a JSON-only response format sometimes ran on with blank output until the limit.
      raw = await runImportAgent({ ...options.credentials, maxOutputTokens: replyTokens(options.paragraphs) }, attempt ? `${options.prompt}\n\n上次的回复无法使用：${error}。请修正后重新返回完整 JSON。` : options.prompt, [], options.signal,
        options.systemPrompt, options.observe, options.stage, "text");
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

export async function planReferenceFragments(options: {
  entries: PlanEntry[]; source: string; sourceName: string; systemPrompt: string;
  credentials: ImportCredentials; signal: AbortSignal; observe?: ImportCallObserver;
}): Promise<ReferencePlan> {
  const { entries } = options;
  const plan: ReferencePlan = { fragments: [], failures: [], ranges: [], outputs: [] };
  const whole = referencePlanRanges(entries).length === 1;
  type Result = { range: { from: number; to: number }; fragments: PlannedFragment[]; error?: string };
  const positions = new Map(entries.map((entry, index) => [entry.ref, index]));
  const halves = async (range: { from: number; to: number }, splits: number): Promise<Result[]> => {
    const middle = splitPoint(entries, range);
    return (await Promise.all([organize({ from: range.from, to: middle }, splits), organize({ from: middle, to: range.to }, splits)])).flat();
  };
  /** A part that does not come back is halved, and a half once more; so is what one that stopped early left. */
  const organize = async (range: { from: number; to: number }, splits: number): Promise<Result[]> => {
    const from = entries[range.from].ref, to = entries[range.to - 1].ref;
    const scope = whole && range.from === 0 && range.to === entries.length ? `整理全部 ${entries.length} 段。`
      : `全卷分成几部分同时整理，你负责从 [${from}] 到 [${to}] 的 ${range.to - range.from} 段。其余部分由别人整理，只用来理解上下文。`;
    // The source comes first and is the same in every part, so the parts share the service's prompt cache.
    const result = await reply({ ...options, prompt: `${sourcePrompt(options.sourceName, entries.length, options.source)}\n\n${scope}`, stage: "reference-plan", paragraphs: range.to - range.from }, plan.outputs, -1);
    if ("fragments" in result) {
      const from = splits ? stoppedAt(entries, range, result.fragments) : undefined;
      if (from === undefined) return [{ range, fragments: result.fragments }];
      // One that goes on past there is organized again with the rest of it.
      const kept = result.fragments.filter(fragment => placesOf(fragment, positions).every(place => place < from));
      const rest = { from, to: range.to };
      return [...(from > range.from ? [{ range: { from: range.from, to: from }, fragments: kept }] : []), ...await (rest.to - rest.from >= 20 ? halves(rest, splits - 1) : organize(rest, splits - 1))];
    }
    if (result.smaller && splits && range.to - range.from >= 20) return halves(range, splits - 1);
    return [{ range, fragments: [], error: result.error }];
  };
  const ranges = referencePlanRanges(entries);
  await readSourceFirst(options, ranges.length);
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
 * Rules first: each part checks the program's organization of its paragraphs and returns only corrections, the parts
 * side by side. A reply listing few fragments is the usual case, not one that stopped early.
 */
export async function reviewRuleDraft(options: {
  entries: PlanEntry[]; source: string; sourceName: string; systemPrompt: string;
  credentials: ImportCredentials; signal: AbortSignal; observe?: ImportCallObserver;
}): Promise<ReferencePlan> {
  const { entries } = options;
  const plan: ReferencePlan = { fragments: [], failures: [], ranges: referencePlanRanges(entries), outputs: [] };
  const whole = plan.ranges.length === 1;
  await readSourceFirst(options, plan.ranges.length);
  const results = await Promise.all(plan.ranges.map((range, part) => {
    const scope = whole ? `核对全部 ${entries.length} 段。`
      : `全卷分成几部分同时核对，你负责从 [${entries[range.from].ref}] 到 [${entries[range.to - 1].ref}] 的 ${range.to - range.from} 段。其余部分由别人核对，只用来理解上下文。`;
    return reply({ ...options, prompt: `${sourcePrompt(options.sourceName, entries.length, options.source)}\n\n${scope}`, stage: "reference-review", paragraphs: range.to - range.from }, plan.outputs, part);
  }));
  const keys = new Set<string>();
  results.forEach((result, part) => {
    const range = plan.ranges[part];
    if (!("fragments" in result)) { plan.failures.push({ part, from: entries[range.from].ref, to: entries[range.to - 1].ref, error: result.error }); return; }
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
 * One more reply after a check of the rules' reading: the corrections the program refused, as the model wrote them and
 * with each reason, and what the checks still find once the rest is organized by the rules. It returns corrections for
 * those only, and may name the rules' items and runs of paragraphs as the first reply did.
 */
export async function reviseRuleReview(options: {
  entries: PlanEntry[]; source: string; sourceName: string; systemPrompt: string; accepted: string[];
  refused: { fragment: PlannedFragment; error: string }[]; issues: string[]; doubts?: string[];
  credentials: ImportCredentials; signal: AbortSignal; observe?: ImportCallObserver; outputs: PlanReply[];
}): Promise<PlannedFragment[]> {
  const { refused, issues, doubts = [] } = options;
  const task = [
    ...(options.accepted.length ? [`已采用的更正（不要重复输出，其中的 ref 已经使用）：${options.accepted.join("、")}。`] : []),
    ...(refused.length ? [`下面的更正没有通过程序校验，按原因修正后重新输出，key 不变，仍可用简写：\n${refused.map(({ fragment, error }) => `原因：${error}\n${JSON.stringify({ key: fragment.key, blocks: fragment.blocks })}`).join("\n\n")}`] : []),
    ...(issues.length ? [`其余部分按程序的整理，检查后还有下面的问题。输出解决这些问题的更正，只写有问题的地方，仍可用简写：\n${issues.map(issue => `- ${issue}`).join("\n")}`] : []),
    ...(doubts.length ? [`下面是程序拿不准、你还没有改的地方。逐处对照原稿，需要改的输出更正（如把小问分开），确实没问题的不用输出：\n${doubts.map(doubt => `- ${doubt}`).join("\n")}`] : []),
    "只输出这些更正。"
  ].join("\n\n");
  const paragraphs = Math.max(30, refused.reduce((sum, { fragment }) => sum + JSON.stringify(fragment.blocks).split('"ref').length - 1, 0) + (issues.length + doubts.length) * 20);
  const result = await reply({ ...options, prompt: `${sourcePrompt(options.sourceName, options.entries.length, options.source)}\n\n${task}`, stage: "reference-review-repair", paragraphs }, options.outputs, -1);
  return "fragments" in result ? result.fragments : [];
}

/**
 * The second and last tool-free reply: the fragments the program refused, with each reason, and the
 * paragraphs no fragment placed. It returns replacements for those only; accepted fragments stay as they are.
 */
export async function repairReferenceFragments(options: {
  entries: PlanEntry[]; source: string; sourceName: string; systemPrompt: string; accepted: string[];
  refused: { fragment: PlannedFragment; error: string }[]; missing: string[];
  credentials: ImportCredentials; signal: AbortSignal; observe?: ImportCallObserver; outputs: PlanReply[];
}): Promise<PlannedFragment[]> {
  // Many refused fragments in one reply ran past its length (13 cloze passages of a practice set), and all of them went
  // to ChalkLee AI one by one; batches of about a hundred paragraphs are repaired side by side instead.
  const size = ({ fragment }: { fragment: PlannedFragment }) => JSON.stringify(fragment.blocks).split('"ref"').length - 1;
  const batches: { refused: typeof options.refused; missing: string[]; paragraphs: number }[] = [];
  const open = () => { const batch = { refused: [] as typeof options.refused, missing: [] as string[], paragraphs: 0 }; batches.push(batch); return batch; };
  let batch = open();
  for (const item of options.refused) {
    if (batch.paragraphs && batch.paragraphs + size(item) > REPAIR_PARAGRAPHS) batch = open();
    batch.refused.push(item); batch.paragraphs += size(item);
  }
  for (const ref of options.missing) {
    if (batch.paragraphs >= REPAIR_PARAGRAPHS) batch = open();
    batch.missing.push(ref); batch.paragraphs++;
  }
  const others = batches.length > 1 ? ["其余没通过或没整理的段落由别人同时处理，只用来理解上下文，不要输出。"] : [];
  // The source may have changed since the parts were organized, as when they began while figures were still checked.
  await readSourceFirst(options, batches.filter(part => part.paragraphs).length);
  const results = await Promise.all(batches.filter(part => part.paragraphs).map(part => {
    const task = [
      `已保存的片段（不要重复输出，其中的 ref 已经使用）：${options.accepted.join("、") || "无"}。`,
      ...(part.refused.length ? [`下面的片段没有通过程序校验，按原因修正后重新输出完整片段，key 不变：\n${part.refused.map(({ fragment, error }) => `原因：${error}\n${JSON.stringify({ key: fragment.key, blocks: fragment.blocks })}`).join("\n\n")}`] : []),
      ...(part.missing.length ? [`还没有片段使用的段落，按原稿结构整理进片段：${part.missing.join("、")}。`] : []),
      ...others,
      `只输出修正和补写的片段，不输出已保存的片段。这次不限范围：上面列出的段落都由你整理。`
    ].join("\n\n");
    return reply({ ...options, prompt: `${sourcePrompt(options.sourceName, options.entries.length, options.source)}\n\n${task}`, stage: "reference-plan-repair", paragraphs: part.paragraphs }, options.outputs, -1);
  }));
  return results.flatMap(result => "fragments" in result ? result.fragments : []);
}

/** Paragraphs one repair reply takes on, well within its output limit. */
const REPAIR_PARAGRAPHS = 100;
