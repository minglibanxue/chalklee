import type { ChalkLeeBlockNode, ChalkLeeInlineNode } from "@chalklee/format";
import type { ImportPageFrame } from "../../shared/conversion/types";
import { importOptionAnchors, importQuestionLabel } from "../../shared/conversion/questionAnchors";
import { wordSourceText } from "../../shared/conversion/wordSource";

type PageBox = [number, number, number, number];
type Block = ChalkLeeBlockNode;

const QUESTION_NUMBER = /^\s*(?:\d{1,3}\s*[.．、](?!\d)|[（(]\s*\d{1,2}\s*[)）])/;
const SOLUTION = /^\s*(?:[【[]\s*(?:答案|解析|分析|详解|解答|点拨|点睛|点评|证明|思路|解)|(?:答案|解析|分析|详解|解答|点拨|证明|解)\s*(?:[:：]|$)|分析与解|略解)/;
const BLANK = /[（(][\s　]{2,}[)）]|_{3,}|＿{2,}/;
const ASKS = /[？?]/;
const KEPT = new Set(["paragraph", "image", "blockMath"]);

/**
 * Whether framed words are, or are part of, a question: a worked example's or practice label, an answer or a solution,
 * lettered choices, or a numbered line with a blank or a question in it. Read as one table, a question's number would be
 * lost in it, so a frame round a question is left to be read as it was; numbered points of a knowledge box are not.
 */
function holdsQuestion(blocks: readonly Block[]) {
  const texts = blocks.map(wordSourceText);
  if (texts.some(text => importQuestionLabel(text) || SOLUTION.test(text))) return true;
  if (importOptionAnchors(texts.join("\n")).length >= 2) return true;
  return texts.some(text => QUESTION_NUMBER.test(text) && (BLANK.test(text) || ASKS.test(text)));
}

/** A heading set in a frame is its title, in bold: a cell holds paragraphs, pictures and formulas. */
const inCell = (block: Block): Block => block.type !== "heading" ? block : {
  type: "paragraph", attrs: { id: block.attrs.id },
  content: (block.content ?? []).map((inline: ChalkLeeInlineNode) => inline.type === "text" && !inline.marks?.some(mark => mark.type === "bold") ? { ...inline, marks: [...inline.marks ?? [], { type: "bold" as const }] } : inline)
} as Block;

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
    const fits = run.every((block, at) => KEPT.has(block.type) || block.type === "heading" && at === 0) && run.some(block => wordSourceText(block).trim());
    if (frame === undefined || single || !fits || holdsQuestion(run)) { result.push(...run); index = end; continue; }
    const id = `${String(run[0].attrs.id)}_frame`;
    result.push({ type: "table", attrs: { id }, content: [{ type: "tableRow", attrs: { id: `${id}_row` }, content: [{ type: "tableCell", attrs: { id: `${id}_cell` }, content: run.map(inCell) as never }] }] });
    places[id] = frames[frame].box;
    index = end;
  }
  return { blocks: result, places };
}
