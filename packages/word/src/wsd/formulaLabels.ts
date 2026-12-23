import type { ParagraphStyle, TextStyle, WordCell, WordInline, WordTabStop } from "../model";
import { nextTabStop, tabSpacing } from "../tabs";
import { pageNumberValue } from "../pageFields";
import type { DrawingStyles } from "./drawing";
import { type Box, lineBox, move, textAdvance, textBox, framedBox } from "./labelBoxes";
import { ruledLine, emptyLinePitch, type RowRule } from "./rowRules";
import { layoutLabelCells } from "./labelMatrix";
import { alignmentMark } from "./equationSizes";
import { mathLabel } from "./mathLabel";
import { type Binary, bookmarkEnd, equationFlags, escapeXml, isCanvas, readBoxHeader, readLine } from "./binary";
import { appendEquation, equationText, readEquation } from "./formula";
import { choiceWidths, columnOffset, OptionMarkers, optionLabel, tabGrid } from "./choices";
import { defaultTextSize, paperScale, paragraphMetrics, printTabs } from "./metrics";
import { lineWriter } from "./runs";

interface Row { inlines: WordInline[]; font: TextStyle }
interface FrameLine extends Row {
  rule?: RowRule;
  spaceOnly?: boolean;
  align?: ParagraphStyle["align"];
  columns?: number;
  options: number[];
  tabStops?: ParagraphStyle["tabStops"];
  defaultTab?: number;
  tabs?: { right: boolean; leader?: WordTabStop["leader"] }[];
  leading: number;
  pitch: number;
}
export interface LabelPicture { end: number; width: number; height: number; source: string }

/** Both text frames and formula boxes interleave styled runs with child
 * canvases and equations. Their line trailers are different. */
export function labelLine(data: Binary, at: number, limit: number, styles: DrawingStyles,
  pictures: LabelPicture[], picture: (start: number) => LabelPicture) {
  const line = readLine(data, at);
  const inlines: WordInline[] = [];
  const writer = lineWriter(data, at + 6 + 2 * line.text.length, inlines, styles.fonts, undefined, [], styles);
  const options: number[] = [];
  let pos = line.end;
  const markers = new OptionMarkers(), parts = line.text.split(/([\x04-\x08])/);
  for (const [index, chunk] of parts.entries()) {
    if (!chunk) continue;
    if (chunk === "\x04") { pos = bookmarkEnd(data, pos); continue; }
    if (!/^[\x05-\x08]$/.test(chunk)) {
      writer.writeRun(chunk, pos);
      pos += data.controlBytes(chunk);
    } else if (data.word(pos) === 0x40 && isCanvas(data, pos + 6)) {
      const child = picture(pos + 6);
      pos = child.end;
      inlines.push({ kind: "image", asset: pictures.push(child) - 1, alt: "" });
    } else if (data.word(pos) === 0x27) {
      const letter = markers.next(data, pos, !parts[index - 1]);
      if (letter) {
        options.push(inlines.length);
        writer.field(letter + "．");
      }
      pos += 6;
    } else {
      const value = readEquation(data, pos, 0, styles);
      pos = value.end;
      if (value.pageNumber) {
        if (styles.numbering) writer.field(String(pageNumberValue(value.pageNumber, styles.numbering.number, styles.numbering.last)));
        else inlines.push({ kind: "page-number", reference: value.pageNumber, style: value.plainStyle });
      } else if (value.hideChoice || value.blank?.hidden) writer.field(value.hideChoice ? "（　　）" : "________");
      else if (value.choiceField) writer.field(value.choiceField);
      else if (value.plain !== undefined && !value.plainStyle && !value.printFrame) writer.field(value.plain);
      else appendEquation(inlines, value);
    }
  }
  if (pos > limit) throw new RangeError();
  return { inlines, options, text: line.text, end: pos, tabs: printTabs(writer.tabs) };
}

/** A formula label contains one equation box, not a single text line.
 * Empty rows participate in the height and the offset of the entire box. */
