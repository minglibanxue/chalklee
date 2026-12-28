import type { PaperFormulaDraws } from "./paperFormulas";
import { PAPER_LAYOUT_DENSITY } from "./viewport";

const selector = "[data-chalklee-inline-math] > .chalklee-math-render";
const units = 64 * PAPER_LAYOUT_DENSITY;
const snap = (px: number) => Math.round(px * units) / units;

// A question may run through several columns. Keep the exact inline box and
// its baseline, without retaining the measurement view or any of its glyphs.
export function measureColumnFormulas(block: HTMLElement, scale: number, pageTop: number) {
  const hosts = block.querySelectorAll<HTMLElement>(selector);
  if (hosts.length < 96) return;
  return Array.from(hosts, host => {
    const latex = host.firstElementChild;
    // Line breaking, option widths and aligned equals signs need the actual glyphs.
    if (host.childElementCount !== 1 || !latex?.matches(".ML__latex") || host.style.zoom ||
      host.hasAttribute("data-broken") || host.closest("[data-equals-sign], [data-chalklee-option]")) return;
    const strut = latex.querySelector(":scope > .ML__strut");
    if (!strut) return;
    const rect = latex.getBoundingClientRect(), foot = strut.getBoundingClientRect();
    if (!rect.width || !foot.height) return;
    return {
      label: host.getAttribute("aria-label"), top: (rect.top - pageTop) / scale,
      width: snap(rect.width / scale), height: snap(rect.height / scale), depth: snap((rect.bottom - foot.bottom) / scale)
    };
  });
}

type Sizes = NonNullable<ReturnType<typeof measureColumnFormulas>>;
const overscan = 80;

/** Draw the visible lines in the jump itself. The rest of the same question
 * keeps its measured line breaks until its glyphs are drawn over the next frames. */
export class ColumnFormulaPaint {
  private pending: PaperFormulaDraws = new Map();
  private frame?: number;

  constructor(private readonly content: HTMLElement) {}

  defer(block: HTMLElement, sizes: Sizes, tasks: PaperFormulaDraws, top: number, bottom: number) {
    const hosts = block.querySelectorAll<HTMLElement>(selector);
    if (hosts.length !== sizes.length) return;
    hosts.forEach((host, i) => {
      const size = sizes[i], draw = tasks.get(host);
      if (!size || !draw || host.hasChildNodes() || host.getAttribute("aria-label") !== size.label) return;
      if (size.top + size.height >= top - overscan && size.top <= bottom + overscan) return;
      const slot = host.ownerDocument.createElement("span");
      slot.setAttribute("aria-hidden", "true");
      slot.style.cssText = `display:inline-block;width:${size.width}px;height:${size.height}px;vertical-align:${-size.depth}px`;
      host.append(slot);
      this.pending.set(slot, draw);
      tasks.delete(host);
    });
  }

  private draw(slot: HTMLElement) {
    const paint = this.pending.get(slot);
    this.pending.delete(slot);
    // An edit or another jump can replace this particular occurrence meanwhile.
    if (this.content.contains(slot)) paint?.();
  }

  private next = () => {
    this.frame = undefined;
    let count = 0;
    for (const slot of this.pending.keys()) {
      this.draw(slot);
      if (++count >= 40) break;
    }
    if (this.pending.size) this.frame = requestAnimationFrame(this.next);
  };

  reveal(scroll: HTMLElement) {
    if (!this.pending.size) return;
    const pane = scroll.getBoundingClientRect();
    // Check the actual positions after fitting options, and on every scroll,
    // including movement within one page. Batch the reads before any writes.
    const visible: HTMLElement[] = [];
    for (const slot of this.pending.keys()) {
      if (!this.content.contains(slot)) { this.pending.delete(slot); continue; }
      const box = slot.getBoundingClientRect();
      if (box.bottom >= pane.top - overscan && box.top <= pane.bottom + overscan) visible.push(slot);
    }
    for (const slot of visible) this.draw(slot);
    if (this.pending.size && this.frame === undefined) this.frame = requestAnimationFrame(this.next);
  }

  finish() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    for (const slot of this.pending.keys()) this.draw(slot);
  }
}
