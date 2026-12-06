import { randomUUID } from "node:crypto";
import { CHALKLEE_QUESTION_NUMBER_COLOR, chalkLeePageSize, chalkLeeQuestionCounter, type ChalkLeeBoxFrame, type ChalkLeeBoxStyle, type ChalkLeeDocument } from "@chalklee/format";
import { importLetteredLabel, importQuestionLabel } from "../../shared/conversion/questionAnchors";

type Node = { type: string; attrs?: Record<string, any>; content?: Node[]; text?: string };
type NumberStyle = NonNullable<ChalkLeeBoxFrame["numberStyle"]>;

/**
 * What worked examples and the practice after them are printed with: 例1, 【典例2】, 变式1-1, 跟踪训练3, 【练2】, and a
 * handout's 辨1 (辨析) and 拓2 (拓展). Plain exercise numbers (练习4, 习题5, 第6题) are the paper's own numbering, not a kind
 * of question of their own.
 */
const NAMES = "典型例题|典例|例题?|变式(?:训练|练习|演练|题)?|(?:跟踪|对点|针对|即时|巩固|课堂|随堂|当堂|拓展|迁移)(?:训练|练习|检测|演练|应用)|举一反三|练|辨析?|拓展?";
const PRINTED = new RegExp(`^([【\\[〔]?)\\s*(${NAMES})\\s*(\\d{1,3})(?:\\s*[-–—]\\s*(\\d{1,2}))?\\s*([】\\]〕]?)\\s*[.．、:：]?$`);

interface PrintedLabel { name: string; number: number; sub?: number; brackets: boolean }

/** 例1, 【例1】, 例 1．, 变式1-2: the kind of question a label names and its number as printed. */
export function importPrintedExampleLabel(text: string): PrintedLabel | undefined {
  const found = PRINTED.exec(text.normalize("NFKC").trim());
  if (!found || !found[1] !== !found[5]) return undefined;
  return { name: found[2], number: Number(found[3]), ...(found[4] ? { sub: Number(found[4]) } : {}), brackets: Boolean(found[1]) };
}

const writtenName = (label: PrintedLabel) => `${label.name}${label.number}${label.sub !== undefined ? `-${label.sub}` : ""}`;
const kindOf = (label: PrintedLabel) => /例/.test(label.name) ? "example" : "practice";

/** Leading text nodes of a paragraph, up to the first formula, picture or other inline node. */
const leadingText = (paragraph: Node) => {
  let text = "";
  for (const node of paragraph.content ?? []) {
    if (node.type !== "text") break;
    text += node.text ?? "";
  }
  return text;
};

/** Takes the first `length` characters, all in leading text nodes, off a paragraph, and the space after them. */
function dropLeadingText(paragraph: Node, length: number) {
  let left = length;
  const content = [...paragraph.content ?? []];
  while (content.length && content[0].type === "text") {
    const text = content[0].text ?? "";
    if (left >= text.length) { left -= text.length; content.shift(); continue; }
    const rest = text.slice(left).replace(/^[\s　]+/, "");
    if (rest) content[0] = { ...content[0], text: rest };
    else content.shift();
    left = 0;
    break;
  }
  if (left > 0) return;
  if (content[0]?.type === "text") {
    const rest = content[0].text!.replace(/^[\s　]+/, "");
    if (rest) content[0] = { ...content[0], text: rest };
    else content.shift();
  }
  paragraph.content = content;
}

/** Where a question's printed label can sit in its words: the first paragraph of its stem, or of a group's material. */
const openingParagraph = (node: Node) => {
  const region = node.content?.find(child => child.type === (node.type === "question" ? "questionStem" : "questionMaterial"));
  const first = region?.content?.[0];
  return region && first?.type === "paragraph" ? { region, paragraph: first } : undefined;
};

interface Candidate { node: Node; label: PrintedLabel; strip?: { region: Node; paragraph: Node; length: number } }

/** The example or practice label a question in the body is printed with: its number, or the start of its words. */
function candidateOf(node: Node): Candidate | undefined {
  if (node.type !== "question" && node.type !== "questionGroup") return undefined;
  const number = node.attrs?.number;
  if (number?.mode === "fixed") {
    const label = importPrintedExampleLabel(String(number.label ?? ""));
    return label ? { node, label } : undefined;
  }
  if (number && number.mode !== "none") return undefined;
  const opening = openingParagraph(node);
  if (!opening) return undefined;
  const text = leadingText(opening.paragraph);
  const found = importQuestionLabel(text);
  const label = found && importPrintedExampleLabel(found.label);
  if (!label) return undefined;
  return { node, label, strip: { ...opening, length: text.indexOf(found!.label) + found!.label.length } };
}

