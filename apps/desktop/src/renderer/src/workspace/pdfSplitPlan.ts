import { isAnswerFileName, withoutVersionMark } from "../../../shared/conversion/answerFiles";
import { distinctNames } from "../../../shared/document/splitPlan";

/** A page where a part could start, with a name for it when one is known. */
export interface PdfSplitMark { page: number; title?: string }

/** A piece of text on a page: its words, where its baseline is from the bottom, and how tall it is. */
export interface PdfTextPiece { text: string; y: number; height: number }

const compact = (text: string) => text.replace(/\s+/g, "");

/**
 * Whether a page's header or footer says it is the first page of something: 第1页, 第 1 页 共 4 页, 1/4, - 1 -.
 * A collection of papers starts each one again from page 1.
 */
export function marksFirstPage(margin: string): boolean {
  const text = compact(margin);
  return /第1页/.test(text) || /(?:^|[^\d/／])1[/／]\d{1,3}(?!\d)/.test(text) || /^[-—]?1[-—]?$/.test(text) || /(?:^|\D)[-—]1[-—](?:\D|$)/.test(text);
}

/** Page numbers in a margin other than 1 (第3页, 3/4), to tell a page 1 from a page that only has a 1 on it. */
export function marksLaterPage(margin: string): boolean {
  const text = compact(margin);
  return /第([2-9]|\d{2,})页/.test(text) || /(?:^|[^\d/／])([2-9]|\d{2,})[/／]\d{1,3}(?!\d)/.test(text);
}

/** The largest line in the top part of a page: a paper's title. Null when the page has no text there. */
export function pageTitle(pieces: readonly PdfTextPiece[], pageHeight: number): string | null {
  const top = pieces.filter(piece => piece.y > pageHeight * 0.6 && piece.text.trim() && !marksFirstPage(piece.text));
  if (!top.length) return null;
  const tallest = Math.max(...top.map(piece => piece.height));
  if (tallest <= 0) return null;
  const first = top.filter(piece => piece.height >= tallest * 0.9).sort((left, right) => right.y - left.y)[0];
  // The rest of its line, in reading order.
  const line = top.filter(piece => Math.abs(piece.y - first.y) < tallest * 0.5 && piece.height >= tallest * 0.6);
  const title = line.map(piece => piece.text).join("").replace(/\s+/g, " ").trim();
  return title ? [...title].slice(0, 40).join("").replace(/[\\/:*?"<>|]/g, "-") : null;
}

/** The pages a collection's papers start on, by page numbers that go back to 1 in the header or footer. */
export function paperStarts(pages: ReadonlyArray<{ pieces: readonly PdfTextPiece[]; height: number }>): PdfSplitMark[] {
  const marks: PdfSplitMark[] = [];
  let earlier = false;
  pages.forEach(({ pieces, height }, index) => {
    const margin = pieces.filter(piece => piece.y < height * 0.1 || piece.y > height * 0.92).map(piece => piece.text).join(" ");
    const first = marksFirstPage(margin) && !marksLaterPage(margin);
    if (first && index > 0 && earlier) marks.push({ page: index + 1, title: pageTitle(pieces, height) ?? undefined });
    earlier = first || marksLaterPage(margin) || earlier;
  });
  return marks;
}

/** A part of the PDF as it will be written. */
export interface PdfPartPlan { from: number; to: number; name: string }

/** A file's name without the words saying it holds the answers too: 某某试题及答案 and 某某（含答案） are 某某试题 and 某某. */
export function paperName(fileStem: string): string {
  const name = withoutVersionMark(fileStem)
    .replace(/\s*[(（[【]\s*(?:含|附|带)?\s*(?:参考)?(?:答案|解析)[^)）\]】]{0,6}[)）\]】]\s*$/, "")
    .replace(/\s*(?:及|和|与|\+|＋|含|附|带|加)\s*(?:参考)?(?:答案|解析)(?:[与及和]解析)?\s*$/, "")
    .trim();
  return name || fileStem;
}

/**
 * The parts the cuts make (each cut is the page a part starts on), named after their marks or their pages. A part
 * whose mark says it is the answers is named 某某 答案, and the questions before it 某某 题目 (某某 alone when the file
 * was 某某及答案): converted together later, they pair as a paper and its answers.
 */
export function pdfParts(pageCount: number, cuts: ReadonlySet<number>, titles: ReadonlyMap<number, string>, fileStem: string): PdfPartPlan[] {
  const starts = [1, ...[...cuts].filter(page => page > 1 && page <= pageCount).sort((left, right) => left - right)];
  const ranges = starts.map((from, index) => ({ from, to: (starts[index + 1] ?? pageCount + 1) - 1 }));
  // A mark names the part only when the part is all of what the mark starts, up to the next mark.
  const marks = [1, ...[...titles.keys()].filter(page => page > 1)].sort((left, right) => left - right);
  const whole = (from: number, to: number) => marks.includes(from) && to === (marks.find(page => page > from) ?? pageCount + 1) - 1;
  const answers = (from: number) => from > 1 && [...(titles.get(from) ?? "")].length <= 60 && isAnswerFileName(titles.get(from) ?? "");
  const paper = paperName(fileStem);
  const withAnswers = ranges.some(range => answers(range.from) && whole(range.from, range.to));
  const names = ranges.map(({ from, to }) => !whole(from, to) ? `${fileStem} 第${from === to ? from : `${from}–${to}`}页`
    : answers(from) ? `${paper} ${/答案/.test(titles.get(from)!) ? "答案" : "解析"}`
    // The questions alone take the file's name, unless that is the file's own name still.
    : from === 1 && withAnswers ? paper === fileStem ? `${paper} 题目` : paper
    : titles.get(from) ?? `${fileStem} 第${from === to ? from : `${from}–${to}`}页`);
  const unique = distinctNames(names);
  return ranges.map((range, index) => ({ ...range, name: unique[index] }));
}
