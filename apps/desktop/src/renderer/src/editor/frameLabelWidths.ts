/** A typeset fraction's glyphs are in layout order. Use the original title when naming the box. */
export function frameLabelText(box: Element): string {
  const label = box.querySelector<HTMLElement>(".chalklee-question-frame-label-text");
  return (label?.dataset.titleSource ?? label?.textContent ?? "").trim();
}

/** Frame titles that came up together and are not measured yet, with who hears each one's width. */
const waiting = new Map<HTMLElement, (width: number) => void>();
const captions = new Map<HTMLElement, { question: HTMLElement; place: (hangs: boolean) => void }>();

function measure() {
  // A badge can move its caption onto a line of its own, changing both
  // the label width and the column breaks. Read all positions first.
  const positions = [...captions].map(([label, { question, place }]) => {
    const first = question.querySelector(":scope > .chalklee-question-object-content [data-chalklee-region='stem'] p");
    return [place, !!first && label.getBoundingClientRect().right <= first.getBoundingClientRect().left + 1] as const;
  });
  captions.clear();
  for (const [place, hangs] of positions) place(hangs);
  // All are read before any frame hears of its title: a frame that takes the width lays the paper out again, and a book of
  // fifty frames read and told one by one was laid out fifty times, two seconds each, before it could be seen.
  const widths = [...waiting].map(([label, tell]) => [tell, label.offsetWidth] as const);
  waiting.clear();
  for (const [tell, width] of widths) tell(width);
}

export function measureFrameCaption(label: HTMLElement, question: HTMLElement, place: (hangs: boolean) => void) {
  if (!waiting.size && !captions.size) queueMicrotask(measure);
  captions.set(label, { question, place });
  return () => { captions.delete(label); };
}

/** Tells how wide a title is once those that come up with it are there too, still before they are painted. Returns how to call it off. */
export function measureFrameLabel(label: HTMLElement, tell: (width: number) => void): () => void {
  if (!waiting.size && !captions.size) queueMicrotask(measure);
  waiting.set(label, tell);
  return () => { waiting.delete(label); };
}
