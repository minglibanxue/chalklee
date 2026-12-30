const labels = [
  '[data-chalklee-region="answer"]:not(.chalklee-group-solution *)',
  '[data-chalklee-region="analysis"]:not(.chalklee-group-solution *)',
  '.chalklee-group-solution:not([data-heading=""])'
].join(",");

/** An absolutely positioned label takes no space in the text flow. Measure
 * its border box in paper units, including any overhang to the left. */
export function fitChalkLeeSolutionLabels(content: HTMLElement) {
  const regions = content.querySelectorAll<HTMLElement>(labels);
  const rooms = new Map<HTMLElement, number>();
  for (const owner of content.querySelectorAll<HTMLElement>("[data-solution-room]")) rooms.set(owner, 0);
  if (!regions.length && !rooms.size) return false;
  const paper = content.closest<HTMLElement>(".chalklee-paper");
  const close = paper?.dataset.solutionLabels === "close";
  // Stock two-character labels already fit their slots. Avoid forcing a
  // second layout on every page of an unstyled paper.
  const styled = close || paper?.dataset.solutionLabelWords || paper?.style.getPropertyValue("--chalklee-solution-label-least")
    || paper?.querySelector("style[data-chalklee-design-sheet], style[data-chalklee-box-styles], style[data-chalklee-design-layout]");
  for (const region of regions) {
    const text = region.dataset.heading ?? region.dataset.label;
    if (!text) continue;
    if (!styled && (text === "答案" || text === "解析") && !region.matches('[data-origin="ai"], [data-heading-ai]')) continue;
    const label = getComputedStyle(region, "::before");
    if (label.position !== "absolute" || label.display === "none") continue;
    const width = parseFloat(label.width);
    if (!(width > 0)) continue;
    const owner = region.closest<HTMLElement>(".chalklee-question-object, .chalklee-print-solution-entry");
    if (!owner) continue;
    const room = width + parseFloat(label.marginLeft) + parseFloat(label.fontSize) * (close ? .2 : .5);
    rooms.set(owner, Math.max(rooms.get(owner) ?? 0, room));
  }
  // Share the longest label with every row of the question, including
  // continuation rows of a group. Finish all reads before moving any text.
  let changed = false;
  for (const [owner, room] of rooms) {
    const value = room > 0 ? room.toFixed(2) : undefined;
    if (owner.dataset.solutionRoom === value) continue;
    if (value) owner.dataset.solutionRoom = value;
    else delete owner.dataset.solutionRoom;
    changed = true;
  }
  return changed;
}
