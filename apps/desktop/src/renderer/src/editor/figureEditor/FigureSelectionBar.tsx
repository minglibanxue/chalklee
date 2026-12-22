import { ArrowLeft, ArrowLeftRight, ArrowRight, ChevronDown, Copy, Minus, Trash2 } from "lucide-react";
import type { TikzArrows, TikzChange, TikzFill, TikzPart } from "@chalklee/tikz";
import type { FigureLine } from "../../../../shared/redraw/figureFindings";
import { AppSelect } from "../../ui/AppSelect";
import { away, ends, isClosed, roundOf, type Box, type Place } from "./geometry";
import { mended } from "./gestures";
import { endMoved, joined, looseEnds } from "./reshaping";
import { sizeOf, type Sheet } from "./sheet";
import { DOT } from "./snapping";
import { FILLS } from "./tools";
import { besides } from "./tracing";

const ARROWS: readonly { value: string; label: string; arrows: TikzArrows }[] = [
  { value: "none", label: "没有箭头", arrows: { start: false, end: false } }, { value: "end", label: "指向终点", arrows: { start: false, end: true } },
  { value: "start", label: "指向起点", arrows: { start: true, end: false } }, { value: "both", label: "两端都有", arrows: { start: true, end: true } }
];
/** How wide a line is beside most others. */
const WIDTHS = [{ value: "thin", label: "细", share: 0.5 }, { value: "normal", label: "普通", share: 1 }, { value: "thick", label: "粗", share: 1.8 }] as const;
/** An end this near to another line, in letter heights, was probably meant to be on it. */
export const LOOSE = 1.3;

interface Action { name: string; title: string; run: () => void }

/** What can be done with what is selected, beside it. */
export function FigureSelectionBar({ sheet, parts, originals, width, style, onChange, onCopy, onReword, onSelect }: {
  sheet: Sheet; parts: readonly TikzPart[]; /** Lines of the original that no line lies on. */ originals: readonly FigureLine[]; /** How wide most lines were to begin with. */ width: number; style: React.CSSProperties;
  onChange: (changes: TikzChange[], said: string) => void; onCopy: () => void; onReword: (part: TikzPart) => void; onSelect: (keys: string[]) => void;
}) {
  const paths = parts.filter(({ kind }) => kind === "path"), lines = paths.filter(part => part.width > 0 && (roundOf(part.path)?.r ?? DOT) >= DOT), areas = paths.filter(({ fill }) => fill !== "none" && fill !== "other"), one = parts.length === 1 ? parts[0] : null;
  const headed = lines.filter(({ arrows }) => arrows !== null), arrow = headed[0]?.arrows, dashed = lines.length > 0 && lines.every(part => part.dashed);
  const wide = lines[0] && width ? lines[0].width / width : 1, size = sizeOf(sheet.frame);
  const each = (some: readonly TikzPart[], make: (part: TikzPart) => TikzChange) => some.map(make);
  const straight = parts.length === 2 && lines.length === 2 ? joined(lines[0].path, lines[1].path) : null;
  const actions: Action[] = [];
  if (one?.kind === "label" && one.words !== null) actions.push({ name: "改字", title: "改文字（双击也可以）", run: () => onReword(one) });
  if (straight && straight.paths.some((path, i) => ends(path).some((spot, k) => away(spot, ends(lines[i].path)[k]) > 0.3))) actions.push({
    name: "接成角", title: "两条线延长或缩短到相交的地方", run: () => onChange(straight.paths.map((path, i) => ({ kind: "path", key: lines[i].key, path })), "把两条线接成角")
  });
  if (one && lines.length === 1 && !isClosed(one.path)) {
    const loose = looseEnds(sheet.parts, one.key, LOOSE * sheet.text);
    if (loose.length) actions.push({ name: loose[0].kind === "gap" ? "接好" : "剪齐", title: "让这条线正好到旁边的线上", run: () => onChange([{ kind: "path", key: one.key, path: loose.reduce((path, { end, to }) => endMoved(path, end, to), one.path) }], "接好一条线") });
    const near = besides(one.path, originals, 0.08 * size);
    if (near) actions.push({ name: "贴合原图", title: "移到原图里这条线的位置", run: () => onChange(mended(sheet, one, near), "移到原图的位置") });
  }
  const siblings = one?.kind === "path" ? sheet.parts.filter(({ shape }) => shape === one.shape) : [];
  if (siblings.length > 1) actions.push({ name: "选整个图形", title: "选中一起画的几条边（双击也可以）", run: () => onSelect(siblings.map(({ key }) => key)) });

  return <div className="figure-editor-bar" role="toolbar" aria-label="选中的内容" style={style} onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
    {actions.map(({ name, title, run }) => <button key={name} type="button" title={title} onClick={run}>{name}</button>)}
    {lines.length ? <button type="button" aria-pressed={dashed} title={dashed ? "改成实线" : "改成虚线"} onClick={() => onChange(each(lines, ({ key }) => ({ kind: "look", key, look: { dashed: !dashed } })), dashed ? "改成实线" : "改成虚线")}>虚线</button> : null}
    {headed.length ? <AppSelect className="figure-editor-choice" label="箭头" title="箭头" menuWidth={120} triggerIcon={<><span>箭头</span><ChevronDown size={12} aria-hidden="true" /></>}
      value={arrow?.start ? arrow.end ? "both" : "start" : arrow?.end ? "end" : "none"} options={ARROWS.map(({ value, label }) => ({ value, label }))}
      renderOptionIcon={({ value }) => { const Icon = { none: Minus, end: ArrowRight, start: ArrowLeft, both: ArrowLeftRight }[value]!; return <Icon size={14} />; }}
      onChange={value => { const { arrows, label } = ARROWS.find(option => option.value === value)!; onChange(each(headed, ({ key }) => ({ kind: "look", key, look: { arrows } })), value === "none" ? "去掉箭头" : `箭头${label}`); }} /> : null}
    {lines.length ? <AppSelect className="figure-editor-choice" label="粗细" title="粗细" menuWidth={96} triggerIcon={<><span>粗细</span><ChevronDown size={12} aria-hidden="true" /></>}
      value={wide < 0.75 ? "thin" : wide > 1.4 ? "thick" : "normal"} options={WIDTHS.map(({ value, label }) => ({ value, label }))}
      onChange={value => onChange(each(lines, ({ key }) => ({ kind: "look", key, look: { width: (width || 0.6) * WIDTHS.find(option => option.value === value)!.share } })), "改粗细")} /> : null}
    {areas.length && areas.length === paths.length && areas.every(({ path }) => (roundOf(path)?.r ?? DOT) >= DOT) ? <AppSelect className="figure-editor-choice" label="填充" title="填充" menuWidth={112} triggerIcon={<><span>填充</span><ChevronDown size={12} aria-hidden="true" /></>}
      value={areas[0].fill} options={FILLS.map(({ fill, name }) => ({ value: fill, label: name }))} onChange={value => onChange(each(areas, ({ key }) => ({ kind: "look", key, look: { fill: value as TikzFill } })), "改填充")} /> : null}
    <button type="button" className="icon" title="复制一份（⌘D）" aria-label="复制一份" onClick={onCopy}><Copy size={14} /></button>
    <button type="button" className="icon" title="删除（Delete）" aria-label="删除" onClick={() => onChange(parts.map(({ key }) => ({ kind: "remove", key })), parts.length > 1 ? `删除 ${parts.length} 处` : one?.words ? `删除文字 ${one.words.slice(0, 12)}` : "删除一处")}><Trash2 size={14} /></button>
  </div>;
}

