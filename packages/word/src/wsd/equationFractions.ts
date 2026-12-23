import { fenceGroup, fenceSize } from "./equationSizes";
import type { WordBlock, WordParagraph, WordPrintTypography } from "../model";
import { cjkAlphabet } from "./composition";
import { stretchFences } from "./equationRows";
import { alignScripts, scriptFraction } from "./equationScripts";
import { bodyAscent, defaultTextSize, formulaLeading, fractionClearance, symbolAscent } from "./metrics";

/** Positive offsets run down from the fraction bar. The bar's two
 * bearings are independent. Descenders in the numerator and ascenders
 * in the denominator can each require more than their minimum. */
export function fractionOffsets(em: number, descent: number, ascent: number, gap = .2) {
  return {
    numerator: -Math.max(.23 * em, descent + .17 * em),
    denominator: Math.max(.7 * em, ascent) + (gap + .05) * em
  };
}

/** Plain text brackets and ideographs occupy a complete font cell.
 * Its height already includes the space below the baseline. */
function fullCell(row: Element) {
  return /[(){}\[\]\p{Script=Han}]/u.test(row.textContent ?? "");
}

function operandHeight(row: Element, depths?: ReadonlyMap<Element, number>) {
  const root = row.querySelector("msqrt");
  const fence = row.querySelector("mo[fence]") || fullCell(row);
  const powers = row.querySelectorAll("msup");
  let below = .05;
  for (const power of powers) below = Math.max(below, depths?.get(power) ?? 0);
  const bars = Array.from(row.querySelectorAll("mo")).filter(op => op.textContent === "|" || op.textContent === "‖");
  // The font's paired vertical strokes extend equally far to both
  // sides of the axis. An ordinary text delimiter uses its own cell.
  // A power keeps the ascent of the base face. A Latin typeface
  // and a symbol font can have quite different vertical metrics.
  let above = .7;
  for (const power of powers) {
    const face = power.firstElementChild?.querySelector("[data-ee-face]")?.getAttribute("data-ee-face");
    above = Math.max(above, bodyAscent(face ?? undefined) || symbolAscent);
  }
  let inner = above + below;
  // Delimiters alongside a radical share a baseline with it. Only
  // a delimiter inside the argument also carries the radical's rise.
  const outside = root && !fullCell(root) && !root.querySelector("mo[fence], msup");
  if (outside) inner = Math.max(inner, .75 + 1 / 8);
  if (fence || bars.length) inner = Math.max(inner, 1);
  if (bars.some(bar => bar.hasAttribute("fence"))) inner = Math.max(inner, 2 * (symbolAscent - .3));
  return inner + (root && !outside ? 1 / 8 : 0);
}

/** Distances in em from the rule to the top and bottom of the stack.
 * A square root adds leading above its argument. A delimiter in the
 * argument still has to balance its two sides about its own axis. */
export function fractionExtents(math: Element, typography?: WordPrintTypography, depths?: ReadonlyMap<Element, number>) {
  if (!math.querySelector("mfrac") ||
      math.querySelector("mroot, mover, msub, msubsup, msup msup, mfrac mfrac, mfrac[data-ee-small], mfrac[linethickness], " +
        "msqrt msqrt, msup msqrt")) return;
  let top = 0, bottom = 0, group = -1;
  for (const f of math.querySelectorAll("mfrac")) {
    if (!f.firstElementChild || !f.lastElementChild) return;
    // Clear the descent of the fraction's own font. If the numerator
    // already has a descender, only the uncovered part is needed.
    const numerator = f.firstElementChild;
    const face = f.getAttribute("data-ee-rule-face");
    const ascent = face === "PM Extra" || face === "FS Math Type" ? symbolAscent : bodyAscent(face ?? undefined);
    const descent = /[(){}\[\]gjpqy]/.test(numerator.textContent ?? "") ? .2 : .05;
    const gap = ascent ? Math.max(.12, 1 - ascent - descent) : .12;
    top = Math.max(top, operandHeight(numerator, depths) + gap);
    bottom = Math.max(bottom, operandHeight(f.lastElementChild, depths));
    const pair = f.parentElement?.closest("mrow:has(> mo[fence])");
    for (const op of pair?.querySelectorAll(":scope > mo[fence]") ?? []) {
      group = Math.max(group, fenceGroup(op.textContent));
    }
  }
  bottom += typography?.denominatorGap ?? .2;
  const size = fenceSize(top, bottom, group, typography);
  // A radical enclosing the stack adds one eighth of its em above
  // the argument. The depth of the fraction already clears the hook.
  if (math.querySelector("msqrt mfrac")) size.top += 1 / 8;
  return size;
}

