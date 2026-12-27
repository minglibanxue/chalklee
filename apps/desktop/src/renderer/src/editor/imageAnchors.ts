import type { ChalkLeePictureAnchor as Anchor } from "@chalklee/format";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView, type NodeView } from "@tiptap/pm/view";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { changesOnlyPictures } from "./blockContent";
import { placedPictureLine } from "./paragraphEdits";
import { blockDecorationSet } from "./blockDecorations";
import { blocks, ownerOf, picturePagePosition, pictures, picturesInWindow, pictureVisibility, reference, reusePictureReferences, type Block, type Owner } from "./imageTargets";
import { alignPictureFloats } from "./imageFloats";
import { paperRangeOrigin } from "./paperRange";
import { paperViewport } from "./paperViewport";
import { chalkLeeFlowingQuestion, chalkLeeImageFlowFrom, chalkLeeMeasureWithout, reusePictureFlow } from "./imageFlow";
import type { DragPicture, ImagePlacement } from "./imagePlacement";
import { chooseChalkLeeOptionColumns } from "./extensions/optionNodeViews";
import { chalkLeeElementScale } from "./viewport";

const round = (value: number) => Math.round(value * 100) / 100;

function projection(view: EditorView, paper: HTMLElement): ReturnType<typeof picturesInWindow> {
  const doc = view.state.doc;
  const viewport = paperViewport(view);
  const measuring = view.dom.closest("[data-paper-measurement]") && paperRangeOrigin(doc);
  if (!viewport && !measuring) return { visible: pictures(doc), outside: [] };
  const visibility = pictureVisibility(paper);
  if (measuring) return picturesInWindow(measuring.paper, measuring.offset, measuring.offset + doc.content.size, measuring.offset, visibility);
  return picturesInWindow(doc, viewport!.start, viewport!.end, 0, visibility);
}

/** Use the editor's normal image view when only the destination page is mounted.
 * Its portal renders in the visible slot. Edits still resolve the original position. */
function remotePictures(view: EditorView) {
  const mounted = new Map<string, { node: PMNode; pos: number; renderer: NodeView; selected: boolean }>();
  const clear = () => { for (const item of mounted.values()) item.renderer.destroy?.(); mounted.clear(); };
  const sync = (visible: ReturnType<typeof picturesInWindow>["visible"]) => {
    const keep = new Set<string>();
    for (const picture of visible) {
      if (!picture.remote) continue;
      const { node, pos } = picture;
      const id = String(node.attrs.id);
      keep.add(id);
      let item = mounted.get(id);
      if (!item) {
        const create = view.someProp("nodeViews", types => types.image);
        if (!create) continue;
        const renderer = create(node, view, () => mounted.get(id)?.pos, [], DecorationSet.empty);
        item = { node, pos, renderer, selected: false };
        mounted.set(id, item);
      }
      item.pos = pos;
      if (item.node !== node) {
        item.node = node;
        item.renderer.update?.(node, [], DecorationSet.empty);
      }
      const selected = view.state.selection instanceof NodeSelection && view.state.selection.node === node;
      if (selected !== item.selected) {
        item.selected = selected;
        if (selected) item.renderer.selectNode?.();
        else item.renderer.deselectNode?.();
      }
    }
    for (const [id, item] of mounted) if (!keep.has(id)) {
      item.renderer.destroy?.();
      mounted.delete(id);
    }
  };
  return { clear, sync, get active() { return mounted.size > 0; } };
}

function rectAt(view: EditorView, pos: number) {
  const element = view.nodeDOM(pos) as HTMLElement | null;
  return element?.getClientRects?.().length ? element.getBoundingClientRect() : undefined;
}

/** Remember the text at the drop. Blank space on another page stays relative to nearby
 * content there, so it does not store a distance spanning all the intervening pages. */
function anchorAt(view: EditorView, pos: number, y: number, base: number, scale: number, page: PageBounds) {
  let target: Block | undefined, top = base;
  const doc = view.state.doc;
  const root = doc.nodeAt(pos);
  if (root) {
    const rect = rectAt(view, pos);
    if (rect && rect.top <= y && rect.bottom > y) {
      // A drop in the small gap before the first line belongs to that part too. Otherwise
      // hiding a solution would leave an offset hundreds of points below a shortened question.
      let distance = 6 * scale;
      blocks({ node: root, pos }, block => {
        const part = rectAt(view, block.pos);
        if (!part || part.bottom <= page.start || part.top >= page.end) return;
        const gap = Math.max(0, part.top - y, y - part.bottom);
        if (gap > distance) return;
        target = block;
        top = part.top;
        if (block.pos !== pos) distance = gap;
      });
    } else {
      // A question pushed to the next sheet leaves blank space. Keep its
      // picture by the neighbouring block even when the owner is on this page.
      const next = pos + root.nodeSize;
      for (const at of [pos, next]) {
        const node = doc.nodeAt(at);
        const bounds = node && rectAt(view, at);
        if (!node || !bounds || bounds.bottom < page.start || bounds.top > page.end) continue;
        if (chalkLeeFlowingQuestion(node) || node.type.name === "paragraph") {
          target = { node, pos: at };
          top = bounds.top;
          break;
        }
      }
    }
  }
  let textOffset: number | undefined;
  if (target?.node.isTextblock && target.node.content.size) {
    const start = target.pos + 1;
    let lo = 0, hi = target.node.content.size;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (view.coordsAtPos(start + mid).bottom <= y) lo = mid + 1;
      else hi = mid;
    }
    textOffset = lo;
    top = view.coordsAtPos(start + lo).top;
  }
  return { ...target && { blockId: String(target.node.attrs.id) }, ...textOffset != null && { textOffset }, offsetPt: round((y - top) * .75 / scale) };
}

