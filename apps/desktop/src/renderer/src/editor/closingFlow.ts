/** A short, right-aligned closing belongs together. Page spacers are generated
 * layout, while authored breaks and empty paragraphs remain real boundaries. */
export function chalkLeeClosingParagraphs(content: HTMLElement): HTMLElement[][] {
  const result: HTMLElement[][] = [];
  for (const stem of content.querySelectorAll<HTMLElement>('[data-chalklee-region="stem"]')) {
    const children = Array.from(stem.children).filter(element => !element.matches(".chalklee-page-gap"));
    const closing: HTMLElement[] = [];
    for (const element of children.reverse()) {
      const paragraph = element as HTMLElement;
      const text = paragraph.textContent?.trim() ?? "";
      if (!paragraph.matches("p") || paragraph.style.textAlign !== "right" || !text || text.length > 80) break;
      closing.unshift(paragraph);
    }
    if (closing.length >= 2 && closing.length <= 4) result.push(closing);
  }
  return result;
}

/** Keep a closing with the last writing row as well, so a new page never
 * contains only the signoff and name. Authored empty blocks remain boundaries. */
export function chalkLeeClosingKeepWithNext(content: HTMLElement): HTMLElement[] {
  return chalkLeeClosingParagraphs(content).flatMap(paragraphs => {
    let previous = paragraphs[0].previousElementSibling;
    while (previous?.matches(".chalklee-page-gap")) previous = previous.previousElementSibling;
    const rows = previous?.querySelectorAll<HTMLElement>("[data-chalklee-answer-line]");
    const lastRow = rows?.length ? rows[rows.length - 1] : undefined;
    return [...(lastRow ? [lastRow] : []), ...paragraphs.slice(0, -1)];
  });
}

/** A centered short passage title is often an ordinary paragraph in imported
 * papers. Keep its first content line with it, just like a heading. */
export function chalkLeeMaterialTitles(content: HTMLElement): HTMLElement[] {
  return Array.from(content.querySelectorAll<HTMLElement>('[data-chalklee-region="material"] > p')).filter(paragraph => {
    const text = paragraph.textContent?.trim() ?? "";
    return paragraph.style.textAlign === "center" && text.length > 0 && text.length <= 120
      && !paragraph.querySelector("img,math-field,[data-chalklee-blank]") && paragraph.nextElementSibling != null;
  });
}

/** A short instruction followed by shared choices belongs with their first
 * option. Long reading passages retain normal page breaks. */
export function chalkLeeSharedChoiceLeadIns(content: HTMLElement): HTMLElement[] {
  return Array.from(content.querySelectorAll<HTMLElement>('[data-chalklee-region="material"]')).flatMap(material => {
    const children = Array.from(material.children).filter(element => !element.matches(".chalklee-page-gap"));
    let next = material.nextElementSibling;
    while (next?.matches(".chalklee-page-gap")) next = next.nextElementSibling;
    if (!next || !next.matches("[data-chalklee-options], .node-optionGroup") || children.length < 1 || children.length > 2
      || !children.every(child => child.matches("p") && child.textContent?.trim())
      || (material.textContent?.trim().length ?? 0) > 220) return [];
    return children as HTMLElement[];
  });
}
const QUESTION_BLOCK = ".chalklee-question-object, :has(> .chalklee-question-object)";
const LEAD_IN_PARAGRAPH = "p:not([data-separate-from-question])";

export const LEAD_IN_LINES = 6;
const LEAD_IN_WRITTEN = 3, LEAD_IN_CHARACTERS = 200;
const written = (paragraph: Element) => Boolean(paragraph.textContent?.trim());

/** A short introduction before a question goes with it: the paragraphs from the first written one up to the
 * question, with any empty lines among them. Longer explanations remain free to paginate, and only their last
 * paragraph, when it is written, follows the question. Identical on screen and in the print copy. */
