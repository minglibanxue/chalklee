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
 * Where the number printed on a question's first line is on the screen. It stands in the room the line leaves on its
 * left; a document whose own CSS takes that room away has it left of the question, in the page margin.
 */
function printedNumberBox(question: HTMLElement) {
  const paragraph = numberedParagraph(question);
  if (!paragraph) return null;
  const box = paragraph.getBoundingClientRect();
  const style = getComputedStyle(paragraph), number = getComputedStyle(paragraph, "::before");
  // Computed lengths are the paper's own; the zoomed paper draws them larger or smaller on screen.
  const scale = paragraph.offsetWidth ? box.width / paragraph.offsetWidth : 1;
  const numberWidth = parseFloat(number.width) || 0;
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  const firstLine = Array.from(range.getClientRects()).find(rect => rect.height > 0);
  const start = firstLine ? firstLine.left - scale * (numberWidth + (parseFloat(number.marginRight) || 0)) : box.left;
  const left = Math.min(box.left, start);
  return {
    paragraph, firstLine, scale, start, left,
    right: left + scale * Math.max(parseFloat(style.paddingLeft) || 0, numberWidth),
    top: box.top,
    bottom: Math.max(firstLine?.bottom ?? 0, box.top + scale * (parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5 || 0))
  };
}

/**
 * How far a question's number hangs out of the question on the left, in the paper's own px; 0 for one inside it, as
 * every number is unless the document's CSS moves the words over to the page edge.
 */
export function chalkLeeNumberHang(question: HTMLElement): number {
  const number = printedNumberBox(question), line = number?.firstLine;
  if (!number || !line) return 0;
  // In columns the question is drawn in pieces; the one its first line is in counts.
  const pieces = Array.from(question.getClientRects());
  const piece = pieces.find(rect => rect.top - 1 <= line.top && line.top < rect.bottom && rect.left - 1 <= line.left && line.left < rect.right) ?? pieces[0];
  if (!piece) return 0;
  // From inside the border the frame in columns adds on this side, so what is measured does not depend on it.
  const hang = (piece.left - number.start) / number.scale + question.clientLeft;
  return hang > 1 ? Math.ceil(hang - .25) : 0;
}

/**
 * Whether a press lands on the question's own printed number, as 3. or 例1 or a group's 1., where a click takes the
 * whole question. The number is drawn beside its first line, or in the head when no text line opens the stem.
 */
export function chalkLeePressOnQuestionNumber(question: HTMLElement, target: EventTarget | null, x: number, y: number) {
  if (!(target instanceof Element) || target.closest(".chalklee-question-object") !== question) return false;
  const head = target.closest(".chalklee-question-number");
  if (head) return head.closest(".chalklee-question-object") === question;
  const number = printedNumberBox(question);
  if (!number || target !== number.paragraph) return false;
  return x >= number.left && x <= number.right && y >= number.top && y <= number.bottom;
}

/** The number can be a generated part of the first paragraph or a separate element on a blank stem. */
export function subquestionStyleTarget(target: Element, point?: { clientX: number; clientY: number }) {
  const question = target.closest<HTMLElement>(".chalklee-question-object");
  const list = question?.closest("[data-chalklee-subquestions]");
  const parent = list?.closest(".chalklee-question-object");
  if (!question || !parent || parent.getAttribute("data-question-number-mode") === "continue"
    || parent.getAttribute("data-question-role") === "matching" || question.dataset.sourceBlank === "true") return null;
  if (target === question || target.closest(".chalklee-question-number")) return question;
  return point && target.matches('[data-chalklee-region="stem"] > p:first-child')
    && chalkLeePressOnQuestionNumber(question, target, point.clientX, point.clientY) ? question : null;
}
