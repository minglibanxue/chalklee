import type { SourceBox } from "../editor/sourceLinks";

/** A run of text a PDF page prints, in page units from its top left corner. */
export interface PrintedText { str: string; left: number; top: number; width: number; height: number }

interface Line { text: string; left: number; right: number; top: number; bottom: number; items: PrintedText[] }

/** The runs grouped into the lines they are printed on, top to bottom. */
function linesOf(items: readonly PrintedText[]): Line[] {
  const lines: Line[] = [];
  for (const item of [...items].filter(item => item.str.trim()).sort((a, b) => a.top - b.top || a.left - b.left)) {
    const middle = item.top + item.height / 2;
    const line = lines.find(candidate => middle > candidate.top && middle < candidate.bottom);
    if (line) {
      line.items.push(item);
      line.left = Math.min(line.left, item.left);
      line.right = Math.max(line.right, item.left + item.width);
      line.top = Math.min(line.top, item.top);
      line.bottom = Math.max(line.bottom, item.top + item.height);
    } else lines.push({ text: "", left: item.left, right: item.left + item.width, top: item.top, bottom: item.top + item.height, items: [item] });
  }
  for (const line of lines) line.text = line.items.sort((a, b) => a.left - b.left).map(item => item.str).join("").replace(/\s+/g, "");
  return lines.sort((a, b) => a.top - b.top);
}

const NUMBERED = /^(\d{1,3})[.．、]/;
/** Lines this near the margin of the question's number start where it does. */
const MARGIN = 15;

/**
 * Where a question is printed on a page, found by its printed number, as a box in thousandths of the page: from the line
 * that starts with the number down to the next question, across what the page prints. The next question is where a
 * higher number starts a line at the same margin; where that number is printed off the margin, as beside a row of
 * pictures, the question runs on to the next line of text at the margin below it. `taken`: where what the document
 * already has is printed on the page, in thousandths; a question the document does not have ends above the first of it
 * below its number, as the passage before the next questions. Null where no line starts with the number.
 */
export function printedQuestionBox(items: readonly PrintedText[], pageWidth: number, pageHeight: number, number: string, taken: readonly SourceBox[] = []): SourceBox | null {
  const lines = linesOf(items), target = Number(number);
  if (!Number.isFinite(target) || !pageWidth || !pageHeight) return null;
  const start = lines.findIndex(line => line.text.match(NUMBERED)?.[1] === number);
  if (start < 0) return null;
  const first = lines[start], margin = first.left;
  // What the page prints as text, without the line at its foot that counts the pages.
  const body = lines.filter(line => line.top < pageHeight * 0.94);
  const atMargin = (line: Line) => Math.abs(line.left - margin) < MARGIN;
  let bottom = Math.max(first.bottom, ...body.map(line => line.bottom));
  for (const line of lines.slice(start + 1)) {
    const next = line.items.find(item => {
      const found = item.str.trim().match(/^(\d{1,3})[.．、]?$/) ?? (item === line.items[0] ? line.text.match(NUMBERED) : null);
      return found && Number(found[1]) > target && Number(found[1]) <= target + 3;
    });
    if (!next) continue;
    if (atMargin(line)) { bottom = line.top; break; }
    // A number set off the margin: the question it starts begins with the next line of words at the margin.
    const words = lines.find(other => other.top > next.top + next.height / 2 && atMargin(other) && other.text.length >= 6);
    if (words) bottom = words.top;
    break;
  }
  for (const box of taken) {
    const top = box[1] / 1000 * pageHeight, left = box[0] / 1000 * pageWidth, right = left + box[2] / 1000 * pageWidth;
    if (top > first.bottom - 2 && top < bottom && left < Math.max(...body.map(line => line.right)) && right > margin) bottom = top;
  }
  const shown = body.filter(line => line.bottom > first.top && line.top < bottom);
  const left = Math.min(...shown.map(line => line.left)), right = Math.max(...shown.map(line => line.right));
  const room = 4, top = Math.max(0, first.top - room), end = Math.min(pageHeight, bottom);
  if (!(right > left) || !(end > top)) return null;
  return [left / pageWidth * 1000, top / pageHeight * 1000, (right - left) / pageWidth * 1000, (end - top) / pageHeight * 1000];
}
