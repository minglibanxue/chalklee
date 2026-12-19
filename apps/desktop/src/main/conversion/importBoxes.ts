import { randomUUID } from "node:crypto";
import { chalkLeePageSize, sameChalkLeeValue, type ChalkLeeBoxStyle, type ChalkLeeDocument } from "@chalklee/format";
import { framedWordsKey } from "../../shared/conversion/framedRuns";
import type { ImportFrameLook } from "../../shared/conversion/types";
import { importPrintedExampleLabel } from "../../shared/conversion/questionAnchors";
import { dropLeadingText, leadingText } from "./importNumbers";

type Node = { type: string; attrs?: Record<string, any>; content?: Node[]; text?: string };

const hasText = (node: Node): boolean => node.type === "text" ? Boolean(node.text?.trim()) : node.type === "mathInline" || node.type === "blockMath" || (node.content ?? []).some(hasText);
const plainText = (node: Node): string => node.text ?? (node.content ?? []).map(plainText).join("");
const onlyText = (paragraph: Node) => (paragraph.content ?? []).every(node => node.type === "text");
const bold = (paragraph: Node) => (paragraph.content ?? []).every(node => node.type === "text" && (!node.text?.trim() || (node as { marks?: { type: string }[] }).marks?.some(mark => mark.type === "bold")));

/** Words a box's title is made of: 注意, 方法总结, 知识要点, 易错提醒, Tips. */
const TITLE_WORDS = /注意|提示|提醒|方法|技巧|总结|归纳|小结|知识|要点|考点|重点|难点|易错|易混|误区|警示|规律|定义|定理|性质|公式|概念|目标|要求|点拨|拓展|链接|思路|口诀|必记|必背|梳理|结论|tips?\b|notes?\b/i;
const BRACKETED = /^\s*[【[〔]\s*([^】\]〕]{1,12}?)\s*[】\]〕]\s*/;

/**
 * The title a frame prints at its top, and what of its first paragraph it takes: a line of its own in 【】, or naming
 * what the box is (注意：, 方法总结), or short and bold; or a label in 【】 opening the words (【易错点】不可数名词……).
 * Not an example's label (【例1】), which is a question's.
 */
function framedTitle(first: Node | undefined, more: boolean): { title: string; whole: boolean; length: number } | undefined {
  if (first?.type !== "paragraph" || !hasText(first)) return undefined;
  const text = plainText(first).trim();
  const bracketed = BRACKETED.exec(text);
  if (bracketed && importPrintedExampleLabel(bracketed[0])) return undefined;
  if (onlyText(first) && more && text.length <= 14 && !/[。！？!?；;，,]/.test(text)) {
    const title = (bracketed && bracketed[0].trim().length === text.length ? bracketed[1] : text).replace(/[:：]\s*$/, "").trim();
    if (title && (bracketed || TITLE_WORDS.test(title) || bold(first))) return { title, whole: true, length: 0 };
  }
  if (bracketed && bracketed[0].trim().length < text.length && TITLE_WORDS.test(bracketed[1]) && leadingText(first).trimStart().startsWith(bracketed[0].trim())) {
    const leading = leadingText(first);
    return { title: bracketed[1].trim(), whole: false, length: leading.indexOf(bracketed[0].trim()) + bracketed[0].trim().length };
  }
  return undefined;
}

// The words before a frame point at what is in it: 从下面方框里的六个句子中选择, 阅读下列材料, 用所给词的适当形式.
const POINTS_BELOW = /方框|框[内中里]|(?:下面|下列|以下|下表|所给)/;
// Lettered choices, two or more: A. … B. …, (A) … (B) ….
const LETTERED = /(?:^|\s)(?:[（(]\s*[A-G]\s*[)）]|[A-G]\s*[.．、)）])/g;
// A list of words to choose from: three or more short items set apart by commas, slashes or wide spaces (ask, take,
// look; or English words one space apart), with no sentence and no 分类： heading.
const isWordList = (text: string) => {
  const line = text.trim();
  if (/[。！？!?：:]|\.\s*$/.test(line)) return false;
  let items = line.split(/\s{2,}|[,，、;；/|]/).map(item => item.trim()).filter(Boolean);
  if (items.length < 3 && /^[A-Za-z'-]+(?: [A-Za-z'-]+){2,}$/.test(line)) items = line.split(" ");
  return items.length >= 3 && items.every(item => item.length <= 24 && item.split(/\s+/).length <= 3);
};