export function readFormulaLabel(data: Binary, at: number, limit: number, styles: DrawingStyles,
  picture: (start: number) => LabelPicture, maxLines = 1000, recoverLine = false) {
  const { flags, count: declared, start } = readBoxHeader(data, at);
  // A recovered master can contain a single line directly, without a
  // line count, role or spacing trailer. Never borrow these from the next layer.
  const bare = recoverLine && declared === 0;
  const count = bare ? 1 : declared;
  if (count < 1 || count > maxLines) throw new RangeError();
  const rows: Row[] = [], pictures: LabelPicture[] = [];
  let pos = start;
  for (let i = 0; i < count; i++) {
    const font = styles.fonts.get(data.word(pos)) ?? {};
    const line = labelLine(data, pos, limit, styles, pictures, picture);
    pos = line.end;
    rows.push({ inlines: line.inlines, font });
    if (!bare) pos += data.equationLineTail;
  }
  const end = bare ? pos : data.lineBoxEnd(pos) + 2;
  if (end > limit) throw new RangeError();
  const layout = equationFlags(data.int(8), flags);
  return { rows, pictures, end, styles, bare, align: layout >> 4 & 7, inner: !!(layout & 0x100),
    gap: bare ? 0 : data.signedWord(end - 2) };
}

function offset(mode: number, pos: number, size: number) {
  if (!Number.isFinite(pos) || Math.abs(pos) > 1e7) throw new RangeError();
  if (!mode) return size / 2;
  if (mode === 1) return size * pos;
  return mode === 2 ? size + pos : -pos;
}

function inlineBox(inline: WordInline, font: TextStyle, em: number, pictures: LabelPicture[], styles: DrawingStyles): Box {
  if (inline.kind === "text") {
    const size = inline.style.size ? inline.style.size / paperScale : em;
    const text = textBox(inline.text, size, { ...font, ...inline.style });
    return inline.printFrame ? framedBox(text, size, inline.printFrame) : text;
  }
  if (inline.kind === "image") {
    const { source, width, height } = pictures[inline.asset];
    return { width, above: height / 2, below: height / 2,
      svg: `<image href="${source}" x="0" y="${-height / 2}" width="${width}" height="${height}"/>` };
  }
  if (inline.kind === "page-number") {
    const page = styles.numbering;
    const value = page ? String(pageNumberValue(inline.reference, page.number, page.last)) : "□";
    return textBox(value, inline.style?.size ? inline.style.size / paperScale : em, { ...font, ...inline.style });
  }
  if (inline.kind !== "math") throw new RangeError();
  const size = inline.printSize ? inline.printSize / paperScale : em;
  const ink = font.color ?? "#171717";
  let box: Box;
  try { box = mathLabel(inline.mathml, size, ink, styles); }
  catch { box = textBox(equationText({ ml: inline.mathml, latex: inline.latex ?? "", end: 0 }), size, font); }
  // A radical or fraction is drawn with paths as well as glyphs. Keep its complete expression
  // and baseline with the drawing so it can be selected and edited as one label.
  if (!inline.latex || !box.svg) return box;
  const source = escapeXml(inline.latex).replaceAll('"', "&quot;").replaceAll("\n", "&#10;").replaceAll("\r", "&#13;").replaceAll("\t", "&#9;");
  const bounds = [size, box.width, box.above, box.below, /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(ink) ? ink : "#171717"].join(" ");
  return { ...box, svg: '<g data-chalklee-math="' + source + '" data-chalklee-box="' + bounds + '">' + box.svg + "</g>" };
}

