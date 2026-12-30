import { chalkLeeCategoryEnsured, chalkLeeCategoryName, chalkLeeCategoryNumberText, chalkLeeCategoryNumbering, chalkLeeCategoryNumberingWith, type ChalkLeeDocument } from "@chalklee/format";
import { importLetteredLabel, importPrintedCategory, importPrintedExampleLabel, importQuestionLabel, importWrittenExampleLabel, type ImportPrintedLabel } from "../../shared/conversion/questionAnchors";
import { chalkLeeQuestionNumbers } from "../../shared/document/numbering";

type Node = { type: string; attrs?: Record<string, any>; content?: Node[]; text?: string; marks?: { type: string }[] };

/** Line breaks a paragraph begins with, as a Word paragraph can: they come before its words, not among them. */
const leadingBreaks = (paragraph: Node) => {
  let count = 0;
  while (paragraph.content?.[count]?.type === "hardBreak") count++;
  return count;
};

/** Leading text nodes of a paragraph, up to the first formula, picture or other inline node. */
export const leadingText = (paragraph: Node) => {
  let text = "";
  for (const node of (paragraph.content ?? []).slice(leadingBreaks(paragraph))) {
    if (node.type !== "text") break;
    text += node.text ?? "";
  }
  return text;
};

/** Takes the first `length` characters, all in leading text nodes, off a paragraph, and the space after them. */
export function dropLeadingText(paragraph: Node, length: number) {
  let left = length;
  const content = [...paragraph.content ?? []].slice(leadingBreaks(paragraph));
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

/** "A1 ", "B2．": a lettered label at the start of the words, as printed, with the stop and space after it. */
const LETTERED_PRINTED = /^[ \t]*[A-Z][0-9０-９]{1,2}[ \t]*[.．、:：]?/;
const LETTERED_NUMBER = /^([A-Z])(\d{1,2})$/;

/** The same label however it is spaced or stopped: "例 1．" and "例1", "【例1】" and "[例1]". */
const sameLabel = (left: string, right: string) => {
  const plain = (text: string) => text.normalize("NFKC").replace(/\s+/g, "").replace(/[.．、:：]+$/, "").replace(/^\[(.*)\]$/, "【$1】");
  return plain(left) === plain(right);
};

/** A PDF can print a bold number without a stop. Require consecutive matching labels and a question opening:
 * a bold quantity ("3 千米", "4 个点") or a coefficient in the words must stay, even in a numbered exercise. */
function removeRepeatedPdfNumbers(document: ChalkLeeDocument) {
  const sources = document.provenance?.sources;
  if (sources?.length !== 1 || sources[0].type !== "pdf") return;
  const entries = (document.content.content as Node[]).map(node => {
    if (node.type !== "question" && node.type !== "questionGroup") return;
    const number = node.attrs?.number;
    if (number?.mode !== "fixed" || !/^[1-9]\d{0,2}$/.test(number.label)) return;
    const paragraph = openingParagraph(node)?.paragraph;
    if (!paragraph) return;
    const [first, next] = paragraph.content ?? [];
    if (first?.type !== "text" || first.text !== number.label || first.marks?.length !== 1 || first.marks[0].type !== "bold") return;
    if (next?.type !== "text" || next.marks?.length || !/^\s+(?:已知|若|设|如图|下列|函数|方程|定义|对于|由命题|化简|将函数|[（(](?:多选|单选|(?:19|20)\d{2}[年·]))/.test(next.text ?? "")) return;
    return { paragraph, value: Number(number.label), length: number.label.length };
  });
  entries.forEach((entry, i) => {
    if (entry && (entries[i - 1]?.value === entry.value - 1 || entries[i + 1]?.value === entry.value + 1))
      dropLeadingText(entry.paragraph, entry.length);
  });
}

/**
 * Questions numbered with a label the original prints take it out of their words. A worked example or the practice
 * after it (例1, 【变式1-1】, 跟踪训练2, 练1, a handout's 辨1 and 拓2) is a question of that 题类, numbered by it apart
 * from the paper: the document's 题类 are written with the prefix, brackets and 1-1 counting they are printed with, so
 * the paper prints 例1 again, and a question its 题类 would number otherwise than printed keeps the printed label as its
 * own number. Homework numbered by level (A1, A2…) takes the label as its own number; a letter numbers questions once
 * it numbers a run (its 1 and its 2), so a lone "H2 在空气中燃烧" stays words. A label given as the number and printed
 * again at the start of the words is taken off them. Plain exercise numbers (练习4, 第6题) stay in the words, as the
 * paper's own numbering, and keep the numbers they printed with.
 */
export function numberImportPrintedLabels(document: ChalkLeeDocument) {
  removeRepeatedPdfNumbers(document);
  type Found = { node: Node; region: Node; paragraph: Node; length: number; label: string; letter?: { letter: string; number: number }; example?: ImportPrintedLabel };
  const found: Found[] = [];
  const runs = new Map<string, Set<number>>();
  const count = (letter: string, number: number) => runs.set(letter, (runs.get(letter) ?? new Set()).add(number));
  for (const node of document.content.content as Node[]) {
    if (node.type !== "question" && node.type !== "questionGroup") continue;
    const number = node.attrs?.number, opening = openingParagraph(node);
    const text = opening ? leadingText(opening.paragraph) : "";
    if (number?.mode === "fixed") {
      const fixed = String(number.label ?? "").trim(), lettered = fixed.match(LETTERED_NUMBER);
      if (lettered) count(lettered[1], Number(lettered[2]));
      // A number given to a question whose words begin with the label the original prints was counted out, not printed:
      // a plain one (3 for 【典例1】……), or the label's own numbers (1-1 for 【变式1-1】……). The printed label is its number.
      const printed = opening ? importQuestionLabel(text) : undefined, example = printed && importPrintedExampleLabel(printed.label);
      if (opening && (/^\d+$/.test(fixed) || example && example.sub !== undefined && fixed === `${example.number}-${example.sub}`)) {
        if (example) found.push({ node, ...opening, length: text.indexOf(printed!.label) + printed!.label.length, label: importWrittenExampleLabel(example), example });
        continue;
      }
      if (!opening || !fixed) continue;
      const shown = printed?.label ?? text.match(LETTERED_PRINTED)?.[0], given = importPrintedExampleLabel(fixed);
      if (shown && sameLabel(shown, fixed)) found.push({ node, ...opening, length: text.indexOf(shown.trim()) + shown.trim().length, label: fixed, ...(given ? { example: given } : {}) });
      // A label already given as the number, its words already without it: the question is still of its 题类.
      else if (given) found.push({ node, ...opening, length: 0, label: fixed, example: given });
      continue;
    }
    if ((number && number.mode !== "none") || !opening) continue;
    const printed = importQuestionLabel(text), example = printed && importPrintedExampleLabel(printed.label);
    if (example) {
      found.push({ node, ...opening, length: text.indexOf(printed!.label) + printed!.label.length, label: importWrittenExampleLabel(example), example });
      continue;
    }
    const lettered = importLetteredLabel(text);
    if (!lettered) continue;
    count(lettered.letter, lettered.number);
    found.push({ node, ...opening, length: text.match(LETTERED_PRINTED)![0].length, label: lettered.label, letter: lettered });
  }
  // The paper's own numbers as they stand, before any question leaves them for a 题类.
  const before = chalkLeeQuestionNumbers(document.content.content, document.appearance).places;
  const printedAs = new Map<number, Map<string, { count: number; brackets: number; sub: boolean }>>();
  const categorized: Array<{ node: Node; label: string }> = [];
  // The kinds printed names take, and what each is called.
  let styles = document.appearance.styles;
  const kinds = new Map<string, number>(), named = new Map<number, string>();
  for (const { node, region, paragraph, length, label, letter, example } of found) {
    if (letter && !(runs.get(letter.letter)?.has(1) && runs.get(letter.letter)?.has(2))) continue;
    if (length) dropLeadingText(paragraph, length);
    // A label printed on a line of its own leaves nothing there.
    if (!(paragraph.content ?? []).length && (region.content ?? []).length > 1) region.content!.shift();
    node.attrs = { ...node.attrs, number: { mode: "fixed", label } };
    if (!example) continue;
    const { category: name, label: prefix } = importPrintedCategory(example);
    // The printed name is the document's kind of that name, or takes one of its own (变式 the fourth).
    const category = kinds.get(name) ?? (() => {
      const ensured = chalkLeeCategoryEnsured(styles, name, kinds.values());
      if (!ensured) return null;
      styles = ensured.table;
      kinds.set(name, ensured.category);
      return ensured.category;
    })();
    if (category === null) continue;
    const ways = printedAs.get(category) ?? new Map();
    const way = ways.get(prefix) ?? { count: 0, brackets: 0, sub: false };
    ways.set(prefix, { count: way.count + 1, brackets: way.brackets + (example.brackets ? 1 : 0), sub: way.sub || example.sub !== undefined });
    printedAs.set(category, ways);
    named.set(category, name);
    node.attrs = { ...node.attrs, category };
    categorized.push({ node, label });
  }
  if (!categorized.length) return;
  // Each 题类 is written as most of its questions print it: 例 or 例题, in 【】 or not, counted 1-1 when any is.
  for (const [category, ways] of printedAs) {
    const [prefix, way] = [...ways].sort((left, right) => right[1].count - left[1].count)[0];
    styles = chalkLeeCategoryNumberingWith(styles, category, {
      // What the class would print anyway is not written: 例 stays 二类's own.
      label: prefix,
      ...(way.brackets * 2 > way.count ? { brackets: true } : {}),
      ...([...ways.values()].some(item => item.sub) ? { numberStyle: "sub" as const } : {})
    });
    // 练1 is of 练习 and 典例1 of 例题, whatever they print.
    const name = named.get(category);
    if (name && name !== chalkLeeCategoryName(styles, category)) styles = chalkLeeCategoryNumberingWith(styles, category, { kind: name });
  }
  document.appearance = { ...document.appearance, ...(styles ? { styles } : {}) };
  // A question its 题类 numbers as printed leaves the number to it; the others keep the label they print.
  const counts = chalkLeeQuestionNumbers(document.content.content, document.appearance).categories;
  for (const { node, label } of categorized) {
    const count = counts.get(String(node.attrs?.id ?? "")), look = chalkLeeCategoryNumbering(styles, node.attrs?.category);
    if (count && look && chalkLeeCategoryNumberText(look, count.count, count.lead) === label) node.attrs = { ...node.attrs, number: { mode: "auto" } };
  }
  // The questions now of a 题类 no longer take the paper's numbers; a plain question keeps the number it printed with.
  const after = chalkLeeQuestionNumbers(document.content.content, document.appearance).places;
  const keep = (nodes: readonly Node[]) => {
    for (const node of nodes) {
      const id = String(node.attrs?.id ?? ""), was = before.get(id);
      if ((node.type === "question" || node.type === "questionGroup") && node.attrs?.number?.mode === "auto" && !node.attrs.category
        && was !== undefined && after.get(id) !== was) node.attrs = { ...node.attrs, number: { mode: "fixed", label: String(was) } };
      if (node.type === "box") keep(node.content ?? []);
    }
  };
  keep(document.content.content as Node[]);
}
