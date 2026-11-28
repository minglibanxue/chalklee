import type { OcrBox, OcrLayout, OcrReference } from "./ocrReference";
import { placeTranscriptFigure, prefixMaskFits, type ImportTranscript, type TranscriptFigure } from "./transcript";
import { stripDistributorPromo } from "../../shared/conversion/promo";

// Running headers, footers, page numbers, margin logos and seals repeat on every page; text printed in the side margin
// (a newspaper's or workbook's vertical slogan strip) is no part of the questions either.
const PAGE_FURNITURE = new Set(["header", "footer", "number", "header_image", "footer_image", "seal", "aside_text"]);
const FIGURES = new Set(["image", "chart"]);
const TITLES = new Set(["doc_title", "paragraph_title"]);
// These stay in a block of their own instead of joining the row beside them.
const STANDALONE = new Set(["table", "display_formula", "figure_title", ...TITLES]);
/** A caption that only names the question a figure belongs to, e.g. “第6题图”, or “题1图” in primary-school papers. */
export const QUESTION_CAPTION = /^[（(【]?\s*(?:第\s*(\d{1,3})\s*(?:[—–-]\s*[ⅠⅡⅢⅣⅤIVX]{1,3}\s*)?题\s*(?:图\s*\d{0,2})?|题\s*(\d{1,3})\s*图)\s*[）)】]?$/;
/** The question number a caption such as “第6题图” or “题1图” names. */
export const questionCaptionNumber = (text: string) => { const match = text.match(QUESTION_CAPTION); return match ? match[1] ?? match[2] : undefined; };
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

/**
 * A page's running lines read as ordinary text: a line in the top or bottom margin that gives the page's place in
 * the paper, any line stacked right against it (a footer's second line, such as a slogan), and a lone page number at
 * the foot. Neither a question number nor a blank is ever part of them.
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
      if (found.has(layout) || !candidate(layout)) continue;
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

interface Piece { layout: OcrLayout; text: string; caption?: string }

const verticalOverlap = (a: OcrBox, b: OcrBox) => Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
/** Pieces printed on one line, such as “A.” and its option figure, read as one source line. */
const sameLine = (left: Piece, right: Piece) => !STANDALONE.has(left.layout.type) && !STANDALONE.has(right.layout.type)
  && !left.text.includes("\n") && !right.text.includes("\n")
  && right.layout.box[0] > left.layout.box[0]
  && verticalOverlap(left.layout.box, right.layout.box) >= Math.min(left.layout.box[3], right.layout.box[3]) / 2;
const distance = (a: OcrBox, b: OcrBox) => Math.hypot(a[0] + a[2] / 2 - (b[0] + b[2] / 2), a[1] + a[3] / 2 - (b[1] + b[3] / 2));

/** Turns one recognized page into the same transcript a model returns, so text-layer checks and source refs stay shared. */
/**
 * `firstPage` tells the first page of the paper; `printedOnce`, where the PDF has a text layer, whether a line is
 * printed on this page and on no other page.
 */
