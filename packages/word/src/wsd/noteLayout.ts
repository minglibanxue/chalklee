import type { WordBlock, WordParagraph } from "../model";
import type { WordPageBlock } from "../layout";
import type { LineBand } from "../pagination";

interface Note { html: string; height: number; blocks: WordPageBlock[] }
interface Reference extends LineBand { note: Note }

/** Omitted paragraphs produce no rows. Move the printed number to
 * the first laid-out row without changing the editable note. */
export function numberedNotes(blocks: WordBlock[]) {
  let pending: WordParagraph["inlines"][number] | undefined;
  let result: WordBlock[] | undefined;
  for (const [i, block] of blocks.entries()) {
    if (block.kind !== "paragraph" || !block.noteId) { pending = undefined; continue; }
    const first = block.inlines[0];
    if (first?.kind === "text" && first.noteLabel) pending = first;
    if (block.printHidden) continue;
    if (pending && pending !== first && pending.kind === "text" && pending.noteLabel === block.noteId) {
      result ??= blocks.slice();
      result[i] = { ...block, inlines: [pending, ...block.inlines] };
    }
    pending = undefined;
  }
  return result ?? blocks;
}

/** Measure a column of notes independently from the body. Their paragraphs
 * stay in document order for editing and in the search index. */
export async function prepareFootnotes(blocks: WordBlock[], width: number, height: number,
  render: (rows: WordParagraph[]) => DocumentFragment, mount: (el: HTMLElement) => Promise<void>,
  text: (el: HTMLElement) => string, warnings: Set<string>) {
  blocks = numberedNotes(blocks);
  const groups = new Map<string, WordParagraph[]>();
  for (const b of blocks) {
    if (b.kind !== "paragraph" || !b.noteId || b.printHidden) continue;
    if (!groups.has(b.noteId)) groups.set(b.noteId, []);
    groups.get(b.noteId)!.push(b);
  }
  const flow = document.createElement("div");
  flow.style.width = width + "px";
  flow.className = "chalk-word-body";
  const views = new Map<string, HTMLElement>();
  for (const [id, rows] of groups) {
    const el = document.createElement("div");
    el.style.cssText = "display:flow-root;padding-top:.3em";
    el.append(render(rows));
    views.set(id, el);
    flow.append(el);
  }
  await mount(flow);
  const notes = new Map<string, Note>();
  for (const [id, el] of views) {
    const rect = el.getBoundingClientRect();
    if (groups.get(id)?.every(b => b.printSpaceOnly)) {
      notes.set(id, { height: rect.height, html: `<div style="height:${rect.height}px"></div>`, blocks: [] });
      continue;
    }
    const parts = Array.from(el.querySelectorAll<HTMLElement>(":scope > [data-word-block]"), node => {
      const p = node as HTMLElement, r = p.getBoundingClientRect();
      return { id: p.dataset.wordBlock!, top: r.top - rect.top, bottom: r.bottom - rect.top, text: text(p) };
    });
    notes.set(id, { height: rect.height, html: el.outerHTML, blocks: parts });
  }
  // Notes longer than a column must remain in the paginated flow.
  // Treat notes on a shared line as one unit when testing for overflow.
  for (const block of blocks) {
    if (block.kind !== "paragraph") continue;
    const ids = block.inlines.flatMap(i => i.kind === "text" && i.noteRef ? [i.noteRef] : []);
    if (!ids.length || ids.reduce((s, id) => s + (notes.get(id)?.height ?? 0), 0) + 2 * (block.textStyle.size ?? 16) < height) continue;
    for (const id of ids) notes.delete(id);
    warnings.add("较长的脚注接在引用段落后显示。");
  }
  return {
    blocks: blocks.filter(b => b.kind !== "paragraph" || !b.noteId || !notes.has(b.noteId)),
    references(flow: HTMLElement, top: number) {
      const refs: Reference[] = [];
      for (const span of flow.querySelectorAll<HTMLElement>("[data-word-note-ref]")) {
        const note = notes.get(span.dataset.wordNoteRef!);
        if (!note) continue;
        const rect = span.getBoundingClientRect();
        refs.push({ top: rect.top - top, bottom: rect.bottom - top, note });
      }
      return refs.sort((a, b) => a.top - b.top);
    }
  };
}

/** Reserve space only if the reference can stay above the note. Otherwise
 * let the ordinary line-break rules move the reference to the next column. */
export function noteLimit(refs: Reference[], start: number, end: number, nextBreak?: number) {
  let limit = end;
  for (const ref of refs) {
    if (ref.bottom <= start + .25) continue;
    if (ref.top >= Math.min(limit, nextBreak ?? Infinity) - .25) break;
    if (ref.bottom + ref.note.height > limit && ref.top > start + .5) return ref.top;
    limit -= ref.note.height;
  }
  return Math.max(start + 1, limit);
}

export function placeNotes(refs: Reference[], start: number, cut: number, height: number, content: HTMLElement,
  bodyHeight: number, placed: WordPageBlock[]) {
  const visible = refs.filter(ref => {
    const mid = (ref.top + ref.bottom) / 2;
    return mid >= start && mid < cut;
  });
  if (!visible.length) return false;
  const body = document.createElement("div");
  body.style.cssText = "position:absolute;width:100%;top:0;overflow:visible clip;height:" + bodyHeight + "px";
  body.append(...content.childNodes);
  content.append(body);
  let top = height - visible.reduce((sum, ref) => sum + ref.note.height, 0);
  const notes = document.createElement("div");
  notes.className = "chalk-word-fragment";
  notes.style.cssText = "width:100%;top:" + top + "px";
  notes.innerHTML = visible.map(ref => ref.note.html).join("");
  for (const { note } of visible) {
    for (const b of note.blocks) placed.push({ ...b, top: b.top + top, bottom: b.bottom + top });
    top += note.height;
  }
  content.append(notes);
  return true;
}
