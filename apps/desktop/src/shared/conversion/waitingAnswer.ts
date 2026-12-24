/**
 * The line a conversion prints over an answer it found no question for, left where the paper has it: "第 3 题答案（待关联）",
 * for a part "第 3 · 2 题答案（待关联）". Under it stand "答案" and "解析", each on a line of its own, and what they hold.
 */
const TITLE = /^\s*第 (.+) 题答案（待关联）\s*$/u;

export const waitingAnswerTitle = (path: readonly string[]) => `第 ${path.join(" · ")} 题答案（待关联）`;

/** The question's number and, under it, the part's that such a line names; null for any other words. */
export function waitingAnswerPath(text: string): string[] | null {
  const found = TITLE.exec(text)?.[1].split(" · ").map(part => part.trim()).filter(Boolean);
  return found?.length ? found : null;
}

/** "答案" or "解析" standing alone below that line. */
export const waitingAnswerPart = (text: string): "answer" | "analysis" | null => {
  const words = text.trim();
  return words === "答案" ? "answer" : words === "解析" ? "analysis" : null;
};
