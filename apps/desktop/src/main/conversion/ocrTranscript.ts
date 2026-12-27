import type { OcrBox, OcrLayout, OcrReference } from "./ocrReference";
import { placeTranscriptFigure, prefixMaskFits, type ImportTranscript, type TranscriptFigure } from "./transcript";
import { stripDistributorPromo } from "../../shared/conversion/promo";
import { importOptionAnchors, QUESTION_CAPTION, questionCaptionNumber } from "../../shared/conversion/questionAnchors";

export { QUESTION_CAPTION, questionCaptionNumber };

// Running headers, footers, page numbers, margin logos and seals repeat on every page; text printed in the side margin
// (a newspaper's or workbook's vertical slogan strip) is no part of the questions either.
const PAGE_FURNITURE = new Set(["header", "footer", "number", "header_image", "footer_image", "seal", "aside_text"]);
const FIGURES = new Set(["image", "chart"]);
const TITLES = new Set(["doc_title", "paragraph_title"]);
// These stay in a block of their own instead of joining the row beside them.
const STANDALONE = new Set(["table", "display_formula", "figure_title", ...TITLES]);
/** An option letter printed alone, e.g. “A.” or “(B)”, before its figure. */
const OPTION_LABEL = /^[（(]?([A-Ha-hＡ-Ｈ])[)）]?[.．、]?$/;
/** A standalone checkbox printed beside a figure option in primary-school papers. */
const CHECKBOX_TOKEN = /^(?:[□☐◻◽]|\$\\(?:square|Box)\$)$/;
/** “第 1 页 共 4 页”: a page's place in the paper, printed only in a running header or footer. */
const PAGE_OF = /第\s*\d{1,3}\s*页\s*[,，/／]?\s*共\s*\d{1,3}\s*页/;
const QUESTION_START = /^(\d{1,3})\s*[.．、]/;
/** A line where students write: a question's own text, never a running line. */
const ANSWER_SPACE = /[（(]\s*[)）]|[□☐]|_{2,}|\\square/;

/**
 * OCR sometimes hallucinates a long run of circled numbers or empty boxes over a row of small drawings
 * (e.g. "① ② … ㉟ ㉟ ㉟ …"). Drop purely degenerate runs so they do not pollute the transcript.
 */
export function isDegenerateOcrSymbolRun(text: string): boolean {
  const compact = text.replace(/\s+/g, "");
  if (compact.length < 10) return false;
  // Same special symbol repeated 8+ times in a row.
  if (/([①-㊿□☐○△☆])\1{7,}/.test(compact)) {
    const nonSymbol = compact.replace(/[①-㊿□☐○△☆]/g, "");
    if (nonSymbol.length <= 2) return true;
  }
  return false;
}

/**
 * Vertical text running along the outer margin, read as ordinary text by an OCR without a margin class: a tall,
 * narrow block at the page's edge that holds no question number, blank or arithmetic.
 */
function isSideMarginText(layout: OcrLayout, text: string): boolean {
  const [x, , w, h] = layout.box;
  const atEdge = x <= 105 || x + w >= 895;
  if (!atEdge || w > 85 || h < 220 || h < w * 3.5) return false;
  return !QUESTION_START.test(text) && !ANSWER_SPACE.test(text) && !/[=+\-×÷<>]/.test(text);
}

/** Words of a page: a running line is short, and no sentence. */
const isSentence = (text: string) => { const words = text.replace(/\s/g, ""); return words.length >= 45 || words.length >= 15 && /[，。；！？,;!?]/.test(words); };
const NUMBER_AFTER = /\s*第\s*\d{1,3}\s*页\s*[,，/／]?\s*共\s*\d{1,3}\s*页\s*$/, NUMBER_BEFORE = /^\s*第\s*\d{1,3}\s*页\s*[,，/／]?\s*共\s*\d{1,3}\s*页\s*/;
/**
 * The words of a block without the page's number, which OCR can read on to the last of them, or before the first:
 * "…才能将优势转化为技第10页/共11页". Taken for a footer, they were left out, and so were those over them.
 */
function withoutPageNumber(layout: OcrLayout): OcrLayout {
  if (layout.type !== "text" || !layout.text) return layout;
  const [, top, , height] = layout.box;
  const text = top + height >= 880 ? layout.text.replace(NUMBER_AFTER, "") : top <= 130 ? layout.text.replace(NUMBER_BEFORE, "") : layout.text;
  return text !== layout.text && isSentence(text) ? { ...layout, text } : layout;
}

/**
 * A page's running lines read as ordinary text: a line in the top or bottom margin that gives the page's place in
 * the paper, any line stacked right against it (a footer's second line, such as a slogan), and a lone page number at
 * the foot. Neither a question number nor a blank is ever part of them, nor is a sentence.
 */
