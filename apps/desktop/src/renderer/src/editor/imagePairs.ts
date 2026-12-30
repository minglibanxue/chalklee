import { pictureAnchorPlugin } from "./imageAnchors";
import { paperRangeOrigin } from "./paperRange";
import { AUTOMATIC, FREE, LIFTED, PAIRED, blockContentKinds } from "./blockContent";
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { chalkLeeImagePairs, chalkLeeRepairImagePairs, chalkLeeRepairLiftedPictures } from "./imageLayout";
import { imageDropPreviewPlugin } from "./imageDropPreview";
import { chalkLeeAutomaticImageRows } from "./imageRows";
import { pictureLinePlugin } from "./pictureLines";
import { chalkLeeImageFlowPlugin, chalkLeeLiftedPictures } from "./imageFlow";
import { chalkLeeImageHolderAttributes } from "./imagePlacement";
import { chalkLeeColumnLayout } from "./pagination";

export const CHALKLEE_IMAGE_LAYOUT_EVENT = "chalklee:image-layout";
/** Asks the paper to choose a new picture for the figure in `detail.nodeId`. */
export const CHALKLEE_REPLACE_IMAGE_EVENT = "chalklee:replace-image";
/** Asks the paper to crop the figure in `detail.nodeId` to `detail.rect` (fractions of the picture). */
export const CHALKLEE_CROP_IMAGE_EVENT = "chalklee:crop-image";
/** Asks the paper to take the white background from the figures in `detail.nodeIds`, or to put it back. */
export const CHALKLEE_IMAGE_BACKGROUND_EVENT = "chalklee:image-background";
export interface ChalkLeeImageBackgroundRequest { nodeIds: string[]; to: "clear" | "white"; /** 全部: the others along with one already changed. */ all: boolean }

type ImageSlotBinding = { id: string; receive(slot: HTMLElement | null): void };
const imageSlotTrackers = new WeakMap<HTMLElement, ReturnType<typeof trackImageSlots>>();
const withoutSlots = new WeakSet<HTMLElement>();
const automaticRows = new WeakMap<HTMLElement, { end: () => number | undefined; size: number }>();

/** A widget moves with its images when text is inserted above it. Read its
 * current position for both pagination and drop targets, even after undo. */
export function chalkLeeImageRowRange(row: HTMLElement) {
  const binding = automaticRows.get(row);
  const to = binding?.end();
  return binding && to != null ? { from: to - binding.size, to } : undefined;
}

/** Read the editor's current slots together, once per layout frame. */
export function observeChalkLeeImageSlot(content: HTMLElement, id: string, receive: ImageSlotBinding["receive"]) {
  let tracker = imageSlotTrackers.get(content);
  if (!tracker) {
    tracker = trackImageSlots(content);
    imageSlotTrackers.set(content, tracker);
  }
  const binding = { id, receive };
  tracker.bindings.add(binding);
  tracker.schedule();
  return () => {
    if (!tracker.bindings.delete(binding) || tracker.bindings.size) return;
    tracker.dispose();
    imageSlotTrackers.delete(content);
  };
}

/** Bind a newly created slot before the first paint after a drop. */
export function attachDroppedPicture(content: HTMLElement, id: string) {
  const slots = imageSlotTrackers.get(content);
  if (!slots) return;
  const slot = content.querySelector<HTMLElement>(`.chalklee-image-lift[data-chalklee-image-slot="${CSS.escape(id)}"]`);
  if (slot && !slot.firstElementChild) for (const binding of slots.bindings) if (binding.id === id) binding.receive(slot);
}

function trackImageSlots(content: HTMLElement) {
  const bindings = new Set<ImageSlotBinding>();
  let frame: number | undefined;
  const schedule = () => {
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      const slots = new Map<string, HTMLElement | null>();
      if (!withoutSlots.has(content)) for (const slot of content.querySelectorAll<HTMLElement>("[data-chalklee-image-slot]")) {
        const id = slot.dataset.chalkleeImageSlot!;
        if (!slots.has(id)) slots.set(id, slot.closest<HTMLElement>("[data-image-pair]")?.dataset.suspended === "true" ? null : slot);
      }
      for (const binding of bindings) binding.receive(slots.get(binding.id) ?? null);
    });
  };
  content.addEventListener(CHALKLEE_IMAGE_LAYOUT_EVENT, schedule);
  return { bindings, schedule, dispose() {
    content.removeEventListener(CHALKLEE_IMAGE_LAYOUT_EVENT, schedule);
    if (frame !== undefined) cancelAnimationFrame(frame);
  } };
}