function marker(row: Element, name = "mspace") {
  const pin = row.ownerDocument.createElementNS(row.namespaceURI, name);
  row.append(pin);
  return pin;
}

function markFraction(math: MathMLElement) {
  const holder = math.parentElement;
  if (!holder || holder.style.verticalAlign !== "middle" ||
      math.querySelector("mtable, mfrac[linethickness], msqrt mfrac, mover mfrac, mroot")) return;
  const rows = [];
  for (const fraction of math.querySelectorAll("mfrac")) {
    // Small fractions and fractions in another formula have their own
    // axis. Adjust only the fractions on the paragraph's writing line.
    if (fraction.hasAttribute("data-ee-small") ||
        fraction.parentElement?.closest("mfrac, msup, msub, msubsup, msqrt, mroot, munder, mover")) continue;
    const [n, d] = Array.from(fraction.children) as MathMLElement[];
    if (n?.localName !== "mrow" || d?.localName !== "mrow") continue;
    rows.push({ n, d, top: marker(n), bottom: marker(d) });
  }
  if (!rows.length) return;
  const baseline = math.ownerDocument.createElement("span");
  baseline.style.cssText = "display:inline-block;vertical-align:baseline;width:0;height:0";
  holder.after(baseline);
  // An empty table is centered on the font's math axis. An empty
  // space sits on the baseline. Neither depends on the fraction's ink.
  return { math, holder, rows, axis: marker(math, "mtable"), base: marker(math), baseline };
}

function rowInk(row: Element) {
  // An index can have moved inside its reserved MathML box. Only ink,
  // including the shifted index, has to clear the bar.
  if (row.querySelector("msup, msub, msubsup") && !row.querySelector("mfrac, msqrt, mroot, mover, munder")) {
    let top = Infinity, bottom = -Infinity;
    for (const glyph of row.querySelectorAll("mo, mi, mn")) {
      const rect = glyph.getBoundingClientRect();
      if (rect.height && rect.width) {
        top = Math.min(top, rect.top);
        bottom = Math.max(bottom, rect.bottom);
      }
    }
    if (bottom > top) return { top, bottom };
  }
  return row.getBoundingClientRect();
}

/** A fixed-width Latin letter inside a CJK cell has a shorter tail
 * than its proportional fallback in the browser. Keep mixed alphabets
 * and tall operators at their actual measured depth. */
export function fractionDescent(row: Element, em: number, measured: number, typography?: WordPrintTypography) {
  if (!cjkAlphabet("fzletter", typography) || measured <= em / 8 ||
      !row.querySelector('mi[data-ee-face="fzletter"]') ||
      row.querySelector('mi:not([data-ee-face="fzletter"])') ||
      !/^[a-zA-Z0-9+−=.-]+$/.test(row.textContent ?? "")) return measured;
  return em / 8;
}

function move(node: MathMLElement, delta: number) {
  if (Math.abs(delta) > .01) Object.assign(node.style, { position: "relative", top: delta + "px" });
}

/** Preserve line spacing around an asymmetric fraction by moving its
 * unused padding to the other side before requesting extra height. */
