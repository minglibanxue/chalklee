import type { WordAnswerMarks, WordBlock, WordInline, WordParagraph, WordPrintBlank } from "../model";
import type { Binary } from "./binary";
import type { DrawingStyles } from "./drawing";
import { printColor } from "./styles";
import { paperScale, paragraphBreak } from "./metrics";
import type { Style } from "./styleSheet";
import { formatWsdNumber } from "./numbering";

function displayMode(value: number, omit: number, reserve: number): "show" | "omit" | "reserve" {
  return value & omit ? "omit" : value & reserve ? "reserve" : "show";
}

/** The two compact records place font references in words now used
 * for blank spacing. The extended records add a separate font list. */
export function choiceSettings(data: Binary, at: number, tokens: string[], size: 8 | 12 | 36 | 46 | 50 = 46) {
  if (tokens.some(s => s.length > 255 || /[\x00-\x1f\ufffe\uffff]/.test(s))) return;
  const [open = " (", close = ") ", prefix = "", suffix = ".", blankOpen = "", blankClose = ""] = tokens;
  const compact = size < 46;
  const lineInk = size <= 12 ? 0xff01 : data.int(at + (size === 36 ? 28 : size === 50 ? 38 : 34)) >>> 0;
  const font = data.word(at + (compact ? 4 : 18));
  const fieldFont = size === 8 ? 0 : data.word(at + (compact ? 8 : 16));
  const visibility = size === 8 ? 0 : data.byte(at + 10);
  const extra = size === 8 ? 0 : data.byte(at + 11);
  const hidden = !!(visibility & 10 || extra & 128);
  const thick = !!(extra & 1);
  const rule = size === 8 || (size === 12 && tokens.length === 4) || !!(visibility & 32);
  const writing = compact ? 0 : data.byte(at + 12);
  const numberFormat = data.byte(at + 2) & 15;
  // The two judgment marks precede their fonts in the intermediate
  // layout. In later records the marks follow the four ink values.
  const markAt = at + (size === 36 ? 16 : size - 4);
  const markFont = at + (size === 36 ? 20 : 22);
  const judgment = size <= 12 ? undefined : {
    yes: data.word(markAt), no: data.word(markAt + 2),
    yesFont: data.word(markFont), noFont: data.word(markFont + 2),
    enlarge: !!(extra & 2)
  };
  const answerInk = size <= 12 ? 0 : data.int(at + (size === 36 ? 32 : size - 8)) >>> 0;
  return { open, close, prefix, suffix, lineInk, font, fieldFont, numberFormat, judgment, answerInk,
    answers: displayMode(visibility, 8, 2), solutions: displayMode(visibility, 4, 16),
    writing: displayMode(writing, 8, 16), hideEmbedded: !!(extra & 128),
    ...(rule && !(extra & 32) && { raiseAnswer: true }),
    blankMarks: { rule, thick, triangle: hidden && !!(visibility & 64) },
    choiceMarks: { rule: !!(visibility & 1), thick, triangle: hidden && !!(visibility & 128) },
    blankOpen, blankClose, blankPadding: size <= 12 ? .5 : data.byte(at + (compact ? 12 : 4)) / 10,
    blankMinimum: size <= 12 ? 1 : data.byte(at + (compact ? 15 : 5)) / 10,
    blankStep: size <= 12 ? 0 : data.byte(at + (compact ? 14 : 9)) / 10,
    questionGap: data.byte(at) * 40 * paperScale, optionGap: data.byte(at + 7) * 40 * paperScale,
    gap: data.byte(at + 6) / 10, right: data.byte(at + 1) / 10,
    width: compact ? 2 : Math.max(1.5, ((data.int(at) >>> 20) & 255) / 10) };
}

export function embeddedAnswersHidden(exam?: ReturnType<typeof choiceSettings>) {
  return !!exam && (exam.answers !== "show" || exam.hideEmbedded);
}

/** Both a local width and the exam's minimum apply. The optional
 * increment rounds the resulting field upwards, in tenths of an em. */
