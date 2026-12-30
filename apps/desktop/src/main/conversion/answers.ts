import { withoutVersionMark } from "../../shared/conversion/answerFiles";
import { randomUUID } from "node:crypto";
import { importText } from "../../shared/conversion/importDocument";
import type { ChalkLeeBlockNode, ChalkLeeDocument, ChalkLeeQuestionNode, ChalkLeeQuestionGroupNode } from "@chalklee/format";
import type { ImportAnswerReport, ImportNotice, ImportPendingAnswer, PartialOriginal } from "../../shared/conversion/types";
import { answerFitsScope, answerScopes } from "./answerScopes";
import { importSectionLabel, isImportAnswerHeading, isImportSubsectionHeading, normalizeImportNumber } from "../../shared/conversion/answerSource";
import { expandImportAnswerRanges } from "../../shared/conversion/answerText";
import { waitingAnswerName, waitingAnswerPath, waitingAnswerTitle } from "../../shared/conversion/waitingAnswer";
import { wordAnswerLabel, wordBareLabel } from "../../shared/conversion/wordSource";
import { splitImportSubquestions } from "./structuredContent";
import { printedFormula } from "./repeatedQuestions";
import { remembered } from "./remembered";
import { importPunctuatedQuestionStart } from "../../shared/conversion/questionAnchors";

export interface ImportAnswerEntry {
  nodeId: string;
  parents: string[];
  rootOnly?: boolean;
  continuesPrevious: boolean;
  unit: string;
  unitIndex: number;
}

/** answerEntry is an import-only envelope; it never enters the saved schema. */
export function answerEntryPlan(blocks: unknown[]): { blocks: unknown[]; entries: { index: number; parents: string[]; rootOnly?: boolean }[] } {
  const entries: { index: number; parents: string[]; rootOnly?: boolean }[] = [];
  const expanded = expandImportAnswerRanges(blocks).flatMap((block: any) => {
    if (block?.type !== "answerEntry" || block.parentNumbers?.length) return [block];
    const field = block.analysis?.length ? "analysis" : "answer";
    if (!Array.isArray(block[field]) || (field === "analysis" && block.answer?.length)) return [block];
    const split = splitImportSubquestions(block[field], 1);
    if (!split || split.material.length) return [block];
    return split.questions.map(q => ({ type: "answerEntry", number: q.number, parentNumbers: [block.number], [field]: q.stem }));
  });
  const result = expanded.map((block: any, index) => {
    if (block?.type !== "answerEntry") return block;
    if (typeof block.number !== "string" || !block.number.trim() || block.number.length > 40
      || (block.parentNumbers !== undefined && (!Array.isArray(block.parentNumbers) || block.parentNumbers.length > 8 || block.parentNumbers.some((n: unknown) => typeof n !== "string" || !n.trim() || n.length > 40)))
      || (!Array.isArray(block.answer) && !Array.isArray(block.analysis))
      || Object.keys(block).some(key => !["type", "number", "parentNumbers", "answer", "analysis"].includes(key))) throw new Error("独立答案片段需要原稿题号和answer/analysis数组，不能混入题干或选项。");
    entries.push({ index, parents: block.parentNumbers ?? [], ...(Array.isArray(block.parentNumbers) && !block.parentNumbers.length ? { rootOnly: true } : {}) });
    return { type: "question", kind: "solution", number: block.number, stem: [], ...(block.answer !== undefined ? { answer: block.answer } : {}), ...(block.analysis !== undefined ? { analysis: block.analysis } : {}) };
  });
  return { blocks: result, entries };
}

type Question = ChalkLeeQuestionNode | ChalkLeeQuestionGroupNode;
/** A text by its letters and digits only. Every check of a draft asks this of the whole paper again. */
const printedKey = remembered(text => text.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, ""));
const withoutAnswers = (node: any): any => node.content ? { ...node, content: node.content.filter((child: any) => child.type !== "questionAnswer" && child.type !== "questionAnalysis").map(withoutAnswers) } : node;
const meaningful = (node: any): boolean => !!importText(node).trim() || ["image", "imageInline", "blank"].includes(node.type) || (node.content ?? []).some(meaningful);

/** Takes the repeated letters off the front of "B 【命题点】…", which formatting may have split across text runs. */
function dropLeadingLetters(line: any, choice: string) {
  const inline: any[] = line.content ?? [];
  let rest = choice;
  for (const [index, node] of inline.entries()) {
    if (node.type !== "text") return false;
    let at = 0;
    for (; at < node.text.length; at++) {
      if (/\s/.test(node.text[at])) continue;
      if (node.text[at] !== rest[0]) break;
      rest = rest.slice(1);
    }
    if (at === node.text.length) continue;
    if (rest || node.text[at] !== "【") return false;
    line.content = [{ ...node, text: node.text.slice(at) }, ...inline.slice(index + 1)];
    return true;
  }
  return false;
}

const letters = (node: any) => importText(node).normalize("NFKC").replace(/\s/g, "");
/** A line's characters with no spaces, and no answer label before them: "【参考答案】C" reads "C". */
const answerLetters = (node: any) => letters(node).replace(wordAnswerLabel, "");

