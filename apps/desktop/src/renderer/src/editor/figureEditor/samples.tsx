import type { TikzDash, TikzFill } from "@chalklee/tikz";
import type { MarkKind } from "./marks";

/** A line that ends in an arrow head, pointing the way it does on the drawing; `turn` in degrees, 0 to the right. */
export const ArrowSample = ({ turn }: { turn: number }) => <svg width={18} height={18} viewBox="0 0 18 18" aria-hidden="true">
  <g transform={`rotate(${Math.round(turn)} 9 9)`}><path d="M2 9H11" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" /><path d="M16.5 9 9.5 5.6 11.2 9 9.5 12.4Z" fill="currentColor" /></g>
</svg>;

/** A line `width` px wide. */
export const WidthSample = ({ width }: { width: number }) => <svg width={18} height={18} viewBox="0 0 18 18" aria-hidden="true"><path d="M2 9H16" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" /></svg>;

const DASHES: Record<Exclude<TikzDash, "solid">, { d: string; dash: string }> = { dashed: { d: "M1 9H17", dash: "4 2" }, dotted: { d: "M2 9H17", dash: "1.6 2.4" }, "dash dot": { d: "M1 9H17", dash: "5 2 1.6 2" } };
/** A line that is broken up in one way or another. */
export const DashSample = ({ dash }: { dash: Exclude<TikzDash, "solid"> }) => <svg width={18} height={18} viewBox="0 0 18 18" aria-hidden="true"><path d={DASHES[dash].d} fill="none" stroke="currentColor" strokeWidth={1.6} strokeDasharray={DASHES[dash].dash} /></svg>;

const SPREAD = [0, 1, 2], RAYS = "M3 15H16M3 15 12 3";
/** A sign on what it is for: an angle or a side, drawn thin. */
const SIGNED: Record<MarkKind, (count: number) => [on: string, sign: string]> = {
  right: () => ["M3 2V15H16", "M3 9.5H8.5V15"],
  angle: count => [RAYS, SPREAD.slice(0, count).map(i => { const r = 5 + 2.6 * i; return `M${3 + r} 15A${r} ${r} 0 0 0 ${3 + 0.6 * r} ${15 - 0.8 * r}`; }).join("")],
  ticks: count => ["M1 9H17", SPREAD.slice(0, count).map(i => `M${9 + 3 * (i - (count - 1) / 2)} 5.2V12.8`).join("")],
  parallel: count => ["M1 9H17", SPREAD.slice(0, count).map(i => `M${7.6 + 3.4 * (i - (count - 1) / 2)} 5.8 ${10.8 + 3.4 * (i - (count - 1) / 2)} 9 ${7.6 + 3.4 * (i - (count - 1) / 2)} 12.2`).join("")],
  brace: () => ["M2 15H16", "M2 12C2 9.6 3.4 9 5 9H6.6C8 9 9 8 9 5.6C9 8 10 9 11.4 9H13C14.6 9 16 9.6 16 12"],
  measure: () => ["M2 4.5V13.5M16 4.5V13.5", "M4 9H14M6.6 6.6 4 9 6.6 11.4M11.4 6.6 14 9 11.4 11.4"]
};
export const SignSample = ({ kind, count }: { kind: MarkKind; count: number }) => { const [on, sign] = SIGNED[kind](count); return <svg width={18} height={18} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={on} strokeWidth={1.1} strokeOpacity={0.5} /><path d={sign} strokeWidth={1.4} /></svg>; };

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