const BOX = "[data-chalklee-box]";
const TITLE = `${BOX} > [data-chalklee-frame-label]`;
/** How far into the column the words of an example start, its title ending just before them. */
const TEXT_START = "3em";

/**
 * Examples and practice as most originals print them: the title (例1, 【变式1-1】) where a question number goes, in
 * the number's colour and weight, and no frame. The question in the box takes no number, so its words start after
 * the title. A template gives them its own 例题 and 变式训练 look.
 */
export function importPrintedTitleBoxStyle(label: string, numberStyle: NumberStyle, brackets: boolean): ChalkLeeBoxStyle {
  // No name of its own: the style is shown by its title, as 例1 and 变式1-1.
  return {
    spaceBeforePt: 0,
    spaceAfterPt: 0,
    paddingPt: { top: 0, right: 0, bottom: 0, left: 0 },
    frame: {
      label, design: "line", labelPosition: "left", labelStyle: "plain", accentColor: CHALKLEE_QUESTION_NUMBER_COLOR, numbered: true,
      ...(numberStyle !== "arabic" ? { numberStyle } : {}), ...(brackets ? { numberBrackets: true } : {})
    },
    css: [
      `${BOX} { padding-left: calc(${TEXT_START} - var(--chalklee-number-slot, 18pt)) !important; }`,
      `${TITLE} { top: 0; left: auto; right: calc(100% - ${TEXT_START} + 4pt); width: auto; max-width: none; max-height: none; padding: 0; background: transparent; transform: none; writing-mode: horizontal-tb; text-orientation: mixed; letter-spacing: 0; font: inherit; font-weight: var(--design-number-weight, var(--chalklee-number-weight, 700)); color: var(--design-number-color, var(--chalklee-number-color, ${CHALKLEE_QUESTION_NUMBER_COLOR})); }`
    ].join(" ")
  };
}

/**
 * Worked examples and the practice after them (例1, 变式1-1, 跟踪训练2) in the body go each into a box numbered by
 * its title, the kind of box a handout puts them in: the question is named by the box, takes no place among the
 * paper's numbers, and a template gives each kind its own look. When the printed numbers are what counting the boxes
 * gives (例1, 例2, 例3; 变式1-1, 变式1-2 after 例1), the boxes count themselves, so an example added or removed later
 * renumbers the rest; otherwise (numbers starting again in each lesson) each box keeps its number as printed. A label
 * printed at the start of the words moves to the box's title.
 */
