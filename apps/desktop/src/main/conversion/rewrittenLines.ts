import { readingTokens } from "./ocrReadings";

const RUN = 3, LEAST_NEW = 4;
/** "[作答横线 5 行]" and "[图片 …]" stand for what is there, and are not its words. */
const MARK = /\[(?:作答横线|图片)[^\]]*\]/g;
const said = (text: string) => readingTokens(text).map(token => token.value.replace(/[−–]/g, "-")).join("");

/**
 * Of a page the model wrote anew from OCR's reading, the blocks with something in them that no reading has: six
 * characters in a row or more. The model can see what OCR could not, and it can make things up, as formulas for the
 * structures drawn in a line. Which it was cannot be told without the page, so the teacher is asked to look.
 */
export function rewrittenBlocks(blocks: readonly { ref: string; text: string }[], readings: readonly string[]): { ref: string; text: string }[] {
  const known = new Set<string>();
  for (const reading of readings) { const text = said(reading); for (let at = 0; at + RUN <= text.length; at++) known.add(text.slice(at, at + RUN)); }
  if (!known.size) return [];
  return blocks.flatMap(({ ref, text }) => {
    const own = said(text.replace(MARK, " "));
    let run = 0, start = -1;
    for (let at = 0; at + RUN <= own.length; at++) {
      run = known.has(own.slice(at, at + RUN)) ? 0 : run + 1;
      if (run === LEAST_NEW) { start = at - run + 1; break; }
    }
    return start < 0 ? [] : [{ ref, text: own.slice(start, start + LEAST_NEW + RUN + 8) }];
  });
}