function alignFractionBars(flow: HTMLElement, radicalBias: ReadonlyMap<Element, number>, typography?: WordPrintTypography) {
  const entries = [];
  for (const math of flow.querySelectorAll<MathMLElement>("math:has(mfrac)")) {
    const item = markFraction(math);
    if (item) entries.push(item);
  }
  const changes: (() => void)[] = [];
  for (const { math, holder, rows, axis, base, baseline } of entries) {
    const em = parseFloat(getComputedStyle(math).fontSize);
    const line = baseline.getBoundingClientRect().top, bar = axis.getBoundingClientRect().top;
    const bounds = holder.getBoundingClientRect();
    if (!em || !bounds.height || line < bounds.top || line > bounds.bottom) continue;
    const shift = line - .3 * em - bar;
    let above = Infinity, below = Infinity;
    const plain = !math.querySelector("msup, msub, msubsup, mover, munder, msqrt, mroot, mfrac mfrac, mo[fence]");
    let addTop = 0, addBottom = 0;
    for (const { n, d, top, bottom } of rows) {
      const first = rowInk(n), second = rowInk(d);
      const u = top.getBoundingClientRect().top, v = bottom.getBoundingClientRect().top;
      const depth = plain ? fractionDescent(n, em, first.bottom - u, typography) : first.bottom - u;
      const offsets = fractionOffsets(em, depth, v - second.top, typography?.denominatorGap);
      if (plain) {
        // The row below a baseline normally reserves .05 em. Let a
        // descender increase just its own side of the fraction. Adjacent
        // fractions can set opposite limits on the same text line.
        if (!fullCell(n)) addTop = Math.max(addTop, -offsets.numerator - .23 * em);
        if (!fullCell(d)) addBottom = Math.max(addBottom, fractionDescent(d, em, second.bottom - v, typography) - .05 * em);
      }
      const up = bar - u + offsets.numerator, down = bar - v + offsets.denominator;
      above = Math.min(above, first.top + up + shift - bounds.top);
      below = Math.min(below, bounds.bottom - second.bottom - down - shift);
      changes.push(() => { move(n, up); move(d, down); });
    }
    // Keep the rule on the text axis. With a radical the ink and the
    // inline box can have different centres, even at the same height.
    const bias = radicalBias.get(math);
    const desired = bias === undefined ? 0 : bias * em + (bounds.top + bounds.bottom) / 2 - (bar + shift);
    const transfer = above + below >= 0 ? Math.min(below, Math.max(-above, desired)) :
      Math.min(Math.max(0, -above), Math.max(0, below))
      - Math.min(Math.max(0, -below), Math.max(0, above));
    const align = line - base.getBoundingClientRect().top + transfer;
    // Include any residual ink in the inline box itself. A margin
    // protects the next line but leaves a clipped cell or fragment free
    // to cut off a high ascender or the tail of a denominator.
    const style = getComputedStyle(holder);
    const top = Math.max(addTop, -(above + transfer));
    const bottom = Math.max(addBottom, -(below - transfer));
    const pt = parseFloat(style.paddingTop), pb = parseFloat(style.paddingBottom);
    changes.push(() => {
      if (Math.abs(transfer) > .01 || addTop || addBottom) holder.style.verticalAlign = align + "px";
      if (top) holder.style.paddingTop = pt + top + "px";
      if (bottom) holder.style.paddingBottom = pb + bottom + "px";
      for (const child of Array.from(math.children)) move(child as MathMLElement, shift + transfer);
    });
  }
  for (const { rows, axis, base, baseline } of entries) {
    axis.remove(); base.remove(); baseline.remove();
    for (const { top, bottom } of rows) { top.remove(); bottom.remove(); }
  }
  for (const apply of changes) apply();
}

/** MathML supplies the actual ink bounds. Estimate only the clearance
 * missing from a fallback font. A script on each side of a fraction bar
 * takes more room than a script confined to one row. */