function runningTextLayouts(layouts: OcrLayout[]): Set<OcrLayout> {
  const text = (layout: OcrLayout) => stripDistributorPromo(layout.text ?? "").trim();
  const candidate = (layout: OcrLayout) => layout.type === "text" && layout.box[3] <= 95 && !QUESTION_START.test(text(layout)) && !ANSWER_SPACE.test(text(layout));
  const bottom = (layout: OcrLayout) => layout.box[1] >= 800, top = (layout: OcrLayout) => layout.box[1] + layout.box[3] <= 130;
  const found = new Set(layouts.filter(layout => candidate(layout) && (bottom(layout) || top(layout))
    && (PAGE_OF.test(text(layout)) || layout.box[1] >= 880 && /^\d{1,3}$/.test(text(layout)))));
  for (let grown = true; grown;) {
    grown = false;
    for (const layout of layouts) {
      if (found.has(layout) || !candidate(layout) || isSentence(text(layout))) continue;
      const touching = [...found].some(line => (bottom(line) ? bottom(layout) : top(layout))
        && Math.max(line.box[1], layout.box[1]) - Math.min(line.box[1] + line.box[3], layout.box[1] + layout.box[3]) <= 15);
      if (touching) { found.add(layout); grown = true; }
    }
  }
  return found;
}

/**
 * A small drawing beside a page's footer, such as a mascot in the corner, sits level with the footer lines: it is
 * page decoration, not a question figure. Question figures above the footer keep their place.
 */
function isFooterDecoration(layout: OcrLayout, footer: OcrLayout[]): boolean {
  const lines = footer.filter(line => line.box[1] >= 800);
  if (!lines.length) return false;
  const [, y, w, h] = layout.box, footerTop = Math.min(...lines.map(line => line.box[1]));
  return w * h <= 25_000 && y + h / 2 >= footerTop - 10;
}
/** A figure's own number printed under it, e.g. “图 1”, “图A”, “图3（a）”, “图 4 某城市工业用地变化”: the figure keeps it. */
const FIGURE_NUMBER = /^图\s*(?:\d{1,2}|[A-Ha-h甲乙丙丁])(?:\s*[（(][a-z\d][)）])?(?:\s+[^\n]{1,28})?$/;
/** A figure's name under it, "甲" or what OCR says is a caption, "鸟嘌呤" or "元朝形势图(1330年)": short, and no sentence, choice, number, table's name or page number. */
function isFigureName(layout: OcrLayout, text: string): boolean {
  const name = text.replace(/\s/g, "");
  if (layout.type !== "figure_title") return /^[甲乙丙丁戊己]$/.test(name);
  return name.length <= 16 && !/[。，；？！?!;：:]|^表|第\d+页|^[（(]?[A-H][)）]?(?:[.．、]|$)|^\d{1,3}[.．、]|^[（(]\d{1,2}[)）]/.test(name);
}

interface Piece {
  layout: OcrLayout; text: string; caption?: string;
  /** Choices' figures in this piece's words: their question is the one they are printed under. */
  choiceFigures?: TranscriptFigure[];
  /** A line of its own, whatever is beside it. */
  alone?: boolean;
}

const verticalOverlap = (a: OcrBox, b: OcrBox) => Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
/** A figure beside a paragraph of several lines stands beside it, not at the end of its last one. */
const besideParagraph = (left: Piece, right: Piece, lineHeight: number) => [[left, right], [right, left]]
  .some(([figure, words]) => FIGURES.has(figure.layout.type) && !FIGURES.has(words.layout.type) && words.layout.box[3] > lineHeight * 1.8 && words.text.length >= 24);
/** Pieces printed on one line, such as “A.” and its option figure, read as one source line. */
const sameLine = (left: Piece, right: Piece, lineHeight: number) => !besideParagraph(left, right, lineHeight) && !STANDALONE.has(left.layout.type) && !STANDALONE.has(right.layout.type)
  && !left.text.includes("\n") && !right.text.includes("\n")
  && right.layout.box[0] > left.layout.box[0]
  && verticalOverlap(left.layout.box, right.layout.box) >= Math.min(left.layout.box[3], right.layout.box[3]) / 2;
const distance = (a: OcrBox, b: OcrBox) => Math.hypot(a[0] + a[2] / 2 - (b[0] + b[2] / 2), a[1] + a[3] / 2 - (b[1] + b[3] / 2));

/** Short words beside figures go before those to their right, which OCR can give first, as it does a part's number and its drawings. */
function wordsBeforeFigures(pieces: Piece[], figureOf: Map<Piece, TranscriptFigure>) {
  for (let at = 1; at < pieces.length; at++) {
    const words = pieces[at], [x, y, width, height] = words.layout.box, middle = y + height / 2;
    if (figureOf.has(words) || words.layout.type !== "text" || words.text.includes("\n") || words.text.length > 12) continue;
    let to = at;
    // Past other words on the row too, such as "或" between two figures, but only to go before a figure.
    for (let before = at - 1; before >= 0; before--) {
      const [left, top, , tall] = pieces[before].layout.box, figure = figureOf.has(pieces[before]);
      if (x + width > left + 10 || middle < top || middle > top + tall || !figure && (pieces[before].text.includes("\n") || pieces[before].text.length > 12)) break;
      if (figure) to = before;
    }
    if (to < at) pieces.splice(to, 0, ...pieces.splice(at, 1));
  }
}