function questionLeadIn(paragraphs: HTMLElement[]): HTMLElement[] {
  const from = paragraphs.findIndex(written);
  if (from < 0) return [];
  const introduction = paragraphs.slice(from);
  const lines = introduction.filter(written);
  if (introduction.length <= LEAD_IN_LINES && lines.length <= LEAD_IN_WRITTEN
    && lines.reduce((count, paragraph) => count + paragraph.textContent!.trim().length, 0) <= LEAD_IN_CHARACTERS) return introduction;
  const last = paragraphs[paragraphs.length - 1];
  return written(last) ? [last] : [];
}

export function chalkLeeQuestionLeadIns(content: HTMLElement): HTMLElement[] {
  const flow = content.matches(".chalklee-editor-content") ? content : content.querySelector<HTMLElement>(".chalklee-editor-content");
  const result: HTMLElement[] = [];
  let paragraphs: HTMLElement[] = [];
  for (const element of Array.from(flow?.children ?? []) as HTMLElement[]) {
    if (element.matches(".chalklee-page-gap")) continue;
    if (element.matches(QUESTION_BLOCK)) result.push(...questionLeadIn(paragraphs));
    paragraphs = element.matches(LEAD_IN_PARAGRAPH) ? [...paragraphs, element] : [];
  }
  return result;
}

/** The paragraphs around a paper paragraph that run up to the next question;
 * nothing when another kind of block comes before that question. */
export function chalkLeeQuestionLeadInRun(paragraph: HTMLElement): { paragraphs: HTMLElement[]; question: HTMLElement } | undefined {
  if (!paragraph.matches(LEAD_IN_PARAGRAPH)) return;
  const paragraphs = [paragraph];
  let next = paragraph.nextElementSibling;
  for (; next; next = next.nextElementSibling) {
    if (next.matches(".chalklee-page-gap")) continue;
    if (!next.matches(LEAD_IN_PARAGRAPH)) break;
    paragraphs.push(next as HTMLElement);
  }
  if (!next?.matches(QUESTION_BLOCK)) return;
  for (let previous = paragraph.previousElementSibling; previous; previous = previous.previousElementSibling) {
    if (previous.matches(".chalklee-page-gap")) continue;
    if (!previous.matches(LEAD_IN_PARAGRAPH)) break;
    paragraphs.unshift(previous as HTMLElement);
  }
  return { paragraphs, question: next as HTMLElement };
}

/** Which typed paragraphs before a question stay with it: from `first` on, or none. */
export type ChalkLeeLeadInHold = { question: HTMLElement; first: HTMLElement | null };

/**
 * Question introductions while a paragraph before the question is being typed in. A paragraph written
 * on the preceding page is independent and ends the run just like any other body block.
 * While the caret stays in these paragraphs, what went with the question stays with it: deleting the last
 * character or starting a new line does not send the text back to the previous page. When the caret leaves
 * them, the usual rule applies again.
 */
export function chalkLeeHeldQuestionLeadIns(content: HTMLElement, typing: HTMLElement | undefined,
  hold: ChalkLeeLeadInHold | undefined, shown: ReadonlySet<HTMLElement> | undefined): { leadIns: HTMLElement[]; hold?: ChalkLeeLeadInHold } {
  const ruled = chalkLeeQuestionLeadIns(content);
  const run = typing ? chalkLeeQuestionLeadInRun(typing) : undefined;
  if (!typing || !run) return { leadIns: ruled };
  const before = shown ?? new Set(ruled);
  let held = hold?.question === run.question ? hold.first : run.paragraphs.find(paragraph => before.has(paragraph)) ?? null;
  // A kept paragraph that was deleted or merged continues in the typed one.
  if (held && !run.paragraphs.includes(held)) held = typing;
  const index = (paragraph: HTMLElement | null | undefined) => paragraph ? run.paragraphs.indexOf(paragraph) : -1;
  const indices = [index(held), index(ruled.find(paragraph => run.paragraphs.includes(paragraph)))].filter(at => at >= 0);
  const first = indices.length ? run.paragraphs[Math.min(...indices)] : null;
  const leadIns = ruled.filter(paragraph => !run.paragraphs.includes(paragraph));
  return {
    leadIns: first ? [...leadIns, ...run.paragraphs.slice(run.paragraphs.indexOf(first))] : leadIns,
    hold: { question: run.question, first }
  };
}
