/**
 * A #rrggbb colour mixed with white, `share` of it left, as the paper's color-mix(in srgb, colour N%, #fff) draws it:
 * a bar's empty cells, a label's ground, a table's header, written the same in Word.
 */
export function chalkLeeTint(color: string, share: number): string {
  const value = Number.parseInt(color.replace("#", ""), 16);
  return "#" + [16, 8, 0].map(shift => Math.round(255 - (255 - (value >> shift & 255)) * share).toString(16).padStart(2, "0")).join("");
}