/**
 * The same choice letter printed again for a question, alone or before a labelled note, and with a solution where the
 * question has none ("【参考答案】C" under the question, and again over a solution at the end): settled once all answers
 * are in.
 */
function repeatsChoiceAnswer(target: Question, regions: any[]) {
  const answer: any = target.content.find(region => region.type === "questionAnswer");
  const first = answer ? answerLetters(answer) : "";
  const solved = target.content.some(region => region.type === "questionAnalysis" && meaningful(region));
  return target.content.some(region => region.type === "optionGroup") && /^[A-H]{1,8}$/.test(first)
    && regions.every(region => region.type === "questionAnalysis" ? !solved
      : region.type === "questionAnswer" && region.content.filter(meaningful).every((line: any) => answerLetters(line) === first || letters(line).startsWith(`${first}【`)));
}

/**
 * An answer key whose number breaks an otherwise steady count: "40. cheerful", "37. to make", "42. so". The paper itself
 * may be misprinted, so the answer is not moved; the teacher is pointed to the number the count expects.
 */
export function misprintedAnswerNumbers(lines: string[]): { printed: string; expected: string; line: number }[] {
  const numbers = lines.flatMap((line, index) => [...line.matchAll(/(?:^|\s)(\d{1,3})\s*[.．、]\s*(?=[^\d\s])/g)].map(match => ({ value: Number(match[1]), line: index })));
  const seen = new Set<number>(), found: { printed: string; expected: string; line: number }[] = [];
  numbers.forEach(({ value, line }, at) => {
    const before = numbers[at - 1]?.value;
    if (before !== undefined && value !== before + 1 && numbers[at + 1]?.value === before + 2 && seen.has(value))
      found.push({ printed: String(value), expected: String(before + 1), line });
    seen.add(value);
  });
  return found;
}

/** Lines of an answer key: marked as answers, or listing three numbered answers or more (a PDF's lines carry no role). */
export function answerKeyLines<T extends { text: string; role: string }>(entries: T[]): T[] {
  return entries.filter(entry => entry.role === "answer" || (entry.text.match(/(?:^|\s)\d{1,3}\s*[.．、]\s*[^\d\s]/g)?.length ?? 0) >= 3);
}

/**
 * A single answer printed under a misprinted number ("37. to make" where 41 is due), by its source reference. Put in the
 * question the count expects, that number is the paper's slip, not part of the answer.
 */
export function misprintedAnswerKeys(entries: { ref: string; text: string; role: string }[]): Map<string, { printed: string; expected: string }> {
  const lines = answerKeyLines(entries);
  return new Map(misprintedAnswerNumbers(lines.map(entry => entry.text))
    .filter(({ line }) => (lines[line].text.match(/(?:^|\s)\d{1,3}\s*[.．、]\s*[^\d\s]/g)?.length ?? 0) === 1)
    .map(({ printed, expected, line }) => [lines[line].ref, { printed, expected }]));
}

/**
 * A paper may print each answer under its question and again in a solutions section, and both land in the question's
 * answer. What is certainly the same answer is settled here without changing a word of it: a label line that only
 * says "参考答案", the same choice letter again, and the letter repeated before a labelled note, whose note goes to
 * the analysis. Answers that differ are left for a person.
 */
export function settleRepeatedAnswers(document: ChalkLeeDocument): { settledIds: string[]; doubts: string[] } {
  const settledIds: string[] = [], doubts: string[] = [];
  // A line with a picture says more than its letters: "A" beside the chosen figure is not the letter printed again.
  const pictured = (node: any): boolean => ["image", "imageInline", "mathInline", "blockMath"].includes(node.type) || (node.content ?? []).some(pictured);
  const remove = (region: any, lines: any[]) => {
    settledIds.push(...lines.map(line => line.attrs.id));
    region.content = region.content.filter((child: any) => !lines.includes(child));
  };
  const visit = (node: any): void => {
    (node.content ?? []).forEach(visit);
    if (node.type !== "question" && node.type !== "questionGroup") return;
    const region = node.content.find((child: any) => child.type === "questionAnswer");
    if (!region) return;
    const printed = region.content.filter(meaningful);
    if (printed.length > 1 && /^【?(?:参考)?答案】?[:：]?$/.test(letters(printed[0]))) remove(region, region.content.slice(0, region.content.indexOf(printed[1])));
    if (node.type !== "question" || !node.content.some((child: any) => child.type === "optionGroup")) return;
    const lines: any[] = region.content.filter(meaningful);
    const first = lines[0] ? answerLetters(lines[0]) : "";
    if (lines.length < 2 || !/^[A-H]{1,8}$/.test(first)) return;
    const label = node.attrs.number?.label ?? "";
    const same: any[] = [], notes: any[] = [];
    for (const line of lines.slice(1)) {
      const value = answerLetters(line);
      if (pictured(line)) continue;
      if (value === first) same.push(line);
      else if (/^[A-H]{1,8}$/.test(value)) doubts.push(`第${label}题原稿两处答案不一致：“${first}”和“${value}”。对照原稿，确实如此时保留，不要自行选择。`);
      else if (letters(line).startsWith(`${first}【`)) {
        if (dropLeadingLetters(line, first)) notes.push(line);
        else doubts.push(`第${label}题的答案印了两遍：“${first}”和“${importText(line).trim().slice(0, 24)}”。只保留一个答案，其余内容放进这题的 analysis，用 stripPrefix 去掉重复的题号和答案。`);
      }
    }
    if (!same.length && !notes.length) return;
    remove(region, region.content.filter((child: any) => same.includes(child) || notes.includes(child) || !meaningful(child)));
    if (!notes.length) return;
    const analysis = node.content.find((child: any) => child.type === "questionAnalysis");
    if (analysis) {
      settledIds.push(...analysis.content.filter((child: any) => !meaningful(child)).map((child: any) => child.attrs.id));
      analysis.content = [...notes, ...analysis.content.filter(meaningful)];
    } else node.content.splice(node.content.indexOf(region) + 1, 0, { type: "questionAnalysis", attrs: { id: `node_${randomUUID()}` }, content: notes });
  };
  visit(document.content);
  return { settledIds, doubts };
}