/** A hidden solution only changes the displayed placement. Its saved anchor survives the switch. */
function displayed(view: EditorView, owner: Owner, attrs: PMNode["attrs"], box: DOMRect, scale: number, legacyTop?: number, forceHidden = false) {
  const original: Anchor = attrs.pictureAnchor ?? {
    side: attrs.layout === "wrap-left" ? "left" : "right", insetPt: attrs.insetPt || 0, offsetPt: 0
  };
  const normal = reference(view.state.doc, owner, original);
  const originalBox = normal === owner ? box : normal && rectAt(view, normal.pos);
  // Some earlier placements refer to the entire question, even at a page break in its solution.
  const belowSolution = normal && originalBox && chalkLeeFlowingQuestion(normal.node)
    && original.offsetPt * scale / .75 > originalBox.height + .5
    && normal.node.content.content.some(part => ["questionAnswer", "questionAnalysis"].includes(part.type.name));
  const hidden = forceHidden || !!normal && !originalBox || Boolean(view.dom.closest(".hide-analysis.hide-answers") &&
    (attrs.studentAnchor || belowSolution || legacyTop != null && legacyTop > box.bottom));
  if ((!attrs.pictureAnchor || hidden) && !attrs.studentAnchor) return { anchor: original, hidden, top: box.bottom };
  const anchor: Anchor = hidden && attrs.studentAnchor || original;
  const block = anchor === original ? normal : reference(view.state.doc, owner, anchor);
  const rect = block === normal ? originalBox : block === owner ? box : block && rectAt(view, block.pos);
  const fallback = () => owner.body ? box.top : rectAt(view, owner.pos + 1)?.bottom ?? box.top;
  if (!rect || !block) return { anchor, hidden, top: hidden ? box.bottom : fallback() };
  const top = anchor.textOffset != null && block.node.isTextblock
    ? view.coordsAtPos(block.pos + 1 + Math.min(block.node.content.size, anchor.textOffset)).top : rect.top;
  return { anchor, hidden, top: top + anchor.offsetPt * scale / .75 };
}

/** Resolve the sheet from the drop, independently of the picture's place in the document.
 * The paper's minimum height includes every paginated sheet, even when only a few are mounted. */
export function pageAtHeight(paper: HTMLElement, scale: number, bounds: "body" | "sheet" = "body") {
  const style = getComputedStyle(paper);
  const page = parseFloat(style.getPropertyValue("--chalklee-page-height"));
  const area = bounds === "sheet" ? page : parseFloat(style.getPropertyValue("--chalklee-page-content-height"));
  const margin = bounds === "sheet" ? 0 : parseFloat(style.getPropertyValue("--chalklee-page-top-margin")) || 0;
  if (!(page > 0 && area > 0)) return () => ({ start: -Infinity, end: Infinity });
  const rect = paper.getBoundingClientRect();
  const pitch = page + DOCUMENT_PAGE_GAP_PX;
  const height = parseFloat(style.minHeight) || rect.height / scale;
  const last = Math.max(0, Math.round((height - page) / pitch));
  return (y: number) => {
    const index = Math.round(((y - rect.top) / scale - margin - area / 2) / pitch);
    const start = rect.top + (Math.min(last, Math.max(0, index)) * pitch + margin) * scale;
    return { start, end: start + area * scale };
  };
}

type PageBounds = ReturnType<ReturnType<typeof pageAtHeight>>;

function clampToPage(page: PageBounds, top: number, height: number) {
  return Math.max(page.start, Math.min(top, page.end - height));
}

/** Start the float just before the content at this height. Its slot never changes ownership. */
function slotAt(view: EditorView, owner: Owner, y: number, band?: { min: number; max: number }) {
  const doc = view.state.doc;
  const viewport = paperViewport(view);
  let index = doc.resolve(owner.pos).index(0), pos = owner.pos;

  while (index > (viewport?.from ?? 0) && (rectAt(view, pos)?.top ?? Infinity) > y + .5) {
    pos -= doc.child(--index).nodeSize;
  }
  // Start on the destination sheet, past any intervening page breaks, headings and page gaps.
  let next = pos + doc.child(index).nodeSize;
  for (let i = index + 1; i < (viewport?.to ?? doc.childCount); i++) {
    const rect = owner.body && next === owner.pos ? undefined : rectAt(view, next);
    if (rect) {
      if (rect.top > y + .5) break;
      index = i;
      pos = next;
    }
    next += doc.child(i).nodeSize;
  }
  const block = doc.child(index);
  if (!chalkLeeFlowingQuestion(block)) return pos;
  // Below the question, start at its end. A later question may move to the next page independently.
  const box = rectAt(view, pos);
  if (box && y >= box.bottom - .5) return pos + block.nodeSize - 1;
  if (band && box) { band.min = box.top - .5; band.max = box.bottom - .5; }
  let at = pos + 1;
  block.forEach((_, offset) => {
    if (!offset) return;
    const start = pos + 1 + offset;
    const part = rectAt(view, start);
    if (!part) return;
    if (part.top <= y + .5) {
      if (band) band.min = Math.max(band.min, part.top - .5);
      at = start;
    } else if (band) band.max = Math.min(band.max, part.top - .5);
  });
  return at;
}

export function anchoredHolder(slot: HTMLElement, anchor: Pick<Anchor, "side" | "insetPt">, drop: number) {
  if (slot.dataset.pictureSide !== anchor.side) {
    slot.dataset.imageFree = anchor.side === "left" ? "left" : "right";
    slot.dataset.pictureSide = anchor.side;
  }
  slot.style.setProperty("--chalklee-image-drop", Math.max(0, drop) + "px");
  slot.style.setProperty("--chalklee-picture-inset", anchor.insetPt + "pt");
}

type PictureGroup = { slots: HTMLElement[]; flow: number[] };

// Two pictures anchored to the same line can each displace the other's
// reference (for example, both can push down a row of options). Measure
// that line with the whole group out of flow, then let the floats clear.
function pictureGroups(view: EditorView, visible: ReturnType<typeof projection>["visible"], hosts: Map<string, HTMLElement>, current: DecorationSet) {
  const viewport = paperViewport(view);
  const marks = current.find(viewport?.start, viewport?.end, spec => spec.flowFor);
  if (visible.length < 2 && !marks.length) return;
  const groups = new Map<string, PictureGroup>();
  const byPicture = new Map<string, PictureGroup>();
  for (const { node, owner, hidden, pos, remote } of visible) {
    const { id, pictureAnchor, studentAnchor } = node.attrs;
    const slot = hosts.get(id);
    const student = hidden ?? (slot?.dataset.studentPlacement === "true");
    const anchor: Anchor | undefined = student ? studentAnchor : pictureAnchor;
    if (!anchor && !student) continue;
    const target = anchor?.blockId ?? owner.node.attrs.id;
    if (!target) continue;
    const key = (anchor?.textOffset ?? "") + ":" + target;
    let group = groups.get(key);
    if (!group) groups.set(key, group = { slots: [], flow: [] });
    if (slot) group.slots.push(slot);
    // Until its portal mounts, the picture still occupies its original block.
    if (!remote && !slot?.firstElementChild) {
      const block = view.nodeDOM(pos) as HTMLElement | null;
      if (block) group.slots.push(block);
    }
    byPicture.set(id, group);
  }
  // A cross-question float can switch the preceding question from flex to
  // block layout. Hiding the picture alone would still measure the wrapping
  // it introduced. Keep any flow needed by a different group of pictures.
  const owners = new Map<number, PictureGroup | null>();
  for (const { from, spec } of marks) {
    const group = byPicture.get(spec.flowFor);
    if (!group) continue;
    const prior = owners.get(from);
    owners.set(from, prior === undefined || prior === group ? group : null);
  }
  for (const [pos, group] of owners) group?.flow.push(pos);
  return byPicture;
}

