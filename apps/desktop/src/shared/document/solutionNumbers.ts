import { chalkLeeQuestionLabelValue } from "@chalklee/format";

type TextNode = { type?: string; text?: string; content?: readonly TextNode[] };

/** "（1）和（2）", "（1）（2）都对" names parts, as an answer may, and opens none. */
const NOT_LISTED = "(?!\\s*(?:[和与或、]|,\\s*\\()|\\(\\d)";

const CIRCLED = /[①-⑳㉑-㉟㊱-㊿]/;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Full-width and half-width brackets, ⅰ and i alike; ① is no 1, as the points under "(1)" are numbered with it. */
const plain = (text: string) => text.replace(new RegExp(CIRCLED, "g"), "\uFFFC").normalize("NFKC").toLowerCase();

/**
 * Whether a subquestion's answer or analysis opens with the subquestion's own number, as "（1）15 米" does under (1):
 * it is then not numbered once more. `label` is the subquestion's number as written: "(1)", "①", "33" or "(ⅰ)".
 */
export function chalkLeeSolutionWritesNumber(region: TextNode, label: string): boolean {
  const first = region.content?.[0], own = label.trim();
  if (first?.type !== "paragraph" || !own) return false;
  let text = "";
  for (const node of first.content ?? []) {
    // What is not words, as a formula, still follows the number.
    if (node.type !== "text") { text += "\uFFFC"; break; }
    text += node.text ?? "";
  }
  if (CIRCLED.test(own)) return new RegExp(`^\\s*(?:[（(]\\s*\\d{1,2}\\s*[）)]\\s*)?${escaped(own)}`).test(text);
  const line = plain(text), value = chalkLeeQuestionLabelValue(own);
  if (value === null) {
    const written = plain(own).replace(/\s+/g, "");
    // "（2）（ⅰ）" opens part (ⅰ) of (2).
    return new RegExp(`^(?:\\(\\d{1,2}\\))?${escaped(written)}${/[a-z\d]$/.test(written) ? "(?![a-z\\d])" : NOT_LISTED}`).test(line.replace(/\s+/g, ""));
  }
  // "17.(1)" names the question too.
  if (new RegExp(`^\\s*(?:\\d{1,3}\\s*[.、]?\\s*(?=\\())?\\(?\\s*${value}\\s*\\)${NOT_LISTED}`).test(line)) return true;
  // "33. A" under 33; not "3.5" or "3、4", which are answers.
  return !/^[（(]/.test(own) && new RegExp(`^\\s*${value}\\s*[.、](?=\\D)`).test(line);
}
