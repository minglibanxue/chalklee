/** A question's part, "(1)", and what is within one, "①" or "(i)". */
const PART = /^\s*[（(]\s*\d{1,2}\s*[）)]\s*$/, IN_PART = /^\s*(?:[①-⑳]|[（(]\s*(?:[ivx]{1,4}|[ⅰ-ⅻ]|[a-h])\s*[）)])\s*$/;

/** What was written with the parts of every question group in it set by `change`. */
function withParts(value: any, change: (parts: any[]) => any[]): any {
  if (Array.isArray(value)) return value.map(item => withParts(item, change));
  if (!value || typeof value !== "object") return value;
  const changed = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withParts(item, change)]));
  return ["question", "questionGroup"].includes(changed.type) && Array.isArray(changed.questions) ? { ...changed, questions: change(changed.questions) } : changed;
}

const nothingIn = (part: any) => part?.type === "question" && !["stem", "options", "answer", "analysis", "questions"].some(key => part[key]?.length);
/**
 * What was written without the parts that name no line: "(1)" printed at the end of the question's own line stays there,
 * and the part written for it has nothing. Left in, the whole question was refused. The blank a part answers has a plain
 * number, and is kept.
 */
export const withoutEmptyParts = (value: any) => withParts(value, parts => parts.some(part => !nothingIn(part)) ? parts.filter(part => !nothingIn(part) || !PART.test(String(part.number ?? ""))) : parts);

/**
 * What was written with a part whose own parts have choices as those parts side by side: "(1)" with "②" of three choices
 * is "(1)①" and "(1)②", the first with the words before them. A part cannot hold parts, and choices cannot be set as its
 * words.
 */
export const withPartsBeside = (value: any) => withParts(value, parts => parts.flatMap((part: any) => {
  const children = part?.questions, number = String(part?.number ?? "").trim();
  if (!["question", "questionGroup"].includes(part?.type) || !Array.isArray(children) || !children.length || !PART.test(number) || part.options?.length || part.answer?.length || part.analysis?.length
    || children.some((child: any) => child?.type !== "question" || child.questions?.length || !IN_PART.test(String(child.number ?? "")))) return [part];
  const before = [...part.material ?? [], ...part.stem ?? []];
  return children.map((child: any, index: number) => ({ ...child, number: `${number}${String(child.number).trim()}`, stem: index ? child.stem : [...before, ...child.stem ?? []] }));
}));

/** Whether a line, however short, is a question's: an option, a printed part, or one with a formula, which no page furniture has. */
export const isQuestionLine = (text: string) => /^\s*(?:[A-H]\s*[.．、]|[（(]\s*\d{1,2}\s*[)）]|[①-⑳])|\$[^$]*\\[A-Za-z][^$]*\$|____/.test(text);