function stackedClearance(math: Element, em: number, leading: number, ink: number,
  depths: ReadonlyMap<Element, number>, borrowed: number, radicalBias: Map<Element, number>, typography?: WordPrintTypography) {
  const reserve = (extent: number, minimum: number) =>
    Math.max((extent * em + leading - ink) / 2, minimum * em - borrowed / 2, 0);
  // A reduced fraction scales its operands. A radical over the
  // fraction uses the outer size, while one in either operand uses
  // the reduced size. Only the paragraph supplies the line leading.
  const small = math.querySelector("mfrac[data-ee-small]");
  if (small && !math.querySelector("mfrac:not([data-ee-small]), mfrac mfrac, msup msup, msup mfrac, msub, msubsup, mo[fence], mroot, mover, msqrt msqrt")) {
    const scale = small.closest("[data-ee-box]") ? typography?.boxFraction : typography?.smallFraction;
    const ratio = scale ?? .8;
    let above = 0, below = 0;
    for (const f of math.querySelectorAll("mfrac")) {
      if (!f.firstElementChild || !f.lastElementChild) continue;
      above = Math.max(above, operandHeight(f.firstElementChild, depths) * ratio + (f.closest("msqrt") ? 1 / 8 : 0));
      below = Math.max(below, operandHeight(f.lastElementChild, depths) * ratio);
    }
    return reserve(above + below + .1 + (typography?.denominatorGap === .125 ? .12 : .15), 0);
  }
  if (math.querySelector("msqrt mfrac, mroot mfrac")) {
    const size = fractionExtents(math, typography, depths);
    return size ? reserve(size.top + size.bottom, 0) : reserve(2.25, .25);
  }
  if (math.querySelector("mfrac mover")) return reserve(2.7, .28);
  const extent = math.querySelector("mfrac mo[fence], mfrac msup, mfrac msqrt") &&
    fractionExtents(math, typography, depths);
  if (extent) {
    const total = extent.top + extent.bottom;
    if (math.querySelector("mfrac msqrt")) {
      // Preserve the asymmetric distances on the two sides of the rule.
      radicalBias.set(math, extent.top - total / 2);
      // A browser may add its own leading above both radical signs.
      // Use the paragraph leading for that clearance before expanding
      // the line. No glyph is scaled or clipped.
      return Math.max(-leading / 2, (total * em + leading - ink) / 2);
    }
    return reserve(total, 0);
  }
  const root = math.querySelector("mfrac msqrt, mfrac mroot");
  const upper = math.querySelector("mfrac msup, mfrac msubsup");
  const lower = math.querySelector("mfrac msub, mfrac msubsup");
  if (root && !upper && !lower && !math.querySelector("mfrac mfrac")) return reserve(2, .235);
  if ((upper && !root) || lower) {
    const fractions = Array.from(math.querySelectorAll("mfrac"));
    const both = fractions.some(fraction =>
      Array.from(fraction.children).every(row => row.querySelector("msub, msup, msubsup")));
    // Moving separate indices closer to the bar leaves part of their
    // original row boxes unoccupied. Count that padding only once.
    if (upper && lower && !math.querySelector("msubsup, msqrt, mroot, mfrac mfrac, mfrac[data-ee-small]")) {
      let padding = 0;
      for (const fraction of fractions) {
        let unused = 0;
        for (const row of fraction.children) {
          const bounds = rowInk(row);
          unused += Math.max(0, row.getBoundingClientRect().height - (bounds.bottom - bounds.top));
        }
        padding = Math.max(padding, unused);
      }
      return reserve(both ? 2.15 : 1.95, Math.max(.1, .15 - padding / (2 * em)));
    }
    return reserve(both ? 2.15 : 1.95, upper ? .15 : .2);
  }
  // For a power on a tall delimiter, only the portion of the
  // superscript above the .35-em inset increases the stack height.
  if (typography?.denominatorGap === .125 && math.querySelector("msup mo[fence]") &&
      !math.querySelector("mfrac msup, mfrac msub, mfrac msqrt, mfrac mfrac, mfrac[data-ee-small]")) {
    const stack = fractionExtents(math, typography, depths);
    if (stack) {
      let extra = 0;
      for (const row of math.querySelectorAll("msup:has(mfrac) > :last-child")) {
        extra = Math.max(extra, row.getBoundingClientRect().height / em - .35);
      }
      return reserve(stack.top + stack.bottom + extra, 0);
    }
  }
  // A delimiter enclosing the fraction shares its height. The same
  // face-dependent bar clearance applies with or without that delimiter.
  if (typography?.denominatorGap === .125 && !math.querySelector("mfrac mo[fence], mfrac mfrac, mfrac[data-ee-small]")) {
    const stack = fractionExtents(math, typography, depths);
    return reserve(stack ? stack.top + stack.bottom : 1.5 + .12 + typography.denominatorGap, 0);
  }
  const base = fractionClearance(em, leading, em + leading, ink, 0);
  // The fixed-cell letter face has taller bounds inside stretched fences.
  const extra = !math.querySelector("mo[fence]") ? .05 : math.querySelector("[data-ee-face=fzletter]") ? .11 : .08;
  return Math.max(.28 * em - borrowed / 2, base + extra * em);
}