export function blankSettings(width: number, exam?: ReturnType<typeof choiceSettings>): WordPrintBlank {
  if (!exam) return { width: width || undefined };
  const minimum = Math.max(width, exam.blankMinimum, 2 * exam.blankPadding);
  const step = exam.blankStep;
  return {
    width: (step ? Math.ceil(minimum / step - 1e-8) * step : minimum) || undefined,
    padding: exam.blankPadding, step, prefix: exam.blankOpen, suffix: exam.blankClose,
    hidden: embeddedAnswersHidden(exam), marks: exam.blankMarks,
    ...(exam.raiseAnswer && { raiseAnswer: true })
  };
}

/** Omit the answer itself from the print DOM, including searchable
 * text and copied selections. The editable inlines stay intact. */
export function printedAnswers(inlines: WordInline[]) {
  if (!inlines.some(v => v.kind === "text" ? v.printChoice : v.kind === "math" && v.printBlank?.hidden)) return inlines;
  return inlines.map((v): WordInline => {
    if (v.kind === "text" && v.printChoice) {
      const { printChoice, ...inline } = v;
      return { ...inline, text: printChoice.text + inline.text.slice(printChoice.length) };
    }
    if (v.kind === "math" && v.printBlank?.hidden) return { kind: "text", text: "________", style: {} };
    return v;
  });
}

function answerMarks(node: HTMLElement, marks: WordAnswerMarks | undefined, ruleColor?: string, markerColor?: string) {
  if (marks && !marks.rule && !marks.triangle) return;
  node.style.position = "relative";
  // The pen is 1/15 point size, with 127/90 paper units per
  // hundredth of a point. Paint it without changing the line box.
  if (!marks || marks.rule) {
    const rule = node.ownerDocument.createElement("span");
    Object.assign(rule.style, { position: "absolute", left: "0", right: "0", bottom: "0",
      // Scaling a full box keeps a subpixel rule visible even when
      // both of its untransformed edges would snap to the same pixel.
      height: "1em", transformOrigin: "bottom", transform: `scaleY(${(marks?.thick ? 12 : 6) / 127})`,
      backgroundColor: ruleColor ?? "currentColor" });
    node.append(rule);
  }
  if (marks?.triangle) {
    const triangle = node.ownerDocument.createElement("span");
    Object.assign(triangle.style, { position: "absolute", left: "50%", transform: "translateX(-50%)",
      bottom: ".2em", height: ".75em", width: ".855em", backgroundColor: markerColor ?? "currentColor",
      clipPath: "polygon(50% 0,100% 100%,0 100%)" });
    node.append(triangle);
  }
}

/** The two half-fields start and end within a tenth-em inset. The
 * line runs from the first stop through the final inset. Keep any
 * literal delimiters outside the line. */
export function ruleField(node: HTMLElement, blank: WordPrintBlank, filled: boolean) {
  const width = (blank.width ?? 3) + .1;
  const doc = node.ownerDocument;
  const field = blank.prefix || blank.suffix ? doc.createElement("span") : node;
  if (field !== node) {
    field.append(...Array.from(node.childNodes));
    node.append(blank.prefix ?? "", field, blank.suffix ?? "");
    node.style.whiteSpace = "nowrap";
  }
  Object.assign(field.style, { display: "inline-block", textIndent: "0", textAlign: "center",
    boxSizing: "border-box" });
  if (filled) {
    // The rule belongs immediately below the answer. Inheriting a
    // paragraph's fixed pitch puts it in the extra line leading.
    field.style.lineHeight = "1";
    field.style.minWidth = width + "em";
    field.style.paddingInline = ((blank.padding ?? .5) + .05) + "em";
    // The visible rule is drawn by the field rather than the short
    // underscore used by the standalone formula.
    const under = field.querySelector("math > munder:only-child");
    if (under?.firstElementChild) under.replaceWith(under.firstElementChild);
    if (blank.raiseAnswer) field.dataset.eeRaiseAnswer = blank.marks?.thick ? "2" : "1";
    if (blank.step) field.dataset.eeBlankStep = String(blank.step);
  } else {
    const placeholder = doc.createElement("span");
    placeholder.append(...field.childNodes);
    placeholder.style.cssText = "position:absolute;inset:0;overflow:hidden;color:transparent;white-space:pre";
    field.append(placeholder);
    Object.assign(field.style, { position: "relative", width: width + "em", height: ".2em", verticalAlign: "-.2em" });
  }
  answerMarks(field, blank.marks, blank.color, blank.markerColor);
  field.style.marginLeft = `calc(${field.style.marginLeft || "0px"} + .1em)`;
}

