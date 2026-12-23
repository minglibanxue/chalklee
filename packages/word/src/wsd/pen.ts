// The dash lengths and gaps in an EE pen are multiples of its width.
// The low byte selects the pattern. Other bits describe the pen caps.
const dashLengths = [
  [], [1, 2], [1, 4], [4, 3], [8, 3.3], [12, 3.6], [16, 4],
  [10, 3, 2, 3], [20, 3.5, 2.5, 3.5], [40, 4, 3, 4], [80, 4.5, 3.5, 4.5], [160, 5, 4, 5],
  [20, 3, 2, 3, 2, 3], [40, 4, 3, 4, 3, 4], [80, 5, 4, 5, 4, 5]
];
export function pen(style: number, width: number) {
  const weight = Math.max(1, Math.min(10000, width));
  const dash = dashLengths[style & 255];
  return `stroke-width="${weight}"` + (dash?.length ? ` stroke-dasharray="${dash.map(n => n * weight).join(" ")}"` : "");
}
