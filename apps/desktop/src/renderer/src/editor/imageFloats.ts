/** Geometry in document order, measured from the chosen side of the paper. */
type FloatBox = { side: string; top: number; bottom: number; inset: number; width: number };

/** A float normally clears the previous one on its side. When the two images fit horizontally,
 * subtract the space already reserved by the preceding float so both keep their requested positions.
 * The text gutter is added by CSS. A real collision still clears rather than covering another picture. */
export function pictureFloatOffsets(boxes: FloatBox[]) {
  const offsets = new Map<number, number>();
  const active: number[] = [];
  for (const [i, box] of boxes.entries()) {
    if (box.side === "center") continue;
    const beside: number[] = [];
    for (let n = active.length - 1; n >= 0; n--) {
      const j = active[n], other = boxes[j];
      if (other.bottom <= box.top + .1) { active.splice(n, 1); continue; }
      if (box.side === other.side && box.bottom > other.top + .1) beside.push(j);
    }
    active.push(i);
    if (!beside.length || beside.some(j => {
      const other = boxes[j];
      return box.inset < other.inset + other.width - .1 && other.inset < box.inset + box.width - .1;
    })) continue;
    for (const j of beside) if (!offsets.has(j)) offsets.set(j, 0);
    offsets.set(i, Math.max(...beside.map(j => boxes[j].inset + boxes[j].width)));
  }
  return offsets;
}

/** Preview, paginated editing and print measurement use the same float geometry. Read before writing
 * any offsets: moving one image must not trigger a layout pass for each of its neighbours. */
export function alignPictureFloats(root: HTMLElement, scale: number) {
  const slots = root.querySelectorAll<HTMLElement>("[data-picture-side]");
  if (!slots.length || slots.length === 1 && !slots[0].hasAttribute("data-picture-together")) return false;
  const boxes: FloatBox[] = [];
  const shown = new Map<HTMLElement, number>();
  for (const slot of slots) {
    const figure = slot.firstElementChild;
    if (!figure || slot.hasAttribute("data-picture-fallback") || figure.classList.contains("is-drag-previewing")) continue;
    const rect = figure.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const area = slot.getBoundingClientRect();
    const width = rect.width / scale;
    const inset = Math.max(0, Math.min(area.width / scale - width, (parseFloat(slot.style.getPropertyValue("--chalklee-picture-inset")) || 0) / .75));
    const top = area.top / scale + (parseFloat(slot.style.getPropertyValue("--chalklee-image-drop")) || 0);
    shown.set(slot, boxes.length);
    boxes.push({ side: slot.dataset.pictureSide!, top, bottom: top + rect.height / scale, inset, width });
  }
  const offsets = pictureFloatOffsets(boxes);
  let changed = false;
  for (const slot of slots) {
    const offset = offsets.get(shown.get(slot) ?? -1);
    const value = offset == null ? undefined : offset ? "following" : "first";
    const space = offset ? Math.round(offset * 100) / 100 + "px" : "";
    if (slot.dataset.pictureTogether === value && slot.style.getPropertyValue("--chalklee-picture-leading") === space) continue;
    if (value) slot.dataset.pictureTogether = value;
    else delete slot.dataset.pictureTogether;
    slot.style.setProperty("--chalklee-picture-leading", space);
    changed = true;
  }
  return changed;
}