export function sizeFilledBlanks(flow: HTMLElement) {
  const changes: [HTMLElement, number][] = [];
  for (const node of flow.querySelectorAll<HTMLElement>("[data-ee-blank-step]")) {
    const em = parseFloat(getComputedStyle(node).fontSize);
    const step = Number(node.dataset.eeBlankStep) * em;
    if (!(step > 0)) continue;
    const width = node.getBoundingClientRect().width;
    // The final inset is outside the stepped distance.
    changes.push([node, Math.ceil((width - .1 * em - .02) / step) * step + .1 * em]);
  }
  for (const [node, width] of changes) node.style.minWidth = width + "px";
}

/** An explicit level mask removes the row even if its role only hides
 * the ink. Both modes keep the original contents for conversion. */
export function printVisibility(feature: number, masks?: Uint8Array, exam?: ReturnType<typeof choiceSettings>) {
  const role = feature & 15, family = feature >> 12, level = feature >> 8 & 7;
  const index = role + (family === 3 ? 8 : family === 4 ? 16 : 0);
  const mode = role === 9 ? exam?.answers : role === 10 ? exam?.solutions : role === 11 ? exam?.writing : undefined;
  const visibility = (masks?.[index] ?? 0) & (1 << level) ? "omit" : mode ?? "show";
  return visibility;
}

export type RoleStyle = Partial<Pick<Style, "type" | "series" | "pagination" | "spacing" | "align">>;

export function setVisibility(block: WordBlock, visibility: ReturnType<typeof printVisibility>) {
  if (visibility === "omit") block.printHidden = true;
  if (visibility === "reserve") block.printSpaceOnly = true;
}

/** An exam paragraph without a new number belongs to the preceding
 * question. The heading selects which parts must stay on the same page.
 * An unrelated paragraph ends the question even if numbering resumes. */
export class QuestionLayout {
  private family = 0;
  private previous = -1;
  private flags = 0;
  private joined = false;

  private breakBefore = 0;
  private readonly legacy: boolean;

  constructor(version: number) {
    this.legacy = version >= 0x01000202 && version <= 0x0109092d;
  }

  // Earlier paragraphs stored a break on the preceding row. Unbound
  // exam paragraphs inherit the previous question or start a new one.
  // Both changes are local to this row, even with a shared style key.
  private resolve<T extends RoleStyle | undefined>(source: T): T {
    if (!this.legacy) return source;
    const pending = this.breakBefore;
    this.breakBefore = ((source?.spacing ?? 0) & 0xc000) >>> 2;
    if (!source) return source;
    const role = (source.type ?? 0) & 15;
    const start = role >= 8 && role <= 11 && !source.series && !this.family;
    if (!start && !pending) return source;
    const spacing = ((source.spacing ?? 0x1e4) & ~0x3000) | pending;
    return {
      ...source,
      ...(start && {
        type: ((source.type ?? 0) & 128) | 8, series: 1, columns: 0, distributed: false,
        align: source.align && source.align !== "left" ? "justify" : source.align
      }),
      ...(pending && { spacing, ...paragraphBreak(spacing) })
    };
  }

  next<T extends RoleStyle | undefined>(source: T, gap: number, hasOptions = false) {
    const style = this.resolve(source);
    const role = (style?.type ?? 0) & 15;
    const series = style?.series ?? 0;
    const start = role === 8 && !!series;
    const before = start && this.family ? gap : 0;
    if (start) this.family = series + 1;
    else if (role < 8 || role > 11) this.family = 0;
    if (start) this.flags = style?.pagination ?? 0;
    const keep = !!this.family && !!(this.flags & 16) && !!(this.flags & (16 << (role - 8)));
    const keepPrevious = !start && keep && this.joined;
    this.joined = keep;
    // Automatic headings are keyed by family, outline depth and role.
    // Only a transition into a different group prints the heading.
    const family = this.family || (role < 8 ? Number(role > 0) : role === 13 ? 5 : role === 14 ? 6 : 7);
    const kind = start ? 15 : role === 8 && hasOptions ? 12 : role;
    const feature = family << 12 | ((style?.type ?? 0) & 0x70) << 4 | kind;
    const header = feature === this.previous ? undefined : feature;
    this.previous = feature;
    return { style, before, keepPrevious, header, feature };
  }