/** Beside what is selected, where the least of the drawing is covered, and always in sight. */
export function barPlace({ x0, y0, x1, y1 }: Box, ink: readonly Place[], width: number, height: number, top: number): React.CSSProperties {
  const EDGE = 12, HIGH = 34, HALF = 160, GAP = 14, bottom = height - EDGE - 48 - HIGH, x = (x0 + x1) / 2, y = (y0 + y1) / 2 - HIGH / 2;
  const places = [{ x, y: y0 - GAP - HIGH }, { x, y: y1 + GAP }, { x: x1 + GAP + HALF, y }, { x: x0 - GAP - HALF, y }, { x: x1 + HALF, y: y0 - GAP - HIGH }, { x: x0 - HALF, y: y0 - GAP - HIGH }, { x: x1 + HALF, y: y1 + GAP }, { x: x0 - HALF, y: y1 + GAP }];
  const inSight = places.map(place => ({ x: Math.max(EDGE + HALF, Math.min(width - EDGE - HALF, place.x)), y: Math.max(top, Math.min(bottom, place.y)), wish: place }));
  let best = inSight[0], least = Infinity;
  inSight.forEach((place, i) => {
    const covered = ink.filter(spot => Math.abs(spot.x - place.x) < HALF + 4 && spot.y > place.y - 4 && spot.y < place.y + HIGH + 4).length, over = place.x - HALF < x1 && place.x + HALF > x0 && place.y < y1 && place.y + HIGH > y0;
    const cost = covered + (over ? 40 : 0) + i + (Math.abs(place.x - place.wish.x) + Math.abs(place.y - place.wish.y)) / 40;
    if (cost < least) { least = cost; best = place; }
  });
  return { left: best.x, top: best.y };
}
