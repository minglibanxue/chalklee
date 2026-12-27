import type { ChalkLeeBlockNode, ChalkLeePageAppearance } from "@chalklee/format";

/** A top-level block, as the saved document or the editor has it: `text` holds the words, `____` standing for a blank. */
export type ChalkLeeTitleBlock = { type: string; level?: unknown; role?: unknown; textAlign?: unknown; text: string };

const LINES_BENEATH = 4, SHORT_LINE = 80;
/** 班级____ 姓名：____, for the student to fill in. */
const NAME_LINE = /(?:学校|班级|姓名|学号|考号|座位号)\s*(?:[:：]|[_＿]{2,})/;
/** 考试时间：120分钟 满分：150分. */
const EXAM_LINE = /(?:时间|时长|满分|总分|分值)\s*[:：]?\s*\d+\s*(?:分|小时)/;

/** Whether the title reaches across the page's columns; a page in one column has nothing to reach across. */
export const chalkLeeTitleAcross = (page: Pick<ChalkLeePageAppearance, "columnCount" | "titleAcrossColumns"> | null | undefined) =>
  (page?.columnCount ?? 1) > 1 && page?.titleAcrossColumns === true;

/** A page set in columns by the teacher, from one: its title reaches across them, unless it was set not to. */
export function chalkLeeWithTitleAcross<Page extends Pick<ChalkLeePageAppearance, "columnCount" | "titleAcrossColumns">>(before: Pick<ChalkLeePageAppearance, "columnCount">, page: Page): Page {
  return (before.columnCount ?? 1) <= 1 && (page.columnCount ?? 1) > 1 && page.titleAcrossColumns === undefined ? { ...page, titleAcrossColumns: true } : page;
}

/** A line that belongs to the title above it: its subtitle and byline, a short centred line, 姓名班级 or 满分. */
function goesWithTitle({ type, role, textAlign, text }: ChalkLeeTitleBlock) {
  if (type !== "paragraph" || !text.trim()) return false;
  return role === "subtitle" || role === "byline"
    || text.length <= SHORT_LINE && (textAlign === "center" || NAME_LINE.test(text) || EXAM_LINE.test(text));
}

/**
 * Every 大标题 among a document's top-level blocks with the lines right under it that go with it, as ranges of their
 * places, the end not included. `block` is asked only about the headings' neighbours.
 */
export function chalkLeeTitleRuns(count: number, isTitle: (index: number) => boolean, block: (index: number) => ChalkLeeTitleBlock): Array<[from: number, to: number]> {
  const runs: Array<[number, number]> = [];
  for (let index = 0; index < count; index += 1) {
    if (!isTitle(index)) continue;
    let end = index + 1;
    while (end < count && end - index <= LINES_BENEATH && !isTitle(end) && goesWithTitle(block(end))) end += 1;
    runs.push([index, end]);
    index = end - 1;
  }
  return runs;
}

/** The same in a saved document's content. */
export function chalkLeeTitleRunsIn(content: readonly ChalkLeeBlockNode[]) {
  return chalkLeeTitleRuns(content.length, index => { const node = content[index]; return node.type === "heading" && node.attrs.level === 1; }, index => {
    const node = content[index];
    if (node.type !== "paragraph") return { type: node.type, text: "" };
    const text = (node.content ?? []).map(part => part.type === "text" ? part.text : part.type === "blank" ? "____" : " ").join("");
    return { type: node.type, role: node.attrs.role, textAlign: node.attrs.textAlign, text };
  });
}