/**
 * What a question works on, framed: lettered choices (a 七选五's six sentences), a list of words to choose from, or
 * what the words before point at below (阅读下列材料). It stays a table, so the question can still take it in: a box
 * cannot go into a question, and stops 合成一道题 across it.
 */
function framesQuestionMaterial(content: readonly Node[], before: Node | undefined) {
  const text = content.map(plainText).join("\n");
  const letters = new Set([...text.matchAll(LETTERED)].map(found => found[0].replace(/[^A-G]/g, "")));
  if (letters.size >= 2) return true;
  if (content.length === 1 && isWordList(text)) return true;
  return before?.type === "paragraph" && POINTS_BELOW.test(plainText(before));
}

/** The paper's style for frames drawn like this one, added to it the first time: 原稿外框, 原稿外框 2. */
function frameStyleRef(document: ChalkLeeDocument, look: ImportFrameLook): string {
  const style: ChalkLeeBoxStyle = {
    ...(look.color ? { border: { color: look.color, style: look.dashed ? "dashed" : "solid", widthPt: Math.min(3, Math.max(.5, look.widthPt ?? .75)) } } : {}),
    ...(look.fill ? { backgroundColor: look.fill } : {}), ...(look.rounded ? { borderRadiusPt: 6 } : {}),
    paddingPt: { top: 8, right: 10, bottom: 8, left: 10 }, spaceBeforePt: 6, spaceAfterPt: 8
  };
  const styles = document.appearance.boxStyles ??= {};
  for (let number = 1; ; number++) {
    const ref = number === 1 ? "box.original" : `box.original-${number}`, named = { name: number === 1 ? "原稿外框" : `原稿外框 ${number}`, ...style };
    if (!styles[ref]) styles[ref] = named;
    if (sameChalkLeeValue(styles[ref], named)) return ref;
  }
}

/**
 * A frame round some words in the body, as Word handouts draw a knowledge box with a table of one cell and a reading of
 * a page writes a framed passage, becomes a box: its words go in unchanged, a title printed at its top becomes the
 * box's. A table without lines, of more than one cell, holding no words, or much narrower than the column (a framed
 * word list) stays a table, as do tables in questions, where boxes cannot go, and frames round what a question works
 * on. A frame the original draws in colour (`looks`) is drawn so.
 */
export function boxImportFramedTables(document: ChalkLeeDocument, looks: Record<string, ImportFrameLook> = {}) {
  const page = document.appearance.page;
  const column = chalkLeePageSize(page).width - page.marginsPt.left - page.marginsPt.right;
  document.content.content = (document.content.content as Node[]).map((block, index, blocks) => {
    if (block.type !== "table" || block.attrs?.borderless === true) return block;
    const rows = block.content ?? [];
    const cell = rows.length === 1 && rows[0].content?.length === 1 ? rows[0].content[0] : undefined;
    const content = cell?.content ?? [];
    if (!content.some(hasText)) return block;
    const widths = block.attrs?.columnWidthsPt as number[] | undefined;
    const width = block.attrs?.widthPt ?? (widths?.length ? widths.reduce((sum, value) => sum + value, 0) : undefined);
    if (typeof width === "number" && width < column * .7) return block;
    if (framesQuestionMaterial(content, blocks[index - 1])) return block;
    const look = looks[framedWordsKey(block)];
    const title = framedTitle(content[0], content.length > 1);
    if (title?.whole) content.shift();
    else if (title) dropLeadingText(content[0], title.length);
    // A title the line before prints already, as a heading over its box, is not printed again.
    const repeated = title && index > 0 && plainText(blocks[index - 1]).replace(/\s/g, "") === title.title.replace(/\s/g, "");
    return { type: "box", attrs: { id: block.attrs?.id ?? `node_${randomUUID()}`, ...(title && !repeated ? { label: title.title } : {}), ...(look ? { styleRef: frameStyleRef(document, look) } : {}) }, content };
  }) as ChalkLeeDocument["content"]["content"];
}