export const ChalkLeeImagePairsExtension = Extension.create({
  name: "chalkLeeImagePairs",
  addProseMirrorPlugins() {
    return [chalkLeeImagePairPlugin(), pictureLinePlugin(), imageDropPreviewPlugin, chalkLeeImageFlowPlugin(), pictureAnchorPlugin()];
  }
});

export function chalkLeeImagePairPlugin() {
  const decorationsByDocument = new WeakMap<ProseMirrorNode, DecorationSet>();
    return new Plugin({
      key: new PluginKey("chalkLeeImagePairs"),
      appendTransaction(transactions, _old, state) {
        if (!transactions.some(tr => tr.docChanged)) return null;
        const kinds = blockContentKinds(state.doc);
        const tr = kinds & PAIRED ? chalkLeeRepairImagePairs(state) : null;
        return kinds & LIFTED ? chalkLeeRepairLiftedPictures(tr?.doc ?? state.doc, tr ?? state.tr) : tr;
      },
      props: {
        decorations(state) {
          const cached = decorationsByDocument.get(state.doc);
          if (cached) return cached;
          const kinds = blockContentKinds(state.doc);
          // In columns each picture stays with its question. Creating the row
          // only to suspend it later briefly moves images out of measured blocks.
          const page = state.doc.attrs.runtimePage;
          const pairs = kinds & PAIRED && (!page || chalkLeeColumnLayout(page).count === 1) ? chalkLeeImagePairs(state.doc) : [];
          const decorations = pairs.map(pair => Decoration.widget(pair.rowAt, () => {
            const row = document.createElement("div");
            row.className = "chalklee-image-pair-row";
            row.dataset.imagePair = pair.id;
            // The pair pages as one block from the first question down to its row.
            row.dataset.pairFrom = String(pair.from);
            row.dataset.pairTo = String(pair.rowAt);
            row.style.setProperty("--chalklee-pair-count", String(pair.images.length));
            row.contentEditable = "false";
            for (const image of pair.images) {
              const cell = document.createElement("div");
              cell.className = "chalklee-image-pair-cell";
              cell.dataset.pairQuestion = String(image.question.attrs.id);
              const slot = document.createElement("div");
              slot.className = "chalklee-image-pair-slot";
              slot.dataset.chalkleeImageSlot = String(image.node.attrs.id);
              const label = document.createElement("div");
              label.className = "chalklee-image-pair-label";
              label.textContent = image.label;
              cell.append(slot, label);
              row.append(cell);
            }
            return row;
          }, { side: -10, key: `${pair.id}:${pair.from}:${pair.rowAt}:${pair.images.map(i => i.label).join(":")}`, ignoreSelection: true, stopEvent: () => true }));
          // A picture beside the question before its own is drawn at that question's top, as if it began there.
          for (const lifted of kinds & LIFTED ? chalkLeeLiftedPictures(state.doc) : []) {
            const holder = chalkLeeImageHolderAttributes(lifted.node.attrs);
            decorations.push(Decoration.widget(lifted.besidePos + 1, () => {
              const slot = document.createElement("div");
              slot.className = "chalklee-image-lift";
              slot.dataset.chalkleeImageSlot = String(lifted.node.attrs.id);
              slot.dataset.imageFree = holder["data-image-free"];
              slot.style.cssText = holder.style;
              slot.contentEditable = "false";
              return slot;
            }, { side: -1, key: `lift:${lifted.node.attrs.id}:${holder["data-image-free"]}:${holder.style}`, ignoreSelection: true, stopEvent: () => true }));
          }
          const rows = kinds & AUTOMATIC ? chalkLeeAutomaticImageRows(state.doc) : [];
          for (const group of rows) decorations.push(Decoration.widget(group.to, (_view, getPos) => {
            const row = document.createElement("div");
            row.className = "chalklee-auto-image-row";
            row.dataset.automaticImageRow = group.id;
            automaticRows.set(row, { end: getPos, size: group.to - group.from });
            row.contentEditable = "false";
            for (const image of group.images) {
              const slot = document.createElement("div");
              slot.className = "chalklee-auto-image-cell";
              slot.dataset.chalkleeImageSlot = String(image.node.attrs.id);
              slot.style.width = `${image.widthPt}pt`;
              row.append(slot);
            }
            return row;
          }, {
            side: -10,
            key: "auto:" + JSON.stringify(group.images.map(({ node, widthPt }) => [node.attrs.id, widthPt, node.nodeSize])),
            ignoreSelection: true, stopEvent: () => true
          }));
          const result = DecorationSet.create(state.doc, decorations);
          decorationsByDocument.set(state.doc, result);
          return result;
        }
      },
      view(view) {
        let frame = 0;
        let editable = view.editable;
        const announce = () => {
          // An empty set still needs to notify previously paired pictures
          // to return to their original places, but there are no slots to find.
          const doc = view.state.doc;
          // A measurement range with no image nodes may still receive a picture from another page.
          if (!(blockContentKinds(paperRangeOrigin(doc)?.paper ?? doc) & FREE) && decorationsByDocument.get(doc) === DecorationSet.empty) withoutSlots.add(view.dom);
          else withoutSlots.delete(view.dom);
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => view.dom.dispatchEvent(new Event(CHALKLEE_IMAGE_LAYOUT_EVENT)));
        };
        announce();
        return {
          update(next, previous) {
            if (next.state.doc !== previous.doc || next.editable !== editable) announce();
            editable = next.editable;
          },
          destroy: () => { withoutSlots.delete(view.dom); cancelAnimationFrame(frame); }
        };
      }
    });
}

