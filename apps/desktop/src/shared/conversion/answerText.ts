import type { ChalkLeeBlockNode, ChalkLeeInlineNode } from "@chalklee/format";
import { chapterLabel, importPartKey, importPartTitle, importSectionLabel, isImportAnswerHeading, isImportPartTitle, isImportSampleHeading, isImportScoringSection, testSetLabel } from "./answerSource";
import { importPunctuatedQuestionStart } from "./questionAnchors";
import { sliceInlineContent, wordAnswerLabel, wordAnalysisLabel, wordQuestionAnswerLabels, wordSourceText } from "./wordSource";

export interface ImportAnswerSpan { number: string; text: string; start: number; end: number }

/** Parse complete compact rows only. Counts, sequence and intervening text must
 * agree; ambiguous ranges and prose stay intact for source review. */
export function compactImportAnswers(line: string, allowSingle = false): ImportAnswerSpan[] | undefined {
  const ranges = [...line.matchAll(/(\d{1,3})[ \t]*[-–—~～][ \t]*(\d{1,3})[ \t]*[:：.．、]?[ \t]*([A-H](?:[ \t]*[A-H])*)/g)];
  if (ranges.length) {
    const entries: ImportAnswerSpan[] = [];
    let cursor = 0, previous = 0;
    for (const match of ranges) {
      if (line.slice(cursor, match.index).trim()) return;
      const first = Number(match[1]), last = Number(match[2]);
      const letters = [...match[3].matchAll(/[A-H]/g)];
      if (first < 1 || last <= first || last - first + 1 !== letters.length || (previous && first !== previous + 1)) return;
      const offset = match.index! + match[0].length - match[3].length;
      letters.forEach((letter, i) => entries.push({ number: String(first + i), text: letter[0], start: offset + letter.index!, end: offset + letter.index! + 1 }));
      previous = last;
      cursor = match.index! + match[0].length;
    }
    return line.slice(cursor).trim() ? undefined : entries;
  }
  // The space before a number is looked behind at, as the space after the one before it may have been taken.
  let markers = [...line.matchAll(/(?<=^|[^\S\r\n])(\d{1,3})(?:[.．、](?!\d)[^\S\r\n]*|[^\S\r\n]+(?=\S))/g)];
  // "9. 2024 10. - 2 11. … 12. 9 13. …": where the numbers printed with a point go up one by one from the start of the
  // row, a number without one that breaks them is an answer.
  const pointed = markers.filter(marker => /[.．、]/.test(marker[0])), steps = (list: RegExpMatchArray[]) => list.every((marker, i) => !i || Number(marker[1]) === Number(list[i - 1][1]) + 1);
  if (pointed.length >= 2 && pointed[0] === markers[0] && steps(pointed) && !steps(markers)) markers = pointed;
  if (markers.length < (allowSingle ? 1 : 2) || line.slice(0, markers[0].index).trim() || Number(markers[0][1]) < 1
    || ((!allowSingle || markers.some(marker => !/[.．、]/.test(marker[0])))
      && markers.some((marker, i) => i > 0 && Number(marker[1]) !== Number(markers[i - 1][1]) + 1))) return;
  // Numbers only go up along a row: after "7. 第七层为：1, 6, 15, …" a "1." is the end of a list in that answer.
  if (markers.some((marker, i) => i > 0 && Number(marker[1]) <= Number(markers[i - 1][1]))) return;
  const entries = markers.map((marker, i) => {
    const start = marker.index! + marker[0].length;
    const raw = line.slice(start, markers[i + 1]?.index ?? line.length);
    return { number: marker[1], text: raw.trim(), start: start + raw.length - raw.trimStart().length, end: start + raw.trimEnd().length };
  });
  // A bare integer inside a solution is usually content. Accept a missing
  // separator only inside a consecutive key with explicit neighboring labels,
  // or in an entirely letter-valued choice key.
  if (markers.length > 1 && !entries.every(entry => /^[A-H]+$/.test(entry.text))
    && markers.some((marker, i) => !/[.．、]/.test(marker[0])
      && (i === 0 || i === markers.length - 1 || !/[.．、]/.test(markers[i - 1][0]) || !/[.．、]/.test(markers[i + 1][0])))) return;
  // "【答案】15. D　16. ①两诗都……；": choice keys, then the written answer of the last question, which runs on below.
  const keysThenWritten = entries.length > 1 && markers.every(marker => /[.．、]/.test(marker[0])) && entries.slice(0, -1).every(entry => /^[A-H]+$/.test(entry.text));
  return entries.some((entry, i) => !entry.text || (!(keysThenWritten && i === entries.length - 1) && (entry.text.length > 120 || /[。！？!?；;\n]/.test(entry.text)))) ? undefined : entries;
}

