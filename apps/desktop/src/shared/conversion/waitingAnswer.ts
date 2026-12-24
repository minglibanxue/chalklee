/**
 * The line a conversion prints over an answer it found no question for, left where the paper has it: "第 3 题答案（待关联）",
 * for a printed label "例3 答案（待关联）", for a part "第 3 题第 2 小题答案（待关联）". Under it stand "答案" and "解析", each on
 * a line of its own, and what they hold.
 */
const TITLE = /^\s*(?:第 (.+?) 题|(\S.*?))(?: ?第 (.+?) 小题)? ?答案（待关联）\s*$/u;
/** As documents converted before have it: "第 例3 题答案（待关联）", "第 3 · 2 题答案（待关联）". */
const EARLIER = /^\s*第 (.+) 题答案（待关联）\s*$/u;

/** 第 3 题答案, 例3 答案, 第 3 题第 2 小题答案: whose answer it is. */
export function waitingAnswerName([question, ...parts]: readonly string[]) {
  const numbered = /^\d/.test(question), space = numbered || /[】\]〕]$/u.test(question) ? "" : " ";
  return `${numbered ? `第 ${question} 题` : question}${space}${parts.length ? `第 ${parts.join(" · ")} 小题` : ""}答案`;
}
export const waitingAnswerTitle = (path: readonly string[]) => `${waitingAnswerName(path)}（待关联）`;

/** The question's number and, under it, the part's that such a line names; null for any other words. */
export function waitingAnswerPath(text: string): string[] | null {
  const earlier = EARLIER.exec(text), found = earlier ? null : TITLE.exec(text);
  const path = (earlier ? earlier[1] : found ? [found[1] ?? found[2], found[3]].filter(Boolean).join(" · ") : "").split(" · ").map(part => part.trim()).filter(Boolean);
  return path.length ? path : null;
}

/** "答案" or "解析" standing alone below that line. */
export const waitingAnswerPart = (text: string): "answer" | "analysis" | null => {
  const words = text.trim();
  return words === "答案" ? "answer" : words === "解析" ? "analysis" : null;
};