function tabBox(width: number, leader: WordTabStop["leader"], size: number, style: TextStyle): Box {
  let svg = "";
  if (width > 0 && leader) {
    const dot = leader === "dot" || leader === "middleDot";
    const y = (leader === "underscore" || leader === "dot" ? .42 : 0) * size;
    const stroke = (dot ? .1 : leader === "heavy" ? .08 : .042) * size;
    const dash = dot ? ` stroke-linecap="round" stroke-dasharray="0 ${size / 4}"`
      : leader === "hyphen" ? ` stroke-dasharray="${size / 4} ${size / 12}"` : "";
    svg = `<path d="M0,${y}h${width}" stroke="${style.color ?? "#171717"}" stroke-width="${stroke}"${dash}/>`;
  }
  return { width, above: 0, below: 0, svg };
}

/** Keep each equation or illustration intact when fitting a paragraph to
 * the text frame. A picture shares the baseline of the adjacent text. */
export function frameLabel(rows: FrameLine[], pictures: LabelPicture[], [x, y]: [number, number], [x2, y2]: [number, number],
  styles: DrawingStyles, cell?: WordCell) {
  const { exam } = styles;
  const width = Math.abs(x2 - x), height = Math.abs(y2 - y);
  if (!width || !height) throw new RangeError();
  const lines: (Box & { align: number; rule?: RowRule })[] = [];
  let budget = 50000;
  for (const row of rows) {
    const { font, inlines, options } = row;
    const em = (font.size ?? defaultTextSize) / paperScale;
    const pitch = paragraphMetrics(em * paperScale, row.pitch, undefined, row.leading).linePixels! / paperScale;
    // A narrow single-line cell should fit its value as a unit, including decimal separators.
    const wrap = !cell || height >= 2 * em;
    const center = row.align === "center" || (!row.align && inlines.length && inlines.every(i => i.kind === "image"));
    const align = center ? .5 : row.align === "right" ? 1 : 0;
    let parts: Box[] = [], used = 0;
    const finish = () => {
      const line = lineBox(parts, em);
      const interval = parts.length ? pitch : emptyLinePitch(em, pitch, row.leading, font.font);
      const pad = Math.max(0, interval - em) / 2;
      lines.push({ ...line, rule: row.spaceOnly ? undefined : row.rule, svg: row.spaceOnly ? "" : line.svg, above: line.above + pad, below: line.below + pad, align });
      parts = []; used = 0;
    };
    const add = (box: Box) => {
      if (wrap && used && used + box.width > width) finish();
      parts.push(box);
      used += box.width;
    };
    for (const inline of inlines) {
      if (inline.kind === "text" && (budget -= inline.text.length) < 0) throw new RangeError();
    }
    if (options.length > 1 && options[0] === 0) {
      const choices = options.map((from, index) => {
        const items = inlines.slice(from, options[index + 1]);
        if (exam) items[0] = { kind: "text", text: optionLabel(exam, index), style: {} };
        return lineBox(items.map(item => inlineBox(item, font, em, pictures, styles)), em);
      });
      const cells = choiceWidths(choices.map(box => box.width * paperScale), width * paperScale,
        (exam?.right ?? 0) * em * paperScale, (exam?.gap ?? 1) * em * paperScale, row.columns ?? 0);
      for (const [index, box] of choices.entries()) {
        const col = index % cells.length;
        parts.push({ ...box, width: Math.max(box.width, cells[col] / paperScale) });
        if (col === cells.length - 1 || index + 1 === choices.length) finish();
      }
      continue;
    }
    const grid = row.columns && !row.tabStops?.length ? tabGrid(row.columns, styles, em * paperScale) : undefined;
    let tabIndex = 0, column = 0;
    const followingWidth = (index: number, rest: string, size: number) => {
      let value = textAdvance(rest.split(/[\t\n]/, 1)[0], size);
      if (/[\t\n]/.test(rest)) return value;
      for (let i = index + 1; i < inlines.length; i++) {
        const item = inlines[i];
        if (item.kind === "text" && /[\t\n]/.test(item.text)) {
          value += textAdvance(item.text.split(/[\t\n]/, 1)[0], item.style.size ? item.style.size / paperScale : em);
          break;
        }
        value += inlineBox(item, font, em, pictures, styles).width;
      }
      return value;
    };
    for (const [i, inline] of inlines.entries()) {
      if (inline.kind !== "text" || inline.printFrame) {
        add(inlineBox(inline, font, em, pictures, styles));
        continue;
      }
      const style = { ...font, ...inline.style };
      const size = inline.style.size ? inline.style.size / paperScale : em;
      const after = inlines[i + 1];
      let text = "", advance = 0;
      const flush = () => {
        if (text) add(textBox(text, size, style));
        text = ""; advance = 0;
      };
      for (const match of inline.text.matchAll(/（[A-Z 　]*）|[a-zA-Z0-9]+|[\s\S]/gu)) {
        const token = match[0];
        if (token === "\n") { flush(); finish(); column = 0; continue; }
        if (token === "\t") {
          flush();
          const hint = row.tabs?.[tabIndex++];
          if (grid && !hint?.right) {
            if (!hint?.leader && !after && match.index + 1 === inline.text.length) continue;
            const offset = columnOffset(grid, width * paperScale, used * paperScale, ++column);
            if (!offset) { finish(); column = 0; }
            else add(tabBox(Math.max(0, offset / paperScale - used), hint?.leader, size, style));
            continue;
          }
          const answerTab = match.index + 1 === inline.text.length && after?.kind === "text" && /^（[A-Z 　]*）$/.test(after.text);
          const stop = nextTabStop(used * paperScale, row.tabStops ?? [], row.defaultTab || 3000 * paperScale,
            hint?.right || answerTab ? width * paperScale : undefined);
          const following = stop.align === "left" ? 0 : followingWidth(i, inline.text.slice(match.index + 1), size);
          if (wrap && used && stop.align === "right" && used + following > width) finish();
          const gap = tabSpacing(used * paperScale, stop, following * paperScale) / paperScale;
          add(tabBox(gap, hint?.leader ?? stop.leader, size, style));
          continue;
        }
        const w = textAdvance(token, size);
        if (wrap && used + advance && used + advance + w > width && !/^[，。！？、：；）】,.!?)”]/.test(token)) {
          flush(); finish();
        }
        text += token; advance += w;
      }
      flush();
    }
    finish();
  }
  const total = lines.reduce((sum, box) => sum + box.above + box.below, 0);
  const widest = lines.reduce((value, box) => Math.max(value, box.width), 1);
  // A diagram table fits its contents to the grid. A free text frame
  // keeps the document's type size and expands to contain the lines.
  const scale = cell ? Math.min(height / total, width / widest, 1) : 1;
  let cursor = 0;
  const svg = lines.map(box => {
    const fragment = move(box, box.align * (Math.max(width / scale, widest) - box.width), cursor + box.above);
    cursor += box.above + box.below;
    return ruledLine(box.rule, 0, width / scale, cursor) + fragment;
  }).join("");
  const vertical = !cell || cell.vertical === "top" ? 0 : cell?.vertical === "bottom" ? 1 : .5;
  const top = Math.min(y, y2) + (height - total * scale) * vertical;
  const family = cell && /微软雅黑|黑体|YaHei|SimHei/i.test(rows[0]?.font.font ?? "") ? "sans-serif" : "Times New Roman, serif";
  return `<g transform="translate(${Math.min(x, x2)} ${top}) scale(${scale})" font-family="${family}">${svg}</g>`;
}

