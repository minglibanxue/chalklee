import { nativeImage } from "electron";
import type { ImportUnit } from "../../shared/conversion/types";
import { ocrBlockText } from "./deepseekOcr";
import { clearOfLabels, clearOfWords, separatePictures, fitBoxes, untitleLines } from "./ocrBoxes";
import { ocrPageTranscript, proseFormulaLine } from "./ocrTranscript";
import { delimitBareFormulas, lockTranscript } from "./transcript";
import { runImportAgent, type ImportCallObserver, type ImportCredentials } from "./model";
import type { OcrLayout, OcrReference } from "./ocrReference";
import { blanksIn, printedRules, underlineWords } from "./printedRules";
import { wholeSum, wholeSums } from "./printedSums";
import { dottedRows, printedStops } from "./printedMarks";
import { printedRepeats, repeatedCharacter, withPrintedRepeats } from "./printedRepeats";
import { checkTables } from "./printedTables";
import { checkSigns, printedSigns } from "./printedSigns";
import { copyTokens, differencesFromCopy, sideOf, withReading } from "./pageCopy";
import { copiedSum, doubtfulSums, equationHolds, hasLongRun, inFormula, numberSetApart, numbersInThrees, readingDifferences, readingTokens, sameSum, settleReading, wholeFormulas, withSign, type AlikeWords, type SettledReading } from "./ocrReadings";
import type { PixelRect } from "./crop";
import {
  centredIn, drawnPlaces, joinRects, LARGE, layoutBox, pageInkShapes, pixelBox, placeStrayBlocks, PRINT_SPACING, printedWidth, sparseTypeHeight, textWidth, typeHeight, unionRect,
  type InkShape, type PageSize
} from "./pageInk";

/** Stands in a block's text for each of its pictures, in order. */
export const PICTURE_MARK = "￼";

/** A place the check could not settle: what was read stays, and the teacher is told. */
export interface OcrDoubt { box: OcrLayout["box"]; issue: string }
export interface CheckedOcrPage { recognition: OcrReference; doubts: OcrDoubt[] }

/** A page decoded once, with its printed shapes and the height of its type. */
export interface OcrPageInk { pixels: Buffer; size: PageSize; shapes: InkShape[]; type?: number }

export function readOcrPageInk(dataUrl: string, layouts: readonly OcrLayout[], plain?: (pixels: Uint8Array, size: PageSize) => Uint8Array): OcrPageInk | undefined {
  const image = nativeImage.createFromDataURL(dataUrl), size = image.getSize();
  if (!size.width || !size.height) return undefined;
  const bitmap = image.toBitmap(), pixels = plain ? Buffer.from(plain(bitmap, size)) : bitmap, shapes = pageInkShapes(pixels, size);
  // Books go by the type of their other pages.
  return { pixels, size, shapes, type: (plain ? sparseTypeHeight : typeHeight)(shapes, layouts, size) };
}

/** Each digit as five rows of three dots, for numbers painted on a picture. */
export const DIGITS = ["757557", "262227", "717447", "717117", "557111", "747117", "747757", "711222", "757577", "757117"]
  .map(rows => [...rows].map(row => Number(row)));

export function grow(rect: PixelRect, pad: number, size: PageSize): PixelRect {
  const x = Math.max(0, Math.floor(rect.x - pad)), y = Math.max(0, Math.floor(rect.y - pad));
  return { x, y, width: Math.min(size.width, Math.ceil(rect.x + rect.width + pad)) - x, height: Math.min(size.height, Math.ceil(rect.y + rect.height + pad)) - y };
}

/**
 * Part of the page as an image for one question to the model. `covered` places are painted white with their number in a
 * box, so the model reads what stands around them; `framed` ones are outlined in red and stay as printed.
 */
export function partOfPage(page: OcrPageInk, part: PixelRect, marks: { covered?: PixelRect[]; framed?: PixelRect[]; blank?: PixelRect[] } = {}, smallest = 480): string {
  const { width, height } = part, out = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++) page.pixels.copy(out, y * width * 4, ((part.y + y) * page.size.width + part.x) * 4, ((part.y + y) * page.size.width + part.x + width) * 4);
  const paint = (x: number, y: number, w: number, h: number, color: [number, number, number]) => {
    for (let row = Math.max(0, Math.round(y)); row < Math.min(height, Math.round(y + h)); row++) for (let col = Math.max(0, Math.round(x)); col < Math.min(width, Math.round(x + w)); col++) {
      const at = (row * width + col) * 4;
      out[at] = color[2]; out[at + 1] = color[1]; out[at + 2] = color[0]; out[at + 3] = 255;
    }
  };
  const outline = (x: number, y: number, w: number, h: number, color: [number, number, number]) => {
    paint(x, y, w, 2, color); paint(x, y + h - 2, w, 2, color); paint(x, y, 2, h, color); paint(x + w - 2, y, 2, h, color);
  };
  for (const rect of marks.blank ?? []) paint(rect.x - part.x, rect.y - part.y, rect.width, rect.height, [255, 255, 255]);
  for (const [index, rect] of (marks.covered ?? []).entries()) {
    const x = rect.x - part.x - 2, y = rect.y - part.y - 2, w = rect.width + 4, h = rect.height + 4, digits = [...String(index + 1)].map(Number);
    paint(x, y, w, h, [255, 255, 255]);
    outline(x, y, w, h, [20, 60, 200]);
    const dot = Math.max(2, Math.min(6, Math.floor(Math.min(h / 9, w / (digits.length * 4 + 2)))));
    const left = x + (w - (digits.length * 4 - 1) * dot) / 2, top = y + (h - 6 * dot) / 2;
    digits.forEach((digit, place) => DIGITS[digit].forEach((bits, row) => {
      for (let col = 0; col < 3; col++) if (bits & 4 >> col) paint(left + (place * 4 + col) * dot, top + row * dot, dot, dot, [20, 60, 200]);
    }));
  }
  for (const rect of marks.framed ?? []) outline(rect.x - part.x - 3, rect.y - part.y - 3, rect.width + 6, rect.height + 6, [220, 0, 40]);
  const image = nativeImage.createFromBitmap(out, { width, height }), scale = Math.min(3, smallest / Math.max(width, height));
  return (scale > 1 ? image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: "best" }) : image).toDataURL();
}

const KIND_PROMPT = `图片是扫描书页的一部分，红框标出一处内容，红框不是原稿。判断红框里是什么，只看红框内。只返回JSON：{"kind":"..."}，kind取其中一种：
"drawing"：画出来的内容，印刷字体写不出它的样子，如线段图（包括带刻度、端点或分段标记的线段）、几何图形、图案，以及用火柴棒摆成的数字或算式。火柴棒摆的数字由一根根直棒拼成，棒的一头常有小圆点，笔画不相连或只在端点相接，2像Z，1是一根竖棒；即使能读出是什么数，也是drawing；
"column"：加、减、乘、除的竖式，数字、字母或汉字上下对齐，中间有横线，包括长除法；
"box"：句子或算式里让学生填数的空方框；
"text"：印刷的文字、数字、公式、分数、括号、大括号，加了下划线或横线的字，填空的横线，或印得粘在一起的字。`;

const READ_PROMPT = `图片是扫描书页的一部分，其中的图已用蓝色方框盖住，方框里是编号。逐字转录方框以外印出的全部文字，在每个方框所在的位置写[[编号]]，如[[1]]，每个方框恰好写一次，按阅读顺序排列。同一行里文字和方框的先后要与图片一致，方框前面的(1)、题号和后面的标点都要保留。图片边缘只露出一部分的上一行或下一行不转录。公式、算式和式子里的字母写成$LaTeX$。不解题，不补充，不改正原稿的错误；方框里的内容不要猜，也不要写出来。previous是之前的识别结果，方框处多半识别错了，方框以外的文字可以对照它。只返回JSON：{"text":"转录的文字"}，原稿换行处用\\n。`;

const REREAD_PROMPT = `图片是扫描书页上的一段文字。逐行逐字转录图中印出的全部文字，一行也不能漏，包括只有一个式子或一两个词的短行；算式和式子里的字母写成$LaTeX$，字下面的横线写成<u>文字</u>，留空的横线写成________。图片边缘只露出一部分的行不转录。不解题，不补充，不改正原稿的错误。只返回JSON：{"text":"转录的文字"}，各行之间用\\n。`;

const GROUPS_PROMPT = `图片是扫描书页上的一段文字，里面有很长的数。按顺序逐字转录图中的全部内容，一行也不能漏。长数在书上每三位一组，组与组之间有一条小空隙：照样写成一组一组，组间留一个空格，如11 111 111、4 999 999 995，逐组数清有几组、最前面一组有几位。算式不用LaTeX，直接写+ - × ÷ =。不计算，不改正。只返回JSON：{"text":"转录的文字"}，各行之间用\\n。`;

const WORDS_PROMPT = `课本文字识别后，有几处不确定是哪个字，多半是字形相近认错了。items中每处给出before、after（前后的文字）和choices（可能的写法）。只根据句子的意思和常用搭配，判断原书最可能印的是哪一个；两种都讲得通或无法判断时选空字符串。只返回JSON：{"choices":["每处选出的写法，按items的顺序"]}。`;

const SUM_PROMPT = `图片是扫描书页上的一段文字。before是一道算式前面紧挨着的文字，after是它后面紧挨着的文字，都可能有个别字识别错。在图中找到这两处之间的算式，逐个照抄图上印的数字和运算符号。不要计算，也不要改正：书上可能印错了，算出来不相等也照抄。看准笔画再写：加号是一横一竖交叉；除号是一横，上下各一个点；乘号是两条斜线交叉；减号只有一横。只抄这道算式，从头抄到尾，除号写÷，乘号写×。只返回JSON：{"text":"……"}，找不到或看不清返回{"text":""}。`;
const NUMBER_PROMPT = `图片是扫描书页上的一段文字，里面有连续编号的题或答案。在图中找到context给出的位置，判断其中的value是一个小数，还是一个题号后面紧接着内容：例如“8.96分”可能是小数8.96，也可能是第8题的答案“96分”。题号通常印得更粗，或者点后面的空隙比小数大；前面一题到这里说完了，后面也能读通，多半是题号。previous是前一个题号，next是这处后面出现的下一个编号，没有就是空的；前后编号正好隔着它时，一般就是题号。只返回JSON：{"kind":"number"}表示题号，{"kind":"decimal"}表示小数，看不清返回{"kind":"unsure"}。`;

const UNREAD_PROMPT = `图片是扫描书页的一部分，红框标出一处没有识别到的内容，红框不是原稿。只看红框内。只返回JSON：如果是印刷的文字、题号或算式，返回{"kind":"text","text":"逐字转录的内容"}，算式写成$LaTeX$；如果是图，返回{"kind":"drawing"}；如果只是污点、装订痕迹或装饰，返回{"kind":"none"}。`;

const LABEL_PROMPT = `图片是从书页上裁下来的一张题图（可能是并排的几张图）。检查裁图时有没有把不属于图的文字一起裁进来：题号（如“8.”“11.”）、“练习题”“测试题”“例3”“分析”“解”等标题，或一句题目的文字。图里的字母、数字、尺寸、单位、人名地名、图形各部分的名称，以及图下方的图号和(a)(b)(1)(2)，都属于图，不用报告。只返回JSON：{"labels":[{"text":"8.","box":[左,上,右,下]}]}，坐标为这张图片的0到1000；没有就返回{"labels":[]}。`;

const UNDERLINE_PROMPT = `图片是扫描书页上的一段文字，红框框出几处下面印着横线的文字，红框不是原稿。按从上到下、同一行从左到右的顺序，逐字抄写每个红框里横线上方的文字，只抄红框里的。不补充，不改正原稿的错误。只返回JSON：{"words":["每个红框里的文字"]}，个数与红框相同。`;