export const isUnmatchedAnswerTitle = (text: string) => waitingAnswerPath(text) !== null;

/** Resolve after all units: printed numbers alone never select between duplicates.
 * Keep ambiguous/conflicting entries in their source position as ordinary prose.
 * Source child IDs survive moves, including formulas, figures and provenance.
 *
 * In a book the same number is a different question in every chapter, so an answer goes only to its own chapter; in a
 * compilation keyed after every topic, only to the questions since the key before. With only part of the original
 * here (`partial`), the question an answer is for may not be, while another has its number: the answer waits in place,
 * which is nothing to check, until its chapter or all the pages before it are here. */
export function reconcileImportAnswers(document: ChalkLeeDocument, entries: ImportAnswerEntry[], incompleteSource = false, partial?: PartialOriginal): { report: ImportAnswerReport; notices: ImportNotice[]; redundantIds: string[]; removedFormulas: Map<string, number>; pending: ImportPendingAnswer[]; keyTitles: string[] } {
  const pending: ImportPendingAnswer[] = [];
  const report: ImportAnswerReport = { entries: entries.length, matched: 0, unmatched: 0, conflicting: 0, links: [] };
  const notices: ImportNotice[] = [];
  const redundantIds: string[] = [];
  const removedFormulas = new Map<string, number>(), dropped = new Set<string>();
  // A left-out block takes everything in it out of the content checks: a reprinted question's paragraphs, figures and
  // formulas too, so leaving out a reprint is not mistaken for losing what the paper printed.
  const drop = (node: any) => {
    replacements.set(node.attrs.id, []);
    if (dropped.has(node.attrs.id)) return;
    dropped.add(node.attrs.id);
    const visit = (child: any) => {
      if (child.attrs?.id) redundantIds.push(child.attrs.id);
      if (["mathInline", "blockMath"].includes(child.type) && typeof child.attrs?.latex === "string") removedFormulas.set(child.attrs.latex, (removedFormulas.get(child.attrs.latex) ?? 0) + 1);
      child.content?.forEach(visit);
    };
    visit(node);
  };
  const byId = new Map(entries.map(entry => [entry.nodeId, entry]));
  const chapters = answerScopes(document.content.content, id => byId.has(id));
  const book = chapters && (partial ? chapters.keyHasChapters || chapters.questionsHaveChapters : chapters.keyHasChapters && chapters.questionsHaveChapters) ? chapters : undefined;
  const index: { node: Question; path: string[]; root: string; section?: string; sectionName?: string; keys: number }[] = [];
  const scopes = new Map<string, string | undefined>();
  const scopeNames = new Map<string, string | undefined>();
  // How many keys are printed before a question or an answer: a key printed after a run of questions answers those,
  // as in a compilation of topics each numbered from 1 and keyed after it. A key starts at its title or, its title
  // left out or emptied, at its first answer after a question.
  const keysBefore = new Map<string, number>();
  let keys = 0, asked = false;
  const keyStarts = () => { if (asked) keys++; asked = false; };
  const number = (node: Question) => node.attrs.number.mode === "fixed" ? normalizeImportNumber(node.attrs.number.label) : "";
  let section: string | undefined, sectionName: string | undefined;
  const visit = (node: ChalkLeeBlockNode, parents: string[], root = node.attrs.id) => {
    if (node.type !== "question" && node.type !== "questionGroup") return;
    const path = [...parents, ...(number(node) ? [number(node)] : [])];
    if (byId.has(node.attrs.id)) { keyStarts(); scopes.set(node.attrs.id, section); scopeNames.set(node.attrs.id, sectionName); keysBefore.set(node.attrs.id, keys); return; }
    asked = true;
    index.push({ node, path, root, section, sectionName, keys });
    if (node.type === "questionGroup") for (const region of node.content) if (region.type === "subQuestionList") region.content.filter(item => item.type === "question").forEach(child => visit(child, path, root));
  };
  for (const node of document.content.content) {
    if (node.type === "heading" || node.type === "paragraph") {
      const text = importText(node);
      if (isImportAnswerHeading(text)) { section = undefined; sectionName = undefined; keyStarts(); }
      else {
        const label = importSectionLabel(text);
        // Roman section numbers can differ between a paper and its key, or
        // look like digits in a scan. A repeated explicit type title provides
        // an independent scope; the question number must still be unique.
        const name = text.normalize("NFKC").trim().match(/^(?:[IVX\d一二三四五六七八九十]+[、.．\s]+)(完形填空|语法填空|阅读理解|书面表达|写作|信息匹配|选择题|填空题|解答题)(?:[（(\s]|$)/)?.[1];
        if (label || name) {
          section = label;
          // A paper's numbered subsection may be omitted from its answer key.
          // Retain the enclosing named type while still requiring a unique number.
          sectionName = name ?? (/^第[一二三四五六七八九十百\d]+节$/.test(label ?? "") ? sectionName : undefined);
        }
      }
    }
    visit(node, []);
  }
  const replacements = new Map<string, ChalkLeeBlockNode[]>();
  // A key may give a question's parts one after another under the question's own number ("17. 参考答案" over "（1）…"
  // and then "（2）…", each an answer of 17). As many answers of one number in a row as its question has parts are
  // those parts', in order.
  const ofParts = new Map<string, string[]>();
  const top = document.content.content;
  // An answer said to be the question's own, not a part's (`rootOnly`), is one too: its number is the question's.
  const plain = (node: ChalkLeeBlockNode) => node.type === "question" && byId.get(node.attrs.id)?.parents.length === 0;
  for (let start = 0; start < top.length;) {
    const first = top[start];
    if (!plain(first)) { start++; continue; }
    const head = number(first as Question), run = [first];
    let at = start + 1;
    for (; at < top.length; at++) {
      const node = top[at];
      if (node.type === "heading" || node.type === "paragraph") continue;
      if (!plain(node) || number(node as Question) !== head) break;
      run.push(node);
    }
    start = at;
    const owners = run.length > 1 && head ? index.filter(candidate => candidate.path.length === 1 && candidate.path[0] === head) : [];
    const parts = owners.length === 1 && owners[0].node.type === "questionGroup"
      ? owners[0].node.content.flatMap(region => region.type === "subQuestionList" ? region.content.filter(item => item.type === "question") : []).map(child => number(child as Question)) : [];
    if (parts.length === run.length && parts.every(Boolean)) run.forEach((node, at) => ofParts.set(node.attrs.id, [head, parts[at]]));
  }
  let last: { target: string; path: string; unitIndex: number } | undefined;
  const paragraph = (text: string, id = `node_${randomUUID()}`): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
  for (const node of document.content.content) {
    const entry = byId.get(node.attrs.id);
    if (!entry || node.type !== "question") { if (node.type === "question" || node.type === "questionGroup") last = undefined; continue; }
    // A part's answer may come with its two numbers the wrong way round: "17" under "(1)" is part (1) of question 17.
    const written = ofParts.get(node.attrs.id) ?? [...entry.parents.map(normalizeImportNumber), number(node)];
    const turned = entry.parents.length === 1 && /^\s*[（(]\s*\d{1,2}\s*[)）]\s*$/.test(entry.parents[0]) && /^\d{1,3}$/.test(number(node)) ? [number(node), normalizeImportNumber(entry.parents[0])] : undefined;
    const at = (path: string[]) => index.some(candidate => JSON.stringify(candidate.path) === JSON.stringify(path));
    const path = turned && !at(written) && at(turned) ? turned : written;
    const parents = path.slice(0, -1);
    const key = JSON.stringify(path);
    const entrySection = scopes.get(entry.nodeId);
    const entrySectionName = scopeNames.get(entry.nodeId);
    const numberedCandidates = index.filter(candidate => candidate.path.at(-1) === path.at(-1)
      && (!entry.rootOnly || ofParts.has(node.attrs.id) || candidate.path.length === 1)
      && (!parents.length || JSON.stringify(candidate.path) === key));
    const inSection = (candidate: typeof index[number]) => (!entrySection && !entrySectionName) || (entrySection && candidate.section === entrySection)
      || (entrySectionName && candidate.sectionName === entrySectionName);
    let candidates = numberedCandidates.filter(candidate => book ? answerFitsScope(book, entry.nodeId, candidate.root, !!partial) : inSection(candidate));
    // Sections are numbered anew in each chapter, and often not printed in the key: they only decide between the rest.
    if (book && candidates.filter(inSection).length === 1) candidates = candidates.filter(inSection);
    // So are the questions printed since the key before this one: one of theirs not among them, as two questions printed
    // in one paragraph, is not another topic's.
    const keyed = (candidate: typeof index[number]) => candidate.keys === (keysBefore.get(entry.nodeId) ?? 0) - 1;
    const own = candidates.filter(keyed);
    if (candidates.length > 1 && (own.length === 1 || !own.length && index.some(keyed))) candidates = own;
    // A sample essay can be identified by the printed section title instead
    // of a question number. Only the unique unnumbered writing question fits.
    if (!numberedCandidates.length && !parents.length && /^(?:书面表达|写作|writing)$/i.test(path.at(-1) ?? "")) candidates = index.filter(candidate =>
      candidate.node.type === "question" && !candidate.path.length && (candidate.sectionName === "书面表达" || candidate.sectionName === "写作"));
    // A key's plain "1. A" is question 1, not part (1) of some later question.
    const printedAsPart = (question: Question) => question.attrs.number.mode === "fixed" && /^\s*[（(]/.test(question.attrs.number.label);
    if (!parents.length && !printedAsPart(node)) {
      const whole = candidates.filter(candidate => !printedAsPart(candidate.node));
      if (whole.length) candidates = whole;
    }
    const regions = node.content.filter(region => region.type === "questionAnswer" || region.type === "questionAnalysis");
    // The same choice answer printed again ("1.B 【命题点】…") is that question's, not a part's that shares its number.
    if (candidates.length > 1 && !parents.length) {
      const repeated = candidates.filter(candidate => candidate.path.length === 1 && repeatsChoiceAnswer(candidate.node, regions));
      if (repeated.length === 1) candidates = repeated;
    }
    // Explicit parent/section scope remains usable when an unrelated page is
    // unfinished. Bare numbers still cannot exclude duplicates in missing pages.
    const scoped = parents.length > 0 || !!entrySection || !!entrySectionName;
    const source = document.provenance?.anchors?.find(anchor => anchor.nodeId === node.attrs.id);
    const page = source?.locator.kind === "pdf" ? source.locator.page : undefined;
    // An answer with nothing in it, as a number whose answer was left out: what it has stays where it is and is pointed
    // out. Taken for an error, it failed a whole book's conversion after 25 minutes.
    if (!regions.length || !regions.some(meaningful)) {
      report.unmatched++;
      notices.push({ message: `${waitingAnswerName(path)}没有内容，已保留在原位置待核对。`, nodeId: node.attrs.id, questionIds: [], ...(page ? { page } : {}) });
      replacements.set(node.attrs.id, [paragraph(waitingAnswerTitle(path), node.attrs.id), ...node.content.flatMap(region => (region.content ?? []) as ChalkLeeBlockNode[])]);
      last = undefined;
      continue;
    }
    const tooEarly = partial && !book && !(page && page <= partial.through);
    const target = !tooEarly && (!incompleteSource || scoped) && candidates.length === 1 ? candidates[0].node : undefined;
    const continuation = target && entry.continuesPrevious && last?.target === target.attrs.id && last.path === key && last.unitIndex === entry.unitIndex - 1;
    const conflict = target && regions.some(region => target.content.some(old => old.type === region.type && meaningful(old))) && !continuation && !repeatsChoiceAnswer(target, regions);
    if (!target || conflict || (entry.continuesPrevious && !continuation)) {
      const waits = partial && (tooEarly || !candidates.length && !incompleteSource);
      if (waits) report.waiting = (report.waiting ?? 0) + 1; else report.unmatched++;
      if (conflict) report.conflicting++;
      const sectionMismatch = entrySection && !candidates.length && numberedCandidates.length;
      const reason = incompleteSource ? "部分页面尚未完成转换，归属待核对" : conflict ? "已有答案或解析，未覆盖" : entry.continuesPrevious && !continuation ? "续页归属未能确认" : candidates.length > 1 ? "有重复题号，归属不明确" : book && numberedCandidates.length ? "没有找到同一章节中的对应题目" : sectionMismatch ? `章节不一致（答案在“${entrySection}”，同题号题目在“${[...new Set(numberedCandidates.map(candidate => candidate.section ?? "未标章节"))].join("、")}”），请对照原稿检查是否漏了章节标题` : numberedCandidates.length ? "未找到唯一对应题目" : "文档里没有这道题";
      if (!waits) notices.push({ message: `${waitingAnswerName(path)}${reason}，已保留在原答案位置待核对。`, nodeId: node.attrs.id,
        questionIds: candidates.length === 1 ? [candidates[0].node.attrs.id] : [],
        ...(page ? { page } : {}) });
      pending.push({ nodeId: node.attrs.id, number: path.at(-1)!, parents, ...(entry.rootOnly && !ofParts.has(node.attrs.id) ? { rootOnly: true } : {}),
        regions: regions.map(region => ({ type: region.type as "questionAnswer" | "questionAnalysis", id: region.attrs.id, blocks: region.content.length })) });
      replacements.set(node.attrs.id, [paragraph(waitingAnswerTitle(path), node.attrs.id), ...regions.flatMap(region => [paragraph(region.type === "questionAnswer" ? "答案" : "解析", region.attrs.id), ...region.content])]);
      last = undefined;
      continue;
    }
    for (const region of regions) {
      const existing = target.content.find(old => old.type === region.type);
      if (existing) (existing.content as unknown[]).push(...region.content);
      else (target.content as unknown[]).push(region);
    }
    const order = ["questionStem", "questionMaterial", "optionGroup", "answerLines", "subQuestionList", "questionAnswer", "questionAnalysis"];
    target.content.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
    // The question itself also points to its answer source, not only its moved children.
    for (const anchor of document.provenance?.anchors?.filter(anchor => anchor.nodeId === node.attrs.id) ?? []) document.provenance!.anchors!.push({ ...anchor, nodeId: target.attrs.id });
    replacements.set(node.attrs.id, []);
    report.matched++;
    report.links.push({ sourceNodeId: node.attrs.id, questionNodeId: target.attrs.id, number: path.join("/"), regions: regions.map(region => region.type) });
    last = { target: target.attrs.id, path: key, unitIndex: entry.unitIndex };
  }
  const blocks = document.content.content;
  // Which titles head nothing shows only once the whole original is here: more answers, or the questions under a title
  // at the end of these pages, may still come.
  if (partial) {
    document.content.content = blocks.flatMap(node => replacements.get(node.attrs.id) ?? [node]);
    return { report, notices, redundantIds, removedFormulas, pending, keyTitles: book?.keyTitles ?? [] };
  }
  // Remove only now-empty answer headings; preserve instructions and unresolved originals.
  const firstQuestion = blocks.findIndex(block => block.type === "question" || block.type === "questionGroup");
  // The paper's title is printed again over its answers marked as their version: 某某卷（原卷版） and 某某卷（解析版）.
  const titleKey = (text: string) => withoutVersionMark(text.normalize("NFKC")).replace(/\s/g, "").replace(/^(.*?)(\d{4}年)/, "$2$1");
  const frontMatter = new Set(blocks.slice(0, Math.max(0, firstQuestion))
    .filter(block => block.type === "heading" || block.type === "paragraph" && block.attrs.textAlign === "center")
    .map(block => titleKey(importText(block))).filter(Boolean));
  // A title left as plain paragraphs: the short lines opening the paper, up to
  // its first note, section or numbered line.
  for (const block of blocks.slice(0, Math.max(0, firstQuestion))) {
    const text = ["heading", "paragraph"].includes(block.type) ? importText(block).trim() : "";
    if (!text || text.length > 40 || importSectionLabel(text) || /^\d+\s*[.．、]|[:：]$/.test(text)) break;
    frontMatter.add(titleKey(text));
  }
  for (let start = 0; start < blocks.length; start++) {
    const block = blocks[start];
    if (!["paragraph", "heading"].includes(block.type) || !isImportAnswerHeading(importText(block))) continue;
    let end = start + 1;
    while (end < blocks.length && (byId.has(blocks[end].attrs.id) || (["heading", "paragraph"].includes(blocks[end].type) && (!!importSectionLabel(importText(blocks[end])) || isImportSubsectionHeading(importText(blocks[end])))))) end++;
    // With more of the paper after it, a section title past the last answer opens that part: it is not the key's.
    if (end < blocks.length) while (end > start + 1 && !byId.has(blocks[end - 1].attrs.id)) end--;
    const segment = blocks.slice(start + 1, end);
    const linkedEntries = segment.some(item => byId.has(item.attrs.id));
    // References may have been placed directly in their questions, leaving no
    // answerEntry envelopes. An empty trailing key is redundant in that case too.
    const directlyLinked = end === blocks.length && index.some(({ node }) => node.content.some(region =>
      (region.type === "questionAnswer" || region.type === "questionAnalysis") && meaningful(region)));
    if ((linkedEntries || directlyLinked) && segment.every(item => byId.has(item.attrs.id) ? replacements.get(item.attrs.id)?.length === 0 : true)) {
      for (const heading of blocks.slice(start, end).filter(item => !byId.has(item.attrs.id))) drop(heading);
      for (let previous = start - 1; previous >= 0; previous--) {
        const title = blocks[previous];
        if (!["heading", "paragraph"].includes(title.type) || !frontMatter.has(titleKey(importText(title)))) break;
        drop(title);
      }
    }
  }
  // Global scoring notes can keep an answer key in the document. Its other
  // section titles must not survive as empty headings after their answers move.
  let inAnswerKey = false;
  const keyHeading = (node: ChalkLeeBlockNode) => ["heading", "paragraph"].includes(node.type)
    && (!!importSectionLabel(importText(node)) || isImportSubsectionHeading(importText(node)) || /^(?:(?:参考)?范文|范文参考|参考作文|(?:[·•-]\s*)?[A-H]\s*篇|one possible version|sample (?:answer|essay))\s*[:：]?$/i.test(importText(node).trim()));
  const answerKeyStarts = new Set<number>();
  for (let i = 0; i < blocks.length; i++) if (byId.has(blocks[i].attrs.id)) {
    let start = i;
    while (start > 0 && keyHeading(blocks[start - 1])) start--;
    answerKeyStarts.add(start);
  }
  for (let i = 0; i < blocks.length; i++) {
    const node = blocks[i];
    if (answerKeyStarts.has(i)) inAnswerKey = true;
    if (["heading", "paragraph"].includes(node.type) && isImportAnswerHeading(importText(node))) { inAnswerKey = true; continue; }
    if ((node.type === "question" || node.type === "questionGroup") && !byId.has(node.attrs.id)) inAnswerKey = false;
    if (!inAnswerKey || !keyHeading(node) || replacements.has(node.attrs.id)) continue;
    // Titles stacked over the paper's next part ("第二部分", "Ⅲ．语法填空", its passage) head that part, not an emptied key.
    let below = i + 1;
    while (below < blocks.length && keyHeading(blocks[below])) below++;
    if (below > i + 1 && below < blocks.length && !byId.has(blocks[below].attrs.id) && !isImportAnswerHeading(importText(blocks[below])) && meaningful(blocks[below])) continue;
    let contentRemains = false;
    for (let j = i + 1; j < blocks.length; j++) {
      const next = blocks[j];
      if (keyHeading(next) || ["heading", "paragraph"].includes(next.type) && isImportAnswerHeading(importText(next))) break;
      if ((replacements.get(next.attrs.id) ?? [next]).some(meaningful)) { contentRemains = true; break; }
    }
    if (!contentRemains) drop(node);
  }
  // "【答案】1. D 2. B" printed after a question group leaves its bare label once the answers are split
  // into the questions. Standing alone right after the question that now holds them, or with nothing after it
  // that could be its content (a title, a question, another bare label), it is an emptied title too.
  const answered = (node: any): boolean => (node.content ?? []).some((child: any) => child.type === "questionAnswer" && meaningful(child) || answered(child));
  const bareLabel = (node: any) => node.type === "paragraph" && wordBareLabel.test(importText(node));
  const remaining = blocks.filter(node => replacements.get(node.attrs.id)?.length !== 0);
  remaining.forEach((node, i) => {
    if (!bareLabel(node)) return;
    const previous = remaining[i - 1], next = remaining[i + 1];
    const afterAnswered = previous && ["question", "questionGroup"].includes(previous.type) && answered(replacements.get(previous.attrs.id)?.[0] ?? previous);
    const nothingAfter = !next || ["heading", "question", "questionGroup"].includes(next.type) || bareLabel(next);
    if (afterAnswered || nothingAfter) drop(node);
  });
  // A key printed after the questions under the paper's own masthead and section titles, its answers labelled
  // per question ("【1~3 题答案】"): once those answers are in the questions, only the reprinted titles are left.
  const kept = blocks.filter(node => replacements.get(node.attrs.id)?.length !== 0);
  let lastQuestion = -1;
  kept.forEach((node, i) => { if (node.type === "question" || node.type === "questionGroup") lastQuestion = i; });
  const tail = kept.slice(lastQuestion + 1);
  const earlier = new Set(kept.slice(0, lastQuestion + 1).filter(node => ["heading", "paragraph"].includes(node.type)).map(node => titleKey(importText(node))));
  // A masthead is reprinted with its lines split or joined differently ("…（江苏卷） 地理" over one line or two).
  const masthead = (node: ChalkLeeBlockNode) => {
    if (node.type !== "heading" && node.type !== "paragraph") return false;
    const key = titleKey(importText(node));
    return key.length >= 2 && [...frontMatter].some(front => front === key || front.includes(key) || key.includes(front) && front.length >= 2);
  };
  const reprintedSection = (node: ChalkLeeBlockNode) => ["heading", "paragraph"].includes(node.type) && earlier.has(titleKey(importText(node)))
    && (!!importSectionLabel(importText(node)) || isImportSubsectionHeading(importText(node)));
  if (lastQuestion >= 0 && tail.some(masthead) && tail.every(node => masthead(node) || reprintedSection(node))
    && index.some(({ node }) => node.content.some(region => (region.type === "questionAnswer" || region.type === "questionAnalysis") && meaningful(region))))
    tail.forEach(drop);
  // A bundle that reprints the paper's opening after its end: from a reprinted masthead on, every block repeats one
  // before it word for word (cover, notes, directions, the first questions), and no reprinted question brings an
  // answer or analysis the earlier copy lacks. The copy adds nothing, so it is left out rather than kept as a second
  // set of the same questions.
  const current = blocks.filter(node => replacements.get(node.attrs.id)?.length !== 0);
  // The two copies are often read differently ("A. £19. 15." and "A £19.15."): only letters and digits are compared.
  const questionKey = (node: any): string => printedKey(importText(withoutAnswers(node)));
  const fullKey = (node: any): string => printedKey(importText(node));
  // Running titles can recur on every page. Index each preceding block just once, up to the title being checked.
  const questions = new Map<string, Set<string>>(), texts = new Set<string>();
  let indexed = 0;
  for (let start = current.findIndex(node => node.type === "question" || node.type === "questionGroup") + 1; start > 0 && start < current.length; start++) {
    if (!masthead(current[start])) continue;
    while (indexed < start) {
      const node = current[indexed++], printed = fullKey(node);
      if (node.type === "question" || node.type === "questionGroup") {
        const key = questionKey(node), copies = questions.get(key) ?? new Set<string>();
        copies.add(printed);
        questions.set(key, copies);
      }
      texts.add(printed);
    }
    // A reprinted line may be split or joined differently from the paper (a section title with its directions), or left
    // unstructured where the paper has it inside a question (a stem, an option, with its number in front): its text
    // only has to appear somewhere in the earlier copy.
    let earlierText: string | undefined;
    const printedBefore = (key: string) => {
      if (texts.has(key)) return true;
      if (key.length < 4) return false;
      earlierText ??= [...texts].join("|");
      return earlierText.includes(key) || earlierText.includes(key.replace(/^\d{1,3}/, ""));
    };
    const repeats = (node: ChalkLeeBlockNode) => {
      if (node.type === "question" || node.type === "questionGroup") {
        const earlier = questions.get(questionKey(node));
        return !!earlier && (!answered(node) || earlier.has(fullKey(node)));
      }
      return masthead(node) || ["heading", "paragraph"].includes(node.type) && printedBefore(fullKey(node));
    };
    let count = 0, repeated = true;
    for (let i = start; i < current.length; i++) {
      const node = current[i];
      if (!meaningful(node)) continue;
      if (!repeats(node)) { repeated = false; break; }
      if (node.type === "question" || node.type === "questionGroup") count++;
    }
    if (!repeated || !count) continue;
    current.slice(start).forEach(drop);
    notices.push({ message: `卷末重印了前面的 ${count} 道题且没有新的答案，已略去重印部分。` });
    break;
  }
  // A solved copy that reprints each question before its answer, with only the answer and analysis placed in the
  // question: the reprinted stem, its options and figure stay behind as loose text ("4. 在一个不透明的箱子里…", "8",
  // "12") that says nothing the question does not. A run of it is left out when it starts with the number of an
  // answered question, its stem is printed in that question and every line after it is too. Formulas count by what
  // they print, letters and digits only, as the two copies are read separately.
  const isQuestion = (node: any): node is Question => node.type === "question" || node.type === "questionGroup";
  const printedText = (node: any): string => node.type === "text" ? node.text ?? ""
    : ["mathInline", "blockMath"].includes(node.type) ? printedFormula(node.attrs?.latex ?? "") : (node.content ?? []).map(printedText).join("");
  const printKey = (node: any) => printedKey(printedText(node));
  const pictured = (node: any): boolean => ["image", "imageInline"].includes(node.type) || (node.content ?? []).some(pictured);
  const left = blocks.filter(node => replacements.get(node.attrs.id)?.length !== 0);
  const reprinted: string[] = [];
  for (let at = left.findIndex(isQuestion) + 1; at > 0 && at < left.length; at++) {
    const printed = left[at].type === "paragraph" ? importPunctuatedQuestionStart(importText(left[at]).trim()) : undefined;
    if (!printed) continue;
    const targets = left.slice(0, at).filter(isQuestion).filter(node => number(node) === normalizeImportNumber(printed))
      .map(node => replacements.get(node.attrs.id)?.[0] ?? node);
    if (targets.length !== 1 || !answered(targets[0])) continue;
    const inQuestion = printKey(withoutAnswers(targets[0]));
    const stem = printKey(left[at]).replace(new RegExp(`^${printed}`), "");
    if (stem.length < 8 || !inQuestion.includes(stem)) continue;
    let end = at + 1;
    for (; end < left.length && left[end].type === "paragraph" && !importPunctuatedQuestionStart(importText(left[end]).trim()); end++) {
      const key = printKey(left[end]);
      // A reprinted figure goes only where the question has its own.
      if (key ? !inQuestion.includes(key) : pictured(left[end]) && !pictured(withoutAnswers(targets[0]))) break;
    }
    left.slice(at, end).forEach(drop);
    reprinted.push(printed);
    at = end - 1;
  }
  if (reprinted.length) {
    // Section titles reprinted with them are left with nothing under them at the end.
    const remaining = blocks.filter(node => replacements.get(node.attrs.id)?.length !== 0);
    const last = remaining.findLastIndex(isQuestion);
    const titles = new Set(remaining.slice(0, last + 1).filter(node => ["heading", "paragraph"].includes(node.type)).map(printKey));
    const trailing = remaining.slice(last + 1);
    if (trailing.every(node => ["heading", "paragraph"].includes(node.type) && titles.has(printKey(node))
      && (!!importSectionLabel(importText(node)) || isImportSubsectionHeading(importText(node))))) trailing.forEach(drop);
    notices.push({ message: `第${reprinted.join("、")}题在解析部分重印的题干和选项已略去，答案和解析已放进原题。` });
  }
  document.content.content = blocks.flatMap(node => replacements.get(node.attrs.id) ?? [node]);
  return { report, notices, redundantIds, removedFormulas, pending, keyTitles: book?.keyTitles ?? [] };
}