/** Keep a short row's text and pictures on one page: the first question and the others down to the row in the last,
 * whose answer and analysis below it may continue on the next page. Oversized combinations and multicolumn
 * documents display each original image in its own question. */
export function syncChalkLeeImagePairPagination(content: HTMLElement, scale: number, contentHeight: number) {
  const rows = content.querySelectorAll<HTMLElement>(".chalklee-image-pair-row");
  if (!rows.length) return false;
  const multiColumn = Number(content.closest<HTMLElement>(".chalklee-paper")?.dataset.columnCount ?? 1) > 1;
  const questionsById = new Map<string, HTMLElement>();
  for (const question of content.querySelectorAll<HTMLElement>(".chalklee-question-object")) {
    const id = question.dataset.nodeId;
    if (id !== undefined && !questionsById.has(id)) questionsById.set(id, question);
  }
  let changed = false;
  for (const row of rows) {
    const suspended = row.dataset.suspended === "true";
    const questions = Array.from(row.querySelectorAll<HTMLElement>("[data-pair-question]")).map(cell =>
      questionsById.get(cell.dataset.pairQuestion!));
    if (questions.some(q => !q)) continue;
    const ready = row.querySelectorAll("[data-chalklee-image] img").length === questions.length;
    if (!suspended && !ready) continue;
    const rowHeight = suspended ? Number(row.dataset.measuredHeight ?? 0) : row.getBoundingClientRect().height / scale;
    if (!suspended) row.dataset.measuredHeight = String(rowHeight);
    const first = questions[0]!, second = questions[questions.length - 1]!;
    // Page gaps are out of the flow while this measures. A hidden row takes no room: measure down to where it stands.
    const solution = suspended && second.contains(row) ? Array.from(second.querySelectorAll<HTMLElement>(
      ':scope > .chalklee-question-object-content > [data-node-view-content-react] > :is([data-chalklee-region="answer"], [data-chalklee-region="analysis"])'
    )).find(region => region.getClientRects().length) : undefined;
    const bottom = !suspended ? row.getBoundingClientRect().bottom
      : solution ? solution.getBoundingClientRect().top : second.getBoundingClientRect().bottom;
    let height = (bottom - first.getBoundingClientRect().top) / scale + (suspended ? rowHeight : 0);
    for (const question of questions) {
      if (suspended) {
        for (const cell of row.querySelectorAll<HTMLElement>("[data-chalklee-image-slot]")) {
          const source = Array.from(question!.querySelectorAll<HTMLElement>("[data-chalklee-image]")).find(i => i.dataset.nodeId === cell.dataset.chalkleeImageSlot);
          if (source) {
            const style = getComputedStyle(source);
            height -= source.getBoundingClientRect().height / scale + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
          }
        }
      }
    }
    const next = multiColumn || height + 16 > contentHeight;
    if (next !== suspended) { row.dataset.suspended = String(next); changed = true; }
  }
  if (changed) content.dispatchEvent(new Event(CHALKLEE_IMAGE_LAYOUT_EVENT));
  return changed;
}