const KINDS = new Set(["drawing", "column", "box", "text"]);
const letters = (text: string) => text.normalize("NFKC").replace(/\\(?:begin|end)\s*\{[^}]*\}(?:\s*\{[clr|\s]+\})?/g, "").replace(/\\(?:pmod|bmod|mod)(?![a-z])/g, "mod").replace(/\\[a-zA-Z]+/g, "").replace(/[^\p{L}\p{N}]/gu, "");

/** How much of `needle` appears in `text`, in order: 1 when all of it does. */
function keptShare(needle: string, text: string): number {
  if (!needle) return 1;
  let row = new Uint16Array(text.length + 1);
  for (const char of needle) {
    const next = new Uint16Array(text.length + 1);
    for (let at = 0; at < text.length; at++) next[at + 1] = text[at] === char ? row[at] + 1 : Math.max(row[at + 1], next[at]);
    row = next;
  }
  return row[text.length] / needle.length;
}

/** What the model read, in the form a reading has. */
const asRead = (text: string) => ocrBlockText("text", text.replace(/<\/?u>/g, "")).trim();

/**
 * The block each rule is printed in, by the line it stands at the foot of: a block's box can end before its last blank,
 * or just under another block's. A rule near none of them is a writing line or an ornament.
 */
export function ruleOwners(rules: readonly PixelRect[], layouts: readonly OcrLayout[], size: PageSize, type: number): (number | undefined)[] {
  const areas = layouts.flatMap((layout, index) => layout.text && WORDS.has(layout.type) ? [{ index, area: pixelBox(layout.box, size) }] : []);
  return rules.map(rule => {
    const x = rule.x + rule.width / 2, y = rule.y - type * .5;
    return areas.map(({ index, area }) => ({ index, size: areaOf(area), across: Math.max(0, area.x - x, x - area.x - area.width), down: Math.max(0, area.y - y, y - area.y - area.height) }))
      .filter(item => item.down <= type * .5 && item.across <= type * 6).sort((a, b) => a.down * 3 + a.across - b.down * 3 - b.across || a.size - b.size)[0]?.index;
  });
}

/** Whether a text's formulas can be set, as read and as the page will hold them: their delimiters in pairs and their commands whole. */
function formulasSet(text: string, type = "text"): boolean {
  try {
    lockTranscript({ markdown: text, figures: [], uncertainties: [], warnings: [] });
    const block = ocrPageTranscript({
      unitId: "block", provider: "block", status: "unverified-reference", coordinateSystem: "whole-page-0..1000-[x,y,width,height]",
      sourcePageSize: { width: 1000, height: 1000 }, layouts: [{ id: "block", type, box: [100, 480, 800, 40], text }], tables: [], imageCandidates: []
    });
    const markdown = delimitBareFormulas(block.markdown), locked = lockTranscript({ ...block, markdown });
    // Taken apart or run together, a formula can still have its dollars in pairs.
    return Object.values(locked.formulas).every(formula => !/(?<!\\)\$/.test(formula) && (formula.match(/\\begin(?![a-zA-Z])/g)?.length ?? 0) === (formula.match(/\\end(?![a-zA-Z])/g)?.length ?? 0))
      && !markdown.split("\n").some(line => /^\s*\$\$.*\$\$\s*$/.test(line) && /(?<!\\)\$/.test(line.trim().slice(2, -2)));
  } catch { return false; }
}

interface PlacedText { text: string; order: number[] }

/**
 * The words read around the covered places, each place marked once; undefined where they do not agree with the print.
 * `rows` says which printed row each place is in: those in one row are read from left to right, as they are numbered.
 */
export function placedText(text: string, rows: readonly number[], previous: string, printed: number): PlacedText | undefined {
  const order = [...text.matchAll(/\[\[\s*(\d{1,2})\s*\]\]/g)].map(found => Number(found[1]) - 1), count = rows.length;
  if (order.length !== count || new Set(order).size !== count || order.some(index => index < 0 || index >= count)) return undefined;
  if (order.some((index, at) => order.slice(0, at).some(earlier => earlier > index && rows[earlier] === rows[index]))) return undefined;
  const words = text.replace(/\s*\[\[\s*\d{1,2}\s*\]\]\s*/g, " ");
  // Nothing may be made up, and about as much must be read as is printed beside the covered places.
  if (letters(words).length >= 4 && keptShare(letters(words), letters(previous)) < .75) return undefined;
  // Words the block ended with that are gone were below the part of the page that was looked at.
  const end = previous.trim().match(/(?:[㐀-鿿][，。、；：,.;:]?){8,}$/)?.[0].slice(-16);
  if (end && keptShare(letters(end), letters(words).slice(-60)) < .6) return undefined;
  const read = textWidth(words) * PRINT_SPACING;
  if (read < printed * .72 - .4 || read > printed * 1.4 + 1.5) return undefined;
  return { text: text.replace(/\[\[\s*\d{1,2}\s*\]\]/g, PICTURE_MARK).replace(/[^\S\n]{2,}/g, " ").trim(), order };
}

const NO_ANSWER = /空结果|没有返回转换结果|超过模型输出长度/;
/** A request that ran out of its time, by the client's words for it or by ours. */
const TOO_LATE = /超时|timed?[ -]?out|timeout|aborted/i;
/**
 * How long each try of a question may take. Nearly all are answered in five seconds, and the longest in under thirty; a
 * request the service has lost is answered in a second when it is sent again, and never when it is waited for.
 */
export const ANSWER_TIMES = [15000, 25000, 40000];
/** Where 人 is read and 入 would fit: after "填" or "出、", and before "场" or "座", as in "人场券". */
export const maybeEntered = (text: string) => [...text.matchAll(new RegExp(`${ENTERED}人(?=\\S)|人(?=[场座睡围伍])`, "g"))].map(found => found.index);
const ENTERED = "(?<=[填代放加进输投收存写插装倒注移归并流混深转带陷嵌列出][、，]?)";
const WORDS = new Set(["text", "display_formula", "figure_title", "vision_footnote", "content", "reference", "formula"]);
const bottom = (rect: PixelRect) => rect.y + rect.height;
const right = (rect: PixelRect) => rect.x + rect.width;
const overlapArea = (a: PixelRect, b: PixelRect) => Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) * Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y));
const areaOf = (rect: PixelRect) => rect.width * rect.height;

/** A printed number at the start of a formula, "$10. (480 \\times 2)…$", belongs before it. */
export function numbersOutOfFormulas(text: string): string {
  // Whole formulas are taken one by one: the "$" that closes one does not open the next.
  return text.replace(/\$\$[\s\S]*?\$\$|\$([^$]*)\$/g, (whole: string, inline: string | undefined) => {
    const number = inline?.match(/^\s*(\d{1,2})\s*[.．]\s*(?=[^\d\s])/);
    return number ? `${number[1]}. $${inline!.slice(number[0].length)}$` : whole;
  });
}

/**
 * The numbers of questions and parts, "\\quad 3." and "\\quad (3)", read into the formulas between them go out of them.
 * Each formula has to be whole without them; otherwise nothing is changed.
 */
export function marksOutOfFormulas(text: string): string {
  return text.replace(/\$\$([\s\S]*?)\$\$|(?<!\\)\$([^$]*)\$/g, (whole: string, display: string | undefined, inline: string | undefined) => {
    const parts = (display ?? inline ?? "").split(/\\q?quad(?![a-zA-Z])\s*([（(]\s*\d{1,2}\s*[)）]|\d{1,2}\s*[.．](?=\s*(?:$|[^\d\s])))\s*/);
    // "x + y = 1 \quad (1)" names the equation it stands behind.
    if (parts.length < 3 || display !== undefined && !parts.at(-1)!.trim() || parts.some((part, index) => index % 2 === 0 && part.trim() && !wholeFormulas(`$${part}$`))) return whole;
    return parts.map((part, index) => index % 2 ? ` ${part.trim()} ` : part.trim() ? `$${part.trim()}$` : "").join("").replace(/ {2,}/g, " ");
  });
}

/** "= 7. 2 \\times …" in a formula is "7.2": a space there says nothing, and whether the 7 is a number is settled like any other. */
export const closeDecimals = (text: string) => text.replace(/\$\$[\s\S]*?\$\$|(?<!\\)\$[^$]*\$/g, formula => formula.replace(/(?<![\d.．])(\d{1,2}[.．])[^\S\n]+(?=\d)/g, "$1"));

/** Where a number one past the last is read together with what follows it, as "8.96分" after answer 7 or "$10.3 \\times 5$" after 9. */
export function gluedNumbers(texts: readonly string[]): { block: number; at: number; number: string; previous: number; next?: number }[] {
  const found: { block: number; at: number; number: string; previous: number; next?: number }[] = [];
  let last = 0, first = true;
  texts.forEach((text, block) => {
    for (const marker of text.matchAll(/(?<![\d.．])(\d{1,2})\s*([.．])(\s*)(?=(\S|$))/g)) {
      const number = Number(marker[1]), glued = !marker[3] && /\d/.test(marker[4]);
      // A sentence's "2.5 米" is no number unless 1 stands before it, and neither is what follows a sign.
      // The first number on a page may go on from the page before.
      const opening = first && number > 1;
      first = false;
      if (glued ? (number === last + 1 && last > 0 || opening) && !/[+\-×÷(（]\s*$|\\(?:times|div)\s*$/.test(text.slice(0, marker.index)) : opening || number === 1 || number === last + 1 || number === last + 2) {
        if (found.length && found.at(-1)!.next === undefined) found.at(-1)!.next = number;
        if (glued) found.push({ block, at: marker.index, number: marker[1], previous: opening ? number - 1 : last });
        last = number;
      }
    }
  });
  return found;
}

/** The text with the number at `at` set apart from what follows it, out of the formula it was read into; undefined where that would break one. */
export function separateNumber(text: string, at: number, number: string): string | undefined {
  const before = text.slice(0, at), after = text.slice(at + number.length + 1);
  if ((before.match(/(?<!\\)\$/g)?.length ?? 0) % 2 === 0) return `${before}${/\S$/.test(before) ? " " : ""}${number}. ${after}`;
  const open = before.lastIndexOf("$"), head = before.slice(open + 1).trim(), end = after.search(/(?<!\\)\$/);
  const balanced = (part: string) => (part.match(/(?<!\\)\{/g)?.length ?? 0) === (part.match(/(?<!\\)\}/g)?.length ?? 0) && (part.match(/\\left\b/g)?.length ?? 0) === (part.match(/\\right\b/g)?.length ?? 0);
  if (end < 0 || before[open - 1] === "$" || after[end + 1] === "$" || !balanced(head) || !balanced(after.slice(0, end))) return undefined;
  return `${before.slice(0, open)}${head ? `$${head}$ ` : ""}${number}. $${after}`;
}

/**
 * The numbers missing between two others, in the block of the second: in "7. …" / "…是 81. 红色… 9. …" the 8 is lost.
 * Up to three may be, where the numbers go on from there: "7. … 余数为18. … =339. … 10. … 11. …" has lost 8 and 9.
 */
export function lostNumbers(texts: readonly string[]): { block: number; number: number }[] {
  const found: { block: number; number: number }[] = [];
  const marks = texts.flatMap((text, block) => [...text.matchAll(/(?<=^|[\s。.；;）)$])(\d{1,2})\s*[.．、](?!\d)/g)].map(mark => ({ block, at: mark.index, end: mark.index + mark[0].length, number: Number(mark[1]) })));
  let last: typeof marks[number] | undefined;
  marks.forEach((mark, index) => {
    const step = last ? mark.number - last.number : 0;
    if (last && step > 1 && (step === 2 || step <= 4 && marks.slice(index + 1).some(next => next.number === mark.number + 1))) {
      const between = last.block === mark.block ? texts[mark.block].slice(last.end, mark.at)
        : [texts[last.block].slice(last.end), ...texts.slice(last.block + 1, mark.block), texts[mark.block].slice(0, mark.at)].join("\n");
      for (let number = last.number + 1; number < mark.number; number++)
        if (!new RegExp(`(?<!\\d)${number}\\s*[.．、。]`).test(between)) found.push({ block: mark.block, number });
      last = mark;
    } else if (!last || step === 1 || mark.number === 1) last = mark;
  });
  return found;
}