function withPictureRemoved<T>(view: EditorView, pos: number | undefined, slot: HTMLElement | null, measure: () => T, group?: PictureGroup) {
  let result!: T;
  chalkLeeMeasureWithout(view, pos, () => {
    // Removing the figure alone leaves the narrower column count from the last layout. Measure
    // the nearby options at their natural width too, or a picture above its question can oscillate.
    // Avoid an intermediate layout between hiding the source and hiding its float
    // when there are no constrained option groups to restore.
    const candidates = view.dom.querySelectorAll<HTMLElement>('[data-image-flow] [data-auto-columns]:not([data-auto-columns="4"])');
    const groups: HTMLElement[] = [];
    if (candidates.length) {
      const paper = view.dom.closest(".chalklee-paper");
      const reach = paper ? parseFloat(getComputedStyle(paper).getPropertyValue("--chalklee-page-height")) * chalkLeeElementScale(paper) : 0;
      const origin = (slot ?? (pos != null ? view.nodeDOM(pos)?.parentElement : undefined))?.getBoundingClientRect().top;
      if (origin != null) for (const group of candidates) {
        if (Math.abs(group.getBoundingClientRect().top - origin) < reach) groups.push(group);
      }
    }
    const columns = groups.map(group => group.dataset.autoColumns);
    const others = group && group.slots.length > 1 ? group.slots.filter(other => other !== slot && !other.style.display) : [];
    for (const other of others) other.style.display = "none";
    if (slot) slot.style.display = "none";
    const restore: [HTMLElement, string][] = [];
    try {
      if (group) for (const at of group.flow) {
        const block = view.nodeDOM(at) as HTMLElement | null;
        if (!block?.dataset?.imageFlow) continue;
        restore.push([block, block.dataset.imageFlow]);
        delete block.dataset.imageFlow;
      }
      if (groups.length) chooseChalkLeeOptionColumns(groups);
      result = measure();
    } finally {
      for (const [block, mode] of restore) block.dataset.imageFlow = mode;
      groups.forEach((group, index) => { group.dataset.autoColumns = columns[index]; });
      if (slot) slot.style.display = "";
      for (const other of others) other.style.display = "";
    }
  });
  return result;
}

/** Drag and arrow keys both start with an actual rectangle on the sheet. */
export function paperPictureDrop(view: EditorView, paper: HTMLElement, source: Block, pos: number, x: number, y: number, size: DragPicture, snap: boolean) {
  let owner = ownerOf(view.state.doc, pos);
  if (!owner || !size.width) return null;
  const viewport = paperViewport(view);
  const dragging = viewport?.draggedPicture?.id === source.node.attrs.id ? viewport?.draggedPicture : undefined;
  const remote = viewport && (pos < viewport.start || pos >= viewport.end);
  if (remote) {
    if (dragging) {
      // The source and its saved anchor can both be offscreen. Start hit testing
      // from the mounted window, keeping the document position of the source.
      let start = viewport.start;
      for (let i = viewport.from; i < viewport.to; i++) {
        const node = view.state.doc.child(i);
        if (rectAt(view, start)) { owner = { node, pos: start, body: owner.body }; break; }
        start += node.nodeSize;
      }
    } else {
      const standing = projection(view, paper).visible.find(item => item.node === source.node);
      if (!standing) return null;
      owner = standing.owner;
    }
  }
  const scale = chalkLeeElementScale(paper);
  const bounds = view.dom.getBoundingClientRect();
  const width = Math.min(size.width, bounds.width), height = size.height * width / size.width;
  const room = bounds.width - width;
  const pageAt = pageAtHeight(paper, scale);
  const fit = (x: number, y: number) => {
    let left = Math.min(room, Math.max(0, x - bounds.left - (size.grabX ?? .5) * width));
    if (snap) for (const edge of [0, room / 2, room]) if (Math.abs(edge - left) < 5) { left = edge; break; }
    const side: Anchor["side"] = Math.abs(left - room / 2) < .01 ? "center" : left < room / 2 ? "left" : "right";
    const insetPt = side === "center" ? 0 : round(Math.min(left, room - left) * .75 / scale);
    const desired = y - (size.grabY ?? .5) * height;
    const page = pageAt(snap ? y : desired + height / 2);
    return { side, insetPt, page, left: bounds.left + left, top: clampToPage(page, desired, height) };
  };
  const original = rectAt(view, owner.pos);
  if (!original) return null;
  const placed = view.dom.querySelector<HTMLElement>(`.chalklee-image-lift[data-chalklee-image-slot="${CSS.escape(source.node.attrs.id)}"]`);
  if (!snap && placed && source.node.attrs.pictureAnchor) {
    const student = placed.dataset.studentPlacement === "true";
    const original: Anchor = student ? source.node.attrs.studentAnchor : source.node.attrs.pictureAnchor;
    const current = placed.querySelector("img")?.getBoundingClientRect();
    const { side, insetPt, left, top } = fit(x, y);
    // A horizontal nudge must keep the very same character, even when a line now wraps differently.
    if (original && current && Math.abs(current.top - top) < .1) {
      const placement: ImagePlacement = {
        layout: side === "left" ? "wrap-left" : "wrap-right", textAlign: side, insetPt,
        offsetYPt: source.node.attrs.offsetYPt || 0, free: true, student, anchor: { ...original, side, insetPt }
      };
      return { drop: { kind: "place" as const, pos, placement },
        hint: { kind: "box" as const, box: { left, top, width, height } }, moveWithinRegion: undefined };
    }
  }
  return withPictureRemoved(view, remote ? undefined : pos, placed, () => {
    // The previous preview may have shortened a page gap. Hit-test only
    // after restoring the following sheet to its actual position.
    if (dragging) viewport?.alignPreview?.();
    const home = rectAt(view, owner.pos) ?? original;
    const { page, left, top, side, insetPt } = fit(x, y);
    // While the pointer stays in the same region the float starts at the same place. Only
    // its margins need changing. A release always finds the exact text in the unwrapped flow.
    const band = { min: Infinity, max: -Infinity };
    const slot = slotAt(view, owner, top, snap ? band : undefined);
    // Floats sharing a slot clear one another in vertical order. Insert the
    // preview between the same neighbours as the permanent picture. Crossing
    // a neighbour changes that order even within the same paragraph.
    let slotOrder = 0;
    const neighbours = anchorKey.getState(view.state)?.find(slot, slot, spec => spec.pictureId && spec.pictureId !== source.node.attrs.id);
    for (const other of neighbours ?? []) {
      const holder = pictureLayouts.get(view)?.hosts.get(other.spec.pictureId);
      if (!holder?.isConnected) continue;
      const y = holder.getBoundingClientRect().top + (parseFloat(holder.style.getPropertyValue("--chalklee-image-drop")) || 0) * scale;
      if (y < top) {
        slotOrder = Math.max(slotOrder, other.spec.side + .5);
        band.min = Math.max(band.min, y);
      } else band.max = Math.min(band.max, y);
    }
    const moveWithinRegion = band.min < band.max ? (x: number, y: number) => {
      const next = fit(x, y);
      return next.top >= band.min && next.top < band.max && next.page.start === page.start ? next : null;
    } : undefined;
    const $slot = view.state.doc.resolve(slot);
    const rootPos = $slot.depth ? $slot.before(1) : slot;
    const target = owner.body && snap ? rootPos : pos;
    const origin = owner.body && target !== pos ? rectAt(view, target)?.top ?? home.top : home.top;
    const anchor: Anchor = { side, insetPt, ...anchorAt(view, rootPos, top, origin, scale, page) };
    const student = dragging ? dragging.student : source.node.attrs.pictureAnchor
      ? displayed(view, owner, source.node.attrs, home, scale).hidden
      : Boolean(source.node.attrs.freeFloat && view.dom.querySelector(`[data-chalklee-image-slot="${CSS.escape(source.node.attrs.id)}"][data-student-placement="true"]`));
    const placement: ImagePlacement = {
      layout: side === "left" ? "wrap-left" : "wrap-right", textAlign: side, insetPt,
      offsetYPt: Math.max(0, round((top - home.top) * .75 / scale)), free: true, anchor, student, slot, slotOrder,
      paperTop: (top - paper.getBoundingClientRect().top) / scale
    };
    return { drop: { kind: "place" as const, pos: target, placement },
      hint: { kind: "box" as const, box: { left, top, width, height } }, moveWithinRegion };
  });
}

