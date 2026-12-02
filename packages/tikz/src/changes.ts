import type { Rgb } from "./color";
import type { Element, Picture } from "./picture";

const ADDED: Rgb = [0, 0x90 / 255, 1], REMOVED: Rgb = [0xe5 / 255, 0x48 / 255, 0x4d / 255];
/** How much wider a changed line is drawn, so it stands out from the line under it. */
const WIDER = 1.2;

export const round = (_key: string, value: unknown) => typeof value === "number" ? Math.round(value * 100) / 100 : value;

/** Each element, as drawn, with what it looks like and where it is, whatever else is in the picture. Clips count for what they cut. */
export function keyed(elements: readonly Element[]): { key: string; element: Element }[] {
  const found: { key: string; element: Element }[] = [], clips: string[] = [];
  for (const element of elements) {
    if (element.type === "unclip") { clips.pop(); continue; }
    const look = JSON.stringify(element, round);
    if (element.type === "clip") { clips.push(look); continue; }
    found.push({ key: `${clips.join()}${look}`, element });
  }
  return found;
}

function signatures(elements: readonly Element[]): Map<string, Element[]> {
  const found = new Map<string, Element[]>();
  for (const { key, element } of keyed(elements)) found.set(key, [...(found.get(key) ?? []), element]);
  return found;
}

/** The element in one color. White stays white, as it is there to cover what is behind it. */
export function tinted(element: Element, color: Rgb): Element {
  if (element.type === "label") return { ...element, opacity: 1, inks: element.inks.map(ink => ({ ...ink, color })) };
  if (element.type !== "path") return element;
  const { stroke, fill } = element;
  return {
    ...element,
    ...(stroke ? { stroke: { ...stroke, color, opacity: 1, width: stroke.width + WIDER } } : {}),
    ...(fill ? { fill: { ...fill, shading: undefined, color, opacity: fill.color.every(part => part === 1) ? 0 : Math.min(fill.opacity, stroke ? 0.25 : 1) } } : {})
  };
}

/** What only `before` has and what only `after` has. */
export function difference(before: Picture, after: Picture): { gone: Element[]; added: Element[] } {
  const old = signatures(before.elements), now = signatures(after.elements);
  const extra = (from: Map<string, Element[]>, other: Map<string, Element[]>) =>
    [...from].flatMap(([key, elements]) => elements.slice(other.get(key)?.length ?? 0));
  return { gone: extra(old, now), added: extra(now, old) };
}

/**
 * What `after` adds to `before` in blue, as well as what it `moved` to the front or back, over what it leaves out in red. Elements are compared where they are drawn, so
 * a label that makes the page wider does not make everything look moved.
 */
export function changedElements(before: Picture, after: Picture, moved: readonly Element[] = []): Element[] {
  const { gone, added } = difference(before, after);
  return [...gone.map(element => tinted(element, REMOVED)), ...[...added, ...moved].map(element => tinted(element, ADDED))];
}