/**
 * A book's answers run on one after another, with explanations, formulas and pictures among them. Their numbers are the
 * evidence: each is one more than the last, written the same way, at the start of a sentence. Anything else that looks
 * like a number stays in the answer it is in.
 */
function numberedAnswerCuts(text: string, size?: number): { number?: string; at: number; start: number }[] {
  const opening = text.match(/^(\s*)1\s*([.．、])/) ?? (size && /\S/.test(text) ? ["", "", "."] : undefined);
  if (!opening) return [];
  const begun = !!opening[0];
  type Marker = { number: number; at: number; start: number; clear: boolean; short?: boolean; weak?: boolean };
  const markers = new Map<number, Marker>();
  const note = (found: RegExpMatchArray, clear: boolean, short = false, weak = false) => {
    const at = found.index!;
    // A part of 12 questions has no answer 13.
    if (!markers.has(at) && (!size || Number(found[1]) <= size)) markers.set(at, { number: Number(found[1]), at, start: at + found[0].length, clear, short, weak });
  };
  const printed = [...text.matchAll(/(?<=^|[\s。；;！？!?)）￼])(\d{1,3})\s*([.．、])(?!\d)\s*/g)];
  // In a part whose questions are counted, one number may be read with another mark after it than all the rest.
  const usual = size ? [".", "．", "、"].sort((one, other) => printed.filter(found => found[2] === other).length - printed.filter(found => found[2] === one).length)[0] : opening[2];
  for (const found of printed) if (found[2] === usual || found[2] === opening[2] && (!size || Number(found[1]) === 1)) note(found, true);
  if (size) for (const found of text.matchAll(/(?<=[\s￼])(\d{1,3})\s*。(?=\s*[㐀-鿿（(])\s*/g)) note(found, false);
  // "…第2号格子6。下面两幅…": recognition may run a number into the words before it and read its point as a full stop.
  for (const found of text.matchAll(/(?<=[㐀-鿿）)])(\d{1,3})\s*[.．、。](?=\s*[㐀-鿿A-Za-z（(“￼])\s*/g)) note(found, false);
  // "1.5 2.10 3.1 4. 星期日", "1.21条 2.10个": short answers opening with a digit, printed against their numbers, each
  // with the next number or the end of the line right after it. "长 3.5 米" is a length.
  for (const found of text.matchAll(/(?<=^|[\s。；;）)])(\d{1,3})[.．](?=\d\S{0,8}(?:[^\S\r\n]+\d{1,3}\s*[.．]|[^\S\r\n]*$))/gm)) note(found, false, true);
  // "35天 4.6千克", "1193 8.96分": where the part's questions are counted, a decimal may be a number and the digit its
  // answer opens with. It is one only between the numbers before and after it, and never after "共" or "长".
  if (size) for (const found of text.matchAll(/(?<=[\s￼])(\d{1,3})[.．](?=\d)/g))
    if (!/[共是为得约有重长高宽深厚每于达过约+\-−×÷=<>(（]\s*$/.test(text.slice(0, found.index))) note(found, false, false, true);
  const all = [...markers.values()].sort((a, b) => a.at - b.at);
  // Its title and first number can be lost with the picture beside them. What stands before 2 and 3 is then the first
  // answer, though nothing says so where it is printed, and it is given to no question.
  if (!begun) {
    if (![2, 3].every(number => all.some(marker => marker.clear && marker.number === number))) return [];
    all.unshift({ number: 1, at: 0, start: 0, clear: false });
  }
  if (all[0]?.at !== opening[1].length || all[0].number !== 1) return [];
  // The numbers that run on furthest are the answers' own: in "…只能是 4 或者是 9. 又因…", before 8 and 9, that 9 is the
  // end of a sentence. One number may be missing from the run, which is worth less than any run without a gap.
  const score = all.map(() => Number.NEGATIVE_INFINITY), before = all.map(() => -1);
  const worth = (marker: Marker) => marker.clear ? 1 : marker.weak ? 0.15 : 0.4;
  score[0] = worth(all[0]);
  all.forEach((marker, index) => {
    for (let at = index - 1; at >= 0; at--) {
      const step = marker.number - all[at].number;
      const reached = step === 1 ? score[at] + worth(marker) : step === 2 && marker.clear ? score[at] + worth(marker) - (size ? 0.9 : 1.5) : Number.NEGATIVE_INFINITY;
      if (reached > score[index]) { score[index] = reached; before[index] = at; }
    }
  });
  // What only may be a number counts where a clear one follows it, so the run never ends on one, except at the part's
  // last question or in a row of short answers, which three of them in order make one.
  const row = (index: number): boolean => [index, before[index], before[before[index]]].every(at => at >= 0 && all[at].short);
  const ends = score.map((value, index) => index && !all[index].clear && !row(index) && all[index].number !== size ? Number.NEGATIVE_INFINITY : value);
  const chain: number[] = [];
  for (let at = ends.indexOf(Math.max(...ends)); at >= 0; at = before[at]) chain.unshift(at);
  const cuts: { number?: string; at: number; start: number }[] = [];
  let whole = true;
  chain.forEach((index, place) => {
    const marker = all[index], previous = all[chain[place - 1]], next = all[chain[place + 1]];
    const alike = !marker.clear && previous && all.filter(other => other.number === marker.number && (marker.weak || !other.weak) && other.at > previous.at && other.at < (next?.at ?? Infinity)).length > 1;
    if (alike) { whole = false; return; }
    // The answer before a number that is lost, or could stand in several places, may hold that answer as well, so it is
    // given to no question.
    if (cuts.length && (!whole || marker.number === previous.number + 2)) cuts.at(-1)!.number = undefined;
    whole = true;
    cuts.push({ number: String(marker.number), at: marker.at, start: marker.start });
  });
  if (!begun && cuts.length) cuts[0].number = undefined;
  // A number with nothing after it answers nothing: what it numbers was not recognized.
  cuts.forEach((cut, index) => { if (!text.slice(cut.start, cuts[index + 1]?.at ?? text.length).trim()) cut.number = undefined; });
  return cuts;
}

