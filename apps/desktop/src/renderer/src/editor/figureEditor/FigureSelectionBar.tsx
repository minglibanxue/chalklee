import { AArrowDown, AArrowUp, Copy, Trash2 } from "lucide-react";
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { tikzWords, type TikzChange, type TikzPart } from "@chalklee/tikz";
import type { FigureLine } from "../../../../shared/redraw/figureFindings";
import type { BarSize } from "./barPlace";
import { FigureColor } from "./FigureColor";
import { at, away, ends, isClosed, minus, roundOf, sidesOf, times, type Path, type Place } from "./geometry";
import { mended } from "./gestures";
import { endMoved, joined, looseEnds } from "./reshaping";
import { ArrowSample, DashSample, WidthSample } from "./samples";
import { sizeOf, type Sheet } from "./sheet";
import { DOT } from "./snapping";
import { colorFor, DASHES, FILLS } from "./tools";
import { besides } from "./tracing";

/** How wide a line is beside most others, and what shows it. */
const WIDTHS = [{ name: "细线", share: 0.5, sample: 0.9 }, { name: "普通粗细", share: 1, sample: 1.7 }, { name: "粗线", share: 1.8, sample: 3.2 }] as const;
/** Words one step smaller or larger. */
const SIZES = [{ name: "字小一点", by: 1 / 1.1, Icon: AArrowDown }, { name: "字大一点", by: 1.1, Icon: AArrowUp }];
/** An end this near to another line, in letter heights, was probably meant to be on it. */
export const LOOSE = 1.3;

/** What all of them are, or nothing when they differ. */
const same = <T,>(all: readonly T[]): T | undefined => all.every(one => one === all[0]) ? all[0] : undefined;

interface Action { name: string; title: string; run: () => void }

const isUpright = ({ x, y }: Place) => Math.abs(x) <= 0.2 * Math.abs(y);
const nameOf = ({ x, y }: Place) => `${Math.abs(x) > 0.4 * Math.abs(y) ? x < 0 ? "左" : "右" : ""}${Math.abs(y) > 0.4 * Math.abs(x) ? y < 0 ? "上" : "下" : ""}端`;
/** Which way a line goes on past one of its ends. */
const pastEnd = (path: Path, which: "start" | "end"): Place => { const sides = sidesOf(path), side = which === "end" ? sides[sides.length - 1] : sides[0]; return !side ? at(1, 0) : which === "end" ? minus(side.b, side.a) : minus(side.a, side.b); };

/** The two ends of lines as a teacher sees them, from left to right, or from the top when they are upright; a line knows only where it starts. */
export function headsOf(lines: readonly TikzPart[]): { name: string; turn: number; on: boolean; ends: ("start" | "end")[] }[] {
  const along = lines.map(({ path }) => { const [from, to] = ends(path); return minus(to, from); }), upright = along.every(isUpright);
  const isForward = along.map(way => isUpright(way) ? way.y >= 0 : way.x >= 0);
  return ([-1, 1] as const).map(side => {
    const which = isForward.map(forward => forward === (side > 0) ? "end" as const : "start" as const), one = lines.length === 1 ? pastEnd(lines[0].path, which[0]) : null, whole = one && away(along[0], at(0, 0)) > 1 ? times(along[0], which[0] === "end" ? 1 : -1) : one;
    const way = one ?? (upright ? at(0, side) : at(side, 0));
    return { name: nameOf(whole ?? way), turn: Math.atan2(way.y, way.x) * 180 / Math.PI, on: lines.every(({ arrows }, i) => arrows?.[which[i]]), ends: which };
  });
}