/** Keep the underline at the writing line's descent plus one pen
 * width. When a fraction needs more depth than the field provides,
 * reserve the overflow and a tenth of an em above the answer line. */
function alignRuledAnswers(flow: HTMLElement, byId: ReadonlyMap<string, WordParagraph>) {
  const fields = [];
  for (const holder of flow.querySelectorAll<HTMLElement>("[data-ee-raise-answer]:has(mfrac, mtable[data-ee-compact])")) {
    const id = holder.closest<HTMLElement>("p[data-word-block]")?.dataset.wordBlock;
    const block = id && byId.get(id);
    const rule = holder.lastElementChild as HTMLElement | null;
    if (!block || block.print?.leading === undefined || rule?.style.position !== "absolute") continue;
    const math = holder.querySelector("math");
    const flex = math && holder.style.display === "inline-flex";
    const baseline = flex ? marker(math) : holder.ownerDocument.createElement("span");
    if (!flex) {
      baseline.setAttribute("style", "display:inline-block;vertical-align:baseline;width:0;height:0");
      holder.append(baseline);
    }
    fields.push({ holder, rule, baseline, block, leading: formulaLeading(block.print) });
  }
  const changes = [];
  for (const { holder, rule, baseline, block, leading } of fields) {
    const style = getComputedStyle(holder);
    const em = parseFloat(style.fontSize), depth = holder.getBoundingClientRect().bottom - baseline.getBoundingClientRect().top;
    const descent = (1 - (bodyAscent(block.textStyle.font) || .8)) * em + leading / 2;
    if (depth > descent + em / 10) {
      const pen = em * 6 / 127;
      changes.push({ holder, rule, shift: depth - descent + em / 10,
        padding: parseFloat(style.paddingBottom) + em / 10,
        bottom: leading / 2 - pen * (1 + Number(holder.dataset.eeRaiseAnswer) / 2) });
    }
  }
  for (const { baseline } of fields) baseline.remove();
  for (const { holder, rule, shift, padding, bottom } of changes) {
    holder.style.verticalAlign = shift + "px";
    holder.style.paddingBottom = padding + "px";
    rule.style.bottom = bottom + "px";
  }
}

/** Option widths determine which fractions share a row. Read all boxes
 * before changing the clearance, while the paragraph still has its full
 * leading. Do not borrow space across paragraph or image boundaries. */
