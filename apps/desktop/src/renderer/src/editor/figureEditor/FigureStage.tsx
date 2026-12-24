import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type Ref } from "react";
import { ArrowLeftRight, Minus, Plus, RotateCw, X } from "lucide-react";
import { renderTikz, tikzWords, type TikzChange, type TikzOptions, type TikzPart } from "@chalklee/tikz";
import type { FigureFinding, FigureLine } from "../../../../shared/redraw/figureFindings";
import { away, boxOf, centerOf, circle, drawn, left, line, minus, plus, polygon, sidesOf, startingAt, times, unit, type Box, type Path, type Place } from "./geometry";
import { FigureDrawing, placed } from "./FigureDrawing";
import { APP_MENU_OPEN_EVENT } from "../../ui/appSelectBehavior";
import { barPlace, type BarSize } from "./barPlace";
import { FigureSelectionBar, LOOSE } from "./FigureSelectionBar";
import { FigureWordsField } from "./FigureWordsField";
import { curveThrough } from "./curves";
import { holdsOf, mended, move, pull, pullCorner, type Drag, type Hold } from "./gestures";
import { markAt, markBetween, signOn, type Mark } from "./marks";
import { bridges, netOf, regionAt } from "./regions";
import { gripAt, gripBox, gripCursor, gripsOf, resize, wholeOf, type Grip, type Resized } from "./resizing";
import { smoothed, trimmed } from "./reshaping";
import { boxOfPart, partAt, partsBox, partsIn, sizeOf, type Sheet } from "./sheet";
import { SNAP_NAMES, snapped, type Corner, type Snap } from "./snapping";
import { signOf, type Tool, type ToolLook } from "./tools";
import { besides, followed, settled, traceOf } from "./tracing";
import type { Original } from "./useOriginal";
import type { Session } from "./useSession";
import { fitted, onDrawing, onScreen, zoomed, type View } from "./view";

/** In px: how near the pointer has to be, with a mouse and with a finger, and how far a press may stray and still be a click. */
const REACH = 9, FINGER = 18, STILL = 4;
/** Room around the drawing when all of it shows, and above what floats beside something. */
const MARGIN = 56, TOP = 56;
/** Between the bar and the sides of the stage, and the bottom, where ChalkLee AI is asked. */
const EDGE = 12, BOTTOM = 60;
/** Drawing takes the time it takes; above this, in ms, only the outline follows the pointer. */
const SMOOTH = 45;
/** With more parts than this on their way, the drawing waits until they are let go. */
const FEW = 20;
/** Room around words that light up, in px. */
const WORDS = 3;

type Aim = Place & { snap?: Snap | null };
type Gesture =
  | { kind: "pan"; from: Place; view: View; /** Where the original was pressed, for as long as it may be a click. */ tap?: Place }
  | { kind: "pinch"; view: View; from: [Place, Place] }
  | { kind: "box"; from: Place; pressed: Place; kept: readonly string[]; line: FigureLine | null }
  | { kind: "move"; from: Place; pressed: Place; parts: TikzPart[]; /** Selected by this press. */ fresh: boolean; last?: Drag; to?: Place }
  | { kind: "hold"; hold: Hold; part: TikzPart; pressed: Place; last?: Drag }
  | { kind: "corner"; corner: Corner; pressed: Place; last?: Drag }
  | { kind: "grip"; grip: Grip; box: Box; parts: TikzPart[]; from: Place; pressed: Place; last?: Resized }
  | { kind: "tool"; pressed: Place; from: Aim; first: boolean; stroke: Place[] };
type Hover = { kind: "part"; part: TikzPart } | { kind: "line"; line: FigureLine } | { kind: "corner"; corner: Corner } | { kind: "hold" } | { kind: "grip"; grip: Grip } | null;
interface Writing { at: Place; initial: string; key?: string; /** Which way to go so that the words begin at the place. */ out?: Place }

export interface StageHandle {
  /** Each says whether there was anything to do. */
  drop: () => boolean; back: () => boolean; finish: () => boolean;
  fit: () => void; zoom: (by: number) => void; reword: (part: TikzPart) => void;
}

const near = (path: Path, spot: Place) => Math.min(...sidesOf(path).map(({ a, b }) => { const v = minus(b, a), l = v.x * v.x + v.y * v.y, t = l ? Math.max(0, Math.min(1, ((spot.x - a.x) * v.x + (spot.y - a.y) * v.y) / l)) : 0; return away(spot, { x: a.x + v.x * t, y: a.y + v.y * t }); }));
/** The upright rectangle between two corners. */
const boxFrom = (a: Place, b: Place): Path => polygon([a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }]);
/** An arrow head about as large as the one there will be. */
const headOf = (from: Place, to: Place, text: number): Path => { const along = unit(from, to), back = minus(to, times(along, 0.55 * text)), out = times(left(along), 0.24 * text); return [{ type: "M", to: plus(back, out) }, { type: "L", to }, { type: "L", to: minus(back, out) }]; };
const pathOfLine = ({ points, closed }: FigureLine): Path => [...points.map((to, i) => ({ type: i ? "L" as const : "M" as const, to })), ...(closed ? [{ type: "Z" as const, to: points[0] }] : [])];
const middleOf = (path: Path): Place => { const sides = sidesOf(path), whole = sides.reduce((sum, { a, b }) => sum + away(a, b), 0); let left = whole / 2; for (const { a, b } of sides) { const length = away(a, b); if (left <= length && length) return { x: a.x + (b.x - a.x) * left / length, y: a.y + (b.y - a.y) * left / length }; left -= length; } return path[0]?.to ?? { x: 0, y: 0 }; };
/** Places along everything drawn, a few px apart. */
const inkOnScreen = (parts: readonly TikzPart[], view: View): Place[] => parts.flatMap(({ outlines }) => outlines.flatMap(({ spots }) => spots.map(spot => onScreen(view, spot)).flatMap((spot, i, all) => {
  const before = all[i - 1] ?? spot, n = Math.min(60, Math.ceil(away(before, spot) / 12));
  return n < 2 ? [spot] : Array.from({ length: n }, (_, k) => ({ x: before.x + (spot.x - before.x) * (k + 1) / n, y: before.y + (spot.y - before.y) * (k + 1) / n }));
})));
const onScreenBox = (box: Box, view: View): Box => boxOf([onScreen(view, { x: box.x0, y: box.y0 }), onScreen(view, { x: box.x1, y: box.y1 })]);
const sidesBox = (from: Place, to: Place): Box => ({ x0: Math.min(from.x, to.x), y0: Math.min(from.y, to.y), x1: Math.max(from.x, to.x), y1: Math.max(from.y, to.y) });

