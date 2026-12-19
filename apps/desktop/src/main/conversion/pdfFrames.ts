import type { ChalkLeeBlockNode } from "@chalklee/format";
import { framedRunTable } from "../../shared/conversion/framedRuns";
import type { ImportPageFrame } from "../../shared/conversion/types";

type PageBox = [number, number, number, number];
type Block = ChalkLeeBlockNode;

/**
 * The words a page frames, read as a table of one cell, as a Word original draws a knowledge box: the conversion then
 * keeps them as one framed passage, a box in the body or a framed table in a question. `place` gives where a block is
 * printed on the page (in thousandths); a block whose line the frame lists is in it too. A block with no place between
 * two in the same frame goes with them, and so does one last on the page after a framed block with room below it. Frames round a question, or round a table or a heading after the first line,
 * are left alone, and so is a frame that is already a table of one cell. The table's place is the frame's.
 */
export function framedImportBlocks(blocks: readonly Block[], frames: readonly ImportPageFrame[] | undefined, place: (block: Block) => PageBox | undefined): { blocks: Block[]; places: Record<string, PageBox> } {
  const places: Record<string, PageBox> = {};
  if (!frames?.length) return { blocks: [...blocks], places };
  const holding = (block: Block): number | undefined => {
    const listed = frames.findIndex(frame => frame.refs.includes(String(block.attrs?.id)));
    if (listed >= 0) return listed;
    const box = place(block);
    if (!box) return undefined;
    const x = box[0] + box[2] / 2, y = box[1] + box[3] / 2;
    const found = frames.findIndex(frame => x > frame.box[0] && x < frame.box[0] + frame.box[2] && y > frame.box[1] && y < frame.box[1] + frame.box[3]);
    return found >= 0 ? found : undefined;
  };
  const owners = blocks.map(block => ({ frame: holding(block), box: place(block), placed: !!place(block) || frames.some(frame => frame.refs.includes(String(block.attrs?.id))) }));
  owners.forEach((owner, index) => {
    if (owner.placed || owner.frame !== undefined) return;
    const before = owners.slice(0, index).reverse().find(other => other.placed), after = owners.slice(index + 1).find(other => other.placed);
    if (before?.frame === undefined) return;
    // Last on the page, it goes with the frame of the block before it if the frame has room below that block.
    const room = !after && before.box && frames[before.frame].box[1] + frames[before.frame].box[3] - (before.box[1] + before.box[3]) >= 8;
    if (before.frame === after?.frame || room) owner.frame = before.frame;
  });
  const result: Block[] = [];
  for (let index = 0; index < blocks.length;) {
    const frame = owners[index].frame;
    let end = index + 1;
    while (frame !== undefined && end < blocks.length && owners[end].frame === frame) end++;
    const run = blocks.slice(index, end);
    const single = run.length === 1 && run[0].type === "table" && run[0].content.length === 1 && run[0].content[0].content.length === 1;
    const framed = frame === undefined || single ? null : framedRunTable(run);
    if (!framed) { result.push(...run); index = end; continue; }
    result.push(framed);
    places[framed.attrs.id] = frames[frame!].box;
    index = end;
  }
  return { blocks: result, places };
}