const PART_NUMBER = /[（(]\s*(\d{1,2})\s*[）)]/g, PART_START = /^\s*[（(]\s*(\d{1,2})\s*[）)]/;
/**
 * A part beside a figure, to its right, goes after it, where OCR gives it after what is under both: "(3) 2.90" after the
 * next question's answer, which it then became part of. Its number says where it goes as well: it is the next after the
 * last one up to the figure, or the one before that of the part that follows the figure. A column to the right has
 * something of its own over or beside it, read before it.
 */
function partsAfterFigures(pieces: Piece[], figureOf: Map<Piece, TranscriptFigure>) {
  for (let at = 2; at < pieces.length; at++) {
    const words = pieces[at], [x, y, , height] = words.layout.box, middle = y + height / 2, number = Number(PART_START.exec(words.text)?.[1]);
    if (!(number > 1) || figureOf.has(words) || words.layout.type !== "text") continue;
    const beside = pieces.slice(0, at - 1).findLastIndex(piece => {
      const [left, top, wide, tall] = piece.layout.box;
      return figureOf.has(piece) && left + wide <= x + 10 && middle > top && middle < top + tall;
    });
    const between = pieces.slice(beside + 1, at);
    // What OCR has before it is after it by its own number too; a figure under the first may still be that part's.
    const later = (text: string) => Number(PART_START.exec(text)?.[1]) > number || /^\s*【\s*第?\s*\d{1,2}\s*题/.test(text) || QUESTION_START.test(text);
    if (beside < 0 || between.some(piece => piece.layout.box[1] < y + height / 2) || !between.some(piece => !figureOf.has(piece) && later(piece.text))) continue;
    const before = pieces.slice(0, beside + 1).filter(piece => !figureOf.has(piece)).flatMap(piece => [...piece.text.matchAll(PART_NUMBER)]).at(-1)?.[1];
    if (Number(before) !== number - 1 && Number(PART_START.exec(between[0].text)?.[1]) !== number + 1) continue;
    pieces.splice(beside + 1, 0, ...pieces.splice(at, 1));
  }
}

/**
 * Pictures printed in a row with a letter under each, and choices under them that say no more than their letter,
 * "A. A  B. B  C. C  D. D": each picture goes to its choice, as it is what the choice says. With no choices printed
 * after them before the next question, the letters are the choices' own, as a book prints picture choices; choices in
 * words after them ("A. 甲  B. 乙") leave the letters naming the pictures. A page may have several such rows.
 */
function placeLetteredFigures(pieces: Piece[], figureOf: Map<Piece, TranscriptFigure>) {
  // Letters A, B, C… in reading order, each under a picture of its own: one row of choices.
  const rows: { label: string; letter: Piece; picture: Piece }[][] = [];
  let row: { label: string; letter: Piece; picture: Piece }[] = [];
  for (const letter of pieces) {
    const label = /^[（(]?([A-H])[)）]?$/.exec(letter.text)?.[1], [left, top, width] = letter.layout.box, middle = left + width / 2;
    if (!label || figureOf.has(letter)) continue;
    const picture = pieces.filter(piece => figureOf.has(piece)).map(piece => ({ piece, box: piece.layout.box, gap: top - (piece.layout.box[1] + piece.layout.box[3]) }))
      .filter(({ box, gap }) => middle >= box[0] - 10 && middle <= box[0] + box[2] + 10 && gap >= -20 && gap <= 35).sort((a, b) => a.gap - b.gap)[0]?.piece;
    // A letter out of turn, or two under one picture, are no choices' letters.
    if (picture && label === "ABCDEFGH"[row.length] && !row.some(item => item.picture === picture)) { row.push({ label, letter, picture }); continue; }
    rows.push(row);
    row = picture && label === "A" ? [{ label, letter, picture }] : [];
  }
  rows.push(row);
  const says = (text: string) => text.replace(/[\s.．、]/g, "");
  for (const found of rows.filter(found => found.length >= 3)) {
    const marks = found.flatMap(({ letter, picture }) => [letter, picture]), places = marks.map(piece => pieces.indexOf(piece));
    const after = pieces.slice(Math.max(...places) + 1), next = after.findIndex(piece => QUESTION_START.test(piece.text));
    const words = after.slice(0, next < 0 ? after.length : next).filter(piece => !figureOf.has(piece));
    const choices = words.filter(piece => /^A[\s.．、]|^[B-H]\s*[.．、]/.test(piece.text) && /^(?:([A-H])\1)+$/.test(says(piece.text)));
    if (choices.length ? choices.map(piece => says(piece.text)).join("") !== found.map(({ label }) => label + label).join("")
      : words.some(piece => /^[（(]?A[)）]?\s*[.．、]/.test(piece.text))) continue;
    const lines = found.map(({ label, letter, picture }): Piece => {
      const figure = figureOf.get(picture)!;
      // The letter printed under it says whose it is, as words around a picture in a line do.
      figure.optionLabel = label; figure.placed = true;
      // Placed where the words it stands for are: the letter, or the choice that says it again.
      return { layout: (choices[0] ?? letter).layout, text: `${label}. [[${figure.id}]]${choices.length ? ` ${label}` : ""}`, choiceFigures: [figure], alone: true };
    });
    pieces.splice(choices.length ? pieces.indexOf(choices[0]) : Math.min(...places), 0, ...lines);
    const gone = new Set([...choices, ...marks]);
    for (let at = pieces.length - 1; at >= 0; at--) if (gone.has(pieces[at])) pieces.splice(at, 1);
  }
}

