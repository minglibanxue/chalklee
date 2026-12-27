/** Frame titles that came up together and are not measured yet, with who hears each one's width. */
const waiting = new Map<HTMLElement, (width: number) => void>();

function measure() {
  // All are read before any frame hears of its title: a frame that takes the width lays the paper out again, and a book of
  // fifty frames read and told one by one was laid out fifty times, two seconds each, before it could be seen.
  const widths = [...waiting].map(([label, tell]) => [tell, label.offsetWidth] as const);
  waiting.clear();
  for (const [tell, width] of widths) tell(width);
}

/** Tells how wide a title is once those that come up with it are there too, still before they are painted. Returns how to call it off. */
export function measureFrameLabel(label: HTMLElement, tell: (width: number) => void): () => void {
  if (!waiting.size) queueMicrotask(measure);
  waiting.set(label, tell);
  return () => { waiting.delete(label); };
}
