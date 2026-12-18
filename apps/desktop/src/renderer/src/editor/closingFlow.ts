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

/** Only the immediate introduction follows a question. Earlier explanations
 * remain free to paginate, identically on screen and in the print copy. */
export function chalkLeeQuestionLeadIns(content: HTMLElement): HTMLElement[] {
  const flow = content.matches(".chalklee-editor-content") ? content : content.querySelector<HTMLElement>(".chalklee-editor-content");
  const result: HTMLElement[] = [];
  let previous: HTMLElement | undefined;
  for (const element of Array.from(flow?.children ?? []) as HTMLElement[]) {
    if (element.matches(".chalklee-page-gap")) continue;
    if (element.matches(QUESTION_BLOCK) && previous?.matches("p") && previous.textContent?.trim()) result.push(previous);
    previous = element;
  }
  return result;
}

/** The paragraphs around a paper paragraph that run up to the next question, and whether
 * a page begins after the block before them; nothing when another kind of block comes first. */
export function chalkLeeQuestionLeadInRun(paragraph: HTMLElement): { paragraphs: HTMLElement[]; question: HTMLElement; newPage: boolean } | undefined {
  if (!paragraph.matches("p")) return;
  const paragraphs = [paragraph];
  let newPage = paragraph.querySelector(".chalklee-page-gap") !== null;
  const add = (element: Element, before: boolean) => {
    if (before) paragraphs.unshift(element as HTMLElement);
    else paragraphs.push(element as HTMLElement);
    newPage ||= element.querySelector(".chalklee-page-gap") !== null;
  };
  let next = paragraph.nextElementSibling;
  for (; next; next = next.nextElementSibling) {
    if (next.matches(".chalklee-page-gap")) newPage = true;
    else if (next.matches("p")) add(next, false);
    else break;
  }
  if (!next?.matches(QUESTION_BLOCK)) return;
  for (let previous = paragraph.previousElementSibling; previous; previous = previous.previousElementSibling) {
    if (previous.matches(".chalklee-page-gap")) newPage = true;
    else if (previous.matches("p")) add(previous, true);
    else break;
  }
  return { paragraphs, question: next as HTMLElement, newPage };
}

/** Which typed paragraphs before a question stay with it: from `first` on, or none. */
export type ChalkLeeLeadInHold = { question: HTMLElement; first: HTMLElement | null };

/**
 * Question introductions while a paragraph just before the question is being typed in.
 * Its first character, deleting its last one and each new line would otherwise move
 * the text to the next page and back. These paragraphs keep the arrangement shown when
 * typing began, `shown`, until the caret leaves them; then the usual rule applies again.
 * The foot of a page that a question left for the next one is no place to write: a line
 * typed right before such a question goes to the question's page from its first character.
 */
export function chalkLeeHeldQuestionLeadIns(content: HTMLElement, typing: HTMLElement | undefined,
  hold: ChalkLeeLeadInHold | undefined, shown: ReadonlySet<HTMLElement> | undefined): { leadIns: HTMLElement[]; hold?: ChalkLeeLeadInHold } {
  const ruled = chalkLeeQuestionLeadIns(content);
  const run = typing ? chalkLeeQuestionLeadInRun(typing) : undefined;
  if (!typing || !run) return { leadIns: ruled };
  const before = shown ?? new Set(ruled);
  const held = hold?.question === run.question ? hold.first
    : run.paragraphs.find(paragraph => before.has(paragraph)) ?? null;
  // A kept paragraph that was deleted or merged continues in the typed one.
  const first = held ? (run.paragraphs.includes(held) ? held : typing)
    : run.newPage && typing === run.paragraphs.at(-1) ? typing : null;
  const leadIns = ruled.filter(paragraph => !run.paragraphs.includes(paragraph));
  return {
    leadIns: first ? [...leadIns, ...run.paragraphs.slice(run.paragraphs.indexOf(first))] : leadIns,
    hold: { question: run.question, first }
  };
}