export function axisOffset(pos: number, size: number) {
  if (!Number.isFinite(pos) || Math.abs(pos) > 1e7) throw new RangeError();
  return Math.abs(pos) < .8 ? size * (.5 - pos) : (pos < 0 ? size : 0) - pos;
}

/** A saved anchor can refer to the box, one edge and a character,
 * or a particular character in a particular row. Negative or oversized
 * indices select the last item. */
function labelOffset(mode: number, dx: number, dy: number, width: number, height: number,
  character: (column: number, row: number) => { x: number; y: number }) {
  let slot = mode & 15;
  if (slot === 15) {
    const old = mode >> 4;
    if (old === 1 || old === 3 || old === 12 || old === 14) {
      return { x: character(old === 1 || old === 12 ? 0 : -1, 0).x, y: old >= 12 ? height : 0 };
    }
    if (old === 5 || old === 6 || old === 9 || old === 10) {
      return { x: old === 5 ? 0 : width, y: character(0, old >= 9 ? -1 : 0).y };
    }
    mode = slot = [0, 0, 1, 0, 2, 0, 0, 3, 5, 0, 0, 6, 0, 7, 0, 8][old];
  }
  if (mode >> 4) {
    if (slot > 8) return character(Math.round(dx), Math.round(dy));
    return { x: offset(mode >> 4 & 3, dx, width), y: offset(mode >> 6, dy, height) };
  }
  if (slot >= 9 && slot <= 12) return character(slot % 2 ? 0 : -1, slot < 11 ? 0 : -1);
  if (slot > 8) return { x: 0, y: 0 };
  return { x: width * (slot % 3) / 2, y: height * Math.floor(slot / 3) / 2 };
}