export function boxImportExamples(document: ChalkLeeDocument) {
  const blocks = document.content.content as Node[];
  const candidates = blocks.map(candidateOf).filter((found): found is Candidate => Boolean(found));
  if (!candidates.length) return;

  // Each printed name (例, 变式, 跟踪训练) counts on its own; a name whose numbers counting cannot give keeps them.
  const names = new Map<string, { kind: "example" | "practice"; labels: PrintedLabel[]; numberStyle: NumberStyle; written: boolean }>();
  for (const { label } of candidates) {
    const entry = names.get(label.name) ?? { kind: kindOf(label), labels: [], numberStyle: "arabic", written: false };
    entry.labels.push(label);
    names.set(label.name, entry);
  }
  for (const entry of names.values()) {
    const subs = entry.labels.filter(label => label.sub !== undefined).length;
    if (subs === entry.labels.length && entry.kind === "practice") entry.numberStyle = "sub";
    else if (subs) entry.written = true;
  }

  // One style for each kind and way of numbering, titled by the first name that uses it, in 【】 when all its boxes are.
  const appearance = document.appearance;
  const styles: Record<string, ChalkLeeBoxStyle> = { ...(appearance.boxStyles ?? {}) };
  const keyOf = (name: string) => `${names.get(name)!.kind}:${names.get(name)!.numberStyle}`;
  const refs = new Map<string, string>();
  for (const { label } of candidates) {
    const key = keyOf(label.name);
    if (refs.has(key)) continue;
    const entry = names.get(label.name)!, base = entry.kind === "example" ? "box.example" : "box.practice";
    let ref = base;
    for (let suffix = 2; styles[ref]; suffix++) ref = `${base}.${suffix}`;
    const brackets = candidates.filter(found => keyOf(found.label.name) === key).every(found => found.label.brackets);
    styles[ref] = importPrintedTitleBoxStyle(label.name, entry.numberStyle, brackets);
    refs.set(key, ref);
  }
  const styleRef = (name: string) => refs.get(keyOf(name))!;

  const boxes = new Map<Node, Node>();
  const build = () => {
    for (const { node, label } of candidates) {
      const entry = names.get(label.name)!, ref = styleRef(label.name);
      const title = entry.written ? writtenName(label) : label.name;
      const own = title === styles[ref].frame!.label ? undefined : title;
      const box = boxes.get(node) ?? { type: "box", attrs: { id: `node_${randomUUID()}` }, content: [node] };
      box.attrs = { id: box.attrs!.id, styleRef: ref, ...(own !== undefined ? { label: own } : {}) };
      boxes.set(node, box);
    }
  };
  // Counting as the paper will: a name whose boxes do not come out as printed keeps its numbers, which can change how
  // the boxes after it count (变式1-1 counts after the 例 before it), so this repeats until nothing changes.
  for (let round = 0; round < names.size + 1; round++) {
    build();
    const counter = chalkLeeQuestionCounter({ boxStyles: styles, defaults: appearance.defaults });
    const wrong = new Set<string>();
    for (const block of blocks) {
      const candidate = candidates.find(found => found.node === block);
      const box = candidate ? boxes.get(block)! : block;
      if (box.type !== "box") continue;
      const counted = counter.box(box, box.content);
      if (candidate && counted?.name !== writtenName(candidate.label)) wrong.add(candidate.label.name);
    }
    const settled = [...wrong].filter(name => !names.get(name)!.written);
    if (!settled.length) break;
    for (const name of settled) names.get(name)!.written = true;
  }
  build();

  for (const { node, strip } of candidates) {
    if (strip) {
      dropLeadingText(strip.paragraph, strip.length);
      // A label printed on a line of its own leaves nothing there.
      if (!(strip.paragraph.content ?? []).length && (strip.region.content ?? []).length > 1) strip.region.content!.shift();
    }
    // The box names the question; should its numbering be turned off, the question counts with the paper again.
    node.attrs = { ...node.attrs, number: { mode: "auto" } };
  }
  appearance.boxStyles = styles as typeof appearance.boxStyles;
  document.content.content = blocks.map(block => boxes.get(block) ?? block) as ChalkLeeDocument["content"]["content"];
}

/**
 * Homework a handout numbers by level (A1, A2…; B1, B2…) keeps its numbers as printed: a question in the body that
 * opens with such a label takes it as its number once the letter numbers a run (its 1 and its 2), and its words start
 * after it. A lone "H2 在空气中燃烧" stays words.
 */
export function numberImportLetteredQuestions(document: ChalkLeeDocument) {
  const numbers = new Map<string, Set<number>>();
  const count = (letter: string, number: number) => numbers.set(letter, (numbers.get(letter) ?? new Set()).add(number));
  const found = (document.content.content as Node[]).flatMap(node => {
    if (node.type !== "question" && node.type !== "questionGroup") return [];
    const number = node.attrs?.number;
    if (number?.mode === "fixed") {
      const fixed = String(number.label ?? "").match(/^([A-Z])(\d{1,2})$/);
      if (fixed) count(fixed[1], Number(fixed[2]));
      return [];
    }
    if (number && number.mode !== "none") return [];
    const opening = openingParagraph(node);
    const label = opening && importLetteredLabel(leadingText(opening.paragraph));
    if (!label) return [];
    count(label.letter, label.number);
    return [{ node, paragraph: opening.paragraph, label }];
  });
  for (const { node, paragraph, label } of found) {
    const seen = numbers.get(label.letter)!;
    if (!seen.has(1) || !seen.has(2)) continue;
    dropLeadingText(paragraph, leadingText(paragraph).match(/^[ \t]*[A-Z][0-9０-９]{1,2}[ \t]*[.．、:：]?/)![0].length);
    node.attrs = { ...node.attrs, number: { mode: "fixed", label: label.label } };
  }
}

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

/**
 * A frame round some words in the body, as Word handouts draw a knowledge box with a table of one cell and a reading of
 * a page writes a framed passage, becomes a box: its words go in unchanged, a title printed at its top becomes the
 * box's. A table without lines, of more than one cell, holding no words, or much narrower than the column (a framed
 * word list) stays a table, as do tables in questions, where boxes cannot go, and frames round what a question works
 * on.
 */
export function boxImportFramedTables(document: ChalkLeeDocument) {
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
    const title = framedTitle(content[0], content.length > 1);
    if (title?.whole) content.shift();
    else if (title) dropLeadingText(content[0], title.length);
    return { type: "box", attrs: { id: block.attrs?.id ?? `node_${randomUUID()}`, ...(title ? { label: title.title } : {}) }, content };
  }) as ChalkLeeDocument["content"]["content"];
}