export function FigureStage({ session, sheet, options, source, original, under, beside, tool, look, again, width, disabled, dismissed, handle, onDismiss, onFound, onStep, onDrawn, onFocus, onView }: {
  session: Session; sheet: Sheet; options: TikzOptions;
  /** The original picture, what is known of it, and whether it shows under the drawing or beside it. */
  source: string; original: Original; under: boolean; beside: boolean;
  tool: Tool; look: ToolLook; /** Whether the tool stays for more of the same. */ again: boolean; /** How wide most lines were to begin with. */ width: number; disabled: boolean;
  dismissed: readonly Place[]; onDismiss: (at: Place) => void; /** How many places are marked as different from the original. */ onFound: (places: number) => void;
  handle: Ref<StageHandle>; /** How many places are put down for what is being drawn. */ onStep: (places: number) => void; /** Something was drawn, and is selected to be changed right away. */ onDrawn: () => void; onFocus: () => void; /** How large it shows, beside all of it showing. */ onView: (zoom: number) => void;
}) {
  const stage = useRef<HTMLDivElement>(null), gesture = useRef<Gesture | null>(null), touches = useRef(new Map<number, Place>()), space = useRef(false), moved = useRef(false), moving = useRef(false), spent = useRef(0), waiting = useRef(0);
  /** Where the drawing was last pressed or let go of, and where the bar was put for what. */
  const pointed = useRef<Place | null>(null), barAt = useRef<{ view: View; box: Box; place: Place } | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [hover, setHover] = useState<Hover>(null);
  const [aim, setAim] = useState<Aim | null>(null);
  const [through, setThrough] = useState<readonly Aim[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [live, setLive] = useState<{ svg: string; frame: Box } | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [stroke, setStroke] = useState<readonly Place[]>([]);
  const [writing, setWriting] = useState<Writing | null>(null);
  const [finger, setFinger] = useState(false);
  /** While what was just selected is still held, as it may be on its way somewhere else. */
  const [held, setHeld] = useState(false);
  const { parts, guides } = sheet, whole = sizeOf(sheet.frame), lacking = original.comparison?.lacking ?? [], shifted = original.comparison?.shifted ?? [];
  const chosen = useMemo(() => parts.filter(({ key }) => session.selected.includes(key)), [parts, session.selected]);
  // With the original hidden the drawing is looked at as it will be, without marks on it.
  const compared = under || beside, found = useMemo(() => !compared ? [] : (original.comparison?.found ?? []).map(finding => ({ finding, path: pathOf(finding, parts) })).map(one => ({ ...one, at: middleOf(one.path) }))
    // What the teacher added, or how they made a line look, is meant to be so.
    .filter(({ finding, path, at }) => path.length > 1 && !((finding.kind === "extra" || finding.kind === "dashes") && session.isOwn(path)) && !dismissed.some(other => away(other, at) < 0.03 * whole)), [compared, original.comparison, parts, dismissed]);
  useEffect(() => { onFound(found.length); }, [found.length]);
  const nets = useMemo(() => tool === "area" ? [netOf(parts), netOf(parts, bridges(parts, LOOSE * sheet.text))] : null, [tool === "area", parts]);
  /** What encloses a place; sides that nearly meet do as well. */
  const areaAt = (spot: Place) => nets && (regionAt(nets[0], spot) ?? regionAt(nets[1], spot));

  // All of the drawing and of the original shows until the teacher looks closer, and nothing moves when the original is hidden.
  const all = useMemo(() => { const { x0, y0, x1, y1 } = sheet.frame, { box } = original; return box ? { x0: Math.min(x0, box.x0), y0: Math.min(y0, box.y0), x1: Math.max(x1, box.x1), y1: Math.max(y1, box.y1) } : sheet.frame; }, [sheet.frame, original.box]);
  const allNow = useRef(all);
  allNow.current = all;
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const fit = () => { if (size?.width) { moved.current = false; setView(fitted(allNow.current, size.width, size.height, MARGIN)); } };
  useLayoutEffect(() => { if (size?.width && !moved.current) setView(fitted(allNow.current, size.width, size.height, MARGIN)); }, [size, original.box]);
  useEffect(() => { if (view && size?.width) onView(view.k / fitted(all, size.width, size.height, MARGIN).k); }, [view?.k, all, size]);
  useEffect(() => {
    const element = stage.current?.parentElement;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const frame = ((event.target as Element).closest?.("[data-pane]") ?? element).getBoundingClientRect(), at = { x: event.clientX - frame.left, y: event.clientY - frame.top };
      moved.current = true;
      // A menu of the bar would stay behind.
      window.dispatchEvent(new CustomEvent(APP_MENU_OPEN_EVENT));
      setView(now => now && (event.ctrlKey || event.metaKey ? zoomed(now, Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) * 0.01), at) : { ...now, x: now.x - event.deltaX, y: now.y - event.deltaY }));
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== " " || (event.target as Element | null)?.closest?.("input, textarea, button")) return;
      space.current = event.type === "keydown";
      stage.current?.toggleAttribute("data-panning", space.current);
      event.preventDefault();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("keyup", key); };
  }, []);

  const clear = () => { cancelAnimationFrame(waiting.current); waiting.current = 0; setDrag(null); setLive(null); setBox(null); setStroke([]); };
  useEffect(() => { setThrough([]); setAim(null); setHover(null); setWriting(null); clear(); gesture.current = null; session.setRefused(null); if (tool !== "select") session.setSelected([]); }, [tool]);
  useEffect(() => { onStep(through.length); }, [through.length]);
  // What was pointed at may be gone since.
  useEffect(() => { setHover(null); clear(); }, [sheet]);

  const reworded = (part: TikzPart) => { if (part.words !== null) { session.setSelected([part.key]); setWriting({ at: centerOf(boxOfPart(part)), initial: tikzWords(part.words), key: part.key }); } };
  const twice = tool === "line" || tool === "arrow" || tool === "box" || tool === "circle";
  const add = (path: Path, said: string, own: Partial<Pick<ToolLook, "dash" | "arrow" | "color">> = look, select = true) => session.change([{ kind: "add", path, look: { dash: own.dash, color: own.color, width: width || undefined, ...(own.arrow && path.at(-1)?.type !== "Z" ? { arrows: { start: false, end: true } } : {}) } }], said, { select });
  /** Draws with a tool. Unless there is more to draw, what was drawn can be pulled at next. */
  const draws = (path: Path, said: string, own?: Partial<Pick<ToolLook, "dash" | "arrow" | "color">>): boolean => {
    if (!add(path, said, own, !again)) return false;
    if (!again) onDrawn();
    return true;
  };
  const endCurve = (closed = false): boolean => {
    const spots = through.filter((spot, i) => !i || away(spot, through[i - 1]) > 0.5);
    setThrough([]);
    return spots.length > 1 && draws(spots.length === 2 ? line(spots[0], spots[1]) : curveThrough(spots, closed), "添一条曲线");
  };
  useImperativeHandle(handle, () => ({
    drop: () => { const some = through.length > 0 || gesture.current !== null; setThrough([]); clear(); gesture.current = null; return some; },
    back: () => { const some = through.length > 0; setThrough(through.slice(0, -1)); return some; },
    finish: () => tool === "curve" && through.length > 1 && endCurve(),
    fit, zoom: by => { moved.current = true; setView(now => now && size && zoomed(now, by, { x: size.width / 2, y: size.height / 2 })); }, reword: reworded
  }));

  const reach = view ? (finger ? FINGER : REACH) / view.k : 1;
  /** Shows a change while it is being made: its outline at once, and the drawing as it will be right after. */
  const show = (next: Drag) => {
    setDrag(next);
    cancelAnimationFrame(waiting.current);
    if (spent.current > SMOOTH || next.changes.length > FEW) { setLive(null); return; }
    waiting.current = requestAnimationFrame(() => {
      const start = performance.now(), made = session.attempt(next.changes);
      if (made) { const { svg, origin } = renderTikz(made.tikz, options), [, , w, h] = /viewBox="([^"]+)"/.exec(svg)![1].split(" ").map(Number); setLive({ svg, frame: { x0: origin.x, y0: origin.y, x1: origin.x + w, y1: origin.y + h } }); } else setLive(null);
      // A drawing that takes long now will not be faster at the next move.
      spent.current = 0.6 * spent.current + 0.4 * (performance.now() - start);
    });
  };
  const screenOf = (event: { clientX: number; clientY: number }, pane: Element = stage.current!): Place => { const frame = pane.getBoundingClientRect(); return { x: event.clientX - frame.left, y: event.clientY - frame.top }; };
  const lineAt = (spot: Place, seen = under) => { let best: { line: FigureLine; off: number } | null = null; if (seen) for (const one of lacking) { const off = near(pathOfLine(one), spot); if (off < reach && (!best || off < best.off)) best = { line: one, off }; } return best?.line ?? null; };
  /** The box to pull at around what is selected, on the screen. */
  const around = view && tool === "select" && !disabled && !writing ? gripBox(chosen) : null, grips = around && onScreenBox(around, view!);
  const holdAt = (spot: Place) => {
    if (chosen.length !== 1 || grips) return null;
    const holds = holdsOf(chosen[0]).map(hold => ({ hold, off: hold.kind === "rim" ? near(chosen[0].path, spot) : away(hold.at, spot) })).filter(({ off }) => off < 1.2 * reach).sort((a, b) => a.off - b.off);
    return holds[0]?.hold ?? null;
  };
  // What is selected is moved as a whole, or by its own holds.
  const cornerAt = (spot: Place) => sheet.corners.filter(({ at, held }) => held.length > 1 && away(at, spot) < reach && !held.some(({ key }) => session.selected.includes(key))).sort((a, b) => away(a.at, spot) - away(b.at, spot))[0] ?? null;
  const aimed = (spot: Place, free: boolean, from?: Place): Aim => {
    if (free) return spot;
    const snap = snapped(guides, spot, reach, { from: tool === "box" ? undefined : from, directions: tool === "line" || tool === "arrow" });
    // A circle goes through a point, not to whatever line is near.
    if (!snap || tool === "circle" && from && !["end", "crossing", "middle"].includes(snap.kind)) return spot;
    return { x: snap.x, y: snap.y, snap };
  };
  const putting = signOf(tool, look), wide = putting?.kind === "brace" || putting?.kind === "measure";
  /** The sign at a place, or for a press that has moved there: from one side of an angle to the other, or from one end of a length to the other. */
  const sign = (spot: Place, from?: Place): Mark | null => !putting ? null : putting.kind === "right" || putting.kind === "angle" ? (from && markBetween(putting.kind, putting.count, parts, from, spot, 1.4 * reach, sheet.text)) ?? markAt(putting.kind, putting.count, parts, sheet.points, spot, 1.4 * reach, sheet.text) : from ? signOn(putting.kind, putting.count, from, spot, spot, sheet.text) : markAt(putting.kind, putting.count, parts, sheet.points, spot, 1.4 * reach, sheet.text);

  /** What a place on the original beside the drawing stands for: that part of the drawing, or a line it lacks. */
  const onOriginal = (spot: Place): Extract<Hover, { kind: "part" | "line" }> | null => {
    if (tool !== "select" || disabled || writing) return null;
    const missing = lineAt(spot, true), part = missing ? null : partAt(parts, spot, reach);
    return missing ? { kind: "line", line: missing } : part ? { kind: "part", part } : null;
  };
  const pressOriginal = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!view || event.button) return;
    setFinger(event.pointerType === "touch");
    session.setRefused(null);
    onFocus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    moving.current = false;
    gesture.current = { kind: "pan", from: screenOf(event), view, tap: onDrawing(view, screenOf(event, event.currentTarget)) };
  };
  const trackOriginal = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (gesture.current) track(event); else if (view && event.pointerType !== "touch") setHover(onOriginal(onDrawing(view, screenOf(event, event.currentTarget))));
  };

  const press = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!view || writing) return;
    const pressed = screenOf(event), touch = event.pointerType === "touch";
    setFinger(touch);
    session.setRefused(null);
    onFocus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (touch) {
      touches.current.set(event.pointerId, pressed);
      const two = [...touches.current.values()];
      if (two.length === 2) { clear(); setThrough([]); gesture.current = { kind: "pinch", view, from: [two[0], two[1]] }; return; }
      if (two.length > 2) return;
    }
    if (event.button === 1 || space.current) { event.preventDefault(); gesture.current = { kind: "pan", from: pressed, view }; return; }
    if (event.button !== 0 || disabled) return;
    const spot = onDrawing(view, pressed);
    pointed.current = spot;
    if (tool !== "select") {
      const start = twice ? through[0] ?? aimed(spot, event.altKey) : putting ? aimed(spot, event.altKey) : spot;
      gesture.current = { kind: "tool", pressed, from: start, first: through.length === 0, stroke: [spot] };
      if (twice && !through.length) { session.setSelected([]); setThrough([start]); setAim(start); }
      return;
    }
    const grip = event.shiftKey || !grips ? null : gripAt(grips, pressed, finger ? FINGER : REACH);
    if (grip) { gesture.current = { kind: "grip", grip, box: around!, parts: chosen, from: spot, pressed }; return; }
    const hold = event.shiftKey ? null : holdAt(spot);
    if (hold) { gesture.current = { kind: "hold", hold, part: chosen[0], pressed }; return; }
    const corner = event.shiftKey ? null : cornerAt(spot);
    if (corner) { gesture.current = { kind: "corner", corner, pressed }; return; }
    const part = partAt(parts, spot, reach);
    if (!part) { gesture.current = { kind: "box", from: spot, pressed, kept: event.shiftKey ? session.selected : [], line: event.shiftKey ? null : lineAt(spot) }; return; }
    const already = session.selected.includes(part.key), whole = wholeOf(part, parts), keys = whole.map(({ key }) => key);
    if (event.shiftKey) { session.setSelected(already ? session.selected.filter(key => key !== part.key) : [...new Set([...session.selected, ...keys])]); if (already) return; }
    else if (!already) { session.setSelected(keys); setHeld(true); }
    gesture.current = { kind: "move", from: spot, pressed, parts: already || event.shiftKey ? parts.filter(({ key }) => keys.includes(key) || session.selected.includes(key)) : [...whole], fresh: !already };
  };

  const track = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!view) return;
    const now = screenOf(event), spot = onDrawing(view, now), going = gesture.current, free = event.altKey;
    if (touches.current.has(event.pointerId)) touches.current.set(event.pointerId, now);
    if (!going) {
      if (disabled || writing || event.pointerType === "touch") return;
      if (tool === "select") {
        const grip = grips && gripAt(grips, now, REACH);
        if (grip) { setHover({ kind: "grip", grip }); return; }
        const hold = holdAt(spot), corner = hold ? null : cornerAt(spot), part = hold || corner ? null : partAt(parts, spot, reach), missing = hold || corner || part ? null : lineAt(spot);
        setHover(hold ? { kind: "hold" } : corner ? { kind: "corner", corner } : part ? { kind: "part", part } : missing ? { kind: "line", line: missing } : null);
      } else setAim(twice ? aimed(spot, free, through[0]) : tool === "curve" && !through.length ? spot : tool === "curve" ? aimed(spot, free) : spot);
      return;
    }
    if (going.kind === "pan") { if (going.tap && !moving.current && away(now, going.from) <= STILL) return; moving.current = true; moved.current = true; setView({ ...going.view, x: going.view.x + now.x - going.from.x, y: going.view.y + now.y - going.from.y }); return; }
    if (going.kind === "pinch") {
      const two = [...touches.current.values()];
      if (two.length < 2) return;
      const [a, b] = going.from, before = centerOf(boxOf([a, b])), after = centerOf(boxOf([two[0], two[1]])), next = zoomed(going.view, away(two[0], two[1]) / Math.max(1, away(a, b)), before);
      moved.current = true;
      setView({ ...next, x: next.x + after.x - before.x, y: next.y + after.y - before.y });
      return;
    }
    const strayed = away(now, going.pressed) > STILL;
    if (going.kind === "tool") {
      if (tool === "curve") { if (going.stroke.length > 1 || strayed) { going.stroke.push(spot); setStroke([...going.stroke]); } return; }
      setAim(twice ? aimed(spot, free, going.from) : putting && wide && strayed ? aimed(spot, free) : spot);
      return;
    }
    if (going.kind === "box") { if (strayed || box) { const next = sidesBox(going.from, spot); setBox(next); session.setSelected([...new Set([...going.kept, ...partsIn(parts, next).map(({ key }) => key)])]); } return; }
    if (!strayed && !going.last) return;
    if (going.kind === "grip") { going.last = resize(going.parts, going.box, going.grip, going.from, spot, free, place => snapped(guides, place, reach, { without: new Set(going.parts.map(({ key }) => key)) })); show(going.last); return; }
    if (going.kind === "move") { going.to = spot; going.last = move(sheet, going.parts, minus(spot, going.from), { reach, free }); }
    else going.last = going.kind === "hold" ? pull(sheet, going.part, going.hold, spot, { reach, free }) : pullCorner(sheet, going.corner, spot, { reach, free });
    show(going.last);
  };

  const release = (event: ReactPointerEvent<HTMLDivElement>) => {
    const going = gesture.current;
    touches.current.delete(event.pointerId);
    setHeld(false);
    if (!going || !view) return;
    if (going.kind === "pinch" && touches.current.size) return;
    gesture.current = null;
    const now = screenOf(event), spot = onDrawing(view, now), free = event.altKey;
    pointed.current = going.kind === "pan" ? going.tap ?? pointed.current : spot;
    if (going.kind === "pan" && going.tap && !moving.current) {
      const there = onOriginal(going.tap);
      if (there?.kind === "line") addLine(there.line); else session.setSelected(there ? wholeOf(there.part, parts).map(({ key }) => key) : []);
    }
    if (going.kind === "pan" || going.kind === "pinch") return;
    const strayed = away(now, going.pressed) > STILL;
    if (going.kind === "box") {
      setBox(null);
      if (strayed) return;
      if (going.line) addLine(going.line); else if (!going.kept.length) session.setSelected([]);
      return;
    }
    if (going.kind === "tool") { draw(going, spot, strayed, free); return; }
    const { last } = going;
    clear();
    if (!last) {
      // A press on a corner without moving means the line there.
      if (going.kind === "corner") { const part = partAt(parts, spot, reach); session.setSelected(part ? [part.key] : []); }
      else if (going.kind === "move" && !going.fresh && !event.shiftKey && session.selected.length > 1) { const part = partAt(parts, spot, reach); if (part) session.setSelected([part.key]); }
      return;
    }
    if (going.kind === "grip") { session.change(going.last!.changes, `${going.last!.name} ${going.parts.length} 处`); return; }
    if (going.kind === "move") {
      const { changes } = move(sheet, going.parts, minus(going.to!, going.from), { reach, free }, true);
      session.change(changes, going.parts.length > 1 ? `移动 ${going.parts.length} 处` : going.parts[0].words ? `移动文字 ${tikzWords(going.parts[0].words).slice(0, 12)}` : "移动一条线");
    } else session.change(last.changes, going.kind === "corner" ? "移动一个顶点" : going.hold.kind === "rim" ? "改圆的大小" : going.hold.kind === "center" ? "移动圆" : going.hold.kind === "end" ? "移动线的端点" : "改曲线的弯度", { select: going.kind !== "corner" });
  };

  const draw = (going: Extract<Gesture, { kind: "tool" }>, spot: Place, strayed: boolean, free: boolean) => {
    if (tool === "curve") {
      setStroke([]);
      if (going.stroke.length > 3 && strayed) {
        setThrough([]);
        // Along a line of the original, that line is what is meant.
        const along = free || !under ? null : followed(going.stroke, lacking, Math.max(1.4 * reach, 0.03 * whole));
        const path = along ? startingAt(traceOf(along, guides, whole), going.stroke[0]) : smoothed(going.stroke, 0.6 * reach);
        if (path) draws(along || path.at(-1)?.type === "Z" || free ? path : settled(path, guides, 1.3 * reach), "添一条曲线", { ...look, dash: look.dash === "solid" && along?.dashed ? "dashed" : look.dash });
        return;
      }
      const next = aimed(spot, free);
      if (through.length > 2 && away(next, through[0]) < reach) { endCurve(true); return; }
      if (!through.length) session.setSelected([]);
      setThrough([...through, next]);
      return;
    }
    if (twice) {
      // A press without moving puts down the first place only.
      if (going.first && !strayed) return;
      const from = going.from, to = aimed(spot, free, from);
      setThrough([]);
      setAim(null);
      if (away(from, to) * view!.k < STILL) return;
      if (tool === "circle") { draws(circle(from, away(from, to)), "添一个圆"); return; }
      if (tool === "box") { if (Math.min(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) * view!.k >= STILL) draws(boxFrom(from, to), "添一个方框"); return; }
      const path = line(from, to), meant = free || !under || from.snap || to.snap ? null : besides(path, lacking, 1.5 * reach);
      draws(meant ? startingAt(traceOf(meant, guides, whole), from) : path, tool === "arrow" ? "添一个箭头" : "添一条线", { ...look, arrow: tool === "arrow" });
      return;
    }
    if (tool === "dot") { const at = aimed(spot, free); session.change([{ kind: "dot", at, color: look.color }], "添一个点", { select: false }); return; }
    if (tool === "label") {
      const label = partAt(parts.filter(({ kind }) => kind === "label"), spot, reach);
      if (label) reworded(label); else setWriting({ at: spot, initial: "" });
      return;
    }
    if (putting) {
      const to = strayed && wide ? aimed(spot, free) : null, mark = to ? sign(to, going.from) : sign(spot, strayed && tool === "angle" ? going.stroke[0] : undefined);
      if (!mark) { session.setRefused(putting.kind === "right" ? markAt("angle", 1, parts, sheet.points, spot, 1.4 * reach, sheet.text) ? "这个角不是直角，可以改用弧线" : "这里没有直角，请点两条垂直的线中间" : putting.kind === "angle" ? "请点两条相交的线中间" : "请点在一条直线旁边"); return; }
      const made = session.change(mark.paths.map(({ path, look: own }): TikzChange => ({ kind: "add", path, look: { dash: "solid", color: look.color, width: width || undefined, ...own } })), `标${{ right: "直角", angle: "角", ticks: "等长", parallel: "平行", brace: "大括号", measure: "尺寸" }[putting.kind]}`, { select: false });
      if (made && mark.label) setWriting({ at: mark.label.at, initial: "", out: mark.label.out });
      return;
    }
    if (tool === "area") {
      const region = areaAt(spot);
      if (!region) { session.setRefused("这里没有围成一块，请先把边接好"); return; }
      session.change([{ kind: "add", path: region, look: { fill: look.fill, fillColor: look.fillColor }, behind: true }], "涂阴影", { select: false });
      return;
    }
    const cut = cutAt(spot);
    if (cut) session.change([cut.rest.length ? { kind: "path", key: cut.part.key, path: cut.rest } : { kind: "remove", key: cut.part.key }], "剪掉一截", { select: false });
  };
  /** Where the middle of words goes that begin at a place. */
  const besideOf = ({ at, out }: Writing, words: string): Place => {
    const made = out && session.attempt([{ kind: "label", at, words }]), part = made && session.read(made.tikz).parts.find(({ key }) => made.keys.includes(key));
    if (!out || !part) return at;
    const { x0, y0, x1, y1 } = boxOfPart(part), half = (Math.abs(out.x) * (x1 - x0) + Math.abs(out.y) * (y1 - y0)) / 2;
    return { x: at.x + out.x * half, y: at.y + out.y * half };
  };
  const cutAt = (spot: Place) => { const part = partAt(parts.filter(({ kind, width: wide }) => kind === "path" && wide > 0), spot, reach), found = part && trimmed(part, parts, spot); return found ? { part, ...found } : null; };
  const addLine = (one: FigureLine) => add(traceOf(one, guides, whole), "补上原图的一条线", { dash: one.dashed ? "dashed" : "solid" }, false);
  const mend = (finding: FigureFinding) => {
    if (finding.kind === "missing") addLine(finding.line);
    else if (finding.kind === "extra") session.change([{ kind: "remove", key: finding.key }], "删掉多出的一条线", { select: false });
    else if (finding.kind === "dashes") session.change([{ kind: "look", key: finding.key, look: { dash: finding.dashed ? "dashed" : "solid" } }], finding.dashed ? "改成虚线" : "改成实线", { select: false });
    else session.change(mended(sheet, parts.find(({ key }) => key === finding.key)!, finding.line), "移到原图的位置", { select: false });
  };

  const shown = live ?? sheet, busy = gesture.current !== null && drag !== null;
  /** What a click would do now. */
  const offer = useMemo((): { paths: Path[]; tone: "add" | "cut" | "area"; with: Path[] } | null => {
    if (!aim || disabled || writing) return null;
    if (putting) { const going = gesture.current, pulled = going?.kind === "tool" && away(going.from, aim) > reach, mark = sign(aim, pulled && wide ? going.from : pulled && tool === "angle" ? going.stroke[0] : undefined); return mark && { paths: mark.paths.map(({ path }) => path), tone: "add", with: mark.with }; }
    if (tool === "area") { const region = areaAt(aim); return region ? { paths: [region], tone: "area", with: [] } : null; }
    if (tool === "cut") { const cut = cutAt(aim); return cut && { paths: [cut.cut], tone: "cut", with: [] }; }
    if (!through.length) return null;
    if (tool === "arrow") return { paths: [line(through[0], aim), headOf(through[0], aim, sheet.text)], tone: "add", with: [] };
    return { paths: [tool === "circle" ? circle(through[0], away(through[0], aim)) : tool === "box" ? boxFrom(through[0], aim) : tool === "line" ? line(through[0], aim) : curveThrough([...through, aim], false)], tone: "add", with: [] };
  }, [aim, tool, look, through, nets, parts, disabled, reach, writing]);

  // The same element from the first moment on, as its size is followed.
  if (!view || !size) return <>{null}<div key="stage" ref={stage} className="figure-editor-stage" data-pane="" /></>;
  const d = (path: Path) => drawn(path, view), snap = drag ? drag.snap : aim?.snap, snapAt = snap && onScreen(view, snap);
  const holds = tool === "select" && chosen.length === 1 && !drag && !grips ? holdsOf(chosen[0]) : [], turning = gesture.current?.kind === "grip" ? gesture.current.last : undefined;
  const barBox = chosen.length && !held && !drag && !box && !disabled && !writing && !through.length ? partsBox(chosen) : null;
  const barFor = (box: Box, bar: BarSize): Place => {
    const around = onScreenBox(box, view), { x0, y0, x1, y1 } = around, spot = pointed.current && onScreen(view, pointed.current), others = parts.filter(part => !chosen.includes(part));
    const isNear = spot && spot.x > x0 - REACH && spot.x < x1 + REACH && spot.y > y0 - REACH && spot.y < y1 + REACH, before = barAt.current;
    const stays = before?.view === view && (["x0", "y0", "x1", "y1"] as const).every(side => Math.abs(before.box[side] - around[side]) < REACH);
    const place = barPlace(bar, {
      at: isNear ? spot : { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, own: [...inkOnScreen(chosen, view), ...(grips ? gripsOf(grips).map(({ at }) => at) : [])], others: [...inkOnScreen(others, view), ...found.map(({ at }) => onScreen(view, at))],
      areas: chosen.flatMap(({ outlines }) => outlines.flatMap(({ spots, filled }) => filled ? [spots.map(one => onScreen(view, one))] : [])),
      sight: { x0: EDGE, y0: TOP, x1: size.width - EDGE, y1: size.height - BOTTOM }, last: stays ? before.place : null
    });
    barAt.current = { view, box: around, place };
    return place;
  };
  /** A line lights up as it runs, words as a whole. */
  const lit = (part: TikzPart, className: string) => {
    if (part.kind === "path") return <path key={part.key} className={className} d={d(part.path)} />;
    const { left, top, width: w, height: h } = placed(boxOfPart(part), view);
    return <rect key={part.key} className={`${className} is-words`} x={left - WORDS} y={top - WORDS} width={w + 2 * WORDS} height={h + 2 * WORDS} rx={4} />;
  };
  const cursor = tool === "select" ? hover?.kind === "part" ? "move" : hover?.kind === "grip" ? gripCursor(hover.grip) : hover ? "pointer" : "default" : "crosshair";
  const offered = hover?.kind === "line" ? <path className="is-offered" d={d(pathOfLine(hover.line))} /> : null, offeredAt = hover?.kind === "line" && !drag ? onScreen(view, middleOf(pathOfLine(hover.line))) : null;
  const offeredName = offeredAt ? <span className="figure-editor-snap" style={{ left: offeredAt.x, top: offeredAt.y }}>点一下补上</span> : null;
  const hovered = hover?.kind === "part" && !drag ? (session.selected.includes(hover.part.key) ? [hover.part] : wholeOf(hover.part, parts)).map(part => lit(part, "is-hovered")) : null;
  const picture = original.box ? <img className="figure-editor-original" src={source} alt="" draggable={false} style={placed(original.box, view)} /> : null;

  return <>
    {beside ? <div key="original" className="figure-editor-stage" data-pane="" data-original="" style={hover?.kind === "part" || hover?.kind === "line" ? { cursor: "pointer" } : undefined}
      onPointerDown={pressOriginal} onPointerMove={trackOriginal} onPointerUp={release} onPointerCancel={() => { gesture.current = null; }} onPointerLeave={() => { if (!gesture.current) setHover(null); }}>
      {picture}
      <svg className="figure-editor-overlay" width={size.width} height={size.height} aria-hidden="true">
        {tool === "select" ? found.map(({ finding, path }, i) => finding.kind === "missing" ? <path key={i} className="is-missing" d={d(path)} /> : null) : null}
        {hovered}{offered}
      </svg>
      {offeredName}
    </div> : null}
    <div key="stage" ref={stage} className="figure-editor-stage" data-pane="" style={{ cursor }} onPointerDown={press} onPointerMove={track} onPointerUp={release}
      onPointerCancel={event => { touches.current.delete(event.pointerId); gesture.current = null; clear(); }} onPointerLeave={() => { if (!gesture.current) { setHover(null); setAim(null); } }}
      onDoubleClick={event => {
        if (disabled) return;
        if (tool === "curve") { endCurve(); return; }
        const part = tool === "select" ? partAt(parts, onDrawing(view, screenOf(event)), reach) : null;
        if (part?.kind === "label") reworded(part);
        else if (part) session.setSelected(parts.filter(({ shape }) => shape === part.shape).map(({ key }) => key));
      }}>
      {under && picture ? <div className="figure-editor-under">{picture}</div> : null}
      {/* Under the drawing, so that what is selected keeps its color. */}
      <svg className="figure-editor-overlay" width={size.width} height={size.height} aria-hidden="true">
        {!drag ? chosen.map(part => lit(part, "is-selected")) : live ? drag.paths.map((path, i) => <path key={i} className="is-selected" d={d(path)} />) : null}
      </svg>
      <FigureDrawing svg={shown.svg} frame={shown.frame} view={view} />
      <svg className="figure-editor-overlay" width={size.width} height={size.height} aria-hidden="true">
        {tool === "select" && !busy ? found.map(({ finding, path }, i) => <path key={i} className={finding.kind === "extra" ? "is-extra" : "is-missing"} d={d(path)} />) : null}
        {hovered}{offered}
        {hover?.kind === "corner" && !drag ? <>
          {hover.corner.held.map(({ key, end }) => { const part = parts.find(one => one.key === key); return part ? <path key={key + end} className="is-hovered" d={d(part.path)} /> : null; })}
          <circle className="is-held" cx={onScreen(view, hover.corner.at).x} cy={onScreen(view, hover.corner.at).y} r={6} />
        </> : null}
        {drag && !live ? drag.paths.map((path, i) => <path key={i} className="is-new" d={d(path)} />) : null}
        {[...(snap?.with ?? []), ...(offer?.with ?? [])].map((path, i) => <path key={i} className="is-lit" d={d(path)} />)}
        {offer?.paths.map((path, i) => <path key={i} className={offer.tone === "cut" ? "is-cut" : offer.tone === "area" ? "is-area" : "is-new"} d={d(path)} />)}
        {stroke.length > 1 ? <path className="is-new" d={d(stroke.map((to, i) => ({ type: i ? "L" : "M", to })))} /> : null}
        {tool === "curve" ? through.map((spot, i) => <circle key={i} className="is-hold" cx={onScreen(view, spot).x} cy={onScreen(view, spot).y} r={3.5} />) : null}
        {holds.map((hold, i) => <circle key={i} className="is-hold" data-kind={hold.kind} data-head={hold.kind === "end" && chosen[0].arrows?.[hold.end] || undefined} cx={onScreen(view, hold.at).x} cy={onScreen(view, hold.at).y} r={hold.kind === "center" ? 3.5 : hold.kind === "end" && chosen[0].arrows?.[hold.end] ? 9 : 5} />)}
        {grips && !drag && !box ? <>
          <rect className="is-frame" x={grips.x0} y={grips.y0} width={grips.x1 - grips.x0} height={grips.y1 - grips.y0} />
          {gripsOf(grips).map(({ grip, at }, i) => grip === "turn" ? <g key={i} className="is-turn"><circle cx={at.x} cy={at.y} r={9} /><RotateCw x={at.x - 6} y={at.y - 6} size={12} strokeWidth={2.4} /></g> : <circle key={i} className="is-hold" cx={at.x} cy={at.y} r={4.5} />)}
        </> : null}
        {snapAt && snap ? <circle className={["end", "crossing", "center", "middle"].includes(snap.kind) ? "is-spot" : "is-on"} cx={snapAt.x} cy={snapAt.y} r={["end", "crossing", "center", "middle"].includes(snap.kind) ? 9 : 4} /> : null}
        {box ? <rect className="is-box" {...(({ left, top, width: w, height: h }) => ({ x: left, y: top, width: w, height: h }))(placed(box, view))} /> : null}
      </svg>
      {snapAt && snap ? <span className="figure-editor-snap" style={{ left: snapAt.x, top: snapAt.y }}>{SNAP_NAMES[snap.kind]}</span> : null}
      {turning ? <span className="figure-editor-snap" style={{ left: onScreen(view, turning.at).x, top: onScreen(view, turning.at).y }}>{turning.said}</span> : null}
      {beside ? null : offeredName}
      {tool === "select" && !drag && !box && !disabled && !writing ? found.map(({ finding, at }, i) => {
        const spot = onScreen(view, at), { title, Icon } = MENDS[finding.kind];
        return <span key={i} className="figure-editor-finding" data-kind={finding.kind} style={{ left: spot.x, top: spot.y }} onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
          <button type="button" title={title} aria-label={title} onClick={() => mend(finding)}><Icon size={14} strokeWidth={2.4} /></button>
          <button type="button" className="dismiss" title="这里没有错" aria-label="这里没有错" onClick={() => onDismiss(at)}><X size={11} strokeWidth={2.4} /></button>
        </span>;
      }) : null}
      {barBox ? <FigureSelectionBar sheet={sheet} parts={chosen} originals={under ? [...lacking, ...shifted] : []} width={width} onChange={(changes, said) => session.change(changes, said)} onReword={reworded} onSelect={keys => session.setSelected(keys)} place={bar => barFor(barBox, bar)}
        onCopy={() => session.change(chosen.map(({ key }) => ({ kind: "copy", key, by: { x: 1.2 * sheet.text, y: 1.2 * sheet.text } })), "复制一份")} /> : null}
      {writing ? <FigureWordsField key={`${writing.at.x},${writing.at.y}`} at={onScreen(view, writing.at)} size={sheet.text * view.k} initial={writing.initial} placeholder="文字"
        onDone={() => { setWriting(null); onFocus(); }}
        onSubmit={words => {
          const made = writing.key ? session.change([{ kind: "words", key: writing.key, words }], `改文字 ${words.slice(0, 12)}`) : session.change([{ kind: "label", at: besideOf(writing, words), words, color: look.color }], `添文字 ${words.slice(0, 12)}`, { select: tool === "label" && !again });
          if (made && tool === "label" && !again) onDrawn();
          return made;
        }} /> : null}
    </div>
  </>;
}

const MENDS: Record<FigureFinding["kind"], { title: string; Icon: typeof Plus }> = {
  missing: { title: "原图这里有一条线，点一下补上", Icon: Plus }, extra: { title: "原图没有这条线，点一下删掉", Icon: Minus },
  moved: { title: "原图的这条线在旁边，点一下移过去", Icon: ArrowLeftRight }, dashes: { title: "虚线、实线和原图不同，点一下改过来", Icon: Minus }
};
function pathOf(finding: FigureFinding, parts: readonly TikzPart[]): Path {
  return finding.kind === "missing" || finding.kind === "moved" ? pathOfLine(finding.line) : parts.find(({ key }) => key === finding.key)?.path ?? [];
}