// Removing the old float can change the page breaks *before* the destination. Keep the drop on
// the chosen sheet until pagination reflects that removal, then identify the line beside it.
type PendingDrop = { doc: PMNode; id: string; anchor: Anchor; top: number; paginated: boolean; seeded?: boolean };
const pendingDrops = new WeakMap<EditorView, PendingDrop>();
export function rememberPictureDrop(view: EditorView, tr: Transaction, id: string, placement: ImagePlacement, distance?: number) {
  if (placement.paperTop == null || !placement.anchor) return;
  const { doc } = tr;
  const pending: PendingDrop = { doc, id, anchor: placement.anchor, top: placement.paperTop, paginated: false };
  pendingDrops.set(view, pending);
  // Keep the preview slot through an in-place move or removal of a
  // single-image paragraph. Other structural edits need new geometry.
  if (placement.slot == null || distance == null || !Number.isFinite(distance)) return;
  const viewport = paperViewport(view), layout = pictureLayouts.get(view);
  if (!viewport || !layout) return;
  const local = tr.selection.from >= viewport.start && tr.selection.from < viewport.end;
  const inPlace = changesOnlyPictures(tr);
  if (local && !inPlace && (!placedPictureLine(tr) || tr.mapping.mapResult(placement.slot).deletedAcross)) return;
  const existing = anchorKey.getState(view.state);
  if (!existing) return;
  const at = tr.mapping.map(placement.slot);
  const holder = layout.hosts.get(id);
  let marks = existing.map(tr.mapping, doc).find();
  if (marks.some(mark => mark.spec.pictureId === id)) {
    // Only carry an existing host through a plain in-place move. Let layout
    // rebuild a shared row, a student fallback or a run spanning sections.
    if (!local || !holder?.isConnected || holder.hasAttribute("data-picture-fallback") ||
      holder.hasAttribute("data-picture-together") || marks.some(mark => !mark.spec.pictureId && !mark.spec.outside)) return;
    marks = marks.filter(mark => mark.spec.pictureId !== id);
    anchoredHolder(holder, placement.anchor, distance);
  }
  const slot = layout.widget(id, at, placement.anchor, distance, placement.slotOrder);
  // The new slot needs the flow before the editor applies this transaction.
  if (inPlace) reusePictureFlow(tr.before, doc);
  tr.setMeta(anchorKey, blockDecorationSet(doc, [...marks, slot, ...chalkLeeImageFlowFrom(doc, at, undefined, id)]));
  pending.seeded = true;
}

// A teacher comparing the two versions should not lose the selected picture when the
// preceding solutions disappear. Never pull back a picture the teacher has scrolled past.
type PicturePin = { id: string; top: number; scroll: number; paginated: boolean; waiting: boolean; stop(): void };
const pinned = new WeakMap<EditorView, PicturePin>();
function pinSelectedPicture(view: EditorView) {
  pinned.get(view)?.stop();
  const { selection } = view.state;
  if (!(selection instanceof NodeSelection) || !selection.node.attrs.pictureAnchor) return;
  const id: string = selection.node.attrs.id;
  const image = view.dom.querySelector(`[data-chalklee-image-slot="${CSS.escape(id)}"] img`);
  const scroller = view.dom.closest<HTMLElement>(".chalklee-editor-scroll");
  if (!image || !scroller) return;
  const bounds = scroller.getBoundingClientRect(), rect = image.getBoundingClientRect();
  if (rect.height && rect.bottom > bounds.top && rect.top < bounds.bottom) {
    const controller = new AbortController();
    const viewport = paperViewport(view);
    const stop = () => {
      controller.abort();
      pinned.delete(view);
      if (viewport) viewport.followedPicture = undefined;
    };
    if (viewport) viewport.followedPicture = {
      ready: false,
      position: () => picturePagePosition(view.state.doc, view.state.selection.from, pictureVisibility(view.dom.closest(".chalklee-paper")))
    };
    for (const type of ["wheel", "pointerdown", "keydown"]) {
      scroller.addEventListener(type, stop, { capture: true, passive: true, signal: controller.signal });
    }
    pinned.set(view, { id, top: rect.top, scroll: scroller.scrollTop, paginated: false, waiting: !!viewport, stop });
    return { scroller, signal: controller.signal };
  }
}

