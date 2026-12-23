import type { WordBlock, WordParagraph, WordTable } from "../model";
import type { LineBand } from "../pagination";
import { fitOptions } from "./choices";
import { bandWidth, wrapBands } from "./wrapOutline";
import { defaultTextSize, paperScale, paragraphEdge } from "./metrics";

type Print = NonNullable<WordParagraph["print"]>;
type Anchor = NonNullable<Print["anchor"]>;
type Wrap = NonNullable<Print["wrap"]>;

function regionsOf(print?: Print) {
  if (print?.wrap) return [print.wrap, ...print.additionalWraps ?? []];
}
type Margins = { left: number; right: number };

/** Alignment uses the paragraph edges. The two low bits on a manually
 * placed canvas instead select its reference point. Earlier versions
 * measured from a position of the entire outline within the column. */
export function canvasOffset(anchor: Anchor, width: number, figure: number, paragraph: WordParagraph, margins?: Margins) {
  const left = paragraphEdge(paragraph.print?.metrics?.left ?? 0);
  const right = width - paragraphEdge(paragraph.print?.metrics?.right ?? 0);
  const align = anchor.align, tag = anchor.x & 3;
  // For an old offset the tag is cleared after adding the distance
  // to the aligned outline. Clearing it first can round to the wrong
  // side of a four-unit boundary.
  let raw: number;
  if (align) raw = align === 1 ? left : align === 2 ? (left + right - figure) / 2 : right - figure;
  else if (anchor.relativeToOutline) {
    const free = (width - figure) / paperScale;
    const origin = tag === 2 ? free / 2 : tag === 3 ? free : 0;
    raw = (Math.trunc(origin + Math.sign(origin) * 1e-8) + anchor.x) * paperScale;
  } else {
    const origin = tag === 1 ? left : tag === 2 ? (left + right) / 2 : tag === 3 ? right : 0;
    raw = origin + (anchor.x & ~3) * paperScale;
  }
  const x = Math.floor(raw / (4 * paperScale) + 1e-8) * (4 * paperScale);
  // An explicitly placed canvas may lie beyond the edge of the
  // sheet. The paper clips it. Moving it back would cover the text.
  const positioned = anchor.origin && !align && !anchor.relativeToOutline;
  if (margins && (positioned || x >= -margins.left && x + figure <= width + margins.right)) return x;
  return Math.max(0, Math.min(width - figure, x));
}

/** A table with automatic width tracks the available paragraph width.
 * A fixed-size table can be positioned relative to either edge or the
 * center, with an optional constraint to stay inside the column. */
export function printTable(table: WordTable, width: number): WordTable {
  if (!table.printAnchor || !table.width || !table.widths.length) return table;
  const { x, flags, left = 0, right = 0 } = table.printAnchor;
  const space = width - left - right;
  if (space < 1) return table;
  const w = flags & 0x20000 ? space : Math.min(table.width, width);
  const ref = x & 3;
  const origin = ref === 1 ? left : ref === 2 ? left + space / 2 : ref === 3 ? width - right : 0;
  // Paragraph indents select the reference point. A manually positioned
  // grid may extend into those indents on either side. Its limiting
  // rectangle is the column itself.
  const offset = table.align === "left" ? left : table.align === "right" ? width - right - w
    : table.align === "center" ? left + (space - w) / 2 : origin + (x & ~3) * paperScale;
  const widths = w === table.width ? table.widths : table.widths.map(n => n * w / table.width!);
  return { ...table, align: undefined, indent: Math.max(0, Math.min(width - w, offset)), width: w, widths };
}

/** A following canvas starts at the preceding line's lower edge. The
 * anchor line's pitch must not push it down. Front and back layers
 * do not wrap. */
