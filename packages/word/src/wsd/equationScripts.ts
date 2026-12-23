import type { WordParagraph } from "../model";
import { formulaLeading, songAscent } from "./metrics";

export function scriptFraction(math: Element) {
  const root = math.firstElementChild;
  return !!root && (root.localName === "msup" || root.localName === "msub") &&
    !root.nextElementSibling && !!root.lastElementChild?.querySelector("mfrac");
}

/** Relative to an ordinary text base, positive down. Leave a clear
 * strip between simultaneous indices even if one contains a descender. */
export function scriptBaseline(upper: boolean, em: number, ascent: number, descent: number, baseAscent = 0) {
  return upper ? -Math.max(.35 * em, baseAscent - .35 * em, .3 * em + descent) : Math.max(.15 * em, ascent - .25 * em);
}

export function closingDelimiter(script: Element) {
  const glyph = script.firstElementChild?.firstElementChild;
  return !!glyph?.matches("mo:only-child:not([fence])") && /^[)\]}⟩]$/.test(glyph.textContent ?? "");
}

/** The native shifts depend on the parent's writing line. In particular,
 * a descender on y or log must not lower its subscript. Temporary
 * zero-sized spaces reveal both MathML baselines independently of ink.
 * Insert, measure and remove all markers in batches. */
export function alignScripts(flow: HTMLElement, byId: ReadonlyMap<string, WordParagraph>) {
  const markers: Element[] = [];
  const mark = (row: Element) => {
    const pin = flow.ownerDocument.createElementNS(row.namespaceURI, "mspace");
    markers.push(pin);
    row.append(pin);
    return pin;
  };
  const entries = [];
  for (const script of flow.querySelectorAll("math :is(msup, msub, msubsup)")) {
    const base = script.firstElementChild;
    if (!base || base.localName !== "mrow") continue;
    const glyph = base.firstElementChild;
    // A typed closing delimiter is a character base with a descender.
    // A stretched pair is a box and supplies its own script position.
    const textBase = base.childElementCount === 1 && glyph &&
      (glyph.matches("mi, mn, mspace") || closingDelimiter(script));
    const fraction = script.parentElement?.localName === "math" && scriptFraction(script.parentElement);
    if (!textBase && !fraction) continue;
    let origin: Element | undefined;
    for (const box of Array.from(script.children).slice(1) as MathMLElement[]) {
      if (box.localName !== "mrow") continue;
      if (!fraction && box.querySelector(":not(mrow, mi, mn, mo, mspace), mo[fence]")) continue;
      const upper = script.localName === "msup" || script.localName === "msubsup" && box === script.lastElementChild;
      origin ??= mark(base);
      entries.push({ script, baseRow: base, box, origin, upper, fraction, pin: mark(box) });
    }
  }
  const depths = new Map<Element, number>();
  if (!entries.length) return depths;
  const lines: [HTMLElement, number][] = [];
  const shifts = entries.map(({ script, baseRow, box, origin, upper, fraction, pin }) => {
    const base = origin.getBoundingClientRect().top, line = pin.getBoundingClientRect().top;
    const em = parseFloat(getComputedStyle(script).fontSize), rect = box.getBoundingClientRect();
    if (!rect.height || !em) return 0;
    if (upper && script.closest("mfrac")) depths.set(script, (baseRow.getBoundingClientRect().bottom - base) / em);
    const target = scriptBaseline(upper, em, line - rect.top, rect.bottom - line, closingDelimiter(script) ? .8 * em : 0);
    const delta = base + target - line;
    // A descending letter in the index needs space underneath the
    // ordinary CJK ascent. The base's own descender has no effect here.
    if (!upper && !fraction && script.parentElement?.localName === "math" && rect.bottom > line) {
      const holder = script.parentElement.parentElement!;
      const block = byId.get(holder.closest<HTMLElement>("[data-word-block]")?.dataset.wordBlock ?? "");
      if (block?.print?.leading !== undefined) {
        const height = songAscent * em + target + rect.bottom - line + formulaLeading(block.print);
        if (height > Math.max(parseFloat(holder.style.lineHeight) || 0, block.style.linePixels ?? 0)) {
          lines.push([holder, height]);
        }
      }
    }
    // A stacked index can already have extra clearance from its base.
    return fraction ? (upper ? Math.min(0, delta) : Math.max(0, delta)) : delta;
  });
  for (const marker of markers) marker.remove();
  for (const [holder, height] of lines) holder.style.lineHeight = height + "px";
  entries.forEach(({ box }, index) => {
    if (shifts[index]) Object.assign(box.style, { position: "relative", top: shifts[index] + "px" });
  });
  return depths;
}