/** How many questions each part of each chapter has, by the numbers printed over the body of the book. */
function printedPartSizes(rows: readonly ChalkLeeBlockNode[]): Map<string, number> {
  const sizes = new Map<string, number>();
  let chapter = "", part = "", last = 0;
  for (const block of rows) {
    if (block.type !== "paragraph" && block.type !== "heading") continue;
    const text = wordSourceText(block).trim();
    if (isImportAnswerHeading(text)) break;
    const title = text.length <= 40 && !/[，。；？！,;?!]/.test(text);
    const label = title ? chapterLabel(text) ?? testSetLabel(text) : undefined, name = title ? importPartKey(text) : undefined;
    if (label) { chapter = label; part = testSetLabel(text) ?? ""; last = 0; continue; }
    if (name) { part = name; last = 0; continue; }
    const number = part ? Number(importPunctuatedQuestionStart(text)) : NaN;
    if (number > last && number <= last + 3) sizes.set(`${chapter}|${part}`, last = number);
  }
  return sizes;
}

interface AnswerPiece { number?: string; start: number; end: number; opens: boolean }

/**
 * The answers printed under one part title, cut where each begins. Recognition and the page break them into lines
 * anywhere ("… 4. 红色 5. 小猫开始时在3号格" / "子里，每四步…"), so the lines are read as one run: what a line starts
 * with goes on with the answer before it, and the next number may stand in the middle of it.
 */