  visibility(style: RoleStyle | undefined, { hidden, exam }: {
    hidden?: Uint8Array; exam?: ReturnType<typeof choiceSettings>
  }, hasOptions = false) {
    const { feature } = this.next(style, 0, hasOptions);
    return style?.type === undefined ? "show" : printVisibility(feature, hidden, exam);
  }
}

/** The exam style ends with three pairs of UTF-16 strings (answer,
 * option and blank delimiters). Read the complete group, checking the
 * following document settings before using the optional layout data. */
export function choiceStyle(data: Binary, firstSection: number) {
  if (data.byte(8) < 0x32) return;
  // A section with extra columns has a longer descriptor.
  const last = firstSection - (data.byte(8) >= 0x37 ? 141 : 109);
  for (let at = last - 70; at >= Math.max(20, last - 4096); at--) {
    if (data.word(at + 46) !== 0xfeff || data.byte(at + 48) !== 255 ||
        (data.byte(at + 2) & 15) !== 3) continue;
    const tokens: string[] = [];
    let p = at + 46;
    for (let i = 0; i < 6 && p + 4 <= last; i++) {
      if (data.word(p) !== 0xfeff || data.byte(p + 2) !== 255) break;
      const n = data.byte(p + 3);
      p += 4;
      if (n === 255 || p + n * 2 > last) break;
      let text: string;
      try { text = data.text(p, n); } catch { break; }
      if (/[\x00-\x1f\ufffe\uffff]/.test(text)) break;
      tokens.push(text);
      p += 2 * n;
    }
    if (tokens.length !== 6 || data.word(p) > 10000 || data.word(p + 2) > 10000) continue;
    return choiceSettings(data, at, tokens);
  }
}

/** The editable answer is a list of canonical letters. The page
 * may display different labels, or use one mark for a judgment. */
export function choiceAnswer(value: string, kind: number, listed: boolean, exam?: DrawingStyles["exam"]) {
  if (!value || !exam) return value;
  if (kind === 3) {
    const code = value === "T" ? exam.judgment?.yes : value === "F" ? exam.judgment?.no : undefined;
    return code && code > 32 && (code < 0xd800 || code >= 0xe000 && code < 0xfffe) ? String.fromCharCode(code) : value;
  }
  if (!listed || !/^[A-I]+$/.test(value)) return value;
  const style = exam.numberFormat;
  const labels = Array.from(value, c => formatWsdNumber(c.charCodeAt(0) - 64, style));
  return labels.join(style === 12 || style >= 6 && style <= 9 ? "," : "");
}

export function optionLabel(grid: Pick<Choices, "prefix" | "suffix" | "numberFormat">, index: number) {
  return grid.prefix + formatWsdNumber(index + 1, grid.numberFormat ?? 3) + grid.suffix;
}

/** An unpinned marker immediately followed by another marker hands
 * its number to the latter. Text between records prevents a transfer. */
export class OptionMarkers {
  private count = 0;
  private transfer = -1;

  next(data: Binary, at: number, adjacent: boolean) {
    const reuse = adjacent && at === this.transfer;
    this.transfer = data.word(at + 4) & 0x8000 ? -1 : at + 6;
    if (reuse) return;
    if (this.count >= 128) throw new RangeError();
    return formatWsdNumber(++this.count, 3);
  }
}

/** An option marker is a six-byte object, with no text run of its own.
 * The inline offsets are local to the paragraph (or cell fragment). */
export class ChoiceFields {
  readonly starts: number[] = [];
  readonly fields: Choices["fields"] = [];
  private readonly markers = new OptionMarkers();

  option(data: Binary, at: number, block: WordParagraph, write: (text: string) => void, adjacent: boolean) {
    const number = this.markers.next(data, at, adjacent);
    if (!number) return;
    const label = (number === "A" ? "" : "　") + number + "．";
    if (data.tabReferences && !data.word(at + 4)) write(label);
    else {
      this.starts.push(block.inlines.length);
      block.inlines.push({ kind: "text", text: label, style: {} });
    }
  }