export function spaceFractions(flow: HTMLElement, blocks: WordBlock[], typography?: WordPrintTypography) {
  // A table is one block in the page flow, but each cell has its own
  // paragraphs and leading. Resolve the measured formula to its owner
  // even inside a merged cell or a table nested in another table.
  const byId = new Map<string, WordParagraph>();
  function index(block: WordBlock) {
    if (block.kind === "paragraph") byId.set(block.id, block);
    else for (const row of block.rows) for (const cell of row) cell.blocks.forEach(index);
  }
  blocks.forEach(index);
  const depths = alignScripts(flow, byId);
  const radicalBias = new Map<Element, number>();
  const changes: [HTMLElement, number, boolean?][] = [];
  for (const el of flow.querySelectorAll<HTMLElement>("p[data-word-block]:has(mfrac)")) {
    const block = byId.get(el.dataset.wordBlock!);
    if (block?.print?.leading === undefined || !block.style.linePixels) continue;
    const pitch = block.style.linePixels, em = block.textStyle.size ?? defaultTextSize;
    const leading = formulaLeading(block.print), borrowed = block.print.leading - leading;
    const tight = pitch <= em + block.print.leading;
    if (el.querySelector(tight ? "img" : "img:not([data-word-drawing] img)")) continue;
    if (tight) {
      // Short lowercase glyphs must reserve the same minimum numerator
      // and denominator height as digits, also inside an interval.
      for (const math of el.querySelectorAll("math")) {
        const holder = math.parentElement;
        if (!holder || !math.querySelector("mfrac:not([linethickness])") || math.querySelector("mtable, [data-ee-circle]") || scriptFraction(math)) continue;
        const ink = math.getBoundingClientRect().height;
        const size = parseFloat(holder.style.fontSize) || em;
        const padding = stackedClearance(math, size, leading, ink, depths, borrowed, radicalBias, typography);
        if (borrowed || padding !== .28 * size) changes.push([holder, padding]);
      }
      continue;
    }
    const bounds = el.getBoundingClientRect();
    const boxes = Array.from(el.querySelectorAll("math"), math => {
      const holder = math.parentElement!;
      return { math, holder, rect: holder.getBoundingClientRect() };
    }).filter(box => box.rect.height > pitch).sort((a, b) => a.rect.top - b.rect.top);
    let top = bounds.top;
    for (let start = 0; start < boxes.length;) {
      const first = boxes[start].rect;
      let end = start + 1, bottom = first.bottom;
      while (end < boxes.length && boxes[end].rect.top < bottom - pitch / 2) {
        bottom = Math.max(bottom, boxes[end].rect.bottom);
        end++;
      }
      const next = boxes[end]?.rect.top ?? bounds.bottom;
      const adjacent = Number(first.top - top > pitch / 2) + Number(next - bottom > pitch / 2);
      // Options are centered as complete cells. A neighbouring plain
      // row can supply the free space for the whole cell, whereas a
      // running text line shares only its adjacent half.
      const plain = adjacent && block.optionStarts ? 2 : adjacent;
      for (let j = start; j < end; j++) {
        const { math, holder } = boxes[j];
        // The fences around a fraction share its clearance, including
        // when the entire expression is raised to a power.
        const fractions = math.querySelectorAll("mfrac");
        if (!fractions.length || scriptFraction(math) ||
            math.querySelector("mtable, msqrt mfrac, mroot, mfrac[linethickness]")) continue;
        const fenced = math.querySelector("mo[fence]") &&
          !math.querySelector("mfrac mo[fence], msqrt, msup, msub, msubsup") &&
          Array.from(fractions).every(frac => frac.parentElement?.closest("mrow:has(> mo[fence])"));
        const limits = fenced ? fractionExtents(math, typography, depths) : undefined;
        if (!limits && !Array.from(fractions).every(frac => Array.from(frac.children).every(row =>
              (/^\d+$/.test(row.textContent ?? "") ||
                !math.querySelector("mo[fence], msqrt") && /^[A-Za-zα-ω0-9+−.-]+$/.test(row.textContent ?? "")) &&
              !row.querySelector("mfrac, msup, msub, msubsup, mover")))) continue;
        // A radical in a numerator adds ink on one side of the bar.
        // Recentring the whole box pushes the following row down.
        const padding = fractionClearance(parseFloat(holder.style.fontSize) || em, leading, pitch, math.getBoundingClientRect().height, plain,
          limits && limits.top + limits.bottom);
        changes.push([holder, padding, !block.print.vertical && !!math.querySelector("mfrac msqrt")]);
      }
      top = bottom;
      start = end;
    }
  }
  for (const [holder, padding, baseline] of changes) {
    // Chromium truncates each padding edge to 1/64 CSS px. Round a
    // minimum clearance up so repeated fractions don't shrink the page.
    holder.style.paddingBlock = Math.ceil(Math.max(0, padding) * 64) / 64 + "px";
    if (padding < 0) holder.style.marginBlock = Math.ceil(padding * 64) / 64 + "px";
    if (baseline) holder.style.verticalAlign = "baseline";
  }
  alignFractionBars(flow, radicalBias, typography);
  alignRuledAnswers(flow, byId);
  stretchFences(flow);
}
