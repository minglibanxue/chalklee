import { OutlineRows } from "./OutlineRows";
import { List, ListFilter } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { OutlineItem } from "../viewers/types";
import { AppSelect } from "../ui/AppSelect";
import { titleWithMath } from "../ui/titleMath";
import { SidebarOverlayScrollArea } from "../ui/SidebarOverlayScrollArea";
import { outlineAtDepth, outlineDepthChoice, outlineDepthChoices, useOutlineDepth } from "./outlineDepth";

interface QuestionRailProps {
  /** The paper's scroll area; the rail floats over its right edge. */
  scroller: HTMLElement | null;
  outline: OutlineItem[];
  /** Questions of the open file that sit in the basket; the outline marks their numbers. */
  basketQuestionIds?: ReadonlySet<string>;
  currentQuestionId: string | null;
  /** A Markdown file counts its headings from 标题 1, with no 大标题 above them. */
  markdown?: boolean;
  onOutline(item: OutlineItem): void | Promise<void>;
}

const OPEN_DELAY_MS = 90;
const CLOSE_DELAY_MS = 220;
const RAIL_INSET_PX = 24;
const HEADING_WEIGHT = 1.6;
/** A 2px line and a 2px gap: tighter, a long document's lines read as a grey band rather than a structure. */
const MIN_STEP = 4;
/** Controls a question puts near the paper's right edge while active; the rail gives way if they overlap. */
const PICTURE_CONTROLS = ".chalklee-image-tools, .chalklee-image-resize-controls";
const CONTROL_TARGET = `.chalklee-question-add, .chalklee-question-bar, ${PICTURE_CONTROLS}`;
const MARGIN_CONTROLS = `.chalklee-question-add, .chalklee-question-object:is(.is-editing, .selected, .menu-open) > .chalklee-question-object-head > .chalklee-question-bar, ${PICTURE_CONTROLS}`;
const EMPTY_OUTLINE_IDS: ReadonlySet<string> = new Set();

interface RailMeasurement {
  scroller: HTMLElement;
  outline: readonly OutlineItem[];
  inView: ReadonlySet<string>;
  yielding: boolean;
}

/**
 * The outline as a column of short lines on the paper's right edge: headings long, questions short, the part in view
 * darker and the selected question in the accent colour. Pointing at it opens the whole outline beside it, so moving
 * around the paper never takes the properties out of the right pane. Where a question's own margin controls come
 * over it, the rail fades out of their way until they go. The teacher can keep both to the headings, or to the upper
 * levels of them; a line then stands for everything under its heading.
 */