export function formulaLabel(label: ReturnType<typeof readFormulaLabel>, x: number, y: number, mode: number | "axis",
  dx: number, dy: number, inset = 0) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new RangeError();
  const { gap, align, inner } = label;
  const horizontal = align === 7, needPoints = mode !== "axis" && (mode & 15) > 8;
  const cells = label.rows.map(({ inlines, font }) => {
    const em = (font.size ?? defaultTextSize) / paperScale;
    const markers = align === 3 || align === 4;
    const symbols: (string | null)[] = [], centers: number[] = [], starts: number[] = [];
    let left = 0;
    const parts = inlines.map(inline => {
      const part = inlineBox(inline, font, em, label.pictures, label.styles);
      if (markers || needPoints) {
        if (inline.kind === "text" && !inline.printFrame) {
          const size = inline.style.size ? inline.style.size / paperScale : em;
          let pen = left;
          for (const c of inline.text) {
            const advance = textAdvance(c, size);
            if (markers) { symbols.push(c); starts.push(pen); }
            if (needPoints) centers.push(pen + advance / 2);
            pen += advance;
          }
        } else {
          if (markers) { symbols.push(null); starts.push(left); }
          if (needPoints) centers.push(left + part.width / 2);
        }
      }
      left += part.width;
      return part;
    });
    const at = markers ? alignmentMark(symbols, align === 4) : -1;
    const anchor = starts[at] ?? 0;
    const box = { ...lineBox(parts, em), anchor: markers && (!inner || anchor > 0) ? anchor : undefined };
    const style = align === 0 || align === 3 ? "text-align:left" : align === 2 || align === 4 ? "text-align:right" : "";
    return { box, style, centers };
  });
  const positions: { x: number; y: number }[] = [];
  const grid = layoutLabelCells(horizontal ? [cells] : cells.map(cell => [cell]), {
    em: 0, color: "", inner, horizontal, equal: inner && !horizontal ? 8 : 0,
    hGap: horizontal ? gap : 0, vGap: horizontal ? 0 : gap * (inner ? 5 : 2)
  }, (_, x, y) => positions.push({ x, y }));
  const width = grid.width + 2 * inset, height = grid.above + grid.below + 2 * inset;
  if (width < 0 || height <= 0) throw new RangeError();
  const character = (column: number, row: number) => {
    const index = row < 0 || row >= cells.length ? cells.length - 1 : row;
    const { centers, box } = cells[index], pos = positions[index];
    return { x: inset + pos.x + (centers[column] ?? centers.at(-1) ?? box.width / 2), y: height / 2 + pos.y };
  };
  const point = mode === "axis" ? { x: axisOffset(dx, width), y: axisOffset(dy, height) }
    : labelOffset(mode, dx, dy, width, height, character);
  const left = x - point.x, top = y - point.y;
  const svg = move(grid, left + inset, top + height / 2);
  return { left, top, width, height, svg: `<g font-family="Times New Roman, serif">${svg}</g>` };
}