/** What can be done with what is selected, beside it. */
export function FigureSelectionBar({ sheet, parts, originals, width, place, onChange, onCopy, onReword, onSelect }: {
  sheet: Sheet; parts: readonly TikzPart[]; /** Lines of the original that no line lies on. */ originals: readonly FigureLine[]; /** How wide most lines were to begin with. */ width: number;
  /** Where it goes, with the room it takes. */ place: (size: BarSize) => Place;
  onChange: (changes: TikzChange[], said: string) => void; onCopy: () => void; onReword: (part: TikzPart) => void; onSelect: (keys: string[]) => void;
}) {
  const bar = useRef<HTMLDivElement>(null), [size, setSize] = useState<BarSize | null>(null);
  useLayoutEffect(() => { const { offsetWidth, offsetHeight } = bar.current!; if (offsetWidth !== size?.width || offsetHeight !== size.height) setSize({ width: offsetWidth, height: offsetHeight }); });

  const paths = parts.filter(({ kind }) => kind === "path"), isDot = ({ path }: TikzPart) => (roundOf(path)?.r ?? DOT) < DOT;
  const lines = paths.filter(part => part.width > 0 && !isDot(part)), areas = paths.filter(part => (part.fill !== "none" || isClosed(part.path)) && !isDot(part)), one = parts.length === 1 ? parts[0] : null;
  // The sides of a triangle or a box have no ends to put arrow heads on.
  const isAround = lines.length > 2 && lines.every(line => ends(line.path).every(spot => lines.some(other => other !== line && ends(other.path).some(end => away(end, spot) < 0.3))));
  const headed = isAround ? [] : lines.filter(({ arrows }) => arrows !== null), whole = sizeOf(sheet.frame);
  const wide = lines.map(part => { const share = width ? part.width / width : 1; return share < 0.75 ? 0 : share > 1.4 ? 2 : 1; }), fill = same(areas.map(area => area.fill)) ?? "other";
  // A dot has the color of its fill, and of its line when it has one.
  const inked = parts.filter(part => part.kind === "label" ? part.words !== null : part.width > 0 || isDot(part)), isFull = (part: TikzPart) => part.kind === "path" && isDot(part) && part.fill === "solid" && (!part.width || part.fillColor === part.color);
  const each = (some: readonly TikzPart[], make: (part: TikzPart, i: number) => TikzChange) => some.map(make);
  const straight = parts.length === 2 && lines.length === 2 ? joined(lines[0].path, lines[1].path) : null;
  const actions: Action[] = [];
  if (one?.kind === "label" && one.words !== null) actions.push({ name: "改字", title: "改文字（双击或按回车也可以）", run: () => onReword(one) });
  const words = sheet.parts.filter(part => part.kind === "label" && part.words !== null), said = parts.filter(part => part.kind === "label" && part.words !== null);
  if (said.length && said.length === parts.length && words.length > said.length) actions.push({ name: "选所有文字", title: "选中图里所有的文字，可以一起改大小和颜色", run: () => onSelect(words.map(({ key }) => key)) });
  if (straight && straight.paths.some((path, i) => ends(path).some((spot, k) => away(spot, ends(lines[i].path)[k]) > 0.3))) actions.push({
    name: "接成角", title: "两条线延长或缩短到相交的地方", run: () => onChange(straight.paths.map((path, i) => ({ kind: "path", key: lines[i].key, path })), "把两条线接成角")
  });
  if (one && lines.length === 1 && !isClosed(one.path)) {
    const loose = looseEnds(sheet.parts, one.key, LOOSE * sheet.text);
    if (loose.length) actions.push({ name: loose[0].kind === "gap" ? "接好" : "剪齐", title: "让这条线正好到旁边的线上", run: () => onChange([{ kind: "path", key: one.key, path: loose.reduce((path, { end, to }) => endMoved(path, end, to), one.path) }], "接好一条线") });
    const near = besides(one.path, originals, 0.08 * whole);
    if (near) actions.push({ name: "贴合原图", title: "移到原图里这条线的位置", run: () => onChange(mended(sheet, one, near), "移到原图的位置") });
  }
  const siblings = one?.kind === "path" ? sheet.parts.filter(({ shape }) => shape === one.shape) : [];
  if (siblings.length > 1) actions.push({ name: "选整个图形", title: "选中一起画的几条边（双击也可以）", run: () => onSelect(siblings.map(({ key }) => key)) });

  const groups: ReactNode[] = [];
  if (actions.length) groups.push(actions.map(({ name, title, run }) => <button key={name} type="button" title={title} onClick={run}>{name}</button>));
  if (lines.length) groups.push(<>
    {DASHES.map(({ dash, name }) => { const on = lines.every(part => part.dash === dash), next = on ? "实线" : name; return <button key={dash} type="button" className="icon" aria-pressed={on} aria-label={name} title={on ? "改成实线" : name}
      onClick={() => onChange(each(lines, ({ key }) => ({ kind: "look", key, look: { dash: on ? "solid" : dash } })), `改成${next}`)}><DashSample dash={dash} /></button>; })}
    {headed.length ? headsOf(headed).map(({ name, turn, on, ends: which }, i) => <button key={i} type="button" className="icon" aria-pressed={on} aria-label={`${name}箭头`} title={on ? `去掉${name}的箭头` : `${name}加箭头`}
      onClick={() => onChange(each(headed, ({ key, arrows }, k) => ({ kind: "look", key, look: { arrows: { ...arrows!, [which[k]]: !on } } })), on ? `去掉${name}的箭头` : `${name}加箭头`)}><ArrowSample turn={turn} /></button>) : null}
  </>, WIDTHS.map(({ name, share, sample }, i) => {
    const on = wide.every(one => one === i);
    return <button key={name} type="button" className="icon" aria-pressed={on} aria-label={name} title={name} onClick={() => { if (!on) onChange(each(lines, ({ key }) => ({ kind: "look", key, look: { width: (width || 0.6) * share } })), `改成${name}`); }}><WidthSample width={sample} /></button>;
  }));
  if (said.length) groups.push(SIZES.map(({ name, by, Icon }) => <button key={name} type="button" className="icon" aria-label={name} title={name} onClick={() => onChange(each(said, ({ key }) => ({ kind: "size", key, by })), name)}><Icon size={16} /></button>));
  const isArea = areas.length > 0 && areas.length === paths.length, fillColor = same(areas.map(area => area.fillColor)) ?? null;
  if (inked.length || isArea) groups.push(<>
    {inked.length ? <FigureColor name="颜色" color={same(inked.map(part => part.width || part.kind === "label" ? part.color : part.fillColor)) ?? null}
      onColor={color => onChange(each(inked, part => ({ kind: "look", key: part.key, look: { ...(part.width || part.kind === "label" ? { color } : {}), ...(isFull(part) ? { fill: "solid", fillColor: color } : {}) } })), "改颜色")} /> : null}
    {isArea ? <FigureColor name="填充" color={fillColor} fill={fill} noFill={areas.every(area => area.width > 0)}
      onColor={color => onChange(each(areas, ({ key, fill }) => ({ kind: "look", key, look: { fill: fill === "none" || fill === "other" ? "solid" : fill, fillColor: color } })), "改填充的颜色")}
      onFill={next => onChange(each(areas, ({ key, fill, fillColor }) => ({ kind: "look", key, look: { fill: next, ...(next === "none" ? {} : { fillColor: colorFor(next, fill, fillColor) }) } })), next === "none" ? "去掉填充" : `填充改成${FILLS.find(({ fill }) => fill === next)!.name}`)} /> : null}
  </>);
  groups.push(<>
    <button type="button" className="icon" title="复制一份（⌘D）" aria-label="复制一份" onClick={onCopy}><Copy size={14} /></button>
    <button type="button" className="icon" title="删除（Delete）" aria-label="删除" onClick={() => onChange(parts.map(({ key }) => ({ kind: "remove", key })), parts.length > 1 ? `删除 ${parts.length} 处` : one?.words ? `删除文字 ${tikzWords(one.words).slice(0, 12)}` : "删除一处")}><Trash2 size={14} /></button>
  </>);

  const spot = size && place(size);
  return <div ref={bar} className="figure-editor-bar" role="toolbar" aria-label="选中的内容" style={spot ? { left: spot.x, top: spot.y } : { left: 0, top: 0, visibility: "hidden" }} onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
    {groups.map((group, i) => <Fragment key={i}>{i ? <b /> : null}{group}</Fragment>)}
  </div>;
}