  field(data: Binary, at: number, inline: number, styles?: DrawingStyles) {
    const exam = styles?.exam;
    if (!exam || !styles) return;
    const kind = data.word(at + 6) >> 12;
    const value = kind === 3 && data.byte(at + 9) === 1 && !embeddedAnswersHidden(exam)
      ? data.word(at + 10 + 2 * data.byte(at + 8)) : 0;
    const mark = value === 84 || value === 70 ? exam.judgment : undefined;
    const key = mark ? value === 84 ? mark.yesFont : mark.noFont : exam.font;
    const face = styles.fonts.get(key);
    this.fields.push({
      inline, width: Math.max(kind === 2 ? 3 : 1.5, exam.width),
      color: !mark && exam.answerInk ? printColor(exam.answerInk, styles) : face?.color,
      font: styles.latinFaces?.get(key) ?? face?.font, bold: face?.bold, italic: face?.italic, enlarge: mark?.enlarge
    });
  }

  apply(block: WordParagraph, styles: DrawingStyles, size: number, columns = 0) {
    const { exam } = styles;
    if (columns && !block.optionStarts && block.inlines.some(run => run.kind === "text" && run.text.includes("\t"))) {
      block.print ??= { role: 0, blankLines: 0 };
      block.print.tabGrid = tabGrid(columns, styles, size);
    }
    if (!exam || (!this.fields.length && !block.optionStarts)) return;
    const { open, close, prefix, suffix, font, gap, right } = exam;
    const label = styles.fonts.get(font);
    const field = styles.fonts.get(exam.fieldFont);
    const em = label?.size ?? size;
    block.print ??= { role: 0, blankLines: 0 };
    block.print.choices = { open, close, prefix, suffix, fields: this.fields, columns, numberFormat: exam.numberFormat,
      labelFace: styles.latinFaces?.get(font), fieldFace: styles.latinFaces?.get(exam.fieldFont),
      marks: exam.choiceMarks, ruleColor: exam.lineInk ? printColor(exam.lineInk, styles) : undefined,
      labelColor: label?.color ?? styles.palette[0], fieldColor: field?.color ?? styles.palette[0],
      gap: gap * em, right: right * em, verticalGap: exam.optionGap };
  }
}

/** The same grid can separate subquestions, independent calculations
 * and answers. Only the print layout uses these coordinates. */
export function tabGrid(columns: number, styles: DrawingStyles, size: number) {
  const { exam } = styles;
  const em = exam && styles.fonts.get(exam.font)?.size || size;
  return { columns, right: (exam?.right ?? 0) * em, gap: (exam?.gap ?? 1) * em };
}

type TabGrid = NonNullable<NonNullable<WordParagraph["print"]>["tabGrid"]>;

/** Return the next field's offset from the text origin. Zero denotes
 * the start of another row, including when an item spans several cells. */
export function columnOffset(grid: TabGrid, width: number, used: number, column: number) {
  const unit = Math.floor((width - grid.right) / grid.columns / paperScale) * paperScale;
  if (!(unit > 0)) return 0;
  const next = Math.max(column, Math.ceil((used + grid.gap) / unit));
  return next < grid.columns ? next * unit : 0;
}

/** A numbered prompt and its column markers can share a single record.
 * Keep one question number and one answer. Indices in the option grid
 * are relative to the start of its own inline list. */