export function QuestionRail({ scroller, outline, basketQuestionIds, currentQuestionId, markdown = false, onOutline }: QuestionRailProps) {
  const host = scroller?.parentElement ?? null;
  const [open, setOpen] = useState(false);
  const [openedPapers] = useState(() => new WeakSet<HTMLElement>());
  const [depth, setDepth] = useOutlineDepth();
  const choices = useMemo(() => outlineDepthChoices(outline, markdown), [outline, markdown]);
  const choice = outlineDepthChoice(choices, depth, markdown);
  const shown = useMemo(() => outlineAtDepth(outline, choice), [outline, choice]);
  // A list of headings alone is stepped in by level; among question numbers they keep one edge.
  const steps = useMemo(() => shown.some(item => item.kind === "question") ? null
    : [...new Set(shown.map(item => item.level))].sort((a, b) => a - b), [shown]);
  // Changing tabs moves the portal. Build the outline list the first time it opens on that paper.
  const windowed = shown.length > 300;
  const showEntries = open || (!windowed && Boolean(scroller && openedPapers.has(scroller)));
  const [status, setStatus] = useState("");
  const navigation = useRef(0);
  useEffect(() => {
    setStatus("");
    return () => { navigation.current++; };
  }, [scroller, open]);
  const navigate = async (item: OutlineItem) => {
    const request = ++navigation.current;
    setStatus("");
    const timer = window.setTimeout(() => {
      if (request === navigation.current) setStatus("正在定位…");
    }, 150);
    try {
      await onOutline(item);
      if (request === navigation.current) setStatus("");
    } catch {
      if (request === navigation.current) setStatus("暂时无法定位，请重试");
    } finally {
      window.clearTimeout(timer);
    }
  };
  useLayoutEffect(() => {
    if (open && scroller) openedPapers.add(scroller);
  }, [open, openedPapers, scroller]);
  const [available, setAvailable] = useState(0);
  const availableRef = useRef(0);
  const outlineRef = useRef(outline);
  const measurementRef = useRef<RailMeasurement | null>(null);
  const scheduleRef = useRef<(() => void) | null>(null);
  const hasOutline = outline.length > 0;
  const marks = useMemo(() => railMarks(shown, available / MIN_STEP || (windowed ? 1 : 0)), [shown, available]);
  const lineById = useMemo(() => {
    const lines = new Map<string, number>();
    marks.forEach((mark, index) => { for (const item of mark.items) lines.set(item.id, index); });
    // What is left out counts for the line of the heading it comes under.
    let under: number | undefined;
    if (shown !== outline) for (const item of outline) {
      const own = lines.get(item.id);
      if (own !== undefined) under = own;
      else if (under !== undefined) lines.set(item.id, under);
    }
    return lines;
  }, [marks, outline, shown]);
  const linesRef = useRef(lineById);
  const step = railStep(available, marks.reduce((sum, mark) => sum + (mark.heading ? HEADING_WEIGHT : 1), 0));
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);
  const hovered = useRef(false);
  const trackRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const restoreTrackFocus = useRef(false);
  // A shorter list keeps the card where it is, under the pointer, until it closes.
  const [keptHeight, setKeptHeight] = useState<number>();
  const cardId = useId();

  const clearTimers = () => {
    if (openTimer.current !== null) window.clearTimeout(openTimer.current);
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    openTimer.current = closeTimer.current = null;
  };
  useEffect(() => clearTimers, []);
  useLayoutEffect(() => {
    if (open) setKeptHeight(undefined);
  }, [open]);
  useLayoutEffect(() => {
    if (open || !restoreTrackFocus.current) return;
    restoreTrackFocus.current = false;
    // The track becomes focusable again after the closed state reaches the DOM.
    trackRef.current?.focus({ preventScroll: true });
  }, [open]);
  const enter = (delay: number) => {
    hovered.current = true;
    clearTimers();
    if (delay) openTimer.current = window.setTimeout(() => setOpen(true), delay);
    else setOpen(true);
  };
  const leave = () => {
    hovered.current = false;
    clearTimers();
    closeTimer.current = window.setTimeout(() => {
      const focused = document.activeElement;
      // Choosing the depth with the pointer leaves the focus on its button, which is no reason to stay open.
      const picked = focused?.closest(".question-rail-depth") && focused.getAttribute("aria-expanded") !== "true" && !focused.matches(":focus-visible");
      if (picked || !cardRef.current?.contains(focused)) setOpen(false);
    }, CLOSE_DELAY_MS);
  };

  useLayoutEffect(() => {
    linesRef.current = lineById;
    outlineRef.current = outline;
    const measured = measurementRef.current;
    const compatible = measured?.scroller === scroller && sameOutlineLocations(measured.outline, outline) ? measured : null;
    paintRailVisibility(trackRef.current, cardRef.current, lineById, compatible);
    if (!compatible) scheduleRef.current?.();
  }, [lineById, outline, scroller, showEntries]);

  useLayoutEffect(() => {
    if (!scroller || !hasOutline) return;
    let frame: number | null = null;
    let index: { outline: readonly OutlineItem[]; elements: OutlineElements } | undefined;
    // Track bars as they mount and unmount. Their parent determines whether they are active.
    const controls = new Set([...scroller.querySelectorAll<HTMLElement>(CONTROL_TARGET)].filter(node => !node.closest(MEASUREMENT)));
    const schedule = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        const outline = outlineRef.current;
        if (index?.outline !== outline) {
          const elements = index && sameOutlineLocations(index.outline, outline) ? index.elements : findOutlineElements(scroller, outline);
          index = { outline, elements };
        }
        const inView = measureOutlineVisibility(scroller, index.elements);
        const height = scroller.clientHeight - RAIL_INSET_PX * 2;
        const track = trackRef.current;
        const active: DOMRect[] = [];
        for (const control of controls) {
          if (control.matches(MARGIN_CONTROLS)) active.push(control.getBoundingClientRect());
        }
        const yielding = Boolean(track && active.length && railYields(track.getBoundingClientRect(), active));
        measurementRef.current = { scroller, outline, inView, yielding };
        // Only line packing affects the React tree. Scroll highlights are paint.
        paintRailVisibility(track, cardRef.current, linesRef.current, measurementRef.current);
        if (availableRef.current !== height) {
          availableRef.current = height;
          setAvailable(height);
        }
      });
    };
    // Coalesce activation, resize, scroll and pagination into one set of reads per frame.
    schedule();
    scheduleRef.current = schedule;
    scroller.addEventListener("scroll", schedule, { passive: true });
    scroller.addEventListener("chalklee:viewport-change", schedule, true);
    scroller.addEventListener("chalklee:pagination-change", schedule, true);
    scroller.addEventListener("chalklee-active-question", schedule, true);
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    resize?.observe(scroller);
    // Text edits can change geometry. Reindex only when navigation targets can change.
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(records => {
      const changed = updateRailTargets(scroller, records, index?.elements, controls);
      // The editor also publishes changed pagination. Other viewer surfaces
      // can resize on text edits alone.
      if (changed || !scroller.querySelector(".chalklee-editor-content")) schedule();
    });
    mutations?.observe(scroller, { childList: true, characterData: true, attributes: true, attributeFilter: ["data-node-id"], attributeOldValue: true, subtree: true });
    return () => {
      scheduleRef.current = null;
      measurementRef.current = null;
      scroller.removeEventListener("scroll", schedule);
      scroller.removeEventListener("chalklee:viewport-change", schedule, true);
      scroller.removeEventListener("chalklee:pagination-change", schedule, true);
      scroller.removeEventListener("chalklee-active-question", schedule, true);
      resize?.disconnect();
      mutations?.disconnect();
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [hasOutline, scroller]);

  if (!host || !outline.length) return null;

  const isCurrent = (item: OutlineItem) => Boolean(item.kind === "question" && currentQuestionId
    && (item.id === currentQuestionId || item.groupId === currentQuestionId || item.childQuestionIds?.includes(currentQuestionId)));
  const inView = measurementRef.current?.inView ?? EMPTY_OUTLINE_IDS;
  const initial = open && windowed ? shown.find(item => inView.has(item.id) && isCurrent(item))
    ?? shown.find(item => item.kind === "question" && inView.has(item.id))
    ?? shown.findLast(item => inView.has(item.id)) : undefined;
  const current = currentQuestionId ? outline.filter(isCurrent) : [];
  const currentLines = new Set(current.map(item => lineById.get(item.id)));
  // With the questions left out, the heading over the selected one stands for it.
  const currentHeading = choice && shown !== outline && current.length
    ? outline.slice(0, outline.indexOf(current[0])).findLast(item => item.kind !== "question" && item.level <= choice.level) : undefined;
  const entry = (item: OutlineItem) => {
    const question = item.kind === "question" ? questionOutlinePresentation(item.label, item.number) : null;
    const level = Math.min(3, Math.max(1, item.level || 1));
    const inBasket = Boolean(question && (basketQuestionIds?.has(item.id) || item.groupId && basketQuestionIds?.has(item.groupId) || item.childQuestionIds?.some(id => basketQuestionIds?.has(id))));
    const tooltip = [item.label, inBasket ? "已在选题篮" : null].filter(Boolean).join("\n");
    return (
      <button
        type="button"
        key={item.id}
        className={`outline-entry level-${level}${question ? " question-entry" : " heading-entry"}${question?.unnumbered ? " is-unnumbered" : ""}${inBasket ? " in-basket" : ""}`}
        data-outline-kind={item.kind ?? "heading"}
        data-outline-id={item.id}
        style={steps ? { "--outline-step": steps.indexOf(item.level) } as CSSProperties : undefined}
        title={tooltip}
        aria-label={question ? tooltip : undefined}
        aria-current={item === currentHeading || isCurrent(item) ? "true" : undefined}
        data-in-view={inView.has(item.id) ? "" : undefined}
        onClick={() => void navigate(item)}
      >
        {question ? <span className="outline-index">{question.index}</span> : null}
        {inBasket ? <i className="outline-basket-dot" aria-hidden="true" /> : null}
        <span className="outline-label">{question ? question.text : markdown ? item.label : titleWithMath(item.label)}</span>
      </button>
    );
  };
  const focusEntry = () => {
    const card = cardRef.current;
    (card?.querySelector<HTMLElement>('.outline-entry[aria-current="true"]') ?? card?.querySelector<HTMLElement>(".question-entry[data-in-view]")
      ?? [...card?.querySelectorAll<HTMLElement>(".outline-entry[data-in-view]") ?? []].at(-1) ?? card?.querySelector<HTMLElement>(".outline-entry"))?.focus();
  };
  const onCardKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    restoreTrackFocus.current = true;
    setOpen(false);
  };

  return createPortal(
    <div className={`question-rail${open ? " is-open" : ""}`} style={{ "--question-rail-step": `${step}px` } as CSSProperties}>
      <button ref={trackRef} type="button" className="question-rail-track" aria-label="章节目录" aria-haspopup="dialog" aria-expanded={open} aria-controls={cardId}
        onMouseEnter={() => enter(OPEN_DELAY_MS)} onMouseLeave={leave}
        onClick={() => { enter(0); window.requestAnimationFrame(focusEntry); }}>
        {marks.map((mark, index) => {
          return <i key={mark.key} className={`question-rail-mark${!mark.heading ? " is-question" : ` is-heading level-${Math.min(3, Math.max(1, mark.level || 1))}`}${currentLines.has(index) ? " is-current" : ""}`} />;
        })}
      </button>
      <div ref={cardRef} id={cardId} className="question-rail-card" role="dialog" aria-label="章节目录"
        style={keptHeight ? { minHeight: `min(${keptHeight}px, calc(100% - 16px))` } : undefined}
        onMouseEnter={() => enter(0)} onMouseLeave={leave} onKeyDown={onCardKeyDown}
        onBlur={event => { if (!hovered.current && !event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}>
        <div className="question-rail-heading">
          <List size={15} aria-hidden="true" /><h2>章节目录</h2>{status && <span role="status">{status}</span>}
          {choice && choices.length > 1 ? <AppSelect className={`question-rail-depth${choice === choices[0] ? "" : " is-active"}`}
            label={`显示：${choice.label}`} title={`显示：${choice.label}`} triggerIcon={<ListFilter size={14} aria-hidden="true" />}
            menuWidth="fit" menuAlign="end" value={String(choice.value)} options={choices.map(({ value, label }) => ({ value: String(value), label }))}
            onChange={value => {
              setKeptHeight(cardRef.current?.offsetHeight);
              setDepth(choices.find(option => String(option.value) === value)!.value);
            }} /> : null}
        </div>
        {showEntries ? <SidebarOverlayScrollArea as="nav" className={`document-outline-tree traditional-outline${steps ? "" : " chalklee-mixed-outline"}`} ariaLabel="当前文档目录">
          {windowed ? <OutlineRows items={shown} initialId={initial?.id}>{entry}</OutlineRows> : shown.map(entry)}
        </SidebarOverlayScrollArea> : null}
      </div>
    </div>,
    host
  );
}

/** The rail gives way when anything in the margin comes within a few pixels of it. */
export function railYields(rail: DOMRect, controls: readonly DOMRect[], gap = 6): boolean {
  return controls.some(control => control.width > 0 && control.height > 0
    && control.left < rail.right + gap && control.right > rail.left - gap
    && control.top < rail.bottom + gap && control.bottom > rail.top - gap);
}

/** Spacing between lines: roomy for a short paper, tighter as questions add up, never so tight they merge. */
export function railStep(available: number, weight: number): number {
  if (weight <= 0 || available <= 0) return 6;
  return Math.max(MIN_STEP, Math.min(6, Math.floor((available / weight) * 2) / 2));
}

/** One line on the rail: a heading or question of its own, or a stretch of the outline sharing a line. */
export interface RailMark { key: string; heading: boolean; level: number; items: OutlineItem[] }

/**
 * The lines for `capacity` question lines of height (a heading counts as a taller one). Every heading and question
 * gets a line while they fit; then neighbouring questions share lines, and then the deepest headings join their
 * section, so a long document keeps lines that can be told apart. Each line stands for one stretch of the paper.
 */
export function railMarks(outline: readonly OutlineItem[], capacity: number): RailMark[] {
  const own = (item: OutlineItem): RailMark => ({ key: item.id, heading: item.kind !== "question", level: item.level, items: [item] });
  const shared = (items: OutlineItem[], lines: number): RailMark[] => Array.from({ length: lines }, (_, line) =>
    items.slice(Math.floor(line * items.length / lines), Math.floor((line + 1) * items.length / lines)))
    .filter(part => part.length).map(part => ({ key: part[0].id, heading: false, level: part[0].level, items: part }));
  const weight = outline.reduce((sum, item) => sum + (item.kind === "question" ? 1 : HEADING_WEIGHT), 0);
  if (!(capacity > 0) || weight <= capacity) return outline.map(own);
  const levels = [...new Set(outline.filter(item => item.kind !== "question").map(item => item.level))].sort((a, b) => a - b);
  for (let keep = levels.length; keep > 0; keep--) {
    const kept = (item: OutlineItem) => item.kind !== "question" && item.level <= levels[keep - 1];
    // The kept headings, and the stretches of everything else between them.
    const parts: (OutlineItem | OutlineItem[])[] = [];
    for (const item of outline) {
      const last = parts.at(-1);
      if (kept(item)) parts.push(item);
      else if (Array.isArray(last)) last.push(item);
      else parts.push([item]);
    }
    const runs = parts.filter((part): part is OutlineItem[] => Array.isArray(part));
    const budget = Math.floor(capacity - (parts.length - runs.length) * HEADING_WEIGHT);
    if (budget < runs.length) continue;
    // A line for every stretch, then the rest in proportion to their length.
    const total = runs.reduce((sum, run) => sum + run.length, 0), spare = budget - runs.length;
    const lines = new Map(runs.map(run => [run, Math.min(run.length, 1 + Math.floor(spare * run.length / total))]));
    let left = budget - [...lines.values()].reduce((sum, count) => sum + count, 0);
    for (const run of [...runs].sort((a, b) => b.length - a.length)) {
      if (left <= 0) break;
      if (lines.get(run)! < run.length) { lines.set(run, lines.get(run)! + 1); left--; }
    }
    return parts.flatMap(part => Array.isArray(part) ? shared(part, lines.get(part)!) : [own(part)]);
  }
  // Not even the top headings fit: the whole outline shares the lines evenly.
  return shared([...outline], Math.max(1, Math.floor(capacity)));
}

function sameOutlineLocations(a: readonly OutlineItem[], b: readonly OutlineItem[]) {
  return a === b || (a.length === b.length && a.every((item, index) => {
    const next = b[index];
    return item.id === next.id && item.blankId === next.blankId && item.groupId === next.groupId
      && item.kind === next.kind && item.level === next.level && item.parentId === next.parentId && item.headingBlock === next.headingBlock;
  }));
}

function paintRailVisibility(
  track: HTMLElement | null, card: HTMLElement | null, lines: ReadonlyMap<string, number>, measured: RailMeasurement | null
) {
  const inView = measured?.inView ?? EMPTY_OUTLINE_IDS;
  track?.parentElement?.toggleAttribute("data-yielding", measured?.yielding ?? false);
  if (track) {
    const lit = new Set<number>();
    for (const id of inView) {
      const line = lines.get(id);
      if (line !== undefined) lit.add(line);
    }
    const children = track.children;
    for (let i = 0; i < children.length; i++) children[i].toggleAttribute("data-in-view", lit.has(i));
  }
  if (card) {
    for (const entry of card.getElementsByClassName("outline-entry")) {
      entry.toggleAttribute("data-in-view", inView.has((entry as HTMLElement).dataset.outlineId!));
    }
  }
}

const MEASUREMENT = "[data-paper-measurement]";
const OUTLINE_TARGET = "[data-node-id]";
// Keep the lookup for the whole paper, but walk only mounted targets on each scroll. One passage
// can stand for several questions, and a node broken across pages can have several mounted pieces.
interface OutlineElements {
  items: Map<string, OutlineItem>;
  headings: OutlineItem[];
  aliases: Map<string, OutlineItem[]>;
  mounted: Map<string, Set<HTMLElement>>;
}

function addTarget(index: OutlineElements, id: string, node: HTMLElement) {
  let pieces = index.mounted.get(id);
  if (!pieces) index.mounted.set(id, pieces = new Set());
  pieces.add(node);
}

function removeTarget(index: OutlineElements, id: string, node: HTMLElement) {
  const pieces = index.mounted.get(id);
  if (!pieces?.delete(node)) return false;
  if (!pieces.size) index.mounted.delete(id);
  return true;
}

function findOutlineElements(scroller: HTMLElement, outline: readonly OutlineItem[]): OutlineElements {
  const index: OutlineElements = { items: new Map(), headings: [], aliases: new Map(), mounted: new Map() };
  for (const item of outline) {
    index.items.set(item.id, item);
    if (item.kind !== "question") index.headings.push(item);
    for (const id of [item.blankId, item.groupId]) {
      if (!id) continue;
      const aliases = index.aliases.get(id);
      if (aliases) aliases.push(item);
      else index.aliases.set(id, [item]);
    }
  }
  for (const element of scroller.querySelectorAll<HTMLElement>(OUTLINE_TARGET)) {
    const id = element.dataset.nodeId;
    if (id && (index.items.has(id) || index.aliases.has(id)) && !element.closest?.(MEASUREMENT)) addTarget(index, id, element);
  }
  return index;
}

// Editing an image, paragraph or formula replaces nodes with their own IDs.
// Reconcile just those subtrees, including nodes moved between two parents
// in the same commit, without rescanning the rest of the book.
function updateRailTargets(scroller: HTMLElement, records: MutationRecord[], elements: OutlineElements | undefined, controls: Set<HTMLElement>) {
  let changed = false;
  const update = (element: HTMLElement) => {
    const id = element.getAttribute("data-node-id");
    const target = id && elements && (elements.items.has(id) || elements.aliases.has(id));
    const control = element.matches(CONTROL_TARGET);
    if (!target && !control) return;
    const present = scroller.contains(element);
    if (target) {
      if (present) addTarget(elements, id, element);
      else removeTarget(elements, id, element);
    }
    if (control) {
      if (present) controls.add(element);
      else controls.delete(element);
    }
    changed = true;
  };
  for (const record of records) {
    if ((record.target as HTMLElement).closest?.(MEASUREMENT)) continue;
    if (record.type === "attributes") {
      const target = record.target as HTMLElement;
      if (record.oldValue && elements && removeTarget(elements, record.oldValue, target)) changed = true;
      update(target);
    } else if (record.type === "childList") {
      for (const node of [...record.removedNodes, ...record.addedNodes]) {
        if (node.nodeType !== 1) continue;
        const element = node as HTMLElement;
        if (element.matches(MEASUREMENT)) continue;
        update(element);
        if (element.childElementCount) {
          for (const child of element.querySelectorAll<HTMLElement>(`${OUTLINE_TARGET}, ${CONTROL_TARGET}`)) update(child);
        }
      }
    }
  }
  return changed;
}

/**
 * Outline entries on screen; a heading counts while anything under it is. A question hidden on the paper because it
 * is answered in its passage (a grammar fill, sentence completion …) counts by its blank, or else by the passage.
 */
export function visibleOutlineIds(scroller: HTMLElement, outline: readonly OutlineItem[]): Set<string> {
  return measureOutlineVisibility(scroller, findOutlineElements(scroller, outline));
}

function measureOutlineVisibility(scroller: HTMLElement, { items, headings, aliases, mounted }: OutlineElements): Set<string> {
  const bounds = scroller.getBoundingClientRect();
  const geometry = new Map<string, { top: number; visible: boolean }>();
  for (const [id, nodes] of mounted) {
    let top = Infinity;
    let visible = false;
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      if (!(rect.height > 0)) continue;
      top = Math.min(top, rect.top);
      visible ||= rect.bottom > bounds.top && rect.top < bounds.bottom;
    }
    if (top < Infinity) geometry.set(id, { top, visible });
  }
  // A section includes ordinary paragraphs and source-page images as well as
  // structured questions. Its heading stays current until the next peer or ancestor.
  // Full papers have no data-paper-from. Stop at the editor root instead of
  // walking every question in search of a missing attribute on each scroll.
  const firstBlock = Number(scroller.querySelector<HTMLElement>(".chalklee-editor-content, [data-paper-from]")?.dataset.paperFrom);
  const sectionsInView = new Set<string>();
  const nextSections: { level: number; top: number }[] = [];
  for (let index = headings.length - 1; index >= 0; index--) {
    const item = headings[index];
    // The currently visible paragraphs can belong to an unmounted section.
    const top = geometry.get(item.id)?.top ?? (item.headingBlock !== undefined && item.headingBlock < firstBlock ? -Infinity : undefined);
    if (top === undefined) continue;
    while (nextSections.length && nextSections.at(-1)!.level > item.level) nextSections.pop();
    const next = nextSections.at(-1);
    if (top < bounds.bottom && (!next || next.top > bounds.top)) sectionsInView.add(item.id);
    nextSections.push({ level: item.level, top });
  }
  const shown = (id: string | undefined) => id ? geometry.get(id)?.visible : undefined;
  const visible = new Set<string>();
  const include = (item: OutlineItem) => {
    for (let id: string | undefined = item.id; id && !visible.has(id); id = items.get(id)?.parentId) visible.add(id);
  };
  for (const heading of headings) if (sectionsInView.has(heading.id)) include(heading);
  for (const [id, rect] of geometry) {
    if (!rect.visible) continue;
    const item = items.get(id);
    if (item) include(item);
    // A visible passage counts only for questions without a more specific box, even if that box is off screen.
    for (const alias of aliases.get(id) ?? []) {
      if (shown(alias.id) ?? shown(alias.blankId) ?? shown(alias.groupId)) include(alias);
    }
  }
  return visible;
}

/** A question's tile shows the number the paper prints for it, 3 or 例1; its line, the start of its words. */
export function questionOutlinePresentation(label: string, number?: string) {
  const [title, ...previewParts] = label.split(" · ");
  const preview = previewParts.join(" · ").trim();
  const index = number?.trim() || title.match(/^第\s*(.+?)\s*题$/)?.[1] || title.match(/^题组\s*(.+)$/)?.[1];
  return {
    // An unnumbered question keeps a tile like the others, marked with a dash instead of a number.
    index: index ?? "–",
    text: preview || title,
    unnumbered: !index
  };
}