function answerRuns(rows: readonly ChalkLeeBlockNode[], answerStarts: ReadonlySet<string>): Map<string, AnswerPiece[]> {
  const pieces = new Map<string, AnswerPiece[]>();
  type Line = { id: string; text: string; from: number };
  const sizes = printedPartSizes(rows);
  let run: Line[] | undefined, answerSection = false, chapter = "", part = "";
  /** The part's own count, or the chapter's largest where its title is not there to say which part it is. */
  const size = () => sizes.get(`${chapter}|${part}`) ?? (chapter && !part ? Math.max(0, ...[...sizes].flatMap(([key, count]) => key.startsWith(`${chapter}|`) ? [count] : [])) || undefined : undefined);
  const close = () => {
    const lines = run ?? [];
    run = undefined;
    const cuts = numberedAnswerCuts(lines.map(line => line.text.slice(line.from)).join("\n"), size());
    if (!cuts.length) return;
    let offset = 0, number: string | undefined = cuts[0].number;
    for (const line of lines) {
      const length = line.text.length - line.from, from = offset, own = cuts.filter(cut => cut.at >= from && cut.at < from + length);
      const local = (at: number) => line.from + at - from;
      const found: AnswerPiece[] = [];
      const lead = own.length ? local(own[0].at) : line.text.length;
      if (line.text.slice(line.from, lead).trim()) found.push({ number, start: line.from, end: lead, opens: false });
      own.forEach((cut, index) => {
        number = cut.number;
        found.push({ number, start: Math.min(local(cut.start), line.text.length), end: index + 1 < own.length ? local(own[index + 1].at) : line.text.length, opens: true });
      });
      pieces.set(line.id, found);
      offset += length + 1;
    }
  };
  let scoring = false, waiting = false;
  for (const block of rows) {
    if (answerStarts.has(block.attrs.id)) answerSection = true;
    const content = block.type === "paragraph" || block.type === "heading" ? block.content ?? [] : undefined;
    // A formula, table or picture on its own goes on with the answer it is printed in.
    if (!content || content.some(node => !["text", "mathInline", "imageInline"].includes(node.type))) { run?.push({ id: block.attrs.id, text: "\uFFFC", from: 0 }); continue; }
    const text = content.map(node => node.type === "text" ? node.text : "￼").join("");
    if (isImportAnswerHeading(text)) { close(); answerSection = true; scoring = waiting = false; continue; }
    if (!answerSection) continue;
    // "… 可以得到" / "解：" among numbered answers goes on with its answer; "解析" or "详解" is a section of its own.
    if (wordAnalysisLabel.test(text) && !(run && /^\s*解(?![析答法])/.test(text))) { close(); answerSection = waiting = false; continue; }
    if (isImportScoringSection(text)) scoring = true;
    else if (isImportSampleHeading(text) || importSectionLabel(text)) scoring = false;
    if (scoring) { close(); continue; }
    const title = text.match(importPartTitle)?.[0];
    const short = text.length <= 40 && !/[，。；？！,;?!]/.test(text), set = short ? testSetLabel(text) : undefined, label = short ? chapterLabel(text) ?? set : undefined;
    if (block.type === "heading" || title || label || isImportPartTitle(text)) {
      close();
      if (label) { chapter = label; part = set ?? ""; }
      else part = importPartKey(title ?? text) ?? part;
      waiting = !!label || isImportPartTitle(text);
      if (title && block.type === "paragraph") run = [{ id: block.attrs.id, text, from: title.length }];
      continue;
    }
    if (waiting) { run = []; waiting = false; }
    run?.push({ id: block.attrs.id, text, from: 0 });
  }
  close();
  return pieces;
}

export function isImportSpacingFormula(latex: string): boolean {
  return /\\/.test(latex) && /^(?:\s|[{}]|\\(?:qquad|quad|enspace|thinspace|medspace|thickspace|[ ,;:!]))+$/.test(latex);
}

/** The caller must confirm an answer source. No answer is inferred from a
 * question or solution; only existing compact notation is expanded. */
export function normalizeImportAnswerText(markdown: string): string {
  return markdown.split("\n").map(line => {
    const entries = compactImportAnswers(line);
    return entries ? entries.map(entry => `${entry.number}. ${entry.text}`).join("\n") : line;
  }).join("\n");
}

export function expandImportAnswerRanges(blocks: unknown[]): unknown[] {
  return blocks.flatMap((block: any) => {
    if (block?.type !== "answerEntry" || typeof block.number !== "string"
      || block.analysis !== undefined || !Array.isArray(block.answer) || block.answer.length !== 1 || typeof block.answer[0] !== "string"
      || Object.keys(block).some(key => !["type", "number", "parentNumbers", "answer"].includes(key))) return [block];
    const range = /^\d{1,3}\s*[-–—~～]\s*\d{1,3}$/.test(block.number);
    const entries = compactImportAnswers(range ? `${block.number} ${block.answer[0]}` : block.answer[0]);
    if (!entries || (!range && (block.parentNumbers?.length || entries[0].number !== block.number || !entries.every(entry => /^[A-H]+$/.test(entry.text))))) return [block];
    return entries.map(entry => ({ ...block, number: entry.number, answer: [entry.text] }));
  });
}

