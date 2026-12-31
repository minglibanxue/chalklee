import { CHALKLEE_CITATION_MAX_LENGTH, type ChalkLeeCitationStyle, type ChalkLeeDocument } from "@chalklee/format";

/**
 * A citation as it is kept, as 2018 蛟川二模: blank space run together, the brackets it is printed in left out (they
 * are drawn), cut to the format's length, and null when there is none.
 */
export function questionCitation(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let text = value.replace(/\s+/g, " ").trim();
  const wrapped = /^[（(【[]\s*([^（()）【】[\]]*?)\s*[）)】\]]$/.exec(text);
  if (wrapped) text = wrapped[1];
  return text.slice(0, CHALKLEE_CITATION_MAX_LENGTH).trim() || null;
}

/** Preserve an explicit blank when resolving defaults. Only the printed text treats it as absent. */
export const storedCitation = (value: unknown) => value === "" ? "" : questionCitation(value);

export type ChalkLeeCitationLook = NonNullable<ChalkLeeCitationStyle["look"]>;

/** The ways a paper prints citations, the standard first: in brackets, smaller, or on a label of their own. */
export const CHALKLEE_CITATION_LOOKS: ReadonlyArray<{ id: ChalkLeeCitationLook; name: string }> = [
  { id: "paren", name: "括号" }, { id: "bracket", name: "方括号" }, { id: "small", name: "小字" }, { id: "tag", name: "标签" }, { id: "outline", name: "描边" }
];

/** A citation style kept to what can be printed; nothing for the standard （…） in the words' colour. */
export function chalkLeeCitationStyleSettled(style: ChalkLeeCitationStyle | null | undefined): ChalkLeeCitationStyle | undefined {
  const look = CHALKLEE_CITATION_LOOKS.some(item => item.id === style?.look) && style?.look !== "paren" ? style!.look : undefined;
  const color = style?.color && /^#[0-9a-f]{6}$/i.test(style.color) ? style.color.toLowerCase() : undefined;
  return look || color ? { ...look ? { look } : {}, ...color ? { color } : {} } : undefined;
}

/** The brackets a citation is printed in, in each look; a label or outline is its frame instead. */
export function chalkLeeCitationBrackets(look: ChalkLeeCitationLook | undefined): [string, string] {
  return look === "bracket" ? ["【", "】"] : look === "tag" || look === "outline" ? ["", ""] : ["（", "）"];
}

/** How a citation is printed after the question number, in its look. */
export const printedCitation = (citation: string, look?: ChalkLeeCitationLook) => {
  const [open, close] = chalkLeeCitationBrackets(look);
  return `${open}${citation}${close}`;
};

const OPENING = /^[\s\u3000]*([（(【[])\s*((?:19|20)\d{2}|\d{2})(?!\d)([^（()）【】[\]]{0,36}?)\s*([）)】\]])[\s\u3000]*/;
const CLOSING: Record<string, string> = { "（": "）", "(": ")", "【": "】", "[": "]" };
// After a two-digit year, a counting word says it is not a year: （10分）, （12题）.
const NOT_A_YEAR = /^\s*[分题个道小人元米天岁度秒克年月日届次条页张]/;
const WORDING = /^[\u4e00-\u9fffA-Za-z0-9\s\u3000·・•．.、,，\-—–~～/]*$/;

/**
 * The source a collection prints at the start of a question, as “（2018 蛟川二模）若 a, b 满足……”: a year, then
 * where and which exam, in brackets. Gives the citation and how many characters it takes, with the space after it;
 * null when the text does not start with one. Only a year followed by words counts, so （10分）, （2） and （多选） stay.
 */
export function leadingCitation(text: string, latestYear = new Date().getFullYear() + 1): { citation: string; length: number } | null {
  const match = OPENING.exec(text);
  if (!match) return null;
  const [whole, open, year, rest, close] = match;
  if (CLOSING[open] !== close) return null;
  if (year.length === 4 ? Number(year) < 1990 || Number(year) > latestYear : NOT_A_YEAR.test(rest)) return null;
  if (!WORDING.test(rest) || (rest.match(/[\u4e00-\u9fff]/g)?.length ?? 0) < 2) return null;
  const citation = questionCitation(`${year}${rest}`);
  return citation ? { citation, length: whole.length } : null;
}

type JsonNode = { type?: string; text?: string; attrs?: Record<string, any>; content?: JsonNode[] };

/** The questions of the paper itself, as opposed to subquestions: at the top, or in a box. */
export function eachPaperQuestionNode(nodes: readonly JsonNode[] | undefined, visit: (node: JsonNode) => void) {
  for (const node of nodes ?? []) {
    if (node.type === "question" || node.type === "questionGroup") visit(node);
    else if (node.type === "box") eachPaperQuestionNode(node.content, visit);
  }
}

/**
 * Converted questions that open with their printed source keep it as their citation instead: the stem then reads as
 * the same question in the paper it came from, and the source is still printed after the number. A question that has
 * a citation already is left as it is.
 */
export function liftLeadingCitations(document: Pick<ChalkLeeDocument, "content">): number {
  let lifted = 0;
  eachPaperQuestionNode(document.content.content as JsonNode[], node => {
    if (storedCitation(node.attrs?.citation) !== null) return;
    const opening = node.content?.find(part => part.type === (node.type === "questionGroup" ? "questionMaterial" : "questionStem"));
    const paragraph = opening?.content?.[0];
    const first = paragraph?.type === "paragraph" ? paragraph.content?.[0] : undefined;
    if (first?.type !== "text" || typeof first.text !== "string") return;
    const found = leadingCitation(first.text);
    if (!found) return;
    const remaining = first.text.slice(found.length);
    if (remaining) first.text = remaining;
    else paragraph!.content!.shift();
    node.attrs = { ...node.attrs, citation: found.citation };
    lifted++;
  });
  return lifted;
}