export function detachOptions(block: WordParagraph): WordParagraph | undefined {
  const starts = block.optionStarts, cut = starts?.[0], print = block.print;
  if (!cut || !starts || !print) return;
  const { choices, mathRuns, metrics } = print;
  const runs = mathRuns?.filter(r => r.inline >= cut).map(r => ({ ...r, inline: r.inline - cut }));
  const fields = choices?.fields.filter(f => f.inline >= cut).map(f => ({ ...f, inline: f.inline - cut }));
  const options: WordParagraph = {
    kind: "paragraph", id: "", styleId: "ee-continuation", textStyle: block.textStyle,
    style: { ...block.style, align: "left" }, inlines: block.inlines.splice(cut),
    printHidden: block.printHidden, printSpaceOnly: block.printSpaceOnly, pageBreakAfter: block.pageBreakAfter,
    optionStarts: starts.map(i => i - cut),
    print: {
      role: print.role, blankLines: 0, spacing: print.spacing, leading: print.leading, font: print.font,
      vertical: print.vertical, box: print.box, frame: print.frame, keepPrevious: print.keepPrevious,
      mathRuns: runs?.length ? runs : undefined, metrics: metrics && { ...metrics, before: 0 },
      choices: choices && { ...choices, fields: fields ?? [], verticalGap: 0 }
    }
  };
  delete block.optionStarts;
  delete block.pageBreakAfter;
  if (mathRuns) print.mathRuns = mathRuns.filter(r => r.inline < cut);
  if (choices) choices.fields = choices.fields.filter(f => f.inline < cut);
  if (metrics) print.metrics = { ...metrics, after: 0 };
  return options;
}

/** A row is divided into a fixed number of units. Round each non-final
 * column up to whole units including its minimum gap. The final column
 * may use the right margin. In particular, a wide first column need not
 * force a short second option onto another line. */
export function choiceWidths(widths: number[], available: number, right: number, gap: number, columns: number, limit = available) {
  const units = columns || 4;
  const unit = Math.floor((available - right) / units / paperScale) * paperScale;
  if (unit > 0) {
    for (let count = Math.min(units, widths.length); count > 1; count--) {
      if (count === 3 && widths.length === 4) continue;
      const spans = Array<number>(count).fill(1);
      for (const [index, width] of widths.entries()) {
        const col = index % count;
        const end = col === count - 1 || index === widths.length - 1;
        spans[col] = Math.max(spans[col], Math.ceil((width + (end ? -right : gap)) / unit));
      }
      if (spans.reduce((a, b) => a + b) > units) continue;
      // Spread short columns on the same grid, keeping at least the
      // measured width for each of the remaining columns.
      let offset = 0;
      const cells = spans.map((span, i) => {
        const left = offset;
        const free = units - spans.slice(i + 1).reduce((a, b) => a + b, 0);
        offset = Math.min(free, Math.max(left + span, Math.floor(units * (i + 1) / count)));
        return i === count - 1 ? available - left * unit : (offset - left) * unit;
      });
      // The last column has no following stop. Unused trailing space
      // can fall behind a figure if every answer in that column fits.
      const last = count - 1, tail = cells[last] - (available - limit);
      if (limit < available && widths.every((w, i) => i % count !== last || w <= tail)) cells[last] = tail;
      return cells;
    }
  }
  return [available];
}

type Choices = NonNullable<NonNullable<WordParagraph["print"]>["choices"]>;

/** Measure the label on a quarter-em grid, with one unit of
 * clearance beyond the next grid point. */
export function choiceLabelWidth(text: string, face: Choices["labelFace"], compact = true) {
  let length = 0;
  for (const c of text) {
    if (compact && (c === "．" || c === "、")) length += .5;
    else if (c.charCodeAt(0) > 255) length += 1;
    else if (face && /[A-Z]/.test(c)) length += .775;
    else if (face && c === ".") length += .32;
    else length += .5;
  }
  return (Math.floor(length * 4) + 2) / 4;
}

function fieldDelimiter(value: string, face: Choices["fieldFace"]) {
  if (face !== "FS Math Type" || !/^ *[()] *$/.test(value)) return value;
  const delimiter = document.createElement("span");
  delimiter.style.cssText = "display:inline-block;text-align:center;width:" + (.446 + (value.length - 1) * .2) + "em";
  delimiter.textContent = value;
  return delimiter;
}

