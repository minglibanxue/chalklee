import { type Binary, readLine } from "./binary";
import type { Layer } from "./drawing";

/** The 1.6.7 format has separate canvases, slides inserted into text, and
 * slides inside a navigation diagram. Each nested slide owns its artwork.
 * Keep the diagram as an overview, without drawing its arrows on the last slide. */
export interface Slide extends Layer { frame?: number; resume?: number }
export type SlideItem = { text: string } | Slide;

function inlineEnd(data: Binary, start: number, limit: number) {
  for (let p = start; p + 12 <= limit; p++) {
    if (data.int(p) === 0x6400c8 && data.word(p + 6) === 100 && data.int(p + 8) === 0) return p;
  }
  throw new RangeError();
}

function slideNotes(data: Binary, at: number, slides: Slide[]) {
  if (data.int(at + 2) !== 1 || data.int(at + 6) !== 0x10001) throw new RangeError();
  const rows = data.int(at + 12);
  if (rows < 1 || rows > 50000) throw new RangeError();
  const items: SlideItem[] = [];
  let pos = at + 16, next = 0;
  for (let row = 0; row < rows; row++) {
    const line = readLine(data, pos);
    pos = line.end;
    const parts = line.text.split("\x08");
    for (const [i, text] of parts.entries()) {
      if (i) {
        const slide = slides[next++];
        if (!slide || slide.frame !== pos + 26 || !slide.resume || data.word(pos) !== 0x40) throw new RangeError();
        items.push(slide);
        pos = slide.resume;
      }
      if (/[\x04-\x07]/.test(text)) throw new RangeError();
      if (text.trim()) items.push({ text });
      pos += data.controlBytes(text);
    }
    pos = data.paragraphEnd(pos);
  }
  if (next !== slides.length || data.word(pos) !== 0xffff) throw new RangeError();
  return items;
}

export function slideLayout(data: Binary, starts: number[], bodies: number[]) {
  const limit = data.byteLength - 8;
  const inline = bodies.length && bodies[0] < starts[0];
  const slides: Slide[] = [];
  let overview: Slide | undefined;
  for (const [i, start] of starts.entries()) {
    const end = starts[i + 1] ?? limit;
    if (start >= 95 && data.int(start - 43) === 0x42020) {
      const frame = start - (inline ? 87 : 95);
      if (data.word(frame) !== 0x3908 || data.word(frame + 8) !== 0xa020) throw new RangeError();
      if (inline) {
        const stop = inlineEnd(data, start + 20, end);
        slides.push({ start, frame, end: stop, resume: stop + 12 });
      } else {
        const next = i + 1 < starts.length ? end - 95 : end;
        let p = start + 20;
        // End of the embedded page followed by its frame pen and fill.
        for (; p + 16 <= next; p++) {
          if (data.int(p) === 0xff01 && !data.int(p + 4) && data.int(p + 8) === 80 && !data.int(p + 12)
            && (p + 16 === next || data.word(p + 16) === 0x330f || data.int(p + 16) === 0x6400c8)) break;
        }
        if (p + 16 > next) throw new RangeError();
        slides.push({ start, frame, end: p, resume: p + 16 });
      }
    } else {
      slides.push({ start, end });
    }
  }
  if (inline) return { items: slideNotes(data, bodies[0], slides) };
  if (slides.some(item => item.frame)) {
    overview = slides.shift();
    if (!overview || overview.frame || slides.some(item => !item.frame)) throw new RangeError();
    overview.end = bodies[0] ?? limit;
  }
  const items: SlideItem[] = [...slides];
  for (const at of bodies) items.push(...slideNotes(data, at, []));
  return { items, overview };
}