/** Turns one recognized page into the same transcript a model returns, so text-layer checks and source refs stay shared. */
/**
 * `firstPage` tells the first page of the paper; `printedOnce`, where the PDF has a text layer, whether a line is
 * printed on this page and on no other page.
 */
export function ocrPageTranscript(page: OcrReference, options: { firstPage?: boolean; printedOnce?: (text: string) => boolean;
  /** Figures keep the names printed under them, as a paper's figures do. A book's stay in its text, which says where its figures go. */
  figureNames?: boolean } = {}): ImportTranscript {
  page = { ...page, layouts: page.layouts.map(withoutPageNumber) };
  const tables = new Map(page.tables.map(table => table as { id?: string; markdown?: string }).filter(table => table.id && table.markdown).map(table => [table.id!, table.markdown!]));
  const figures: (TranscriptFigure & { crop: OcrBox })[] = [];
  const pieces: Piece[] = [];
  const figureOf = new Map<Piece, TranscriptFigure>();
  // OCR sometimes returns a figure twice, a whole map and a part of it (or the same box twice). The figure check
  // then asked for a repair round to keep the whole one; keep it here. A box holding several smaller figures, such
  // as figure options, is left as it is.
  const figureLayouts = page.layouts.filter(layout => FIGURES.has(layout.type));
  const area = (box: OcrBox) => box[2] * box[3];
  const overlap = (a: OcrBox, b: OcrBox) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  const within = (small: OcrLayout, big: OcrLayout) => small !== big && area(small.box) > 0 && overlap(small.box, big.box) >= area(small.box) * .95;
  const repeated = new Set<OcrLayout>();
  // Option letters inside a box mean its smaller figures are the options; otherwise the whole one is kept.
  const lettered = (big: OcrLayout) => page.layouts.some(layout => OPTION_LABEL.test((layout.text ?? "").trim()) && area(layout.box) > 0 && overlap(layout.box, big.box) >= area(layout.box) * .8);
  for (const small of figureLayouts) {
    const holders = figureLayouts.filter(big => !repeated.has(big) && within(small, big) && (area(big.box) > area(small.box) || figureLayouts.indexOf(big) < figureLayouts.indexOf(small)));
    if (holders.length === 1 && (figureLayouts.filter(other => within(other, holders[0])).length === 1 || !lettered(holders[0]))) repeated.add(small);
  }
  // What OCR takes for a running header can be the paper's own title, printed once, as the school and term over the
  // examination's name. Where the PDF has a text layer, it tells: a line printed on this page and on no other is the
  // page's content. Without one, a line across much of the first page is taken for its title. The words on a school's
  // badge are a small box beside the title, which OCR has read as a bank's name; they stay out, as does a page number.
  const headers = page.layouts.filter(layout => layout.type === "header").map(layout => stripDistributorPromo(layout.text ?? "").trim());
  const paperTitle = (layout: OcrLayout) => {
    const text = stripDistributorPromo(layout.text ?? "").trim();
    if (layout.type !== "header" || text.length < 4 || /第\s*\d+\s*页|^\d+\s*[/／]\s*\d+$|^page\s*\d+/i.test(text) || headers.some(other => other !== text && other.includes(text))) return false;
    return options.printedOnce ? options.printedOnce(text) : !!options.firstPage && layout.box[2] >= 250;
  };
  // The source of a passage, set at the right under it, is read as one too at the top of the next page: "（节选自《战国策》）".
  // It is right over the page's words, as any line of them, where a running header is set apart; and it is all in
  // brackets, or ends as a sentence does, which a running header does not.
  const lastLine = (layout: OcrLayout) => {
    const text = (layout.text ?? "").trim(), bottom = layout.box[1] + layout.box[3];
    return layout.type === "header" && !!options.figureNames && !options.printedOnce && text.length >= 4 && /^[（(][^（()）]+[）)]$|[。！？]$/u.test(text) && !/第\s*\d+\s*页/.test(text)
      && page.layouts.some(other => other.type === "text" && other.text?.trim() && other.box[1] >= bottom - 2 && other.box[1] - bottom <= layout.box[3] * .6);
  };
  const running = runningTextLayouts(page.layouts);
  const footer = [...running, ...page.layouts.filter(layout => layout.type === "footer" || layout.type === "number")];
  for (const read of page.layouts) {
    const layout = paperTitle(read) ? { ...read, type: "doc_title" } : lastLine(read) ? { ...read, type: "text" } : read;
    if (PAGE_FURNITURE.has(layout.type) || repeated.has(read) || running.has(read)) continue;
    const text = stripDistributorPromo(layout.text ?? "").trim();
    if (FIGURES.has(layout.type)) {
      if (isFooterDecoration(layout, footer)) continue;
      const figure = { id: `figure_${figures.length + 1}`, crop: layout.box, alt: "" };
      figures.push(figure);
      const piece = { layout, text: `[[${figure.id}]]` };
      figureOf.set(piece, figure);
      pieces.push(piece);
      continue;
    }
    if (!text && layout.type !== "table") continue;
    if (layout.type !== "table" && (isDegenerateOcrSymbolRun(text) || isSideMarginText(layout, text))) continue;
    const caption = layout.type === "figure_title" ? questionCaptionNumber(text) : undefined;
    const content = layout.type === "table" ? (tables.get(layout.id) ?? text).trim()
      : TITLES.has(layout.type) ? `## ${text.split("\n").map(line => line.replace(/^\s*#{1,6}\s+/, "").trim()).filter(Boolean).join(" ")}`
      : layout.type === "display_formula" ? numberedFormulaLine(text) ?? proseFormulaLine(text) ?? text
      : text;
    // Pictures printed inside the words, such as sums laid out in matchsticks, keep their place among them.
    let placed = 0;
    const choiceFigures: TranscriptFigure[] = [], choices = layout.pictures?.length && layout.type !== "table" && options.figureNames ? importOptionAnchors(content) : [];
    const words = layout.pictures?.length ? content.replace(/\uFFFC/g, (_mark, at: number) => {
      const box = layout.pictures![placed++];
      if (!box) return "";
      const choice = choices.filter(match => match.index! < at).at(-1)?.[1];
      figures.push({ id: `figure_${figures.length + 1}`, crop: box, alt: "", placed: true, ...(choice ? { optionLabel: choice } : {}) });
      if (choice) choiceFigures.push(figures.at(-1)!);
      return `[[figure_${figures.length}]]`;
    }) : content;
    // Of a picture that was not cut out only the spaces around it may be left: they would indent what stands beside them.
    if (words.trim()) pieces.push({ layout, text: words, ...(caption ? { caption } : {}), ...(choiceFigures.length ? { choiceFigures } : {}) });
  }
  if (options.figureNames) placeLetteredFigures(pieces, figureOf);
  // A figure number printed right under its figure belongs in the crop, as the figure checks require; OCR reads it
  // as a line of its own, and every such page then took a repair round to take it in.
  // Several labels on one row under one drawing ("图A" … "图D" under four plots) all go with it.
  // A name can have the number under it, "元朝形势图" and then "图2".
  const taken = new Set<Piece>(), widened = new Map<TranscriptFigure, { row: number; bottom: number; rows: number }>();
  for (const piece of pieces) {
    if (!["figure_title", "text"].includes(piece.layout.type) || piece.caption
      || !FIGURE_NUMBER.test(piece.text) && !(options.figureNames && isFigureName(piece.layout, piece.text))) continue;
    const [left, top, width] = piece.layout.box, middle = left + width / 2;
    const bottomAbove = (item: TranscriptFigure & { crop: OcrBox }) => {
      const last = widened.get(item), bottom = item.crop[1] + item.crop[3];
      return !last ? bottom : Math.abs(last.row - top) < 10 ? last.bottom : options.figureNames && last.rows < 2 ? bottom : undefined;
    };
    const figure = figures.flatMap(item => {
      const bottom = middle >= item.crop[0] - 10 && middle <= item.crop[0] + item.crop[2] + 10 ? bottomAbove(item) : undefined;
      return bottom !== undefined && top - bottom >= -5 && top - bottom <= 35 ? [{ item, gap: top - bottom }] : [];
    }).sort((a, b) => a.gap - b.gap)[0]?.item;
    if (!figure) continue;
    const box = piece.layout.box, crop = figure.crop, last = widened.get(figure);
    if (!last || Math.abs(last.row - top) >= 10) widened.set(figure, { row: top, bottom: crop[1] + crop[3], rows: (last?.rows ?? 0) + 1 });
    const x = Math.min(crop[0], box[0]), y = Math.min(crop[1], box[1]);
    figure.crop = [x, y, Math.max(crop[0] + crop[2], box[0] + box[2]) - x, Math.max(crop[1] + crop[3], box[1] + box[3]) - y];
    taken.add(piece);
  }
  for (let i = pieces.length - 1; i >= 0; i--) if (taken.has(pieces[i])) pieces.splice(i, 1);
  // A caption naming a question, though left out of the text, was read as well: it is nothing missing beside its figure.
  const wordBoxes = pieces.filter(piece => !figureOf.has(piece)).map(piece => piece.layout.box);
  // A caption naming only the question ("第14—Ⅱ题图2") stays out of the figure; OCR sometimes boxes it into the figure's
  // bottom edge, which then took a repair round to cut away.
  for (const piece of pieces.filter(piece => piece.caption)) {
    const box = piece.layout.box;
    for (const figure of figures) {
      const crop = figure.crop, bottom = crop[1] + crop[3];
      if (area(box) > 0 && overlap(box, crop) >= area(box) * .8 && box[1] >= crop[1] + crop[3] * .75 && box[1] - crop[1] > 5)
        figure.crop = [crop[0], crop[1], crop[2], Math.min(bottom, box[1] - 1) - crop[1]];
    }
  }
  // A caption naming a question tells which question its nearest figure belongs to.
  const captions = pieces.filter(piece => piece.caption);
  const owners = new Map<Piece, TranscriptFigure>();
  for (const caption of captions) {
    const figure = figures.filter(item => !item.questionNumber).sort((a, b) => distance(a.crop, caption.layout.box) - distance(b.crop, caption.layout.box))[0];
    if (!figure) continue;
    figure.questionNumber = caption.caption;
    figure.alt = `第${caption.caption}题图`;
    owners.set(caption, figure);
  }
  // An option letter OCR boxed inside its figure ("A." in the figure's top-left corner) goes right before that figure
  // and on its line, so the figure becomes that option's figure; the letter is masked out of the crop below.
  const boxedLetters = new Map<Piece, Piece>();
  for (const letter of pieces.filter(piece => OPTION_LABEL.test(piece.text))) {
    const holder = pieces.find(piece => figureOf.has(piece) && !boxedLetters.has(piece) && boxedInFigure(letter.layout.box, piece.layout.box));
    if (!holder) continue;
    boxedLetters.set(holder, letter);
    pieces.splice(pieces.indexOf(letter), 1);
    pieces.splice(pieces.indexOf(holder), 0, letter);
  }
  if (options.figureNames) { wordsBeforeFigures(pieces, figureOf); partsAfterFigures(pieces, figureOf); }
  const heights = pieces.filter(piece => piece.layout.type === "text" && !piece.text.includes("\n") && piece.text.length >= 6).map(piece => piece.layout.box[3]).sort((a, b) => a - b);
  // A page of paragraphs may have hardly a single line on its own.
  const lineHeight = Math.min(30, Math.max(12, heights[0] ?? 24));
  const lines: string[] = [];
  let row: Piece[] = [];
  let question: string | undefined;
  const flush = () => {
    if (!row.length) return;
    // Figures after an option letter are that option's figures: each option goes on a line of
    // its own and the figure records its option, and its question where the page shows it.
    const options: Piece[][] = [];
    let label: string | undefined, letterPiece: Piece | undefined;
    for (const piece of row) {
      const letter = piece.text.match(OPTION_LABEL)?.[1];
      const figure = figureOf.get(piece);
      if (letter) { label = letter.normalize("NFKC").toUpperCase(); letterPiece = piece; options.push([piece]); }
      else if (figure && label) {
        figure.optionLabel = label; if (question) figure.questionNumber = question; options[options.length - 1].push(piece);
        // OCR often boxes the option figure together with its letter; the letter's own box then masks it out,
        // as the figure check would otherwise ask a repair round to do.
        const mask = letterPiece && boxedLetters.get(piece) === letterPiece ? optionPrefixMask(letterPiece.layout.box, (figure as TranscriptFigure & { crop: OcrBox }).crop) : undefined;
        if (mask) figure.prefixMask = mask;
      }
      else { label = undefined; options.push([piece]); }
    }
    const grouped = row.some(piece => figureOf.get(piece)?.optionLabel);
    // Primary-school checkbox options printed side by side ("[[figure_1]] □  [[figure_2]] □" or "16□  10□  20□"):
    // put each checkbox item on its own line so figure options stay separate and never collapse into one option.
    const checkboxGroups = !grouped ? splitCheckboxRow(row) : undefined;
    for (const line of grouped ? options : checkboxGroups ?? [row]) {
      lines.push(line.map(piece => piece.text).join("  "));
      question = lines[lines.length - 1].match(QUESTION_START)?.[1] ?? question;
      if (question) for (const figure of line.flatMap(piece => piece.choiceFigures ?? [])) figure.questionNumber = question;
    }
    row = [];
  };
  for (const piece of pieces) {
    if (owners.has(piece)) continue;
    if (row.length && !piece.alone && !row[0].alone && (sameLine(row[row.length - 1], piece, lineHeight) || boxedLetters.get(piece) === row[row.length - 1])) row.push(piece);
    else { flush(); row = [piece]; }
  }
  flush();
  let markdown = lines.join("\n\n");
  // Move an owned figure into its question, as model transcription does. A figure printed on another page than its
  // question stays where it is printed, on a line of its own: the question its caption names goes with it to the
  // paper's assembly, and the caption, which only told which question that is, stays out like any other.
  for (const figure of owners.values()) {
    const own = new RegExp(`\\s*\\[\\[${figure.id}\\]\\]\\s*`);
    // "第4题" on a page without question 4 is no figure of part (4).
    const printed = figure.questionNumber && new RegExp(`(?:^|\\n)\\s*(?:#+\\s*)?(?:\\*\\*)?\\s*${figure.questionNumber}\\s*[.．、]`).test(markdown);
    if (!printed) { markdown = markdown.replace(own, `\n\n[[${figure.id}]]\n\n`); continue; }
    try { markdown = placeTranscriptFigure(markdown, figure).replace(own, `\n\n[[${figure.id}]]\n\n`); }
    catch { markdown = markdown.replace(own, `\n\n[[${figure.id}]]\n\n`); }
  }
  return { markdown: markdown.replace(/\n{3,}/g, "\n\n").trim(), figures: figures.map(figure => ({ ...figure })), uncertainties: [], warnings: [],
    ...options.figureNames ? { wordBoxes } : {} };
}