const gridNumberHeader = /^\s*题\s*号\s*$/, gridAnswerHeader = /^\s*(?:(?:正确|参考)?答\s*案|选\s*项)\s*$/;
const gridAnswer = (text: string) => /^\s*[A-H](?:\s*[A-H]){0,3}\s*$|^\s*[√×✓✗TF]\s*$/i.test(text);
const cellText = (cell: any) => (cell?.content ?? []).map(wordSourceText).join("").trim();

/** An answer key printed as a grid: a "题号" row of numbers over an "答案" row of choices, in one or more pairs
 * of rows. Each column becomes that question's answer line; anything else in the table keeps it as it is. */
function answerGridLines(table: ChalkLeeBlockNode): { number: string; content: ChalkLeeInlineNode[] }[] | undefined {
  if (table.type !== "table" || table.content.length < 2 || table.content.length % 2) return;
  const lines: { number: string; content: ChalkLeeInlineNode[] }[] = [];
  for (let row = 0; row < table.content.length; row += 2) {
    const numbers = table.content[row].content, answers = table.content[row + 1].content;
    if (numbers.length !== answers.length || numbers.length < 3 || numbers.some(cell => (cell.attrs.colspan ?? 1) > 1 || (cell.attrs.rowspan ?? 1) > 1)
      || !gridNumberHeader.test(cellText(numbers[0])) || !gridAnswerHeader.test(cellText(answers[0]))) return;
    for (let column = 1; column < numbers.length; column++) {
      const number = cellText(numbers[column]), answer = answers[column];
      if (!number && !cellText(answer)) continue;
      const paragraphs = answer.content.filter(block => wordSourceText(block).trim());
      if (!/^\d{1,3}$/.test(number) || paragraphs.length !== 1 || paragraphs[0].type !== "paragraph" || !gridAnswer(cellText(answer))) return;
      lines.push({ number, content: paragraphs[0].content ?? [] });
    }
  }
  return lines.length && lines.every((line, i) => !i || Number(line.number) > Number(lines[i - 1].number)) ? lines : undefined;
}

/** The same grid after a Word copy flattened it to one paragraph per cell: "题号", 1, 2, …, "答案", C, A, …. */
function flattenedGridEnd(blocks: ChalkLeeBlockNode[], start: number): number | undefined {
  const text = (index: number) => blocks[index]?.type === "paragraph" ? wordSourceText(blocks[index]).trim() : undefined;
  if (!gridNumberHeader.test(text(start) ?? "x")) return;
  let count = 0;
  while (/^\d{1,3}$/.test(text(start + 1 + count) ?? "") && (!count || Number(text(start + 1 + count)) === Number(text(start + count)) + 1)) count++;
  const header = start + 1 + count;
  if (count < 3 || !gridAnswerHeader.test(text(header) ?? "x")) return;
  for (let i = 1; i <= count; i++) if (!gridAnswer(text(header + i) ?? "")) return;
  return header + count;
}

function expandAnswerGrids(blocks: ChalkLeeBlockNode[], expanded?: (ref: string, number?: string) => void, attached?: ReadonlySet<string>): ChalkLeeBlockNode[] {
  const output: ChalkLeeBlockNode[] = [];
  const line = (id: string, number: string, content: ChalkLeeInlineNode[]): ChalkLeeBlockNode => {
    const ref = `${id}_answer_${number}`;
    expanded?.(ref, number);
    return { type: "paragraph", attrs: { id: ref }, content: [{ type: "text", text: `${number}. ` }, ...content] };
  };
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    if (attached?.has(block.attrs.id)) { output.push(block); continue; }
    const grid = answerGridLines(block);
    if (grid) { output.push(...grid.map(entry => line(block.attrs.id, entry.number, entry.content))); continue; }
    const end = flattenedGridEnd(blocks, index);
    if (end === undefined) { output.push(block); continue; }
    const count = (end - index - 1) / 2;
    for (let i = 1; i <= count; i++) {
      const answer = blocks[index + count + 1 + i] as Extract<ChalkLeeBlockNode, { type: "paragraph" }>;
      output.push(line(answer.attrs.id, wordSourceText(blocks[index + i]).trim(), answer.content ?? []));
    }
    index = end;
  }
  return output;
}