/** Show either the old or the newly laid out sheet. Intermediate frames can
 * contain the other version's page breaks and no picture at all. Scope the
 * snapshot to the paper, and release it immediately on input or a slow layout. */
export function followSelectedPicture(view: EditorView, change: () => void) {
  const pin = pinSelectedPicture(view);
  if (!pin || !paperViewport(view)) return change();
  const scroller = pin.scroller as HTMLElement & { startViewTransition?(update: () => Promise<void>): ViewTransition };
  if (!scroller.startViewTransition) return change();
  const settled = new Promise<void>(resolve => {
    const timer = window.setTimeout(resolve, 500);
    pin.signal.addEventListener("abort", () => { window.clearTimeout(timer); resolve(); }, { once: true });
  });
  const transition = scroller.startViewTransition(async () => {
    if (view.isDestroyed) return;
    change();
    await settled;
  });
  // No fade or motion between versions. A subsequent switch can supersede this one.
  void transition.ready.then(() => transition.skipTransition(), () => {});
}

type PicturePlan = { id: string; at: number; ownerPos: number; student: boolean; fallback?: boolean; anchor: Anchor; top: number };

// Different floats, page gaps and custom styles can still move one another.
// Remember only transitions that actually changed this view. Seeing the same
// placement request from the same starting geometry again closes a cycle.
// A new measurement can proceed as soon as any of its inputs change.
function pictureLayoutSteps() {
  let inputs: unknown[] = [];
  const steps: string[] = [];
  return {
    repeats(next: unknown[], step: string) {
      if (next.some((value, i) => inputs[i] !== value)) {
        inputs = next;
        steps.length = 0;
      }
      return steps.includes(step);
    },
    applied(step: string) {
      if (steps.length === 8) steps.shift();
      steps.push(step);
    },
    reset() { steps.length = 0; inputs = []; }
  };
}

// A preceding edit often just translates a complete question. Its own float still fits at the same
// distance from its reference. Reuse only a placement local to that question, never a fallback,
// a page-edge correction or a placement relative to another question.
type LocalPlacement = { owner: PMNode; signature: number[]; mode: string; offset: number; at: number };

function placementGeometry(box: DOMRect, slot: HTMLElement, target: DOMRect, height: number, scale: number) {
  const start = slot.getBoundingClientRect().top - box.top;
  const drop = parseFloat(slot.style.getPropertyValue("--chalklee-image-drop"));
  return { offset: start + drop * scale, signature: [scale, box.width, box.height, start,
    target.top - box.top, target.width, target.height, height] };
}

const anchorKey = new PluginKey<DecorationSet>("chalkLeePictureAnchors");
type MeasuredSlot = { owner: PMNode; mode: string; offset: number; drop: number };
const measuredSlots = new WeakMap<PMNode, MeasuredSlot>();
const pictureLayouts = new WeakMap<EditorView, {
  settle(): void;
  hosts: ReadonlyMap<string, HTMLElement>;
  widget(id: string, at: number, anchor: Anchor, drop: number, side?: number): Decoration;
  restore(start: number, end: number): DecorationSet | undefined;
}>();

/** A jump can mount the slot and its picture together. Render straight into
 * that slot so the first hit test never sees the picture back in its stem. */
export function mountedPictureSlot(view: EditorView, id: string) {
  const slot = pictureLayouts.get(view)?.hosts.get(id);
  return slot?.isConnected ? slot : null;
}

/** Resolve preview measurements after images load. In the visible editor only
 * a pending drop needs to follow new page gaps before the next paint. */
export function settleMeasuredPictures(view: EditorView) {
  pictureLayouts.get(view)?.settle();
}

/** Seed new local slots when their questions are mounted. A normal
 * geometry pass still checks them against the actual page boundaries. */
export function measuredPictureSlots(view: EditorView, start: number, end: number) {
  const set = pictureLayouts.get(view)?.restore(start, end);
  return set && view.state.tr.setMeta(anchorKey, set).setMeta("addToHistory", false);
}