export function floatCanvas(owner: WordParagraph, anchor: Anchor, area: { width: number; pageHeight: number; margins?: Margins; overlap?: boolean },
  content: Extract<WordParagraph["inlines"][number], { kind: "image" }>, order: number) {
  const print = owner.print;
  if (!print || !content.width || !content.height) return;
  const { width, pageHeight, margins } = area, height = content.height;
  // The anchor refers to the contour's bounds. Ink can extend beyond
  // them, so keep the origin of the full drawing separately.
  const w = content.width;
  let left = 0, rightEdge = w, top = 0;
  if (anchor.contour?.length) {
    left = w; rightEdge = 0; top = height;
    for (const [u, v] of anchor.contour) {
      left = Math.min(left, u * w); rightEdge = Math.max(rightEdge, u * w); top = Math.min(top, v * height);
    }
  }
  const x = canvasOffset(anchor, width, rightEdge - left, owner, margins) - left;
  // At an explicit break the leading space moves inside the paragraph
  // box, so the reference point must move with the first line of text.
  const fixed = !(anchor.horizontal & 8) && anchor.origin;
  // A non-following canvas keeps the transformed outline's top, even
  // when the paragraph moves. Its stored text offset may be stale.
  const y = fixed ? fixed.y * paperScale
    : anchor.y * paperScale + (owner.pageBreakBefore ? owner.style.before ?? 0 : 0) - top;
  const mode = anchor.horizontal & 7;
  // Backgrounds can rise one row. A foreground layer may also be
  // anchored above the paragraph over a preceding inline picture.
  const upward = mode === 6 && y >= -(owner.style.linePixels ?? 0) || area.overlap || anchor.afterInlines;
  const outside = x >= width || x + content.width <= 0;
  if (!fixed && !outside && (y < 0 && (!upward || -y >= pageHeight) || height + Math.max(y, 0) >= pageHeight)) return;
  if (!outside && mode >= 1 && mode <= 4) {
    // An inset drawing can straddle the column centre on the other
    // side of its containing shape. Keep both automatic exclusions on
    // the same side wherever their outlines intersect.
    const adjacent = mode === 4 && regionsOf(print)?.find(part => {
      if (part.y >= y + height || y >= part.bottom) return false;
      const drawing = owner.drawings?.find(d => d.order === part.order);
      return drawing && x < drawing.x.offset + drawing.width && x + content.width! > drawing.x.offset;
    });
    const before = x + left, after = width - x - rightEdge;
    const right = adjacent ? adjacent.side === "right" : mode === 2 || (mode !== 3 && before > after);
    const sideSpace = Math.max(before, after);
    const indent = owner.style.left ?? 0;
    // Top-and-bottom wrapping excludes the complete strip. A wide
    // obstacle has the same effect if neither side reaches the text
    // column after allowing for the paragraph indent.
    const full = mode === 1 || mode === 4 && sideSpace < Math.max(indent, owner.textStyle.size ?? 14);
    const edge = full ? (right ? 0 : width) : right ? before : x + rightEdge;
    if (!full && (right ? edge : width - edge) < (owner.textStyle.size ?? 14)) return;
    const part: Wrap = { order, side: right ? "right" : "left", x: edge, y, bottom: y + height };
    if (!full && anchor.contour?.length) part.contour = anchor.contour.map(([u, v]) => [x + u * w, v * height]);
    if (print.wrap) print.additionalWraps = [...print.additionalWraps ?? [], part];
    else print.wrap = part;
  }
  owner.drawings = [...owner.drawings ?? [], {
    x: { relative: "margin", offset: x }, y: { relative: fixed ? "margin" : "paragraph", offset: y },
    width: content.width, height: content.height, order, canvasOrigin: anchor.origin, canvasAfter: anchor.afterInlines, behind: mode === 6, ...((mode > 4 || outside) && { overlay: true }), content
  }];
  return x;
}

/** A later drawing can lie beside the same lines as an earlier one.
 * Use the outer edge in each horizontal band. Stacking independent CSS
 * floats would add their widths or push the entire paragraph below both. */
export function wrapProfile(parts: Wrap[], width: number, padding: number, top: number) {
  const bands = wrapBands(parts, width, padding, top);
  if (!bands.length) return;
  const horizontal = bandWidth(bands), height = bands[bands.length - 1].bottom;
  if (bands.length === 1 && bands[0].from === bands[0].to) {
    return { horizontal, height, shapeOutside: `inset(${bands[0].top}px 0 0 0)` };
  }
  const point = (w: number, y: number) => `${parts[0].side === "right" ? horizontal - w : w}px ${y}px`;
  const points = [point(0, bands[0].top)];
  let last = bands[0].top;
  for (const band of bands) {
    if (last < band.top) points.push(point(0, last), point(0, band.top));
    points.push(point(band.from, band.top), point(band.to, band.bottom));
    last = band.bottom;
  }
  points.push(point(0, height));
  return { horizontal, height, shapeOutside: `polygon(${points.join(",")})` };
}