export function ocrPageTranscript(page: OcrReference, options: { firstPage?: boolean; printedOnce?: (text: string) => boolean } = {}): ImportTranscript {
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
  const running = runningTextLayouts(page.layouts);
  const footer = [...running, ...page.layouts.filter(layout => layout.type === "footer" || layout.type === "number")];
  for (const read of page.layouts) {
    const layout = paperTitle(read) ? { ...read, type: "doc_title" } : read;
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
      : layout.type === "display_formula" ? proseFormulaLine(text) ?? text
      : text;
    if (content) pieces.push({ layout, text: content, ...(caption ? { caption } : {}) });
  }
  // A figure number printed right under its figure belongs in the crop, as the figure checks require; OCR reads it
  // as a line of its own, and every such page then took a repair round to take it in.
  // Several labels on one row under one drawing ("图A" … "图D" under four plots) all go with it.
  const taken = new Set<Piece>(), widened = new Map<TranscriptFigure, { row: number; bottom: number }>();
  for (const piece of pieces) {
    if (!["figure_title", "text"].includes(piece.layout.type) || piece.caption || !FIGURE_NUMBER.test(piece.text)) continue;
    const [left, top, width] = piece.layout.box, middle = left + width / 2;
    const figure = figures.filter(item => (!widened.has(item) || Math.abs(widened.get(item)!.row - top) < 10) && middle >= item.crop[0] - 10 && middle <= item.crop[0] + item.crop[2] + 10)
      .map(item => ({ item, gap: top - (widened.get(item)?.bottom ?? item.crop[1] + item.crop[3]) })).filter(({ gap }) => gap >= -5 && gap <= 35).sort((a, b) => a.gap - b.gap)[0]?.item;
    if (!figure) continue;
    const box = piece.layout.box, crop = figure.crop;
    if (!widened.has(figure)) widened.set(figure, { row: top, bottom: crop[1] + crop[3] });
    const x = Math.min(crop[0], box[0]), y = Math.min(crop[1], box[1]);
    figure.crop = [x, y, Math.max(crop[0] + crop[2], box[0] + box[2]) - x, Math.max(crop[1] + crop[3], box[1] + box[3]) - y];
    taken.add(piece);
  }
  for (let i = pieces.length - 1; i >= 0; i--) if (taken.has(pieces[i])) pieces.splice(i, 1);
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
    }
    row = [];
  };
  for (const piece of pieces) {
    if (owners.has(piece)) continue;
    if (row.length && (sameLine(row[row.length - 1], piece) || boxedLetters.get(piece) === row[row.length - 1])) row.push(piece);
    else { flush(); row = [piece]; }
  }
  flush();
  let markdown = lines.join("\n\n");
  // Move an owned figure into its question, as model transcription does. A figure printed on another page than its
  // question stays where it is printed, on a line of its own: the question its caption names goes with it to the
  // paper's assembly, and the caption, which only told which question that is, stays out like any other.
  for (const figure of owners.values()) {
    const own = new RegExp(`\\s*\\[\\[${figure.id}\\]\\]\\s*`);
    try { markdown = placeTranscriptFigure(markdown, figure).replace(own, `\n\n[[${figure.id}]]\n\n`); }
    catch { markdown = markdown.replace(own, `\n\n[[${figure.id}]]\n\n`); }
  }
  return { markdown: markdown.replace(/\n{3,}/g, "\n\n").trim(), figures: figures.map(figure => ({ ...figure })), uncertainties: [], warnings: [] };
}

/**
 * A line read as a display formula that is a line of text: words in \\text{…} ("(已知)", "(等式的基本事实)") or a blank
 * to fill in (\\text{________}), as the steps of a proof the student completes. It becomes a line of text with its
 * symbols as inline formulas and its blanks as blanks to fill in. A formula without such words stays as it is.
 */
export function proseFormulaLine(text: string): string | undefined {
  const body = text.trim().match(/^\$\$([\s\S]+)\$\$$/)?.[1];
  if (!body) return;
  const parts: { math: boolean; value: string }[] = [];
  let at = 0, prose = false;
  for (const found of body.matchAll(/\\(?:text|textrm|mbox)\s*\{/g)) {
    if (found.index! < at) continue;
    let depth = 1, end = found.index! + found[0].length;
    for (; end < body.length && depth; end++) depth += body[end] === "{" ? 1 : body[end] === "}" ? -1 : 0;
    if (depth) return;
    const words = body.slice(found.index! + found[0].length, end - 1).replace(/\\_/g, "_");
    prose ||= /\p{Script=Han}|_{3,}/u.test(words);
    parts.push({ math: true, value: body.slice(at, found.index) }, { math: false, value: words });
    at = end;
  }
  parts.push({ math: true, value: body.slice(at) });
  if (!prose) return;
  // A blank written inside the math ("= \\_\\_\\_") is a blank between two formulas.
  const formula = (value: string) => value.split(/(?:\\_\s*){3,}/).map(piece => piece.trim() ? `$${piece.trim()}$` : "").join("______");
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