/** Each view measures its own visible text. A widget only hosts the image, never a second copy of its data. */
export function pictureAnchorPlugin() {
  const reveal = new WeakMap<EditorView, PMNode>();
  return new Plugin<DecorationSet>({
    key: anchorKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, previous) {
        if (tr.docChanged && changesOnlyPictures(tr)) {
          reusePictureReferences(tr.before, tr.doc);
          reusePictureFlow(tr.before, tr.doc);
        } else if (placedPictureLine(tr)) {
          reusePictureReferences(tr.before, tr.doc, tr.steps[0].getMap());
        }
        return tr.getMeta(anchorKey) ?? (tr.docChanged ? previous.map(tr.mapping, tr.doc) : previous);
      }
    },
    props: {
      decorations: state => anchorKey.getState(state),
      // On undo and redo, reveal the restored picture rather than its empty node in the stem.
      handleScrollToSelection(view) {
        const { selection } = view.state;
        if (!(selection instanceof NodeSelection) || !selection.node.attrs.pictureAnchor
          || Number(view.dom.closest<HTMLElement>(".chalklee-paper")?.dataset.columnCount) > 1) return false;
        reveal.set(view, selection.node);
        return true;
      }
    },
    appendTransaction(transactions, previous, state) {
      if (transactions.every(tr => changesOnlyPictures(tr) || placedPictureLine(tr)) || transactions.some(isHistoryTransaction)) return null;
      // Follow edits before the remembered character, including a split into two paragraphs.
      const before = new Map(pictures(previous.doc).map(item => [item.node.attrs.id, item]));
      if (!before.size) return null;
      const tr = state.tr;
      for (const { node, pos } of pictures(state.doc)) {
        const old = before.get(node.attrs.id);
        if (!old) continue;
        for (const key of ["pictureAnchor", "studentAnchor"]) {
          const anchor: Anchor | undefined = node.attrs[key];
          if (anchor?.textOffset == null || old.node.attrs[key] !== anchor) continue;
          const target = reference(previous.doc, old.owner, anchor);
          if (!target?.node.isTextblock) continue;
          let at = target.pos + 1 + Math.min(anchor.textOffset, target.node.content.size);
          let deleted = false;
          for (const change of transactions) {
            const mapped = change.mapping.mapResult(at);
            if (mapped.deletedAcross) { deleted = true; break; }
            at = mapped.pos;
          }
          if (deleted || at < 0 || at > state.doc.content.size) continue;
          const $at = state.doc.resolve(at);
          const blockId = $at.parent.attrs.id, textOffset = $at.parentOffset;
          if (!$at.parent.isTextblock || !blockId || (blockId === anchor.blockId && textOffset === anchor.textOffset)) continue;
          tr.setNodeAttribute(pos, key, { ...anchor, blockId, textOffset });
        }
      }
      return tr.docChanged ? tr : null;
    },
    view(view) {
      // Page gaps and drag previews can recreate a widget without changing the document.
      // Reuse the element so its React portal and the active pointer stay attached.
      const hosts = new Map<string, HTMLElement>();
      const remoteViews = remotePictures(view);
      const measuring = !!view.dom.closest("[data-paper-measurement]");
      const origin = () => measuring ? paperRangeOrigin(view.state.doc) : undefined;
      const participating = () => pictures(origin()?.paper ?? view.state.doc).length > 0;
      const local = new WeakMap<HTMLElement, LocalPlacement>();
      const steps = pictureLayoutSteps();
      const widget = (id: string, at: number, anchor: Anchor, drop = 0, side = 1) => Decoration.widget(at, () => {
        const existing = hosts.get(id);
        if (existing) return existing;
        const slot = view.dom.ownerDocument.createElement("div");
        hosts.set(id, slot);
        slot.className = "chalklee-image-lift";
        slot.dataset.chalkleeImageSlot = id;
        slot.contentEditable = "false";
        anchoredHolder(slot, anchor, drop);
        return slot;
      }, { side, key: "anchor:" + id, pictureId: id, ignoreSelection: true, stopEvent: () => true });
      let paged = false;
      let frame = 0;
      const schedule = () => { if (!frame && (watching || hosts.size || anchorKey.getState(view.state) !== DecorationSet.empty)) frame = requestAnimationFrame(layout); };
      const layout = () => {
        frame = 0;
        const paper = view.dom.closest<HTMLElement>(".chalklee-paper");
        if (!paper || !view.dom.isConnected) return;
        const viewport = paperViewport(view);
        const dragging = viewport?.draggedPicture;
        if (dragging || view.dom.querySelector(".is-drag-source")) {
          steps.reset();
          if (!dragging) return;
        }
        const current = anchorKey.getState(view.state)!;
        if (current === DecorationSet.empty && !participating()) { steps.reset(); hosts.clear(); remoteViews.clear(); return; }
        const { visible, outside } = Number(paper.dataset.columnCount) > 1 ? { visible: [], outside: [] } : projection(view, paper);
        remoteViews.sync(visible);
        const pending = pendingDrops.get(view);
        const seeded = pending?.seeded && !pending.paginated ? hosts.get(pending.id) : undefined;
        if (pending && seeded?.isConnected) {
          // A remote mount can request two passes in one event. Check just
          // the dropped picture before paint. Converting a block into a
          // float can move its origin, so correct that case immediately.
          frame = requestAnimationFrame(() => {
            pending.seeded = false;
            frame = 0;
            const image = seeded.querySelector("img");
            if (pendingDrops.get(view) === pending && !pending.paginated && image?.isConnected &&
              Math.abs(image.getBoundingClientRect().top - paper.getBoundingClientRect().top - pending.top * chalkLeeElementScale(paper)) < .25) schedule();
            else layout();
          });
          return;
        }
        const remoteOwners = new Map<string, string>();
        for (const picture of visible) if (picture.remote && picture.pos >= 0 && !origin()) {
          const owner = ownerOf(view.state.doc, picture.pos);
          if (owner && !owner.body) remoteOwners.set(picture.node.attrs.id, owner.node.attrs.id);
        }
        const parked = current.find(undefined, undefined, spec => spec.outside);
        const slots = current.find(undefined, undefined, spec => spec.pictureId);
        const scale = chalkLeeElementScale(paper);
        // While opening, the paper initially has a one-page minimum height.
        // Do not clamp every picture in the book into that temporary first page.
        const pageAt = origin() || !paged ? () => ({ start: -Infinity, end: Infinity }) : pageAtHeight(paper, scale);
        const locations = new Map(slots.map(slot => [slot.spec.pictureId, slot.from]));
        const mode = paper.className;
        let correction: { pos: number; key: string; anchor: Anchor } | undefined;
        const plans: PicturePlan[] = [];
        const groups = pictureGroups(view, visible, hosts, current);
        const unchanged = new Set<string>();
        for (const { owner, node, pos, remote, hidden } of visible) {
          const id = String(node.attrs.id);
          const box = rectAt(view, owner.pos);
          if (!box) continue;
          const legacy = !node.attrs.pictureAnchor;
          if (legacy && !paper.matches(".hide-analysis.hide-answers")) continue;
          const legacyTop = legacy ? (rectAt(view, pos)?.top ?? box.top) + node.attrs.offsetYPt * scale / .75 : undefined;
          const slot = hosts.get(id);
          const figure = slot?.firstElementChild ?? (!remote ? (view.nodeDOM(pos) as HTMLElement | null)?.querySelector("[data-chalklee-image]") : null);
          const height = figure?.getBoundingClientRect().height || (node.attrs.heightPt || 0) * scale / .75;
          const anchor: Anchor | undefined = node.attrs.pictureAnchor;
          const at = locations.get(id);
          if (dragging?.id === id && slot && anchor && at != null) {
            plans.push({ id, at, ownerPos: remote ? -1 : owner.pos, student: dragging.student, anchor, top: box.top });
            unchanged.add(id);
            continue;
          }
          const target = !remote && slot && anchor && !owner.body && pending?.id !== id && at != null &&
            at > owner.pos && at < owner.pos + owner.node.nodeSize ? reference(view.state.doc, owner, anchor) : undefined;
          const rect = target && target.pos >= owner.pos && target.pos < owner.pos + owner.node.nodeSize && rectAt(view, target.pos);
          const geometry = (paged || measuring) && rect && slot?.firstElementChild && height ? placementGeometry(box, slot, rect, height, scale) : undefined;
          if (slot && anchor && geometry && at != null) {
            const cached = local.get(slot);
            if (cached && cached.owner === owner.node && cached.mode === mode && cached.at === at - owner.pos &&
              Math.abs(cached.offset - geometry.offset) < .1 &&
              cached.signature.every((value, index) => Math.abs(value - geometry.signature[index]) < .03)) {
              const top = box.top + cached.offset;
              if (top === clampToPage(pageAt(top), top, height)) {
                plans.push({ id, at, ownerPos: owner.pos, student: false, anchor, top });
                unchanged.add(id);
                continue;
              }
            }
          }
          if (slot) local.delete(slot);
          const plan = withPictureRemoved(view, remote ? undefined : pos, slot ?? null, () => {
            const home = rectAt(view, owner.pos) ?? box;
            const desired = displayed(view, owner, node.attrs, home, scale, legacyTop, hidden);
            if (legacy && !desired.hidden) return null;
            const settling = pending?.id === id && pending.anchor === desired.anchor;
            const y = settling ? paper.getBoundingClientRect().top + pending.top * scale : desired.top;
            const page = pageAt(y);
            const top = clampToPage(page, y, height);
            // A hidden solution has no visible line to wrap. Give the automatic
            // position its own room below the choices, within the same question.
            const fallback = desired.hidden && !node.attrs.studentAnchor && !owner.body && top === y && !settling;
            const at = fallback ? owner.pos + owner.node.nodeSize - 1 : slotAt(view, owner, top);
            if (settling && pending.paginated && Math.abs(top - desired.top) > .25) {
              const slot = view.state.doc.resolve(at);
              const root = slot.depth ? slot.before(1) : at;
              const { side, insetPt } = desired.anchor;
              const anchor = { side, insetPt, ...anchorAt(view, root, top, home.top, scale, page) };
              correction = { pos, key: desired.hidden ? "studentAnchor" : "pictureAnchor", anchor };
            }
            if (slot && geometry && top === y && !desired.hidden && !settling && at === locations.get(id)) {
              // Earlier floats can move this whole block between reading its
              // reference and writing its slot. Cache only a confirmed offset.
              const offset = top - home.top;
              if (Math.abs(geometry.offset - offset) < .1) {
                local.set(slot, { owner: owner.node, signature: geometry.signature, mode, offset, at: at - owner.pos });
              }
            }
            return { id, at, ownerPos: remote ? -1 : owner.pos, student: desired.hidden, fallback, anchor: desired.anchor, top };
          }, groups?.get(id));
          if (plan) plans.push(plan);
        }
        plans.sort((a, b) => a.at - b.at || a.top - b.top);
        const live = new Set(plans.map(plan => plan.id));
        for (const id of hosts.keys()) if (!live.has(id)) hosts.delete(id);
        slots.sort((a, b) => a.from - b.from);
        const moveSlots = slots.length !== plans.length || (!plans.length && !outside.length && current !== DecorationSet.empty)
          || parked.length !== outside.length || parked.some((mark, i) => mark.from !== outside[i])
          || plans.some(({ id, at }, i) => slots[i]?.spec.pictureId !== id || slots[i]?.from !== at);
        let step: string | undefined;
        if (!dragging && plans.length && plans.length === slots.length && (moveSlots || unchanged.size !== plans.length)
          && plans.every(plan => hosts.get(plan.id)?.isConnected)) {
          // Relative coordinates exclude scrolling. Include the old drop and slot order:
          // placing the same picture twice can be necessary when its portal first mounts.
          step = JSON.stringify(plans.map(({ id, at, student, fallback, top }, i) => {
            const slot = hosts.get(id)!;
            return [slots[i].spec.pictureId, slots[i].from, id, at, student, !!fallback,
              slot.style.getPropertyValue("--chalklee-image-drop"), slot.dataset.pictureTogether, slot.dataset.studentPlacement,
              slot.style.getPropertyValue("--chalklee-picture-leading"),
              round((top - slot.getBoundingClientRect().top) / scale)];
          }));
        } else steps.reset();
        // When the two sides of a boundary disagree, the earlier slot can
        // still reach the target with a positive drop. The later one cannot.
        const repeats = step !== undefined && steps.repeats([view.state.doc, mode, view.dom.clientWidth, scale, paged,
          viewport?.from, viewport?.to, pending, pending?.paginated], step);
        const earlier = repeats && moveSlots && plans.every(({ id, at }, i) => id === slots[i].spec.pictureId && at <= slots[i].from)
          && plans.some(({ at }, i) => at < slots[i].from);
        const hold = repeats && !earlier;
        if (!hold && moveSlots) {
          const decorations = outside.map(pos => Decoration.node(pos, pos + 1, { class: "chalklee-image-outside" }, { outside: true }));
          let order = 0;
          for (const [i, { id, at, ownerPos, anchor }] of plans.entries()) {
            order = plans[i - 1]?.at === at ? order + 1 : 1;
            decorations.push(widget(id, at, anchor, 0, order));
            // A destination on either side can be separated from its owner by a new section.
            if (ownerPos < 0 || view.state.doc.resolve(at).index(0) !== view.state.doc.resolve(ownerPos).index(0)) {
              decorations.push(...chalkLeeImageFlowFrom(view.state.doc, at, undefined, id));
            }
          }
          view.dispatch(view.state.tr.setMeta(anchorKey, blockDecorationSet(view.state.doc, decorations)).setMeta("addToHistory", false));
          view.dom.dispatchEvent(new Event("chalklee:image-layout"));
        }
        // Read every slot before writing styles. Interleaving them forces a paper reflow per picture.
        const updates = [];
        const sources = measuring ? new Map(visible.map(item => [item.node.attrs.id, item])) : undefined;
        for (const { id, at, anchor, top, student, fallback } of plans) {
          if (hold || unchanged.has(id)) continue;
          const slot = hosts.get(id);
          if (!slot?.isConnected) continue;
          const questionId = remoteOwners.get(id);
          if (questionId) slot.dataset.pictureOwner = questionId;
          else delete slot.dataset.pictureOwner;
          const width = slot.querySelector("img")?.getBoundingClientRect().width;
          const drop = round(Math.max(0, (top - slot.getBoundingClientRect().top) / scale));
          const source = sources?.get(id);
          if (source && !student && !source.remote && at > source.owner.pos && at < source.owner.pos + source.owner.node.nodeSize) {
            measuredSlots.set(source.node, { owner: source.owner.node, mode, offset: at - source.owner.pos, drop });
          }
          updates.push({ slot, anchor, student, fallback: !!fallback, drop, width: width && round(width / scale) + "px" });
        }
        let changed = false;
        for (const { slot, anchor, student, fallback, width, drop } of updates) {
          if (slot.dataset.studentPlacement !== String(student)) slot.dataset.studentPlacement = String(student);
          if (slot.hasAttribute("data-picture-fallback") !== fallback) {
            slot.toggleAttribute("data-picture-fallback", fallback);
            changed = true;
          }
          if (width && slot.style.getPropertyValue("--picture-width") !== width) slot.style.setProperty("--picture-width", width);
          if (slot.dataset.pictureSide === anchor.side && slot.style.getPropertyValue("--chalklee-picture-inset") === anchor.insetPt + "pt"
            && Math.abs(parseFloat(slot.style.getPropertyValue("--chalklee-image-drop")) - drop) < .1) continue;
          anchoredHolder(slot, anchor, drop);
          changed = true;
        }
        if (!hold && !dragging && hosts.size && (!changed || pending) && alignPictureFloats(view.dom, scale)) changed = true;
        if (!repeats && step) {
          if (changed || moveSlots) steps.applied(step);
          else steps.reset();
        }
        const pin = pinned.get(view);
        if (pin && !pin.waiting) {
          const scroller = view.dom.closest(".chalklee-editor-scroll");
          const image = hosts.get(pin.id)?.querySelector("img")?.getBoundingClientRect();
          const selection = view.state.selection;
          if (!scroller || scroller.scrollTop !== pin.scroll || !(selection instanceof NodeSelection) ||
            selection.node.attrs.id !== pin.id) pin.stop();
          else if (image?.height) {
            const delta = image.top - pin.top;
            if (Math.abs(delta) > .5) scroller.scrollTop += delta;
            pin.scroll = scroller.scrollTop;
            if (pin.paginated && !changed) pin.stop();
          }
        }
        const selected = reveal.get(view);
        if (selected) {
          const picture = hosts.get(selected.attrs.id)?.querySelector("img");
          const selection = view.state.selection;
          if (!(selection instanceof NodeSelection) || selection.node !== selected) reveal.delete(view);
          else if (picture?.isConnected) {
            reveal.delete(view);
            const bounds = picture.closest(".chalklee-editor-scroll")?.getBoundingClientRect();
            const rect = picture.getBoundingClientRect();
            if (bounds && (rect.top < bounds.top || rect.bottom > bounds.bottom)) {
              picture.scrollIntoView({ block: "center", inline: "nearest" });
            }
          }
        }
        if (changed) view.dom.dispatchEvent(new Event("chalklee:image-layout-ready"));
        else if (pending?.paginated && hosts.get(pending.id)?.querySelector("img")) {
          pendingDrops.delete(view);
          // Save the settled text reference as part of the drag, without a second undo step.
          if (correction && view.state.doc === pending.doc) {
            const { pos, key, anchor } = correction;
            view.dispatch(view.state.tr.setNodeAttribute(pos, key, anchor).setMeta("addToHistory", false));
          }
        }
      };
      const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
      const changes = typeof MutationObserver === "function" ? new MutationObserver(schedule) : null;
      let watching = false;
      const watch = () => {
        const needed = participating();
        if (needed === watching) return;
        watching = needed;
        resize?.disconnect();
        changes?.disconnect();
        if (!needed) return;
        resize?.observe(view.dom);
        const paper = view.dom.closest(".chalklee-paper");
        if (paper) changes?.observe(paper, { attributes: true, attributeFilter: ["class", "data-column-count", "data-zoom"] });
      };
      watch();
      schedule();
      pictureLayouts.set(view, {
        hosts, widget,
        settle() {
          if (!pendingDrops.has(view) && !(measuring && hosts.size)) return;
          cancelAnimationFrame(frame);
          layout();
        },
        restore(start, end) {
          const paper = view.dom.closest<HTMLElement>(".chalklee-paper");
          if (!paper) return;
          const { visible, outside } = picturesInWindow(view.state.doc, start, end, 0, pictureVisibility(paper));
          if (outside.length || !visible.length || pendingDrops.has(view) ||
            visible.every(({ node }) => hosts.get(node.attrs.id)?.isConnected)) return;
          const slots: Decoration[] = [];
          for (const { node, owner, hidden, remote } of visible) {
            const hint = measuredSlots.get(node);
            if (!hint || hidden || remote || !node.attrs.pictureAnchor || owner.node !== hint.owner || hint.mode !== paper.className) return;
            slots.push(widget(node.attrs.id, owner.pos + hint.offset, node.attrs.pictureAnchor, hint.drop));
          }
          // The measured local slots already position this frame. On a long
          // jump let the newly mounted questions and the preview paint before
          // checking each line against the actual page gaps.
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => { frame = 0; schedule(); });
          return DecorationSet.create(view.state.doc, slots);
        }
      });
      const sheet = view.dom.closest(".chalklee-paper");
      const paginated = () => {
        paged = true;
        const pending = pendingDrops.get(view);
        if (pending) pending.paginated = true;
        const pin = pinned.get(view);
        if (pin?.waiting && (!sheet?.hasAttribute("data-paginating") || paperViewport(view)?.followedPicture?.ready)) {
          // The shorter version may clamp scrollTop before its first question
          // mounts. Reveal the new reference once the new page breaks exist.
          const viewport = paperViewport(view), { doc, selection } = view.state;
          const scroll = view.dom.closest(".chalklee-editor-scroll");
          if (!scroll || !(selection instanceof NodeSelection) || selection.node.attrs.id !== pin.id) pin.stop();
          else {
            pin.waiting = false;
            const pos = picturePagePosition(doc, selection.from, pictureVisibility(sheet));
            const outside = viewport && (pos < viewport.start || pos >= viewport.end);
            pin.paginated = !outside || !viewport.reveal?.(pos, false);
            pin.scroll = scroll.scrollTop;
          }
        } else if (pin && !pin.waiting) pin.paginated = true;
        schedule();
      };
      sheet?.addEventListener("chalklee:pagination-change", paginated);
      const loaded = () => { steps.reset(); schedule(); };
      view.dom.addEventListener("chalklee:image-load", loaded);
      view.dom.ownerDocument.fonts?.addEventListener("loadingdone", loaded);
      view.dom.addEventListener("chalklee:image-layout-ready", schedule);
      return {
        update(next, previous) {
          if (next.state.doc !== previous.doc) {
            if (pendingDrops.get(view)?.doc !== next.state.doc) pendingDrops.delete(view);
            watch();
          }
          if (next.state.doc !== previous.doc || next.state === previous || reveal.has(view) || remoteViews.active) schedule();
        },
        destroy() {
          pictureLayouts.delete(view);
          resize?.disconnect();
          changes?.disconnect();
          remoteViews.clear();
          cancelAnimationFrame(frame);
          pendingDrops.delete(view);
          pinned.get(view)?.stop();
          sheet?.removeEventListener("chalklee:pagination-change", paginated);
          view.dom.removeEventListener("chalklee:image-load", loaded);
          view.dom.ownerDocument.fonts?.removeEventListener("loadingdone", loaded);
          view.dom.removeEventListener("chalklee:image-layout-ready", schedule);
        }
      };
    }
  });
}