export function printChoiceField(span: HTMLElement, choices: Choices, field: Choices["fields"][number]) {
  const text = span.firstChild;
  const mark = text?.nodeType === 3 && /^（([^）]*)）/.exec(text.textContent ?? "");
  if (!text || !mark) return;
  const box = document.createElement("span"), answer = document.createElement("span");
  box.style.cssText = "display:inline-block;white-space:pre;text-indent:0";
  if (choices.fieldColor) box.style.color = choices.fieldColor;
  answer.style.cssText = "display:inline-block;text-align:center;min-width:" + field.width + "em";
  if (field.color) answer.style.color = field.color;
  if (field.font) answer.style.fontFamily = JSON.stringify(field.font) + ", serif";
  if (field.bold) answer.style.fontWeight = "bold";
  if (field.italic) answer.style.fontStyle = "italic";
  if (field.enlarge) {
    answer.style.fontSize = "120%";
    answer.style.minWidth = field.width / 1.2 + "em";
  }
  answer.textContent = mark[1].trim() || "\u00a0";
  if (choices.marks) answerMarks(answer, choices.marks, choices.ruleColor);
  box.append(fieldDelimiter(choices.open, choices.fieldFace), answer, fieldDelimiter(choices.close, choices.fieldFace));
  text.textContent = (text.textContent ?? "").slice(mark[0].length);
  text.before(box);
}

/** Keep native choice fields together. Measure their intrinsic widths before
 * pagination so an option and its formula cannot wrap into separate columns. */
export function wrapOptions(el: HTMLElement, starts: number[], grid?: Choices) {
  if (grid) optionGrids.set(el, grid);
  const runs = Array.from(el.children);
  el.dataset.wordOptions = "true";
  for (const [i, from] of starts.entries()) {
    const option = document.createElement("span");
    option.dataset.wordOption = "true";
    option.style.cssText = "display:inline-block;vertical-align:middle;width:max-content;box-sizing:border-box;padding-right:0.7em";
    const parts = runs.slice(from, starts[i + 1]);
    const label = parts[0]?.firstChild;
    if (label?.nodeType === Node.TEXT_NODE && label.textContent?.startsWith("　")) label.textContent = label.textContent.slice(1);
    option.append(...parts);
    el.append(option);
  }
}

const optionGrids = new WeakMap<HTMLElement, Choices>();
const optionSizing = new WeakMap<HTMLElement, (width: number, ownFloat?: boolean) => void>();

/** Reuse intrinsic widths when a floating figure narrows the grid.
 * Measuring its assigned percentages again would lose the text widths. */
export function fitOptions(row: HTMLElement, width: number, right: number, ownFloat = false) {
  const layout = optionSizing.get(row);
  const available = width - right - (parseFloat(row.style.paddingLeft) || 0);
  if (!layout || available < 1) return false;
  // A float inside the options already consumes the excluded strip.
  // Keep its containing block intact for the float and subsequent text.
  if (!ownFloat) row.style.paddingRight = right + "px";
  layout(available, ownFloat);
  return true;
}

export function sizeOptions(flow: HTMLElement) {
  const widths = Array.from(flow.querySelectorAll<HTMLElement>("p[data-word-options]"), row => {
    const options = Array.from(row.querySelectorAll<HTMLElement>(":scope > [data-word-option]"));
    const available = Math.max(1, row.getBoundingClientRect().width -
      (parseFloat(row.style.paddingLeft) || 0) - (parseFloat(row.style.paddingRight) || 0));
    const grid = optionGrids.get(row);
    const measured = options.map(option => option.getBoundingClientRect().width);
    if (grid) {
      // The preceding label already includes one quarter-em of
      // clearance. Count only the remaining separator width here.
      const label = optionLabel(grid, 0);
      const inset = Math.max(0, choiceLabelWidth(label, grid.labelFace, false) - choiceLabelWidth(label, grid.labelFace) - .25);
      if (inset) {
        const reserve = inset * parseFloat(getComputedStyle(row).fontSize);
        for (let i = 0; i < measured.length; i++) measured[i] += reserve;
      }
    }
    const widest = Math.max(...measured);
    const layout = (width: number, ownFloat = false) => {
      const columns = [4, 2].find(n => options.length % n === 0 && widest * n <= width) ?? 1;
      // A right-hand figure can exclude one or more columns, but the
      // starting positions stay on the original paragraph grid. Let
      // entire cells flow to the following line at those same stops.
      const cells = grid ? choiceWidths(measured, available, grid.right, grid.gap, grid.columns, width) : [width / columns];
      const basis = ownFloat ? available : width;
      for (const [i, option] of options.entries()) {
        option.style.width = 100 * Math.min(width, cells[i % cells.length]) / basis + "%";
      }
    };
    optionSizing.set(row, layout);
    return () => layout(available);
  });
  for (const apply of widths) apply();
}
