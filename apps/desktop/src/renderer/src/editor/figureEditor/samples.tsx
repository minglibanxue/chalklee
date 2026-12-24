import type { TikzDash, TikzFill } from "@chalklee/tikz";

/** A line that ends in an arrow head, pointing the way it does on the drawing; `turn` in degrees, 0 to the right. */
export const ArrowSample = ({ turn }: { turn: number }) => <svg width={18} height={18} viewBox="0 0 18 18" aria-hidden="true">
  <g transform={`rotate(${Math.round(turn)} 9 9)`}><path d="M2 9H11" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" /><path d="M16.5 9 9.5 5.6 11.2 9 9.5 12.4Z" fill="currentColor" /></g>
</svg>;

/** A line `width` px wide. */
export const WidthSample = ({ width }: { width: number }) => <svg width={18} height={18} viewBox="0 0 18 18" aria-hidden="true"><path d="M2 9H16" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" /></svg>;

const DASHES: Record<Exclude<TikzDash, "solid">, { d: string; dash: string }> = { dashed: { d: "M1 9H17", dash: "4 2" }, dotted: { d: "M2 9H17", dash: "1.6 2.4" }, "dash dot": { d: "M1 9H17", dash: "5 2 1.6 2" } };
/** A line that is broken up in one way or another. */
export const DashSample = ({ dash }: { dash: Exclude<TikzDash, "solid"> }) => <svg width={18} height={18} viewBox="0 0 18 18" aria-hidden="true"><path d={DASHES[dash].d} fill="none" stroke="currentColor" strokeWidth={1.6} strokeDasharray={DASHES[dash].dash} /></svg>;

const HATCHES: Partial<Record<TikzFill, string>> = {
  "north east lines": "M-2 6 6 -2M-2 11 11 -2M-2 16 16 -2M3 16 16 3M8 16 16 8", "north west lines": "M16 6 8 -2M16 11 3 -2M16 16 -2 -2M11 16 -2 3M6 16 -2 8",
  "horizontal lines": "M0 3H14M0 7H14M0 11H14", "vertical lines": "M3 0V14M7 0V14M11 0V14", crosshatch: "M-2 6 6 -2M-2 11 11 -2M-2 16 16 -2M3 16 16 3M8 16 16 8M16 6 8 -2M16 11 3 -2M16 16 -2 -2M11 16 -2 3M6 16 -2 8"
};
const DOTS = [3, 7, 11];

/** What an area is filled with, as on paper, in the dark as well. */
export const FillSample = ({ fill, color }: { fill: TikzFill | "other"; color: string }) => <svg className="figure-editor-fill" width={14} height={14} viewBox="0 0 14 14" aria-hidden="true">
  <rect width={14} height={14} fill={fill === "solid" ? color : "#ffffff"} />
  {HATCHES[fill as TikzFill] ? <path d={HATCHES[fill as TikzFill]} fill="none" stroke={color} strokeWidth={0.8} /> : null}
  {fill === "dots" ? DOTS.flatMap(y => DOTS.map(x => <circle key={`${x},${y}`} cx={x} cy={y} r={0.9} fill={color} />)) : null}
  {fill === "none" ? <path d="M0 14 14 0" stroke="#e5484d" strokeWidth={1.2} /> : null}
  {fill === "other" ? <path d="M0 14 14 0V14Z" fill="#bbbbbb" /> : null}
</svg>;