/**
 * A display formula read together with the number printed before it, "$$2.\\quad 4+5=9$$" or "$$10. (1) 4+5=9$$":
 * the number is the question's or its part's, so it stands before the formula. "2.5" is no number and "(1) + 2" no part.
 */
export function numberedFormulaLine(text: string): string | undefined {
  const body = text.trim().match(/^\$\$([\s\S]+)\$\$$/)?.[1];
  const found = body?.match(/^\s*((?:\d{1,2}\s*[.．、](?!\d)\s*)?(?:[（(]\s*\d{1,2}\s*[）)])?)((?:\s|~|\\(?:quad|qquad|;|,|:|\s))*)([\s\S]+)$/);
  if (!found || !found[1].trim() || !/\d\s*[.．、]/.test(found[1]) && !/\\q?quad/.test(found[2]) || /^\s*[+\-=×÷*/^]/.test(found[3])) return;
  const label = found[1].trim().replace(/^(\d{1,2})\s*[.．、]\s*/, "$1. "), formula = found[3].trim();
  return `${label.trim()} $${formula}$`;
}

/** Whether a piece of a formula closes everything it opens, so that it can stand alone. */
function closedFormula(formula: string): boolean {
  let depth = 0;
  for (const token of formula.match(/\\(?:begin|left)(?![a-zA-Z])|\\(?:end|right)(?![a-zA-Z])|\\[\s\S]|[{}]/g) ?? []) {
    depth += token === "{" || /^\\(?:begin|left)$/.test(token) ? 1 : token === "}" || /^\\(?:end|right)$/.test(token) ? -1 : 0;
    if (depth < 0) return false;
  }
  return !depth;
}