/**
 * The text with a number put back where another reading of the same words has it; undefined where it has none there.
 * The number may have been read into the one before it: "33 9. 这本书" as "339. 这本书".
 */
export function putBackNumber(text: string, number: number, other: string): string | undefined {
  const marked = other.match(new RegExp(`(?<=^|[\\s。.；;）)$])${number}\\s*[.．、]\\s*(?=\\S)`));
  if (!marked) return undefined;
  const after = readingTokens(other.slice(marked.index! + marked[0].length)).slice(0, 6), own = readingTokens(text);
  if (after.length < 4) return undefined;
  const places = own.flatMap((_, at) => after.every((token, index) => own[at + index]?.value === token.value) ? [at] : []);
  if (places.length !== 1 || !places[0]) return undefined;
  const before = readingTokens(other.slice(0, marked.index)).slice(-3).map(token => token.value).join(""), digits = String(number);
  const ends = (count: number) => own.slice(Math.max(0, places[0] - count - 3), places[0] - count).map(token => token.value).join("");
  const joined = before.length === 3 && ends(0) !== before && ends(digits.length) === before
    && own.slice(places[0] - digits.length, places[0]).map(token => token.value).join("") === digits;
  if (!joined && before.length === 3 && ends(0) !== before) return undefined;
  const last = own[places[0] - 1 - (joined ? digits.length : 0)];
  if (!last) return undefined;
  // What stood between the words, such as the full stop the number was read into, goes; the formulas beside it stay whole.
  const from = last.end, to = own[places[0]].start;
  return `${text.slice(0, from)}${inFormula(text, from) ? "$" : ""} ${number}. ${inFormula(text, to) ? "$" : ""}${text.slice(to)}`;
}

/**
 * Places in the order they are printed in, with each one's row. Pictures in a row seldom stand level: the one a pixel
 * higher is not the first. A row's pictures each overlap all the others by half of the lower one's height.
 */
export function printedRows(places: readonly PixelRect[]): { places: PixelRect[]; rows: number[] } {
  const rows: PixelRect[][] = [];
  for (const place of [...places].sort((a, b) => a.y + a.height / 2 - b.y - b.height / 2 || a.x - b.x)) {
    const row = rows.at(-1), level = (other: PixelRect) => Math.min(bottom(place), bottom(other)) - Math.max(place.y, other.y) >= Math.min(place.height, other.height) * .5;
    if (row?.every(level)) row.push(place); else rows.push([place]);
  }
  return { places: rows.flatMap(row => row.sort((a, b) => a.x - b.x)), rows: rows.flatMap((row, index) => row.map(() => index)) };
}

/** Whether a block's words are already in another read at the same place. */
export function readThere(piece: OcrLayout, layouts: readonly OcrLayout[], size: PageSize): boolean {
  const rect = pixelBox(piece.box, size), words = said(piece.text ?? "");
  return !!words && layouts.some(layout => layout.id !== piece.id && layout.text && layout.type !== "table" && said(layout.text).includes(words) && overlapArea(rect, pixelBox(layout.box, size)) >= areaOf(rect) * .5);
}

/** Whether a box has a drawing in it, and so is no box to fill in. A number printed in one is no larger than type. */
export function drawnInside(box: PixelRect, shapes: readonly InkShape[], type: number): boolean {
  return shapes.some(shape => shape.x > box.x + 2 && right(shape) < right(box) - 2 && shape.y > box.y + 2 && bottom(shape) < bottom(box) - 2
    && Math.max(shape.width, shape.height) >= type * 1.25);
}

/** Covered places and the blocks their strokes were read into, joined where they share a block. */
function drawnGroups(covered: readonly PixelRect[], layouts: readonly OcrLayout[], size: PageSize, type: number) {
  const words = layouts.filter(layout => layout.text && WORDS.has(layout.type)).map(layout => ({ layout, rect: pixelBox(layout.box, size) }));
  const touches = (place: PixelRect, block: PixelRect) => centredIn(block, place, type * .2) || overlapArea(place, block) >= Math.min(areaOf(place), areaOf(block)) * .3;
  const groups: { pictures: PixelRect[]; blocks: Set<OcrLayout> }[] = [];
  for (const place of covered) {
    const blocks = new Set(words.filter(({ rect }) => touches(place, rect)).map(({ layout }) => layout));
    const joined = groups.filter(group => [...group.blocks].some(block => blocks.has(block)));
    for (const group of joined) { groups.splice(groups.indexOf(group), 1); for (const block of group.blocks) blocks.add(block); }
    groups.push({ pictures: [...joined.flatMap(group => group.pictures), place], blocks });
  }
  return groups.map(group => {
    const blocks = layouts.filter(layout => group.blocks.has(layout));
    const { places: pictures, rows } = printedRows(group.pictures);
    return { pictures, rows, blocks, rect: unionRect([...pictures, ...blocks.map(block => pixelBox(block.box, size))]) };
  });
}