function spacers(node: HTMLElement, width: number, parts: Wrap[]) {
  const result: HTMLElement[] = [];
  for (const side of ["left", "right"] as const) {
    const matching = parts.filter(r => r.side === side);
    if (!matching.length) continue;
    const padding = parseFloat(node.style[side === "right" ? "paddingRight" : "paddingLeft"]) || 0;
    // Frames may extend past the text column. The float starts at
    // the content edge, so include the signed outer margin as well.
    const margin = parseFloat(node.style[side === "right" ? "marginRight" : "marginLeft"]) || 0;
    const region = wrapProfile(matching, width, margin + padding, parseFloat(node.style.paddingTop) || 0);
    if (!region) continue;
    const space = document.createElement("span");
    space.setAttribute("aria-hidden", "true");
    Object.assign(space.style, { float: side, width: region.horizontal + "px", height: region.height + "px",
      shapeOutside: region.shapeOutside, pointerEvents: "none" });
    result.push(space);
  }
  return result;
}

function translated(wrap: Wrap, dy: number) {
  return { ...wrap, y: wrap.y - dy, bottom: wrap.bottom - dy };
}

/** The drawing grid applies to displacement, not to absolute positions.
 * Positive half steps stay on the lower grid line. Negative remainders
 * use signed integer division toward zero. Keep the text exclusion unsnapped. */
export function canvasPosition(position: number, margin: number, origin: number) {
  const delta = Math.round((position - margin) / paperScale) - origin;
  const steps = Math.trunc(delta / 400) + (delta % 400 > 200 ? 1 : 0);
  return margin + (origin + 400 * steps) * paperScale;
}

/** Foreground and background drawings need not follow vertical
 * text movement. The outline still belongs to the anchor's sheet. */
export function floatingAnchor(anchor: Anchor) {
  return anchor.horizontal >= 9 && anchor.horizontal <= 15 ||
    (anchor.horizontal === 5 || anchor.horizontal === 6) && !!anchor.origin;
}

/** A following canvas belongs to the column containing its midpoint.
 * If the lower half projects past the bottom it moves up, possibly
 * beside text that precedes the anchor. */
export function canvasTop(top: number, height: number, start: number, bottom: number) {
  if (height <= 0 || height > bottom - start || top + height / 2 > bottom) return;
  return Math.max(start, Math.min(top, bottom - height));
}

/** Float an anchored grid only when a usable strip remains beside it.
 * Keep the table in the normal fragment list so its text and cell
 * structure survive page slicing. Full-width grids stay in flow. */
function floatGrid(node: HTMLElement, table: WordTable, width: number, height: number) {
  const gap = table.printAnchor?.floating;
  const next = node.nextElementSibling as HTMLElement | null;
  if (!gap || !next || next.tagName !== "P" || next.dataset.breakBefore || !table.width) return;
  const rect = node.getBoundingClientRect();
  const left = table.indent ?? 0, right = Math.max(0, width - left - rect.width);
  const side = left > right ? "right" : "left";
  const outside = side === "right" ? right : left;
  const inside = side === "right" ? gap.left : gap.right;
  const extent = outside + rect.width + inside;
  const before = Math.max(0, (table.printSpacing?.before ?? gap.top) - gap.top);
  const offset = Math.max(0, gap.y + gap.top);
  const indent = parseFloat(next.style.textIndent) || 0;
  const minText = (parseFloat(next.style.fontSize) || 16) + Math.abs(indent);
  if (width - extent < minText || !rect.height || rect.height + offset + gap.bottom >= height) return;
  Object.assign(node.style, {
    float: side, clear: "both", marginTop: before + offset + "px", marginBottom: gap.bottom + "px",
    marginLeft: (side === "right" ? inside : outside) + "px", marginRight: (side === "right" ? outside : inside) + "px"
  });
  // The marker already occupies the hanging indent. It cannot hang
  // into a table when the text starts at the exclusion's right edge.
  if (side === "left" && indent < 0) {
    const padding = parseFloat(next.style.paddingLeft) || 0;
    next.style.textIndent = Math.max(indent, Math.min(0, extent - padding)) + "px";
  }
  if (before) next.style.marginTop = before + (parseFloat(next.style.marginTop) || 0) + "px";
  return { side, x: side === "right" ? width - extent : extent, offset, bottom: gap.bottom } as const;
}