/** A line can start with the rest of a formula: "由于 1+2" / "+…+11=66，除以5余1". No line of its own starts with a sign. */
const FORMULA_GOES_ON = /^\s*(?:[=+×÷<>≤≥≡]|\\(?:times|div|leq?|geq?|equiv|cdots)(?![a-zA-Z]))/;
const OWN_LINE = /^\s*(?:[（(]\s*\d{1,2}\s*[）)]|[①-⑳]|\d{1,3}\s*[.．、]|证明|注|或者?|答[:：]|\uFFFC)/;

/** Whether the line after it is the rest of a sentence the page broke. */
function brokenLine(before: ChalkLeeInlineNode[], after: ChalkLeeInlineNode[]): boolean {
  const last = before.at(-1), first = after.find(node => node.type !== "text" || node.text.trim());
  if (!last || !first || last.type === "imageInline" || first.type === "imageInline") return false;
  if (FORMULA_GOES_ON.test(first.type === "mathInline" ? first.attrs.latex : first.type === "text" ? first.text : "")) return true;
  return last.type === "text" && /[\u3400-\u9fff，,、]\s*$/.test(last.text) && !(first.type === "text" && OWN_LINE.test(first.text));
}

/** Preserve each Word answer's rich-text span after an explicit answer heading.
 * Inline formulas/images remain whole while explicit answer-number boundaries
 * split the paragraph; table cells remain unchanged native references. */
