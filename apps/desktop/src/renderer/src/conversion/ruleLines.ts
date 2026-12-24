import { markerExample, markerFromLine, markerNumber, markerRuleFromExample, MARKER_KINDS, type MarkerKind, type MarkerRule, type RuleLine } from "../../../shared/conversion/markerRules";
import { importExampleNumber } from "../../../shared/conversion/questionAnchors";
import { wordAnalysisLabel, wordAnswerLabel } from "../../../shared/conversion/wordSource";

export type MarkerRow = { id: string; kind: MarkerKind; text: string };

/**
 * A row as the marker it writes. One still written as it was saved keeps what 整理 remembers with it, the kind of
 * question it opens and whether its words go, and a heading its level.
 */
export function markerRuleOf(row: MarkerRow, saved: readonly MarkerRule[]): MarkerRule | undefined {
  const rule = markerRuleFromExample(row.kind, row.text, row.id), before = saved.find(item => item.id === row.id && item.kind === row.kind);
  return rule && before && markerExample(before) === markerExample(rule) ? before : rule;
}

const squash = (text: string) => text.replace(/\s+/g, "");

/**
 * The words of a line to find it by in a Word or Markdown original: its first run of plain text, since a formula or a
 * picture is not printed as its placeholder. Nothing for a line that is only such things.
 */
export function locateTextOf(line: RuleLine): string {
  const runs = line.text.split(/［(?:图片|公式|表格)］|\$[^$]*\$/).map(run => run.trim()).filter(run => squash(run).length >= 2);
  return runs[0]?.slice(0, 40) ?? "";
}

/** How many times these words are printed in the lines before this one, so a repeated line ("【答案】B") is found as itself. */
export function occurrenceBefore(lines: readonly RuleLine[], index: number, text: string): number {
  const wanted = squash(text);
  if (!wanted) return 0;
  let count = 0;
  for (const line of lines.slice(0, index)) for (let at = squash(line.text).indexOf(wanted); at >= 0; at = squash(line.text).indexOf(wanted, at + 1)) count++;
  return count;
}

/**
 * The line printed at a point of a PDF page, in thousandths of the page: the one there; else the one level with it
 * nearest across, as beside a short line; else the nearest above it in the same column; else the page's first line.
 * -1 when the page has none.
 */
export function lineAtPoint(lines: readonly RuleLine[], point: { page: number; x: number; y: number }): number {
  let hit = -1, level = -1, levelGap = Infinity, above = -1, first = -1;
  lines.forEach((line, index) => {
    if (line.page !== point.page) return;
    if (first < 0) first = index;
    const box = line.box;
    if (!box) return;
    const gap = Math.max(0, box[0] - point.x, point.x - box[0] - box[2]);
    if (point.y >= box[1] && point.y <= box[1] + box[3]) {
      if (gap <= 8 && hit < 0) hit = index;
      if (gap < levelGap) { level = index; levelGap = gap; }
    } else if (gap <= 8 && box[1] < point.y && (above < 0 || box[1] >= lines[above].box![1])) above = index;
  });
  return hit >= 0 ? hit : level >= 0 ? level : above >= 0 ? above : first;
}

/**
 * Marking a line's opening as the teacher says: the same marker already in the list changes what it opens, otherwise
 * it is added at the end. Up to 32 markers, as saved.
 */
export function markLine(rows: readonly MarkerRow[], marker: string, kind: MarkerKind, id: string): MarkerRow[] {
  const rule = markerRuleFromExample(kind, marker);
  if (!rule) return [...rows];
  const same = rows.find(row => { const other = markerRuleFromExample(row.kind, row.text); return !!other && markerExample(other) === markerExample(rule); });
  if (same) return rows.map(row => row === same ? { ...row, kind } : row);
  return rows.length >= 32 ? [...rows] : [...rows, { id, kind, text: marker }];
}

/**
 * Markers lines of the original begin with again and again that nothing reads yet ("辨1", "【考点】"), each once by its
 * pattern, the most frequent first: offered to be set from the panel with a single choice, as from one of the lines. A
 * line inside a question offers only a bracketed label: "已知：" there is the question's own words. Labels the
 * program reads by itself (【答案】, 【解析】, 例1) are not offered.
 */
export function markerSuggestions(lines: readonly RuleLine[], rows: readonly MarkerRow[], limit = 6): { marker: string; kinds: MarkerKind[]; count: number }[] {
  const keyOf = (kind: MarkerKind, text: string) => { const rule = markerRuleFromExample(kind, text); return rule && markerExample(rule); };
  const written = new Set(rows.flatMap(row => keyOf(row.kind, row.text) ?? []));
  const found = new Map<string, { marker: string; kinds: MarkerKind[]; count: number; numbers: number[] }>();
  for (const line of lines) {
    if (line.kind !== "paragraph" && line.kind !== "stem") continue;
    const marking = lineMarker(line);
    if (!marking || line.kind === "stem" && !/^[【\[［〔]/.test(marking.marker)) continue;
    // What the program reads by itself is not offered: left as text, it is where it cannot go, not what it is.
    if (wordAnswerLabel.test(marking.marker) || wordAnalysisLabel.test(marking.marker) || importExampleNumber(marking.marker)) continue;
    const key = keyOf(marking.kinds[0], marking.marker);
    if (!key || written.has(key)) continue;
    const entry = found.get(key) ?? { marker: marking.marker, kinds: marking.kinds, count: 0, numbers: [] };
    entry.count++;
    const number = markerNumber(marking.marker);
    if (number !== undefined) entry.numbers.push(number);
    found.set(key, entry);
  }
  // A label counts on, "例1" then "例2"; the same words with any number ("本部分共 15 题", "本部分共 5 题") are no label.
  const counts = ({ numbers }: { numbers: number[] }) => !numbers.length || numbers.some((number, at) => numbers.slice(at + 1).includes(number + 1));
  return [...found.values()].filter(entry => entry.count >= 2 && counts(entry)).sort((a, b) => b.count - a.count).slice(0, limit)
    .map(({ marker, kinds, count }) => ({ marker, kinds, count }));
}

const PLACEHOLDERS = /^(?:［(?:图片|公式|表格)］\s*)+/;

/**
 * What a line can be marked by, and as what: the marker it begins with, as any kind; a short line read as a question,
 * a title such as "1.一次函数综合" over a lesson, as a heading or no question, by the whole line. A picture or a formula
 * standing first is not printed as its placeholder, so it marks nothing.
 */
export function lineMarker(line: RuleLine): { marker: string; kinds: MarkerKind[] } | undefined {
  const text = line.text.replace(PLACEHOLDERS, "");
  const printed = markerFromLine(text);
  const title = line.kind === "question" && !/［(?:图片|公式|表格)］|\$/.test(text) && squash(text).length <= 20 && squash(text).replace(/^[\d.．、]+/, "").length >= 3 ? text.trim() : "";
  const words = printed ?? title;
  if (squash(words).length < 2) return undefined;
  const kinds = MARKER_KINDS.filter(kind => (printed || kind === "heading" || kind === "ignore") && !!markerRuleFromExample(kind, words));
  return kinds.length ? { marker: words, kinds } : undefined;
}