function anchorLine(node: HTMLElement, inline: HTMLElement) {
  // A tall reading, fraction or image can move the baseline past the
  // nominal pitch while the anchor still belongs to the first row.
  // A zero-size inline aligned to the line top measures the actual row,
  // including all enlarged lines before it, without reserving any room.
  const marker = node.ownerDocument.createElement("span");
  marker.style.cssText = "display:inline-block;vertical-align:top;width:0;height:0;line-height:0";
  inline.after(marker);
  const top = marker.getBoundingClientRect().top;
  marker.remove();
  const start = node.getBoundingClientRect().top + node.clientTop + (parseFloat(node.style.paddingTop) || 0);
  return Math.max(0, top - start);
}

/** An exclusion can start below the grid's first line. Only
 * rectangles that intersect the laid-out options reduce the width. */
function fitOptionGrid(node: HTMLElement, block: WordParagraph, width: number, parts: Wrap[], origin?: number) {
  const row = node.getBoundingClientRect();
  const top = origin === undefined ? 0 : row.top - origin;
  const across = parts.filter(r => top + row.height > r.y && top < r.bottom);
  if (!across.length) return true;
  const extent = (side: Wrap["side"]) => bandWidth(wrapBands(across.filter(r => r.side === side), width, 0, top, top + row.height));
  const left = Math.max(block.style.left ?? 0, extent("left"));
  const right = width - Math.max(block.style.right ?? 0, extent("right"));
  const inset = Math.max(0, left - (block.style.left ?? 0));
  if (!inset && width - (block.style.right ?? 0) <= right) return true;
  if (right - inset <= width / 2) return false;
  const gap = (block.textStyle.size ?? defaultTextSize) / 2;
  return fitOptions(node, width, width - right + inset + Math.max(0, gap), origin === undefined);
}

/** During measurement the float occupies space across consecutive lines
 * and paragraphs. Page fragments are separate formatting contexts, so
 * each subsequent paragraph must also carry its part of that exclusion. */