/**
 * The printed lines of a calculation set as rows, "\\begin{aligned} 原式 &= … \\\\ &= … \\end{aligned}". Rows laid out in
 * columns, such as a written sum, belong together and are none.
 */
function calculationRows(body: string): string[] | undefined {
  const found = body.trim().match(/^\\begin\{(array|aligned|align\*?|gathered|gather\*?|split)\}(?:\s*\{\s*([lrc\s]*)\})?([\s\S]*)\\end\{\1\}$/);
  if (!found || found[1] === "array" && !/^(?:[lrc]|rl|rcl)$/.test((found[2] ?? "").replace(/\s/g, "")) || /\\(?:begin|end|hline|cline)(?![a-zA-Z])/.test(found[3])) return;
  const rows: string[] = [""];
  let depth = 0;
  for (const token of found[3].match(/\\\\(?:\s*\[[^\]]*\])?|\\[a-zA-Z]+|\\[\s\S]|[\s\S]/g) ?? []) {
    depth += token === "{" ? 1 : token === "}" ? -1 : 0;
    if (token.startsWith("\\\\") && !depth) rows.push("");
    else rows[rows.length - 1] += token === "&" && !depth ? " " : token;
  }
  const relation = /[=<>≈≡]|\\(?:approx|equiv|[lg]eq?|neq?)(?![a-zA-Z])/, lines: string[] = [];
  for (const row of rows.map(row => row.trim()).filter(Boolean)) {
    // A row without a relation, "\quad (1994 + 5)", goes on from a sign at the end of the one above.
    if (!relation.test(row) && lines.length && /(?:[+\-−×÷(]|\\(?:times|div))$/.test(lines.at(-1)!)) lines[lines.length - 1] += ` ${row.replace(/^\\q?quad(?![a-zA-Z])\s*/, "")}`;
    else lines.push(row);
  }
  return !depth && lines.length > 1 && lines.every(line => relation.test(line)) ? lines : undefined;
}