export function expandWordAnswerSources(blocks: ChalkLeeBlockNode[], expanded?: (ref: string, number?: string, kind?: "answer" | "unsure") => void, answerStarts = new Set<string>(), attached?: ReadonlySet<string>): ChalkLeeBlockNode[] {
  let answerSection = false, answerRows = false;
  let scoringSection = false;
  // Lines under an answer label, until a heading, an analysis or the next numbered question: a key may go on there.
  let keyNearby = false;
  const rows = expandAnswerGrids(blocks, expanded, attached), questionAnswers = wordQuestionAnswerLabels(rows);
  const runs = answerRuns(rows, answerStarts);
  // Lines that go on with the answer before them, and the answers they may go on with.
  const goingOn = new Set<string>(), pieceOf = new Set<string>();
  const expandedRows = rows.flatMap<ChalkLeeBlockNode>(block => {
    if (answerStarts.has(block.attrs.id)) { answerSection = true; scoringSection = false; }
    if (attached?.has(block.attrs.id)) { answerRows = keyNearby = false; return [block]; }
    if (questionAnswers.has(block.attrs.id)) { answerRows = false; keyNearby = true; return [block]; }
    // Which question an unsure piece answers is left open: it stays where it is, as words, for the teacher to see.
    const tell = (ref: string, number?: string) => expanded?.(ref, number, number ? "answer" : "unsure");
    const content = block.type === "paragraph" || block.type === "heading" ? block.content ?? [] : [];
    if (block.type !== "paragraph" && block.type !== "heading" || content.some(node => !["text", "mathInline", "imageInline"].includes(node.type))) {
      const [piece] = runs.get(block.attrs.id) ?? [];
      if (piece) tell(block.attrs.id, piece.number);
      return [block];
    }
    const text = content.map(node => node.type === "text" ? node.text : "\uFFFC").join("");
    if (isImportAnswerHeading(text)) { answerSection = true; scoringSection = false; return [block]; }
    if (isImportSampleHeading(text) || importSectionLabel(text)) scoringSection = false;
    if (answerSection && isImportScoringSection(text)) scoringSection = true;
    if (scoringSection) return [block];
    if (wordAnalysisLabel.test(text) && !runs.has(block.attrs.id)) { answerSection = answerRows = keyNearby = false; return [block]; }
    if (block.type === "heading") { answerRows = keyNearby = false; return [block]; }
    if (answerSection && isImportPartTitle(text)) return [block];
    const part = answerSection ? text.match(importPartTitle)?.[0] : undefined;
    const pieces = answerSection ? runs.get(block.attrs.id) : undefined;
    if (pieces?.length) {
      const title: ChalkLeeBlockNode[] = part ? [{ ...block, content: sliceInlineContent(content, 0, part.length) }] : [];
      if (part) { answerRows = keyNearby = true; expanded?.(block.attrs.id); }
      return [...title, ...pieces.map((piece, index): ChalkLeeBlockNode => {
        // A line that only goes on with the answer before it stays whole, under that answer's number.
        if (pieces.length === 1 && !piece.opens && !part) {
          tell(block.attrs.id, piece.number);
          if (piece.number) { goingOn.add(block.attrs.id); pieceOf.add(block.attrs.id); }
          return block;
        }
        const ref = `${block.attrs.id}_answer_${piece.number ?? `unclear_${index + 1}`}`;
        tell(ref, piece.number);
        if (piece.number) { pieceOf.add(ref); if (!piece.opens) goingOn.add(ref); }
        const raw = text.slice(piece.start, piece.end), from = piece.start + raw.length - raw.trimStart().length;
        // Where the number is not sure it is kept as printed, in the line, but names no question.
        const printed = piece.opens ? text.slice(0, piece.start).match(/(\d{1,3})\s*[.．、。]\s*$/)?.[1] : undefined;
        return { type: "paragraph", attrs: { ...block.attrs, id: ref }, content: [...(printed ? [{ type: "text" as const, text: `${printed}. ` }] : []),
          ...sliceInlineContent(content, from, Math.max(from, piece.start + raw.trimEnd().length))] };
      })];
    }
    const label = part ?? text.match(wordAnswerLabel)?.[0] ?? (answerSection ? text.match(/^\s*(?:[·•-]\s*)?(?:[A-H]\s*篇|第[一二三四五六七八九十]+节)\s*[:：]\s*/)?.[0] : undefined) ?? "";
    if (label) answerRows = keyNearby = true;
    let entries = answerSection || answerRows ? compactImportAnswers(text.slice(label.length), true) : undefined;
    // "19. C　20. 而一经……" below the long answer of 18 still lists answers: no question opens with a choice letter.
    if (!entries && !answerSection && !answerRows && keyNearby) {
      const row = compactImportAnswers(text);
      if (row && /^[A-H]+$/.test(row[0].text)) entries = row;
      else if (/^\s*[（(]?\s*\d{1,3}\s*[.．、)）]/.test(text)) keyNearby = false;
    }
    // Rows of a key run on line after line from its label. A label followed by its own answer ("【答案】B",
    // "【参考答案】观点：…") or a line that is not a row ends them: the next "15.下列…(3分)" is a question.
    if (!entries && answerRows && (!label || text.slice(label.length).trim())) answerRows = false;
    if (!entries) return [block];
    const heading: ChalkLeeBlockNode[] = label ? [{ ...block, content: sliceInlineContent(content, 0, label.length) }] : [];
    if (label) expanded?.(block.attrs.id);
    const used = new Set<string>();
    return [...heading, ...entries.map((entry, index) => {
      const selected = sliceInlineContent(content, entry.start + label.length, entry.end + label.length);
      // A number printed twice on the line ("…5. B 5. C", the paper's own slip) still gives each its own reference.
      const base = `${block.attrs.id}_answer_${entry.number}`, ref = used.has(base) ? `${base}_${index + 1}` : base;
      used.add(ref);
      expanded?.(ref, entry.number);
      return { type: "paragraph" as const, attrs: { ...block.attrs, id: ref }, content: [{ type: "text" as const, text: `${entry.number}. ` }, ...selected] };
    })];
  });
  const page = (block: ChalkLeeBlockNode) => block.attrs.id.match(/^page_\d+(?=_)/)?.[0];
  return expandedRows.reduce<ChalkLeeBlockNode[]>((done, block) => {
    const before = done.at(-1);
    if (before?.type === "paragraph" && block.type === "paragraph" && goingOn.has(block.attrs.id) && pieceOf.has(before.attrs.id)
      && (page(before) === page(block) || !block.content?.some(node => node.type === "imageInline")) && brokenLine(before.content ?? [], block.content ?? []))
      done[done.length - 1] = { ...before, content: [...before.content ?? [], ...block.content ?? []] };
    else done.push(block);
    return done;
  }, []);
}