export function createCanvasFlow(flow: HTMLElement, width: number, height: number) {
  type Figure = { wrap: Wrap; placed?: number };
  type Group = { index: number; figures: Figure[]; overlaps: Wrap[]; elements: HTMLElement[] };
  const active = new Map<HTMLElement, Group>();
  const offsets = new WeakMap<HTMLElement, Map<number, number>>();
  const lineOffset = (owner: HTMLElement, order: number) => offsets.get(owner)?.get(order) ?? 0;
  const parts = (group: Group) => [...group.figures.map(f => f.wrap), ...group.overlaps];
  let previous: Group | undefined;
  const initials = new Map<number, HTMLElement>();
  const grids = new Map<number, NonNullable<ReturnType<typeof floatGrid>>>();
  let hadFloat = false, hadGrid = false;

  // A batch may end in the middle of a wrapped question. Retain its
  // floats until a later paragraph clears them, including after a page cut.
  function canDiscardBefore(node: HTMLElement) {
    return (!active.size && !initials.size && !grids.size) || node.style.clear === "both";
  }

  function discard(count: number) {
    hadGrid ||= grids.size > 0;
    hadFloat ||= hadGrid || active.size > 0 || initials.size > 0;
    if (previous && previous.index < count) previous = undefined;
    for (const [owner, group] of active) {
      if (group.index < count) active.delete(owner);
      else group.index -= count;
    }
    function reindex<T>(entries: Map<number, T>) {
      for (const [index, item] of [...entries]) {
        entries.delete(index);
        if (index >= count) entries.set(index - count, item);
      }
    }
    reindex(initials);
    reindex(grids);
  }

  function append(blocks: WordBlock[], first: number) {
    for (let index = first; index < blocks.length; index++) {
      const block = blocks[index];
      const node = flow.children[index] as HTMLElement;
      if (!node) continue;
      if (block.kind === "table") {
        previous = undefined;
        if (hadGrid || grids.size) node.style.clear = "both";
        const grid = floatGrid(node, block, width, height);
        if (grid) grids.set(index, grid);
        continue;
      }
      let wraps = regionsOf(block.print);
      const priorParts = previous && parts(previous);
      const initial = block.print?.dropCap && node.querySelector<HTMLElement>("[data-ee-drop-cap]");
      // Measure the full option grid first. A figure may be anchored
      // in the question but begin several lines below it.
      let shares = false;
      if (block.optionStarts && !block.pageBreakBefore && previous && priorParts?.every(r => r.side === "right")) {
        const start = flow.children[previous.index].getBoundingClientRect().top;
        shares = fitOptionGrid(node, block, width, priorParts, start);
      }
      // A full-width exclusion that catches the first line moves the
      // paragraph itself. Leaving only the inline text to wrap keeps
      // its caption, shaded frame and overlaid diagrams above the text.
      let blocked = false;
      if (previous && priorParts?.some(r => r.side === "left" ? r.x >= width : r.x <= 0)) {
        const start = flow.children[previous.index].getBoundingClientRect().top;
        const y = node.getBoundingClientRect().top - start;
        const pitch = block.style.linePixels ?? block.textStyle.size ?? defaultTextSize;
        blocked = priorParts.some(r => (r.side === "left" ? r.x >= width : r.x <= 0) && y + pitch > r.y && y < r.bottom);
      }
      // A heading can anchor an illustration for the question below it.
      // Its first line still has to wrap around that side illustration.
      const prior = blocks[index - 1];
      const followsHeading = previous?.index === index - 1 && prior?.kind === "paragraph" && prior.heading;
      const boundary = initial || blocked || block.pageBreakBefore ||
        !grids.has(index - 1) && (block.heading || block.styleId === "ee-question" && !followsHeading || block.optionStarts && !shares);
      if (boundary) previous = undefined;
      let overlaps: Wrap[] = [];
      if (wraps && previous && priorParts && wraps.some(w => priorParts.some(r => r.side === w.side))) {
        const y = node.getBoundingClientRect().top;
        const offset = y - flow.children[previous.index].getBoundingClientRect().top;
        if (offset > 0 && previous.elements.some(el => y < el.getBoundingClientRect().bottom)) {
          overlaps = priorParts.filter(r => r.bottom > offset).map(r => translated(r, offset));
          for (const el of previous.elements) {
            const rect = el.getBoundingClientRect();
            if (rect.bottom > y) el.style.height = Math.max(0, y - rect.top) + "px";
          }
        }
      }
      if ((hadFloat || active.size || initials.size || grids.size) && (boundary || wraps)) node.style.clear = "both";
      if (initial) initials.set(index, initial);
      // Measure before the canvas excludes any text. The anchor refers
      // to the row reached at its position in the original text, not a
      // later row produced by wrapping the rest of the paragraph.
      for (const drawing of block.drawings ?? []) {
        if (!drawing.canvasAfter) continue;
        const pin = node.querySelector<HTMLElement>(`[data-ee-anchor-end="${drawing.canvasAfter}"]`);
        const offset = pin && anchorLine(node, pin);
        if (!offset) continue;
        if (!offsets.has(node)) offsets.set(node, new Map());
        offsets.get(node)!.set(drawing.order, offset);
      }
      if (!wraps) continue;
      if (offsets.has(node)) wraps = wraps.map(r => translated(r, -lineOffset(node, r.order)));
      const exclusions = [...wraps, ...overlaps];
      // The float may belong to the options themselves. Keep its
      // containing block at full width for wrapping subsequent text.
      if (block.optionStarts) fitOptionGrid(node, block, width, exclusions);
      const elements = spacers(node, width, exclusions);
      if (!elements.length) continue;
      node.prepend(...elements);
      previous = { index, figures: wraps.map(wrap => ({ wrap })), overlaps, elements };
      active.set(node, previous);
    }
  }

  function fit(boxes: (LineBand & { el: HTMLElement; inkBottom: number })[], start: number, cut: number, bottom: number) {
    for (const group of active.values()) {
      const { index, figures } = group, anchor = boxes[index];
      if (anchor.top < start - .5 || anchor.top >= cut - .25) continue;
      const targets = new Map<Figure, number>();
      for (const figure of figures) {
        const { wrap, placed } = figure;
        if (placed !== undefined) continue;
        const top = anchor.top + wrap.y, height = wrap.bottom - wrap.y;
        if (height > bottom - start) continue;
        const here = canvasTop(top, height, start, bottom);
        if (here === undefined || here < top - .5) {
          // Carry only this picture when its midpoint leaves the
          // column. The rest of the group can still fit beside its text.
          targets.set(figure, here ?? (cut + Math.max(0, top - bottom)));
        }
      }
      if (!targets.size) continue;
      const target = Math.min(...targets.values());
      let first = index;
      while (first > 0 && boxes[first - 1].inkBottom > target && boxes[first - 1].top >= start - .5
          && !boxes[first].el.dataset.breakBefore && boxes[first - 1].el.tagName === "P" && !active.has(boxes[first - 1].el)) first--;
      // Rebase every strip to the new first paragraph. Only the
      // displaced images need an absolute position for the next pass.
      const delta = anchor.top - boxes[first].top;
      const regions = figures.map(figure => {
        const { wrap } = figure, position = targets.get(figure) ?? figure.placed;
        const y = position === undefined ? wrap.y + delta : position - boxes[first].top;
        return { ...wrap, y, bottom: y + (wrap.bottom - wrap.y) };
      });
      const overlaps = group.overlaps.map(r => translated(r, -delta));
      const elements = spacers(boxes[first].el, width, [...regions, ...overlaps]);
      if (!elements.length) continue;
      for (const el of group.elements) el.remove();
      for (let i = first + 1; i <= index; i++) boxes[i].el.style.clear = "";
      boxes[first].el.prepend(...elements);
      figures.forEach((figure, i) => {
        figure.wrap = regions[i];
        figure.placed = targets.get(figure) ?? figure.placed;
      });
      Object.assign(group, { index: first, overlaps, elements });
      // Once the next paragraph clears the float, subsequent lines
      // can only move vertically. They keep their line breaks.
      let end = index + 1;
      while (end < boxes.length && !boxes[end].el.style.clear) end++;
      return { first, end };
    }
  }
  function exclusions(origin: number, bands: LineBand[]) {
    const carried = new Map<Element, HTMLElement[]>();
    const carry = (index: number, ...regions: Wrap[]) => {
      const end = Math.max(...regions.map(r => r.bottom));
      const start = flow.children[index].getBoundingClientRect().top;
      for (let i = index + 1; i < flow.children.length; i++) {
        const node = flow.children[i] as HTMLElement;
        if (node.style.clear || node.tagName !== "P") break;
        const dy = node.getBoundingClientRect().top - start;
        if (dy >= end) break;
        const elements = spacers(node, width, regions.map(r => translated(r, dy)));
        if (elements.length) carried.set(node, elements);
      }
    };
    for (const group of active.values()) carry(group.index, ...parts(group));
    for (const [index, grid] of grids) {
      const rect = flow.children[index].getBoundingClientRect();
      bands.push({ top: rect.top - grid.offset - origin, bottom: rect.bottom - origin });
      carry(index, { order: 0, side: grid.side, x: grid.x, y: -grid.offset, bottom: rect.height + grid.bottom });
    }
    for (const [index, initial] of initials) {
      const paragraph = flow.children[index] as HTMLElement;
      const rect = initial.getBoundingClientRect(), box = paragraph.getBoundingClientRect();
      bands.push({ top: box.top - origin, bottom: rect.bottom - origin });
      if (rect.bottom > box.bottom && paragraph.style.display !== "flow-root") {
        carry(index, { order: 0, side: "left", x: rect.right - box.left + parseFloat(initial.style.marginRight),
          y: rect.top - box.top, bottom: rect.bottom - box.top });
      }
    }
    return carried;
  }
  const find = (owner: HTMLElement, order: number) => active.get(owner)?.figures.find(f => f.wrap.order === order);
  return { append, canDiscardBefore, discard, find, fit, exclusions, lineOffset };
}
