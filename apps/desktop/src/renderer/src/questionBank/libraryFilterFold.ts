/** How a filter row sits on its one line: whether it needs 更多, how many values show and whether the chosen one is pinned. */
export interface LibraryFilterFold { folds: boolean; shown: number; pinned: boolean }

/**
 * Fits a filter row on one line. "全部" always shows, then the values in their own order until
 * the 更多 button would no longer fit. A chosen value past the line takes the line's last place,
 * so a pick never hides behind 更多. Widths are in pixels, `chosen` is an index into `widths`.
 */
export function foldLibraryFilterRow(room: number, allWidth: number, widths: readonly number[], gap: number, moreWidth: number, chosen: number): LibraryFilterFold {
  const whole = widths.reduce((sum, width) => sum + gap + width, allWidth);
  if (whole <= room) return { folds: false, shown: widths.length, pinned: false };
  const line = room - gap - moreWidth;
  const fill = (used: number, limit: number) => {
    let shown = 0;
    while (shown < limit && used + gap + widths[shown] <= line) used += gap + widths[shown++];
    return shown;
  };
  const shown = fill(allWidth, widths.length);
  if (chosen < shown || chosen >= widths.length) return { folds: true, shown, pinned: false };
  return { folds: true, shown: fill(allWidth + gap + widths[chosen], chosen), pinned: true };
}