/** "图6-13", "（第3题图）": the next question's number beside a picture, "6. 两圈公共", is read as a caption as well. */
const isCaption = (layout: OcrLayout) => layout.type === "figure_title" && /^\s*[（(]?\s*(?:第\s*\d+\s*题\s*)?[图表]/.test(layout.text ?? "");

/**
 * Adds a block where it is printed: a caption after the picture over it, anything else after what stands left of it on
 * its row, otherwise before what is printed below. Beside a picture's caption is another picture's, not its picture.
 */
function insertLayout(layouts: readonly OcrLayout[], item: OcrLayout): OcrLayout[] {
  const [x, y, w, h] = item.box;
  const over = !isCaption(item) ? undefined : layouts.filter(({ type, box }) => ["image", "chart", "table"].includes(type)
    && box[1] + box[3] <= y + h / 2 && y - box[1] - box[3] <= 40 && Math.min(box[0] + box[2], x + w) - Math.max(box[0], x) >= w / 2)
    .sort((one, other) => other.box[1] + other.box[3] - one.box[1] - one.box[3])[0];
  if (over) return layouts.flatMap(layout => layout === over ? [layout, item] : [layout]);
  const beside = layouts.filter(layout => {
    const overlap = Math.min(layout.box[1] + layout.box[3], y + h) - Math.max(layout.box[1], y);
    return overlap >= Math.min(layout.box[3], h) * .5;
  });
  const left = beside.filter(layout => layout.box[0] + layout.box[2] / 2 < x + w / 2).at(-1), after = beside.find(layout => layout.box[0] + layout.box[2] / 2 >= x + w / 2);
  const at = left ? layouts.indexOf(left) + 1 : after ? layouts.indexOf(after) : layouts.findIndex(layout => layout.box[1] + layout.box[3] / 2 > y + h);
  return at < 0 ? [...layouts, item] : [...layouts.slice(0, at), item, ...layouts.slice(at)];
}

/**
 * A picture whose crop took in words, as the words and what is left of it, in reading order. The model says what they
 * are and about where; the printed strokes say exactly where. Undefined when the two do not meet, or when no rectangle
 * keeps the drawing without the words.
 */
export function splitPicture(layout: OcrLayout, rect: PixelRect, found: { text: string; rect: PixelRect }[], shapes: readonly InkShape[], size: PageSize, type: number): OcrLayout[] | undefined {
  const inside = shapes.filter(shape => centredIn(shape, rect));
  const labels: { text: string; rect: PixelRect }[] = [], words = new Set<InkShape>();
  // Words given apart that stand on one line, "练习题" and "1.", are looked for together.
  const wanted: typeof found = [];
  for (const item of [...found].sort((a, b) => a.rect.x - b.rect.x)) {
    const same = wanted.find(other => Math.abs(other.rect.y + other.rect.height / 2 - item.rect.y - item.rect.height / 2) <= type * .8 && item.rect.x - right(other.rect) <= type * 2.5 && item.rect.x >= other.rect.x);
    if (same) { same.text += ` ${item.text}`; same.rect = unionRect([same.rect, item.rect]); } else wanted.push({ ...item });
  }
  for (const { text, rect: near } of wanted) {
    const expected = (textWidth(text.replace(/[：:.．。]\s*$/, "")) * PRINT_SPACING + (text.match(/\S\s+\S/g)?.length ?? 0)) * type;
    // "一" and a colon are small strokes of their words.
    const all = inside.filter(shape => !words.has(shape) && shape.height <= type * 1.6 && shape.width <= type * 1.8 && Math.max(shape.width, shape.height) >= type * .12 && centredIn(shape, near, type * 5));
    // A number in a circle of the drawing looks like a question's: one that stands clear of the drawing comes first.
    const clear = all.filter(shape => !inside.some(other => other !== shape && areaOf(other) >= areaOf(shape) * 2.5 && Math.max(other.width, other.height) >= type * 1.2 && other.x <= shape.x && right(other) >= right(shape) && other.y <= shape.y && bottom(other) >= bottom(shape)));
    // Each run of neighbouring words on one line: the one as wide as these words are, closest to the place given, is
    // theirs. That place is sure from left to right, and may be some lines off from top to bottom.
    const runsOf = (small: readonly InkShape[], anywhere = false) => {
      const parts = joinRects(small, type * .6, -1).map(part => part.rect).filter(rect => rect.height <= type * 1.7).sort((a, b) => a.x - b.x);
      return parts.flatMap((first, from) => {
        const found = [first];
        for (let run = first, next: PixelRect | undefined; found.length < 6; found.push(run = unionRect([run, next]))) {
          next = parts.slice(from + 1).find(part => part.x >= right(run) - 1 && part.x - right(run) <= type * 1.8 && Math.abs(part.y + part.height / 2 - first.y - first.height / 2) <= type * .5);
          if (!next) break;
        }
        return found;
      }).map(rect => ({ rect, wide: Math.abs(rect.width - expected), across: Math.abs(rect.x + rect.width / 2 - near.x - near.width / 2), down: Math.abs(rect.y + rect.height / 2 - near.y - near.height / 2) }))
        .filter(run => run.rect.height >= type * .45 && run.wide <= Math.max(type * .9, expected * .35) && (anywhere || run.across <= Math.max(type * 2, expected * .5) && run.down <= type * 5))
        .sort((a, b) => a.wide + a.across + a.down * .3 - b.wide - b.across - b.down * .3);
    };
    // "8." with its full stop, clear of the drawing, is printed nowhere else in most pictures: then it is the one, however
    // far off the model says it is. Both of its strokes have to be there.
    const stopped = (rect: PixelRect) => inside.some(shape => shape.width <= type * .35 && shape.height <= type * .45 && shape.x >= right(rect) - 2 && shape.x - right(rect) <= type * .45 && Math.abs(bottom(shape) - bottom(rect)) <= type * .25);
    const numbered = /^\s*\d{1,2}\s*[.．]\s*$/.test(text) ? runsOf(inside.filter(shape => !words.has(shape) && shape.height >= type * .5 && shape.height <= type * 1.4 && shape.width <= type * 1.4
      && !inside.some(other => other !== shape && areaOf(other) >= areaOf(shape) * 2.5 && Math.max(other.width, other.height) >= type * 1.2 && other.x <= shape.x && right(other) >= right(shape) && other.y <= shape.y && bottom(other) >= bottom(shape))), true)
      .filter(run => stopped(run.rect)) : [];
    const free = runsOf(clear), runs = numbered.length === 1 ? numbered : free.length ? free : runsOf(all);
    if (!runs.length) return undefined;
    // The full stop of "1." goes with it.
    const own = inside.filter(shape => centredIn(shape, runs[0].rect, 2) || shape.width <= type * .35 && shape.height <= type * .45 && centredIn(shape, runs[0].rect, type * .5));
    for (const shape of own) words.add(shape);
    labels.push({ text, rect: unionRect(own) });
  }
  const rest = inside.filter(shape => !words.has(shape) && shape.ink >= 12);
  if (!rest.length) return undefined;
  type Piece = { rect: PixelRect; text?: string };
  const rows = joinRects(rest, size.width, type * .25).map(row => {
    const beside = labels.filter(label => label.rect.y + label.rect.height / 2 >= row.rect.y - type * .3 && label.rect.y + label.rect.height / 2 <= bottom(row.rect) + type * .3).sort((a, b) => a.rect.x - b.rect.x);
    const pieces: Piece[] = [];
    let from = -Infinity;
    for (const label of [...beside, undefined]) {
      const until = label ? label.rect.x + label.rect.width / 2 : Infinity;
      const between = row.items.filter(shape => shape.x + shape.width / 2 > from && shape.x + shape.width / 2 <= until);
      if (between.length) pieces.push({ rect: unionRect(between) });
      if (label) { pieces.push(label); from = until; }
    }
    return { y: row.rect.y, pieces, labels: beside };
  }).sort((a, b) => a.y - b.y);
  const clear = (piece: PixelRect) => labels.every(label => overlapArea(grow(piece, 3, size), label.rect) <= areaOf(label.rect) * .08);
  for (let at = rows.length - 1; at > 0; at--) {
    const above = rows[at - 1].pieces.filter(piece => !piece.text), here = rows[at].pieces;
    if (here.length !== 1 || here[0].text || above.length !== 1 || rows[at - 1].pieces.at(-1) !== above[0] || !clear(unionRect([above[0].rect, here[0].rect]))) continue;
    above[0].rect = unionRect([above[0].rect, here[0].rect]);
    rows.splice(at, 1);
  }
  const alone = labels.filter(label => !rows.some(row => row.labels.includes(label))).map(label => ({ y: label.rect.y, pieces: [label] as Piece[] }));
  const pieces = [...rows, ...alone].sort((a, b) => a.y - b.y).flatMap(row => row.pieces);
  if (pieces.some(piece => !piece.text && !clear(piece.rect))) return undefined;
  return pieces.map((piece, index) => ({ id: `${layout.id}_${index + 1}`, type: piece.text ? "text" : layout.type, box: layoutBox(piece.text ? piece.rect : grow(piece.rect, 3, size), size), ...(piece.text ? { text: piece.text } : {}) }));
}

/**
 * Pictures set into a line of text, as a key prints its answers ("4. [a drawing]  5. [a drawing]  6. Both circles"),
 * share its middle line. They are read in the order they are printed in, left to right.
 */
export function orderPictureRows(layouts: readonly OcrLayout[], size: PageSize, type: number, settled: ReadonlySet<OcrLayout> = new Set()): OcrLayout[] {
  const ordered = [...layouts], middle = (layout: OcrLayout) => (layout.box[1] + layout.box[3] / 2) * size.height / 1000;
  const picture = (layout: OcrLayout) => layout.type === "image" || layout.type === "chart" || layout.type === "table";
  const oneLine = (layout: OcrLayout) => !!layout.text && WORDS.has(layout.type) && layout.box[3] * size.height / 1000 <= type * 1.9;
  for (const anchor of layouts.filter(layout => picture(layout) && !settled.has(layout))) {
    const row = ordered.filter(layout => (picture(layout) || oneLine(layout)) && Math.abs(middle(layout) - middle(anchor)) <= type * .75);
    if (row.length < 2 || !row.some(oneLine)) continue;
    const sorted = [...row].sort((a, b) => a.box[0] - b.box[0]);
    if (sorted.some((layout, index) => index > 0 && layout.box[0] < sorted[index - 1].box[0] + sorted[index - 1].box[2] - 12)) continue;
    const first = Math.min(...row.map(layout => ordered.indexOf(layout)));
    const before = ordered.slice(0, first), rest = ordered.slice(first).filter(layout => !row.includes(layout));
    ordered.splice(0, ordered.length, ...before, ...sorted, ...rest);
  }
  return ordered;
}

const said = (text: string) => readingTokens(text).map(token => token.value).join("");

/**
 * Parts printed in columns, "(1) … (2) …" over "(3) … (4) …", that were read column by column. Blocks one after another
 * that each open with a part's number are put in the order of their numbers, where those are all there and each once,
 * and where that is also how the page reads across its rows.
 */
export function orderParts(layouts: readonly OcrLayout[], size: PageSize, type: number): OcrLayout[] {
  const numberOf = (layout: OcrLayout) => layout.text && WORDS.has(layout.type) ? Number(layout.text.match(/^[\s$]*[（(]\s*(\d{1,2})\s*[)）]/)?.[1] ?? NaN) : NaN;
  const middle = (layout: OcrLayout) => (layout.box[1] + layout.box[3] / 2) * size.height / 1000;
  const out = [...layouts];
  for (let from = 0; from < out.length;) {
    let to = from;
    while (to < out.length && !Number.isNaN(numberOf(out[to]))) to++;
    const run = out.slice(from, to), byNumber = [...run].sort((a, b) => numberOf(a) - numberOf(b));
    const inARow = byNumber.every((layout, index) => numberOf(layout) === numberOf(byNumber[0]) + index);
    const across = byNumber.every((layout, index) => {
      const before = byNumber[index - 1];
      return !before || (Math.abs(middle(layout) - middle(before)) <= type * .75 ? layout.box[0] > before.box[0] : middle(layout) > middle(before));
    });
    if (run.length >= 3 && inARow && across) out.splice(from, run.length, ...byNumber);
    from = Math.max(to, from + 1);
  }
  return out;
}

/** What one reading takes for a running header or footer and the other reads as words is printed content. */
export function keepPageEdges(layouts: readonly OcrLayout[], second: OcrReference | undefined): OcrLayout[] {
  return layouts.map(layout => {
    if (!["header", "footer"].includes(layout.type) || !layout.text) return layout;
    const own = said(layout.text);
    return own.length >= 4 && second?.layouts.some(other => other.text && WORDS.has(other.type) && said(other.text).includes(own)) ? { ...layout, type: "text" } : layout;
  });
}

/**
 * A picture boxed with the caption under it ends above the caption, where the other reading has that on its own: a
 * figure is told from the next by its caption, and one with the answers in it from the question's. Nothing drawn may be
 * beside or under the caption.
 */
export function uncoverCaptions(layouts: readonly OcrLayout[], second: OcrReference | undefined, shapes: readonly InkShape[], size: PageSize): OcrLayout[] {
  const uncovered = [...layouts];
  for (const other of second?.layouts ?? []) {
    if (!isCaption(other)) continue;
    const caption = pixelBox(other.box, size);
    const at = uncovered.findIndex(layout => (layout.type === "image" || layout.type === "chart") && centredIn(caption, pixelBox(layout.box, size)));
    if (at < 0) continue;
    const picture = pixelBox(uncovered[at].box, size), inside = shapes.filter(shape => shape.ink >= 12 && centredIn(shape, picture, 2));
    const words = inside.filter(shape => centredIn(shape, caption, 4)), drawn = inside.filter(shape => !words.includes(shape));
    const foot = Math.max(0, ...drawn.map(bottom)), height = foot + 2 - picture.y;
    if (words.length < 2 || foot > Math.min(...words.map(shape => shape.y)) || height < picture.height * .5) continue;
    uncovered[at] = { ...uncovered[at], box: layoutBox({ ...picture, height }, size) };
  }
  return uncovered;
}

/** What only the other reading has, where this one has nothing and something is printed: whole, as it was read there. */
export function restoreMissed(layouts: readonly OcrLayout[], second: OcrReference | undefined, shapes: readonly InkShape[], size: PageSize): OcrLayout[] {
  let restored = [...layouts];
  for (const other of second?.layouts ?? []) {
    if (!(other.text && (WORDS.has(other.type) || /title/.test(other.type)) || other.type === "image")) continue;
    const rect = pixelBox(other.box, size);
    if (restored.some(layout => overlapArea(pixelBox(layout.box, size), rect) > Math.min(areaOf(rect), areaOf(pixelBox(layout.box, size))) * .15)) continue;
    if (shapes.filter(shape => shape.ink >= 12 && centredIn(shape, rect)).length < 2) continue;
    restored = insertLayout(restored, { ...other, id: `restored_${other.id}` });
  }
  return restored;
}

/**
 * A line of words and the formula lines that go on from it are sometimes read as two blocks, the formula boxed over
 * both and put first. The words come first; a formula they already hold is not kept twice.
 */
export function untangleFormulas(layouts: readonly OcrLayout[]): OcrLayout[] {
  const ordered = [...layouts];
  for (let at = 0; at + 1 < ordered.length; at++) {
    const formula = ordered[at], words = ordered[at + 1];
    if (formula.type !== "display_formula" || words.type !== "text" || !formula.text || !words.text) continue;
    const [x, y, w, h] = formula.box, [a, b, c, d] = words.box;
    if (Math.abs(x - a) > 12 || Math.abs(y - b) > 6 || c > w + 12 || d > h + 6) continue;
    const held = said(formula.text);
    if (held.length >= 3 && said(words.text).includes(held)) ordered.splice(at, 1);
    else ordered.splice(at, 2, words, formula);
  }
  return ordered;
}

const OPENS_QUESTION = /^\s*(?:例\s*\d|\d{1,3}\s*[.．、](?!\d))/;

/**
 * A picture or table printed beside the words is read before or after them all. It goes to the question it stands
 * beside: the one level with its middle, after that question's opening words where they are beside it too.
 */
export function placeBesideWords(layouts: readonly OcrLayout[], size: PageSize, type: number): { layouts: OcrLayout[]; placed: Set<OcrLayout> } {
  const placed = new Set<OcrLayout>();
  const ordered = [...layouts], rectOf = (layout: OcrLayout) => pixelBox(layout.box, size);
  for (const picture of layouts.filter(layout => layout.type === "image" || layout.type === "chart" || layout.type === "table")) {
    const rect = rectOf(picture), middle = rect.y + rect.height / 2;
    const captions = ordered.filter(layout => layout.text && layout.text.length <= 16 && /^[（(]?\s*(?:图\s*\d|第\s*\d+\s*题)/.test(layout.text.trim())
      && rectOf(layout).y >= bottom(rect) - type * .5 && rectOf(layout).y - bottom(rect) <= type * 1.6 && rectOf(layout).x + rectOf(layout).width / 2 > rect.x && rectOf(layout).x + rectOf(layout).width / 2 < right(rect));
    // A caption that names its question says whose it is.
    if (captions.some(caption => /第\s*\d+\s*题/.test(caption.text!))) continue;
    const beside = ordered.filter(layout => layout.text && WORDS.has(layout.type) && !captions.includes(layout)
      && (right(rectOf(layout)) <= rect.x + type * .6 || rectOf(layout).x >= right(rect) - type * .6)
      && Math.min(bottom(rectOf(layout)), bottom(rect)) - Math.max(rectOf(layout).y, rect.y) >= type * .5);
    // A picture set into a line of text has a line beside it, not a column.
    let covered = 0, end = rect.y;
    for (const item of beside.map(rectOf).sort((a, b) => a.y - b.y)) { covered += Math.max(0, Math.min(bottom(item), bottom(rect)) - Math.max(item.y, end)); end = Math.max(end, Math.min(bottom(item), bottom(rect))); }
    if (covered < rect.height * .5 || !beside.some(layout => rectOf(layout).height > type * 1.9) && beside.length < 3) continue;
    const distance = (layout: OcrLayout) => Math.max(0, rectOf(layout).y - middle, middle - bottom(rectOf(layout)));
    const level = [...beside].sort((a, b) => distance(a) - distance(b) || ordered.indexOf(a) - ordered.indexOf(b))[0];
    const opening = beside.filter(layout => ordered.indexOf(layout) <= ordered.indexOf(level) && OPENS_QUESTION.test(layout.text!)).sort((a, b) => ordered.indexOf(a) - ordered.indexOf(b)).at(-1);
    const anchor = opening ?? level, moving = [picture, ...captions];
    placed.add(picture);
    const rest = ordered.filter(layout => !moving.includes(layout));
    rest.splice(rest.indexOf(anchor) + 1, 0, ...moving);
    ordered.splice(0, ordered.length, ...rest);
  }
  return { layouts: ordered, placed };
}

/** A reading of a block without the lines that the blocks next to it already have. */
function withoutNeighbours(text: string, before: string, neighbours: readonly (string | undefined)[]): string {
  const had = said(before);
  const theirs = neighbours.filter(Boolean).map(item => said(item!)).filter(item => item.length >= 3), lines = text.split("\n");
  const repeated = (line: string) => { const own = said(line); return own.length >= 3 && !had.includes(own) && theirs.some(item => item === own || own.length >= 8 && item.includes(own)); };
  while (lines.length > 1 && repeated(lines.at(-1)!)) lines.pop();
  while (lines.length > 1 && repeated(lines[0])) lines.shift();
  return lines.join("\n").trim();
}

const CAPTION_INSIDE = /\s*[（(]\s*第\s*(\d{1,3})\s*题\s*[）)]\s*/;
/** "(第7题)", printed under a picture, can stand in the middle of the words beside it; what it says is no part of them. */
const withoutCaptions = (text: string) => text.replace(/[（(]\s*第\s*\d{1,3}\s*题\s*图?\s*[）)]/g, " ");

/** The caption of a picture beside the words, "(第7题)", read into the line it stands level with, goes back under it. */
export function freeCaptions(layouts: readonly OcrLayout[]): OcrLayout[] {
  const captioned = (picture: OcrLayout) => layouts.some(layout => layout !== picture && layout.text && layout.text.trim().replace(CAPTION_INSIDE, "") === ""
    && Math.abs(layout.box[0] + layout.box[2] / 2 - picture.box[0] - picture.box[2] / 2) < picture.box[2] / 2 + 20 && Math.abs(layout.box[1] - picture.box[1] - picture.box[3]) < 25);
  const used = new Set<OcrLayout>();
  return layouts.flatMap(layout => {
    const found = layout.type === "text" ? layout.text?.match(CAPTION_INSIDE) : undefined, rest = found ? layout.text!.replace(CAPTION_INSIDE, "").trim() : "";
    if (!found || rest.length < 8 || rest.match(/^(\d{1,3})\s*[.．、]/)?.[1] === found[1]) return [layout];
    const near = layouts.filter(item => item.type === "image" && !used.has(item) && !captioned(item) && item.box[1] + item.box[3] >= layout.box[1] - 30 && item.box[1] + item.box[3] <= layout.box[1] + layout.box[3] + 10);
    if (near.length !== 1) return [layout];
    used.add(near[0]);
    const [x, y, w, h] = near[0].box;
    return [{ ...layout, text: rest }, { id: `${layout.id}_caption`, type: "figure_title", box: [x, Math.min(985, y + h + 2), w, 14], text: `（第${found[1]}题）` }];
  });
}

export interface OcrPageCheckOptions {
  credentials: ImportCredentials;
  signal: AbortSignal;
  observe?: ImportCallObserver;
  /** How tall the book's type usually is, for a page whose own large drawings hide it. */
  usualType?: number;
  /** Another reading of the same page, such as of its image instead of the PDF: the two do not make the same mistakes. */
  second?: OcrReference;
  /** The page as the model copied it without seeing a reading, where that was asked for. */
  copy?: Promise<string | undefined>;
  /** Reads an enlarged part of the page on its own. */
  readPart?: (dataUrl: string) => Promise<string | undefined>;
  ask?: typeof runImportAgent;
}

/**
 * Corrects what an OCR reading leaves out of a scanned page or reads as words when it is drawn. The program finds the
 * places from the printed strokes; the model is asked one small question about each, with only that part of the page in
 * front of it. Its answer is used where it agrees with the print, and otherwise the reading stays and the place is
 * pointed out to the teacher.
 */
export async function checkOcrPage(recognition: OcrReference, page: ImportUnit["images"][number], ink: OcrPageInk, options: OcrPageCheckOptions): Promise<CheckedOcrPage> {
  const { credentials, signal, observe, ask = runImportAgent } = options, { size, shapes } = ink;
  const type = Math.min(ink.type ?? options.usualType ?? 0, options.usualType ? options.usualType * 1.05 : Infinity) || options.usualType;
  // Lines of words and sums read as one formula are checked as the lines of words they are.
  const worded = (layouts: readonly OcrLayout[]) => layouts.map(layout => {
    const text = layout.type === "display_formula" && layout.text ? proseFormulaLine(layout.text) : undefined;
    return text ? { ...layout, text } : layout;
  });
  const stray = placeStrayBlocks(shapes, untangleFormulas(untitleLines(keepPageEdges(worded(recognition.layouts), options.second), shapes, size, type)), size);
  let layouts = restoreMissed(uncoverCaptions(type ? fitBoxes(stray, options.second, shapes, size, type) : stray, options.second, shapes, size), options.second, shapes, size);
  const doubts: OcrDoubt[] = [];
  const doubt = (rect: PixelRect, issue: string) => doubts.push({ box: layoutBox(rect, size), issue });
  const tables = checkTables(layouts, options.second, ink.pixels, size);
  layouts = tables.layouts;
  for (const { rect, issue } of tables.differences) doubt(rect, issue);
  // One question, one image. An answer that cannot be used is asked for twice more, and then the place is left as read.
  const question = async <T>(prompt: string, input: string | ((attempt: number) => string), id: string, dataUrl: string, stage: string, use: (answer: any) => T | undefined): Promise<T | undefined> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      let raw: string;
      try { raw = await ask({ ...credentials, answerTimeoutMs: ANSWER_TIMES[attempt] }, typeof input === "string" ? input : input(attempt), [{ ...page, id, dataUrl }], signal, prompt, observe, stage, "json"); }
      catch (error) {
        signal.throwIfAborted();
        // An empty reply, one that ran on until it was cut, or one that never came says nothing about this place. A
        // service that is down does.
        if (!(error instanceof Error) || !NO_ANSWER.test(error.message) && !TOO_LATE.test(error.message)) throw error;
        continue;
      }
      try {
        const found = use(JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")));
        if (found !== undefined) return found;
      } catch { signal.throwIfAborted(); }
    }
    return undefined;
  };
  /** Which of the ways a word may have been read its sentence asks for, by the words alone. */
  const sense = (items: { before: string; after: string; choices: string[] }[]) => askWords<string[]>(WORDS_PROMPT, JSON.stringify({ items }), answer =>
    Array.isArray(answer?.choices) && answer.choices.length === items.length && answer.choices.every((choice: unknown, at: number) => choice === "" || items[at].choices.includes(choice as string)) ? answer.choices : undefined);
  const askWords = async <T>(prompt: string, input: string, use: (answer: any) => T | undefined): Promise<T | undefined> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      // There are a few of these in a book, with only words to weigh, so they are thought over.
      let raw: string;
      try { raw = await ask({ ...credentials, reasoningEffort: credentials.reasoningEffort ?? "low", answerTimeoutMs: ANSWER_TIMES[2] }, input, [], signal, prompt, observe, "ocr-words", "json"); }
      catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof Error) || !TOO_LATE.test(error.message)) throw error;
        continue;
      }
      try {
        const found = use(JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")));
        if (found !== undefined) return found;
      } catch { signal.throwIfAborted(); }
    }
    return undefined;
  };
  if (!type) return { recognition: { ...recognition, layouts }, doubts };

  // Each picture has its own strokes, its side does not cut through a label beside it, which is read as words, and a sum
  // cropped without its first rows takes them in.
  const sums = new Set<OcrLayout>();
  layouts = separatePictures(layouts, shapes, size).map(picture => {
    if (picture.type !== "image") return picture;
    const rect = pixelBox(picture.box, size), clear = clearOfLabels(rect, shapes, type, ink.pixels, size), whole = wholeSum(clear, shapes, type, ink.pixels, size);
    if (whole === rect) return picture;
    const fitted = { ...picture, box: layoutBox(whole, size) };
    // What was read of its rows can have more in it, such as the question's number: the words are read again around it.
    if (whole !== clear) sums.add(fitted);
    return fitted;
  });

  // Words cut into a picture's crop go back to the text; what is left of the picture keeps its place beside them.
  const pictures = layouts.filter(layout => layout.type === "image" || layout.type === "chart");
  // A box to fill in is no picture: "□, 6→19" is one line of words.
  const filled = new Map<OcrLayout, OcrLayout | undefined>();
  const parts = await Promise.all(pictures.map(async (layout, index) => {
    if (sums.has(layout)) return undefined;
    const rect = grow(pixelBox(layout.box, size), 0, size);
    if (rect.width <= type * 2.8 && rect.height <= type * 2.4) {
      const kind = await question(KIND_PROMPT, "红框里是什么？", `small_${index + 1}`, partOfPage(ink, grow(rect, type * 1.5, size), { framed: [rect] }), "ocr-place", answer => KINDS.has(answer?.kind) ? answer.kind as string : undefined);
      if (kind === "text" || kind === "box" && !drawnInside(rect, shapes, type)) {
        filled.set(layout, layouts.find(other => other.type === "text" && other.text && Math.abs(other.box[1] + other.box[3] / 2 - layout.box[1] - layout.box[3] / 2) * size.height / 1000 <= type * .7
          && pixelBox(other.box, size).x - right(rect) <= type * 1.5 && pixelBox(other.box, size).x >= rect.x));
        return undefined;
      }
    }
    const found = await question(LABEL_PROMPT, "核对这张题图。", `picture_${index + 1}`, partOfPage(ink, rect), "ocr-picture", answer => {
      if (!Array.isArray(answer?.labels) || answer.labels.length > 12) return undefined;
      return answer.labels.map((label: any) => {
        if (typeof label?.text !== "string" || !label.text.trim() || label.text.length > 60 || !Array.isArray(label.box) || label.box.length !== 4 || label.box.some((n: unknown) => typeof n !== "number" || !Number.isFinite(n))) throw new Error("题图文字位置无效。");
        const [x1, y1, x2, y2] = label.box as number[];
        if (/^[（(]\s*[a-zA-Z\d]{1,2}\s*[)）]$/.test(label.text.trim())) return undefined;
        return { text: label.text.trim() as string, rect: { x: rect.x + Math.min(x1, x2) / 1000 * rect.width, y: rect.y + Math.min(y1, y2) / 1000 * rect.height, width: Math.abs(x2 - x1) / 1000 * rect.width, height: Math.abs(y2 - y1) / 1000 * rect.height } };
      }).filter(Boolean);
    });
    if (!found) { doubt(rect, "题图没有核对，请检查有没有裁进题目文字"); return undefined; }
    const split = found.length ? splitPicture(layout, rect, found, shapes, size, type) : undefined;
    // What is read there already is not read twice.
    if (split) return split.filter(piece => !piece.text || !readThere(piece, layouts, size));
    return found.length ? (doubt(rect, `题图里可能裁进了文字“${found.map((item: { text: string }) => item.text).join("、")}”，请核对`), undefined) : undefined;
  }));
  layouts = layouts.flatMap(layout => filled.get(layout) ? [] : filled.has(layout) ? [{ ...layout, type: "text", text: "□" }] : parts[pictures.indexOf(layout)] ?? [layout]);

  // A label that is read with the words before it, "1. (a)", is not in the picture as well.
  const readWords = layouts.filter(layout => layout.text && layout.type !== "table").map(layout => pixelBox(layout.box, size));
  layouts = layouts.map(layout => {
    if (layout.type !== "image" || sums.has(layout)) return layout;
    const rect = pixelBox(layout.box, size), clear = clearOfWords(rect, readWords, shapes);
    return clear === rect ? layout : { ...layout, box: layoutBox(clear, size) };
  });

  // Each suspicious place: is it drawn, a sum in columns, or only words?
  const places = drawnPlaces(shapes, layouts, size, type, ink.pixels);
  const kinds = await Promise.all(places.map(async (place, index) => {
    const around = partOfPage(ink, grow(place.rect, type * 1.2, size), { framed: [place.rect] });
    if (place.kind === "unread") {
      const found = await question(UNREAD_PROMPT, "红框里是什么？", `place_${index + 1}`, around, "ocr-unread", answer => {
        if (answer?.kind === "drawing" || answer?.kind === "none") return { kind: answer.kind as string, text: "" };
        return answer?.kind === "text" && typeof answer.text === "string" && answer.text.trim() && answer.text.length <= 200 ? { kind: "text", text: answer.text.trim() as string } : undefined;
      });
      // A speck may be nothing. A line as long as three characters, such as the second of two line segments, is kept
      // whatever it is, and where it is not called a drawing either, the teacher is told.
      if (found?.kind !== "none" || Math.max(place.rect.width, place.rect.height) < type * 3) return found;
      const again = await question(KIND_PROMPT, "红框里是什么？", `again_${index + 1}`, around, "ocr-place", answer => KINDS.has(answer?.kind) ? answer.kind as string : undefined);
      return { kind: again === "drawing" || again === "column" ? "drawing" : "kept", text: "" };
    }
    return question(KIND_PROMPT, "红框里是什么？", `place_${index + 1}`, around, "ocr-place", answer => KINDS.has(answer?.kind) ? { kind: answer.kind as string, text: "" } : undefined);
  }));
  places.forEach((place, index) => { if (kinds[index]?.kind === "box" && drawnInside(place.rect, shapes, type)) kinds[index] = { kind: "drawing", text: "" }; });
  // Large strokes of one height on a page are of one sort: where several are drawn, so is one mistaken for type.
  const tall = places.map((place, index) => ({ place, index })).filter(({ place }) => place.kind === "drawn" && place.rect.height >= type * (LARGE - .1));
  for (const { place, index } of tall) if (kinds[index]?.kind === "text") {
    const alike = tall.filter(other => Math.abs(other.place.rect.height - place.rect.height) <= place.rect.height * .15);
    const drawn = alike.filter(other => kinds[other.index]?.kind === "drawing").length;
    if (drawn >= 2 && drawn >= alike.length * .3) kinds[index] = { kind: "drawing", text: "" };
  }
  const found: PixelRect[] = [], unread: OcrLayout[] = [];
  const extended = new Map<OcrLayout, PixelRect>([...filled].flatMap(([box, words]) => words ? [[words, unionRect([pixelBox(box.box, size), pixelBox(words.box, size)])] as const] : []));
  const wordsAt = layouts.filter(layout => layout.text && WORDS.has(layout.type)).map(layout => ({ layout, rect: pixelBox(layout.box, size) }));
  places.forEach((place, index) => {
    let answer = kinds[index];
    if (place.kind === "unread" && answer?.kind === "text") {
      // Nothing set in type is this tall, and a word on a block's own line is the rest of that block.
      if (place.rect.height >= type * LARGE) answer = { kind: "drawing", text: "" };
      const line = wordsAt.filter(({ rect }) => place.rect.y + place.rect.height / 2 > rect.y - type && place.rect.y + place.rect.height / 2 < bottom(rect) + type * .4
        && Math.max(rect.x, place.rect.x) - Math.min(right(rect), right(place.rect)) <= type * 3).sort((a, b) => Math.abs(a.rect.y - place.rect.y) - Math.abs(b.rect.y - place.rect.y))[0];
      if (answer.kind === "text" && line) { extended.set(line.layout, unionRect([extended.get(line.layout) ?? line.rect, place.rect])); return; }
    }
    if (!answer) return doubt(place.rect, place.kind === "unread" ? "这里有内容没有识别到，请对照原稿补上" : "这里可能是图或竖式，识别结果没有核对，请对照原稿检查");
    if (place.kind === "unread") {
      if (answer.kind === "kept") doubt(place.rect, "这里有一处没有识别出来的内容，已保留为图，请对照原稿检查");
      if (answer.kind !== "none") unread.push({ id: `unread_${index + 1}`, type: answer.kind === "text" ? "text" : "image", box: layoutBox(grow(place.rect, answer.kind === "text" ? 1 : 3, size), size), ...(answer.kind === "text" ? { text: asRead(answer.text) } : {}) });
    } else if (answer.kind === "drawing" || answer.kind === "column" && place.kind === "sum") found.push(place.rect);
  });
  const covered = wholeSums([...[...sums].filter(sum => layouts.includes(sum)).map(sum => pixelBox(sum.box, size)), ...found], shapes, type, ink.pixels, size);
  layouts = layouts.filter(layout => !sums.has(layout));
  // A reading can leave out whole lines of its block and say nothing. The block is read again where clearly more is
  // printed than was read, or where words beside it belong to it.
  const short = wordsAt.filter(({ layout, rect }) => (layout.type === "text" || layout.type === "display_formula") && !/\\(?:over|under)(?:brace|line)|\\xrightarrow/.test(layout.text!) && !covered.some(place => overlapArea(place, rect) > 0)).flatMap(({ layout, rect }) => {
    // A blank at the end of a line may be printed past the block's box.
    const lines = shapes.filter(shape => shape.width >= type * 2 && shape.height <= type * .35 && shape.y > rect.y && shape.y < bottom(rect) + type * .3 && shape.x > rect.x && shape.x - right(rect) <= type * 3);
    // A line of answers read as one formula has a question's number in the middle of it.
    const numbered = layout.type === "display_formula" && /(?:\\q?quad|[;；])\s*\d{1,2}\s*[.．]\s/.test(layout.text!);
    const whole = unionRect([extended.get(layout) ?? rect, ...lines]), apart = wordsAt.filter(other => other.layout !== layout && centredIn(other.rect, whole) && areaOf(other.rect) < areaOf(whole)).map(other => other.rect);
    const printed = printedWidth(shapes, whole, type, [...pictures.map(picture => pixelBox(picture.box, size)), ...apart]), read = textWidth(layout.text!);
    return numbered || extended.has(layout) || printed / PRINT_SPACING - read > Math.max(3.5, read * .13) ? [{ layout, rect: whole, printed, read, numbered }] : [];
  });
  await Promise.all(short.map(async ({ layout, rect, printed, read, numbered }, index) => {
    // A line of answers taken for a formula can be so far off that nothing of it is left to compare with. Two looks at
    // it, each at another size, that say the same are then its words.
    const look = (smallest: number) => question(REREAD_PROMPT, "转录这段文字。", `line_${index + 1}_${smallest}`, partOfPage(ink, grow(rect, type * .3, size), {}, smallest), "ocr-block", answer => {
      const found = typeof answer?.text === "string" ? withoutNeighbours(asRead(answer.text), layout.text!, [layouts[layouts.indexOf(layout) - 1]?.text, layouts[layouts.indexOf(layout) + 1]?.text]) : "";
      return found && formulasSet(found) ? found : undefined;
    });
    const looks = numbered ? await Promise.all([look(900), look(1500)]) : [];
    if (looks[0] && looks[1] && said(looks[0]) === said(looks[1]) && Math.abs(textWidth(looks[0]) * PRINT_SPACING - printed) <= printed * .25 + 2) {
      layouts = layouts.map(item => item === layout ? { ...layout, type: "text", box: layoutBox(rect, size), text: looks[0]! } : item);
      return;
    }
    const text = await question(REREAD_PROMPT, "转录这段文字。", `block_${index + 1}`, partOfPage(ink, grow(rect, type * .3, size), {}, 900), "ocr-block", answer => {
      if (typeof answer?.text !== "string" || !answer.text.trim()) return undefined;
      const at = layouts.indexOf(layout), found = withoutNeighbours(asRead(answer.text), layout.text!, [layouts[at - 1]?.text, layouts[at + 1]?.text]), width = textWidth(found);
      if ((found.match(/_{3,}/g)?.length ?? 0) < (layout.text!.match(/_{3,}/g)?.length ?? 0)) return undefined;
      // A line of answers taken for a formula was read badly to begin with.
      if (keptShare(letters(layout.text!), letters(found)) < (numbered ? .6 : .88) || width > printed / PRINT_SPACING * 1.25 + 2) return undefined;
      return numbered ? width > read * .85 && !/^\s*\$\$/.test(found) ? found : undefined : extended.has(layout) ? width >= read ? found : undefined : width > read + 1.2 ? found : "";
    });
    if (text) layouts = layouts.map(item => item === layout ? { ...layout, type: "text", box: layoutBox(rect, size), text } : item);
    else if (text === undefined || extended.has(layout)) doubt(rect, "这一段印出的内容可能没有识别完整，请对照原稿检查");
  }));
  for (const item of unread) layouts = insertLayout(layouts, item);
  dottedRows(shapes, layouts.map(layout => pixelBox(layout.box, size)), type).forEach(({ rect, text }, index) => {
    layouts = insertLayout(layouts, { id: `dots_${index + 1}`, type: "text", box: layoutBox(rect, size), text });
  });

  // The words around a drawing are read again with it covered, so each picture stands exactly where it is printed.
  for (const group of drawnGroups(covered, layouts, size, type)) {
    const { pictures: inside, rows, blocks, rect } = group;
    const previous = blocks.map(block => block.text ?? "").join("\n");
    const beside = printedWidth(shapes, rect, type, inside);
    // Three answers that cannot be used are followed by three to a larger image, and then it is for the teacher.
    const reread = (smallest: number) => question(READ_PROMPT, attempt => JSON.stringify(attempt ? {} : { previous }), "part", partOfPage(ink, grow(rect, type * .25, size), { covered: inside }, smallest), "ocr-reread",
      answer => typeof answer?.text === "string" ? placedText(asRead(answer.text), rows, previous, beside) : undefined);
    const placed: PlacedText | undefined = beside < .3 ? { text: inside.map(() => PICTURE_MARK).join(" "), order: inside.map((_, index) => index) }
      : await reread(900) ?? await reread(1500);
    if (!placed) {
      // Without its exact place a picture comes after its words: it is easier to move than to notice missing.
      doubt(rect, "这里的图或竖式没能放到准确的位置，已放在这段后面，请对照原稿调整");
      const kept = inside.map((place): OcrLayout => ({ id: `drawn_${Math.round(place.x)}_${Math.round(place.y)}`, type: "image", box: layoutBox(grow(place, 3, size), size) }));
      if (blocks.length) layouts = layouts.flatMap(layout => layout === blocks.at(-1) ? [layout, ...kept] : [layout]);
      else for (const picture of kept) layouts = insertLayout(layouts, picture);
      continue;
    }
    const replaced: OcrLayout = { id: blocks[0]?.id ?? `drawn_${Math.round(rect.x)}_${Math.round(rect.y)}`, type: "text", box: layoutBox(rect, size), text: placed.text,
      pictures: placed.order.map(index => layoutBox(grow(inside[index], 3, size), size)) };
    if (!blocks.length) layouts = insertLayout(layouts, replaced);
    else layouts = layouts.flatMap(layout => layout === blocks[0] ? [replaced] : blocks.includes(layout) ? [] : [layout]);
  }
  // Where the two readings of a block part, it is read once more, and what two of the three say is taken.
  const secondWorded = worded(options.second?.layouts ?? []);
  const secondText = (layout: OcrLayout) => {
    const rect = pixelBox(layout.box, size);
    return secondWorded.filter(other => other.text && other.type !== "table" && other.type !== "image" && centredIn(pixelBox(other.box, size), rect, type * .4)).map(other => other.text!).join("\n");
  };
  const unchanged = new Set(worded(recognition.layouts).map(layout => layout.text));
  // What both readings left out was read by the model alone.
  const byModel = (layout: OcrLayout) => layout.id.startsWith("unread_");
  const compared = layouts.filter(layout => layout.text && !layout.pictures?.length && !/\\begin\{(?:array|tabular)/.test(layout.text) && (unchanged.has(layout.text) || byModel(layout))
    && (WORDS.has(layout.type) || layout.type === "paragraph_title" || layout.type === "doc_title"));
  const settledTexts = new Map<OcrLayout, { text: string; type: string }>(), openSigns = new Map<string, SettledReading["open"]>();
  const openWords: { id: string; rect: PixelRect; open: SettledReading["open"] }[] = [];
  await Promise.all(compared.map(async (layout, index) => {
    const rect = pixelBox(layout.box, size);
    const read = (name: string, smallest: number) => question(REREAD_PROMPT, "转录这段文字。", `${name}_${index + 1}`, partOfPage(ink, grow(rect, type * .3, size), {}, smallest), "ocr-third", answer => {
      const text = typeof answer?.text === "string" ? asRead(answer.text) : "";
      return text && readingDifferences(readingTokens(layout.text!), readingTokens(text)) ? text : undefined;
    });
    const look = async (zoom: number) => {
      const part = grow(rect, type * .5, size), found = await options.readPart?.(partOfPage(ink, part, {}, Math.round(Math.max(part.width, part.height) * zoom)));
      return found && readingDifferences(readingTokens(layout.text!), readingTokens(found)) ? found : undefined;
    };
    // A page with one reading, as where the other stopped partway, has the model's for its second.
    const other = byModel(layout) ? await look(2) : options.second ? secondText(layout) : await read("second", 800);
    if (!other || !readingDifferences(readingTokens(layout.text!), readingTokens(other))?.length) return;
    // The model's second look would only bear out its first: it smooths a sentence, or writes the numbers with a line
    // under them once more, each time. The OCR looks at the block enlarged instead. Where only the model has read it, one
    // such look stands against the model's reading: nothing settles where they part, and the teacher is told.
    let third = byModel(layout) ? "" : options.second ? undefined : await look(2) ?? await look(1.5);
    const oneModel = !options.second && third === undefined;
    third ??= await read("reading", 1300);
    if (third === undefined) return doubt(rect, "这一段两次识别的结果不同，请对照原稿检查");
    let { text, open, alike, whole } = settleReading(layout.text!, other, third, undefined, oneModel);
    if (alike.length) {
      // What looks like 提 to two of three may still be 捉: the sentence has to agree with the print.
      const kept = new Set<string>(), name = (words: AlikeWords) => `${words.before}|${words.first}|${words.second}`;
      const chosen = await sense(alike.map(({ first, second, before, after }) => ({ before, after, choices: [first, second] })));
      alike.forEach((words, at) => { if (chosen?.[at] !== words.second) kept.add(name(words)); });
      ({ text, open, whole } = settleReading(layout.text!, other, third, words => kept.has(name(words)), oneModel));
    }
    if (text !== layout.text) settledTexts.set(layout, { text, type: whole && layout.type === "display_formula" ? "text" : layout.type });
    // The digits of a long number are counted by its groups below.
    if (hasLongRun(text)) open = open.filter(({ first, second }) => !/^\d*$/.test(first + second));
    // The sentence tells 人 from 入 below, and the strokes tell one sign from another.
    open = open.filter(({ first, second, before }) => !(/^[人入]$/.test(first) && /^[人入]$/.test(second) && new RegExp(`${ENTERED}$`).test(before)));
    const signs = open.filter(({ first, second }) => /^[+\-×÷]$/.test(first) && /^[+\-×÷]$/.test(second));
    if (signs.length) openSigns.set(layout.id, signs);
    open = open.filter(item => !signs.includes(item));
    if (open.length) openWords.push({ id: layout.id, rect, open });
  }));
  layouts = layouts.map(layout => settledTexts.has(layout) ? { ...layout, ...settledTexts.get(layout)! } : layout);

  // Every reading loses count of "11111111"; the groups it is printed in say how long it is.
  layouts = await Promise.all(layouts.map(async (layout, index) => {
    if (!layout.text || layout.type === "table" || !hasLongRun(layout.text)) return layout;
    const rect = pixelBox(layout.box, size);
    const text = await question(GROUPS_PROMPT, "转录这段文字。", `groups_${index + 1}`, partOfPage(ink, grow(rect, type * .3, size), {}, 1300), "ocr-groups",
      answer => typeof answer?.text === "string" ? numbersInThrees(layout.text!, answer.text) : undefined);
    if (text === undefined) doubt(rect, "这里有很长的数，位数没有核对清楚，请对照原稿检查");
    return text === undefined ? layout : { ...layout, text };
  }));

  // A plus and a division sign look alike to both readings and to the model, but their strokes tell them apart. Then an
  // equation that only comes out with a sign or digit like one the print does not settle is copied from the print three
  // times, each at another size, and the copy is taken only where all three agree and it comes out.
  layouts = await Promise.all(layouts.map(async (layout, index) => {
    if (!layout.text || layout.type === "table" || layout.pictures?.length) return layout;
    const block = pixelBox(layout.box, size), printed = printedSigns(shapes, block, type, ink.pixels, size);
    let text = layout.text;
    for (const { start, end, printed: sign } of checkSigns(text, printed).otherwise.reverse()) {
      const changed = withSign(text, { start, end }, sign);
      if (changed && !(equationHolds(text, start) && equationHolds(changed, start) === false)) text = changed;
      else doubt(block, "这里的运算符号和印刷的不一样，请对照原稿检查");
    }
    const { confirmed, places } = checkSigns(text, printed);
    const tokens = readingTokens(text), words = (from: number, to: number) => tokens.slice(Math.max(0, from), to).map(token => token.value).join("");
    const unsure = (openSigns.get(layout.id) ?? []).filter(({ first, second, before, after }) => !tokens.some((token, at) =>
      (token.value === first || token.value === second) && confirmed.has(token.start) && words(at - before.length, at) === before && words(at + 1, at + 1 + after.length) === after));
    if (unsure.length) doubt(block, `识别结果不确定：${unsure.slice(0, 3).map(({ first, second }) => `“${first}”还是“${second}”`).join("、")}，请对照原稿检查`);
    // From the end, so the places before stay where they are.
    for (const [at, span] of doubtfulSums(text, confirmed).reverse().entries()) {
      const value = text.slice(span.start, span.end);
      // Only the lines it is printed on, where its signs tell which: a page of answers has many like it.
      const its = [...places].filter(([start]) => start >= span.start && start < span.end).map(([, place]) => place), lines = its.length >= 2 ? unionRect(its) : undefined;
      const rect = lines && lines.height < type * 4 ? grow({ ...block, y: lines.y - Math.round(type * 1.3), height: lines.height + Math.round(type * 2.6) }, type * .3, size) : grow(block, type * .3, size);
      // What was read is not shown: shown a reading, the model copies that instead of the print.
      const around = JSON.stringify({ before: text.slice(Math.max(0, span.start - 24), span.start).replace(/\$/g, "").trim(), after: text.slice(span.end, span.end + 16).replace(/\$/g, "").trim() });
      const copies = await Promise.all([900, 1300, 1800].map((smallest, look) => question(SUM_PROMPT, around, `sum_${index + 1}_${at + 1}_${look + 1}`, partOfPage(ink, rect, {}, smallest), "ocr-sum",
        answer => {
          // The number in front is not part of the equation, and another equation nearby is not the one asked for.
          const copy = typeof answer?.text === "string" ? asRead(answer.text).replace(/\$/g, "").replace(/^\s*[(（]\d{1,2}[)）]\s*(?=\S*\d)/, "").trim() : "";
          return copy && sameSum(value, copy) ? copy : undefined;
        })));
      const first = copies[0], same = first && copies.every(copy => copy && said(copy) === said(first)) ? first : undefined;
      // A copy is no proof of a sign: the model takes a plus for a division sign time after time.
      if (!span.sign && copies.filter(copy => copy && said(copy) === said(value)).length >= 2) continue;
      const changed = same && copiedSum(text, span, same);
      if (changed) text = changed;
      else doubt(rect, `这道算式算出来不相等，可能有数字或符号没有识别对：“${readingTokens(value).map(token => token.value).join("").slice(0, 40)}”，请对照原稿检查`);
    }
    return text === layout.text ? layout : { ...layout, text };
  }));

  // 入 is read as 人 whatever the print: in "填人" and "出、人口" the words around it tell.
  const mistaken = layouts.flatMap((layout, block) => layout.text && layout.type !== "table"
    ? maybeEntered(layout.text).map(at => ({ block, at })) : []);
  if (mistaken.length) {
    const chosen = await sense(mistaken.map(({ block, at }) => ({ before: layouts[block].text!.slice(Math.max(0, at - 16), at), after: layouts[block].text!.slice(at + 1, at + 17), choices: ["人", "入"] })));
    for (let index = mistaken.length - 1; index >= 0; index--) {
      const { block, at } = mistaken[index], text = layouts[block].text!;
      if (!chosen?.[index]) doubt(pixelBox(layouts[block].box, size), "识别结果不确定：“人”还是“入”，请对照原稿检查");
      if (chosen?.[index] === "入") layouts[block] = { ...layouts[block], text: `${text.slice(0, at)}入${text.slice(at + 1)}` };
    }
  }
  const beside = placeBesideWords(freeCaptions(layouts), size, type);
  layouts = orderParts(orderPictureRows(beside.layouts, size, type, beside.placed), size, type);

  // "8.96分" after answer 7 may be answer 8, "96分". The print tells.
  const wordsIn = (layout: OcrLayout) => ["text", "figure_title", "display_formula"].includes(layout.type);
  // A line read as a formula that opens with a number, "5.1800 + …", is a line of text with a formula in it.
  layouts = layouts.map(layout => layout.type === "display_formula" && /^\s*\$\$\s*\d{1,2}\s*[.．]\s*\d[^$]*\$\$\s*$/.test(layout.text ?? "") && !/\\begin/.test(layout.text!)
    ? { ...layout, type: "text", text: `$${layout.text!.trim().slice(2, -2).trim()}$` } : layout);
  layouts = layouts.map(layout => layout.text && wordsIn(layout) ? { ...layout, text: closeDecimals(numbersOutOfFormulas(marksOutOfFormulas(layout.text))) } : layout);
  const texts = layouts.map(layout => layout.text && wordsIn(layout) && !/^\s*\$\$/.test(layout.text) ? layout.text : "");
  const glued = gluedNumbers(texts);
  // One look at a long paragraph is not sure, so it is looked at three times, each at another size. Where the numbers
  // before and after leave room for just this one, one look that sees a number is enough; otherwise two are.
  const settled = await Promise.all(glued.map(async ({ block, at, number, previous, next }, index) => {
    const text = texts[block], digit = text.slice(at + number.length + 1).match(/\d/)?.[0] ?? "";
    const apart = numberSetApart(secondText(layouts[block]), number, digit);
    if (apart) return true;
    // "7.2 × (8 + 4) × 3 − (8 ÷ 2 + 4 ÷ 2) × 2 = 60" only comes out without the 7: the sum tells, where the print may not.
    const whole = equationHolds(text.slice(at), 0), rest = equationHolds(text.slice(at + number.length + 1).trimStart(), 0);
    if (whole !== undefined && rest !== undefined && whole !== rest) return rest;
    const input = JSON.stringify({ context: text.slice(Math.max(0, at - 24), at + 24), value: text.slice(at).match(/^\d+\s*[.．]\d+/)?.[0] ?? number, previous: String(previous), next: next ? String(next) : "" });
    const looks = await Promise.all([900, 1300, 1800].map((smallest, look) => question(NUMBER_PROMPT, input, `number_${index + 1}_${look + 1}`,
      partOfPage(ink, grow(pixelBox(layouts[block].box, size), type * .3, size), {}, smallest), "ocr-number",
      answer => ["number", "decimal", "unsure"].includes(answer?.kind) ? answer.kind as string : undefined)));
    return looks.filter(kind => kind === "number").length >= (previous + 1 === Number(number) && next === Number(number) + 1 ? 1 : 2);
  }));
  // A number lost between two others leaves its question's words in the answer before it.
  const gaps = lostNumbers(texts), putBack = new Map<number, { number: number; text: string }[]>();
  await Promise.all(gaps.map(async ({ block, number }, index) => {
    const rect = pixelBox(layouts[block].box, size), other = secondText(layouts[block]);
    // The other reading has it, between the same words.
    if (other && putBackNumber(texts[block], number, other)) { putBack.set(block, [...putBack.get(block) ?? [], { number, text: other }]); return; }
    const text = await question(REREAD_PROMPT, "转录这段文字。", `lost_${index + 1}`, partOfPage(ink, grow(rect, type * .3, size), {}, 1300), "ocr-lost", answer => {
      const found = typeof answer?.text === "string" ? asRead(answer.text) : "";
      return found && keptShare(letters(texts[block]), letters(found)) >= .85 && putBackNumber(texts[block], number, found) ? found : undefined;
    });
    if (text) putBack.set(block, [...putBack.get(block) ?? [], { number, text }]);
  }));
  // From the end, so the places before stay where they are.
  for (let index = glued.length - 1; index >= 0; index--) {
    if (!settled[index]) continue;
    const { block, at, number } = glued[index], text = separateNumber(layouts[block].text!, at, number);
    if (text) layouts[block] = { ...layouts[block], text };
  }
  for (const [block, found] of putBack) for (const { number, text } of found.sort((a, b) => a.number - b.number)) {
    const changed = putBackNumber(layouts[block].text!, number, text);
    if (changed) layouts[block] = { ...layouts[block], text: changed };
  }

  // Two readings can share a mistake. The copy is by another model, which would rather put a book's mistakes right, so
  // it only says where to look: the lines there are read once more by themselves, enlarged, and only where that reading
  // has what the copy has is anything changed.
  // A character repeated in a row is counted by its print; nobody's reading of it is asked after that.
  const counted = new Map<string, string>();
  layouts = layouts.map(layout => {
    const run = layout.text && !layout.pictures?.length && WORDS.has(layout.type) ? repeatedCharacter(layout.text) : undefined, rect = pixelBox(layout.box, size);
    if (!run || rect.height > type * 1.9) return layout;
    const count = printedRepeats(shapes.filter(shape => shape.ink >= 12 && shape.height >= type * .2 && shape.height <= type * 1.7 && centredIn(shape, rect, 3)), type);
    const text = count === undefined ? undefined : withPrintedRepeats(layout.text!, run, count, printedWidth(shapes, rect, type));
    if (text === undefined) return layout;
    counted.set(layout.id, run.char);
    return text === layout.text ? layout : { ...layout, text };
  });

  const copied = options.copy && options.readPart ? await options.copy : undefined;
  if (copied && options.readPart) {
    const readPart = options.readPart, copy = copyTokens(copied);
    layouts = await Promise.all(layouts.map(async layout => {
      if (!layout.text || !WORDS.has(layout.type) && !/title/.test(layout.type) || /\\begin\{|\\xrightarrow/.test(layout.text)) return layout;
      const block = pixelBox(layout.box, size), drawn = (layout.pictures ?? []).map(box => pixelBox(box, size));
      // A picture is no words, whatever the copy made of it: it is blank in what is read again, and what stands right
      // beside its place is not compared.
      const words = layout.text.replaceAll(PICTURE_MARK, " "), besidePicture = (start: number, end: number) => layout.text!.slice(Math.max(0, start - 4), end + 4).includes(PICTURE_MARK);
      const lines = joinRects(shapes.filter(shape => shape.ink >= 12 && shape.height <= type * 1.7 && centredIn(shape, block, 2) && !drawn.some(picture => centredIn(shape, picture, 2))), 1e6, -type * .15)
        .map(line => line.rect).filter(line => line.height >= type * .5).sort((a, b) => a.y - b.y);
      const total = lines.reduce((sum, line) => sum + line.width, 0), read = new Map<string, Promise<string | undefined>>();
      if (!lines.length) return layout;
      const differences = (differencesFromCopy(words, copy) ?? []).filter(difference => !drawn.length || !besidePicture(difference.start, difference.end))
        // The copy's own count of it says nothing, also where it lines up with the part's number before the run.
        .filter(({ mine, theirs }) => !counted.has(layout.id) || ![...mine, ...theirs].includes(counted.get(layout.id)!) || ![...mine, ...theirs].every(value => value === counted.get(layout.id) || /^\d$/.test(value)));
      const looks = await Promise.all(differences.map(async difference => {
        let at = 0, passed = 0;
        while (at < lines.length - 1 && (passed + lines[at].width) / total < difference.share) passed += lines[at++].width;
        const rect = grow({ ...unionRect(lines.slice(Math.max(0, at - 1), at + 2)), x: block.x, width: block.width }, type * .5, size);
        let changed = 0, taken: string | undefined;
        for (const zoom of [2, 1.5, 3]) {
          const name = `${rect.y} ${rect.height} ${zoom}`;
          if (!read.has(name)) read.set(name, readPart(partOfPage(ink, rect, { blank: drawn }, Math.round(Math.max(rect.width, rect.height) * zoom))));
          const found = await read.get(name), reading = found && withoutCaptions(found), side = reading ? sideOf(difference, reading) : undefined;
          // The two readings of the page have what was read here. It takes two more, and none for it, to change that.
          if (side === "mine") return { difference, rect, side: changed ? undefined : side };
          if (side === "theirs" && ++changed === 2) return { difference, rect, side, reading };
          if (side === "theirs") taken = reading;
        }
        return { difference, rect, reading: taken };
      }));
      let text = layout.text;
      // From the end, so the places before stay where they are.
      for (const { difference, rect, side, reading } of looks.reverse()) {
        if (side === "mine") continue;
        const number = difference.theirs.join("");
        // A small character standing apart, the last of "9999" in an exponent, is left out of one look after another:
        // what would make the words shorter is for the teacher.
        const changed = side && reading && difference.theirs.length >= difference.mine.length ? !difference.mine.length && /^\d{1,2}$/.test(number) && putBackNumber(text, Number(number), reading) || withReading(text, difference, reading) : undefined;
        if (changed) text = changed;
        else doubt(rect, `识别结果不确定：“${difference.mine.join("").slice(0, 12) || "（无）"}”还是“${difference.theirs.join("").slice(0, 12) || "（无）"}”，请对照原稿检查`);
      }
      return text === layout.text ? layout : { ...layout, text };
    }));
  }
  // What the two readings left open and nothing after them changed is for the teacher. Words that only two of them
  // leave out stay where an enlarged look at their block has them.
  await Promise.all(openWords.map(async item => {
    const readPart = options.readPart, leftOut = item.open.filter(({ first, second }) => !second && /^[\u3400-\u9fff]+$/.test(first));
    if (!readPart || !leftOut.length || item.rect.height > type * 14) return;
    const part = grow(item.rect, type * .5, size), kept = new Set<(typeof leftOut)[number]>();
    for (const zoom of [2, 1.5]) {
      const reading = await readPart(partOfPage(ink, part, {}, Math.round(Math.max(part.width, part.height) * zoom)));
      if (reading) for (const place of leftOut) if (said(reading).includes(place.before.slice(-4) + place.first + place.after.slice(0, 4))) kept.add(place);
    }
    item.open = item.open.filter(place => !kept.has(place));
  }));
  for (const { id, rect, open } of openWords) {
    const words = said(layouts.filter(layout => layout.id === id).map(layout => layout.text ?? "").join("\n"));
    const left = open.filter(({ first, before, after }) => words.includes(before.slice(-3) + first + after.slice(0, 3)));
    if (left.length) doubt(rect, `识别结果不确定：${left.slice(0, 3).map(({ first, second }) => `“${first || "（无）"}”还是“${second || "（无）"}”`).join("、")}，请对照原稿检查`);
  }

  // A full stop that is a small dot on the line is read as a comma now and then, by every reading alike.
  const spoken = layouts.filter(layout => layout.text && !layout.pictures?.length && WORDS.has(layout.type));
  const stopped = printedStops(spoken.map(layout => ({ text: layout.text!, rect: pixelBox(layout.box, size) })), shapes, type);
  layouts = layouts.map(layout => spoken.includes(layout) ? { ...layout, text: stopped[spoken.indexOf(layout)] } : layout);

  // A part's number alone in a formula, "$(2)$", is text.
  layouts = layouts.map(layout => layout.text && layout.type !== "table" ? { ...layout, text: layout.text.replace(/(?<![\\$])\$(?!\$)\s*(?:\\q?quad(?![a-zA-Z])\s*)*([（(]\s*\d{1,2}\s*[)）])\s*\$(?!\$)/g, " $1 ").replace(/^ +/gm, "") } : layout);

  // One formula that cannot be set must not cost more than its own block: another reading of it is taken, or its picture.
  layouts = await Promise.all(layouts.map(async (layout, index) => {
    if (!layout.text || layout.type === "table" || formulasSet(layout.text, layout.type)) return layout;
    const rect = pixelBox(layout.box, size), other = layout.pictures?.length ? "" : secondText(layout);
    if (other && formulasSet(other) && keptShare(letters(layout.text), letters(other)) >= .8) return { ...layout, type: layout.type === "display_formula" ? "text" : layout.type, text: other };
    const text = layout.pictures?.length ? undefined : await question(REREAD_PROMPT, "转录这段文字。", `formula_${index + 1}`, partOfPage(ink, grow(rect, type * .3, size), {}, 1100), "ocr-formula", answer => {
      const found = typeof answer?.text === "string" ? asRead(answer.text) : "";
      return found && formulasSet(found) && keptShare(letters(layout.text!), letters(found)) >= .7 ? found : undefined;
    });
    if (text) return { ...layout, type: layout.type === "display_formula" ? "text" : layout.type, text };
    doubt(rect, "这里的公式没有识别好，已保留原稿截图，请对照原稿检查");
    return { id: layout.id, type: "image", box: layoutBox(grow(rect, 3, size), size) };
  }));

  // A blank left out or filled in, and an underline, show in the print and in neither reading's words.
  if (type) {
    const areas = layouts.map(layout => pixelBox(layout.box, size));
    const rules = printedRules(shapes, type, layouts.flatMap(layout => layout.pictures ?? (!layout.text || layout.type === "table" ? [layout.box] : [])).map(box => pixelBox(box, size)));
    const owners = ruleOwners(rules, layouts, size, type);
    layouts = await Promise.all(layouts.map(async (layout, index) => {
      if (!layout.text || !WORDS.has(layout.type)) return layout;
      const own = rules.filter((_rule, at) => owners[at] === index), lines = own.filter(rule => rule.kind === "underline");
      const printed = own.length - lines.length, read = blanksIn(layout.text);
      if (printed !== read) doubt(areas[index], `原稿这里印了 ${printed} 处填空横线，识别出 ${read} 处，请对照原稿检查`);
      if (!lines.length || layout.text.includes("<u>")) return layout;
      const framed = lines.map(rule => ({ x: rule.x, y: rule.y - type * 1.25, width: rule.width, height: type * 1.25 + rule.height }));
      const marked = await question(UNDERLINE_PROMPT, `共 ${lines.length} 个红框。`, `underline_${index + 1}`, partOfPage(ink, grow(areas[index], type, size), { framed }, 1300), "ocr-underline", answer => {
        if (!Array.isArray(answer?.words) || answer.words.length !== lines.length || answer.words.some((word: unknown) => typeof word !== "string")) return undefined;
        const found = underlineWords(layout.text!, answer.words);
        return found && formulasSet(found, layout.type) ? found : undefined;
      });
      if (marked) return { ...layout, text: marked };
      doubt(areas[index], "原稿这里有下划线，没能标到对应的文字，请对照原稿检查");
      return layout;
    }));
  }
  return {
    recognition: { ...recognition, layouts, imageCandidates: layouts.filter(layout => layout.type === "image").map(layout => ({ id: layout.id, type: "image", sourceImageId: recognition.unitId, box: layout.box })) },
    doubts
  };
}