/**
 * A line read as a display formula that is a line of text: words in \\text{…} ("(已知)", "(等式的基本事实)") or a blank
 * to fill in (\\text{________}), as the steps of a proof the student completes. It becomes a line of text with its
 * symbols as inline formulas and its blanks as blanks to fill in. A formula without such words stays as it is.
 */
export function proseFormulaLine(text: string): string | undefined {
  const body = text.trim().match(/^\$\$([\s\S]+)\$\$$/)?.[1];
  if (!body || !/\\(?:text|textrm|mbox)\s*\{/.test(body)) return;
  // Several lines of a calculation read as one formula are the lines they were printed as.
  const rows = calculationRows(body);
  if (rows) {
    const lines = rows.map(row => ({ row: `$$${row}$$`, prose: proseFormulaLine(`$$${row}$$`) }));
    return lines.some(line => line.prose) ? lines.map(line => line.prose ?? line.row).join("\n") : undefined;
  }
  const parts: { math: boolean; value: string }[] = [];
  let at = 0, prose = false;
  for (const found of body.matchAll(/\\(?:text|textrm|mbox)\s*\{/g)) {
    if (found.index! < at) continue;
    // Words inside a fraction, a brace or a table of rows stay there: what is around them is no formula on its own.
    if (!closedFormula(body.slice(at, found.index))) return;
    let depth = 1, end = found.index! + found[0].length;
    for (; end < body.length && depth; end++) depth += body[end] === "{" ? 1 : body[end] === "}" ? -1 : 0;
    if (depth) return;
    const words = body.slice(found.index! + found[0].length, end - 1).replace(/\\_/g, "_");
    prose ||= /\p{Script=Han}|_{3,}/u.test(words);
    parts.push({ math: true, value: body.slice(at, found.index) }, { math: false, value: words });
    at = end;
  }
  parts.push({ math: true, value: body.slice(at) });
  if (!prose || !closedFormula(body.slice(at))) return;
  // A blank written inside the math ("= \\_\\_\\_") is a blank between two formulas.
  // A part's number, "(2)", is no formula.
  const formula = (value: string) => value.split(/(?:\\_\s*){3,}/).map(piece => {
    const mark = piece.match(/^\s*(?:\\q?quad(?![a-zA-Z])\s*)*([（(]\s*\d{1,2}\s*[)）])\s*$/)?.[1];
    return mark ? ` ${mark} ` : piece.trim() ? `$${piece.trim()}$` : "";
  }).join("______");
  return parts.map(part => part.math ? (part.value.trim() ? formula(part.value) : part.value) : part.value).join("").replace(/\s{2,}/g, " ").trim();
}

/**
 * Splits a row of side-by-side checkbox choices (each piece ending with □/☐ or followed by a standalone □)
 * into one line per choice. Avoids splitting equations such as "10 > □" or "□ + □ = □".
 */
function splitCheckboxRow(row: Piece[]): Piece[][] | undefined {
  if (row.length < 2) return undefined;
  const groups: Piece[][] = [];
  let current: Piece[] = [];
  for (const piece of row) {
    const trimmed = piece.text.trim();
    if (CHECKBOX_TOKEN.test(trimmed)) {
      if (!current.length) return undefined;
      current.push(piece);
      groups.push(current);
      current = [];
    } else if (/(?:[□☐◻◽]|\$\\(?:square|Box)\$)\s*$/.test(trimmed) && !/[=<>＋+\-−×÷]\s*(?:[□☐◻◽]|\$\\(?:square|Box)\$)\s*$/.test(trimmed)) {
      current.push(piece);
      groups.push(current);
      current = [];
    } else {
      current.push(piece);
    }
  }
  if (current.length || groups.length < 2 || groups.length > 6) return undefined;
  // Require every group to have meaningful content before its checkbox, and reject arithmetic expressions with =/</>.
  const valid = groups.every(group => {
    const joined = group.map(p => p.text.trim()).join(" ");
    const before = joined.replace(/\s*(?:[□☐◻◽]|\$\\(?:square|Box)\$)\s*$/, "").trim();
    return before.length > 0 && before.length <= 40 && !/[=<>。？?！!]/.test(before);
  });
  return valid ? groups : undefined;
}

/** Whether an option letter lies inside the left part of its option figure's crop, where OCR boxed it with the figure. */
function boxedInFigure(letter: OcrBox, crop: OcrBox): boolean {
  const inside = Math.max(0, Math.min(letter[0] + letter[2], crop[0] + crop[2]) - Math.max(letter[0], crop[0]))
    * Math.max(0, Math.min(letter[1] + letter[3], crop[1] + crop[3]) - Math.max(letter[1], crop[1]));
  return letter[2] * letter[3] > 0 && inside >= letter[2] * letter[3] * .8 && letter[0] + letter[2] / 2 <= crop[0] + crop[2] * .3;
}

/** The letter's box, a little wider, when it lies inside the left part of its option figure's crop. */
function optionPrefixMask(letter: OcrBox, crop: OcrBox): OcrBox | undefined {
  if (!boxedInFigure(letter, crop)) return;
  const x = Math.max(crop[0], letter[0] - 2), y = Math.max(crop[1], letter[1] - 2);
  const mask: OcrBox = [x, y, Math.min(crop[0] + crop[2], letter[0] + letter[2] + 2) - x, Math.min(crop[1] + crop[3], letter[1] + letter[3] + 2) - y];
  // A mask the crop cannot take would fail every figure check after it; the check asks for the letter's removal instead.
  return prefixMaskFits(crop, mask) ? mask : undefined;
}
