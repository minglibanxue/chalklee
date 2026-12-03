/**
 * After a row opens its choices in place, scrolls the pane just enough to show them, never so far that the row itself
 * goes out of sight above. Nothing moves when they already show.
 */
export function revealOpenedChoices(row: HTMLElement | null) {
  const choices = row?.nextElementSibling;
  if (!row || !(choices instanceof HTMLElement)) return;
  let scroller = row.parentElement;
  while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
  if (!scroller) return;
  const view = scroller.getBoundingClientRect();
  const below = choices.getBoundingClientRect().bottom - view.bottom;
  const room = row.getBoundingClientRect().top - view.top - 8;
  const shift = Math.min(below + 8, room);
  if (below > 0 && shift > 0) scroller.scrollTop += shift;
}
