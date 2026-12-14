type QuestionDragRect = { left: number; right: number; top: number; bottom: number };

/** Distance to a real insertion edge, including the first/last fragment of a
 * long question. A union bounding box covers unrelated columns and pages. */
export function chalkLeeQuestionDropTarget<T>(items: { value: T; rects: QuestionDragRect[] }[], x: number, y: number) {
  let target: { value: T; after: boolean } | null = null;
  let bestDistance = Infinity;
  for (const item of items) {
    for (const after of [false, true]) {
      const rect = after ? item.rects.at(-1) : item.rects[0];
      if (!rect) continue;
      const dx = Math.max(rect.left - x, 0, x - rect.right);
      const distance = Math.hypot(dx, y - (after ? rect.bottom : rect.top));
      if (distance >= bestDistance) continue;
      bestDistance = distance;
      target = { value: item.value, after };
    }
  }
  return target;
}

/** The first line of a question's stem, or of a group's material, which carries its printed number in its left room. */
function numberedParagraph(question: HTMLElement): HTMLElement | null {
  if (question.dataset.stemEmpty === "true" && !question.classList.contains("group")) return null;
  const opening = question.classList.contains("group") ? '[data-chalklee-region="material"] > p:first-of-type' : '[data-chalklee-region="stem"] > p:first-child';
  const first = question.querySelector<HTMLElement>(`:scope > .chalklee-question-object-content > [data-node-view-content-react] > ${opening}`);
  if (!first) return null;
  const content = getComputedStyle(first, "::before").content;
  return content && content !== "none" && content !== "normal" ? first : null;
}

/**
 * Whether a press lands on the question's own printed number, as 3. or 例1 or a group's 1., where a click takes the
 * whole question. The number is drawn in the room its first line leaves on the left, or in the head when no text
 * line opens the stem.
 */
export function chalkLeePressOnQuestionNumber(question: HTMLElement, target: EventTarget | null, x: number, y: number) {
  if (!(target instanceof Element) || target.closest(".chalklee-question-object") !== question) return false;
  const head = target.closest(".chalklee-question-number");
  if (head) return head.closest(".chalklee-question-object") === question;
  const paragraph = numberedParagraph(question);
  if (!paragraph || target !== paragraph) return false;
  const box = paragraph.getBoundingClientRect();
  const style = getComputedStyle(paragraph);
  // Computed lengths are the paper's own; the zoomed paper draws them larger or smaller on screen.
  const scale = paragraph.offsetWidth ? box.width / paragraph.offsetWidth : 1;
  const width = scale * Math.max(parseFloat(style.paddingLeft) || 0, parseFloat(getComputedStyle(paragraph, "::before").width) || 0);
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  const firstLine = Array.from(range.getClientRects()).find(rect => rect.height > 0);
  const lineBottom = Math.max(firstLine?.bottom ?? 0, box.top + scale * (parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5 || 0));
  return x >= box.left && x <= box.left + width && y >= box.top && y <= lineBottom;
}
