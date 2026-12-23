import { paragraph, type WordInline, type WordParagraph, type WordPrintMathRun } from "../model";
import { type Binary, bookmarkEnd, readBoxHeader, readLine } from "./binary";
import { ChoiceFields, QuestionLayout, setVisibility } from "./choices";
import { appendEquation, readEquation } from "./formula";
import { rowRule } from "./rowRules";
import { defaultTextSize, printTabs } from "./metrics";
import { lineWriter } from "./runs";
import type { TableStyles } from "./table";

export function noteLabel(index: number) {
  return index <= 20 ? String.fromCodePoint(0x245f + index) : "(" + index + ")";
}

/** A note marker owns a paragraph stream with a separate role and
 * optional paragraph-box flags. Do not charge its runs to the host line. */
export function readFootnote(data: Binary, at: number, limit: number, number: number, styles?: TableStyles) {
  if (data.word(at) !== 0xc0) throw new RangeError();
  const { count, start } = readBoxHeader(data, at + 6);
  if (count < 0 || count > 1000) throw new RangeError();
  const id = "ee-note-" + at, label = noteLabel(number);
  const ref: WordInline = { kind: "text", text: label, style: { vertical: "super" }, noteRef: id };
  const rows: WordParagraph[] = [];
  const questions = new QuestionLayout(data.int(8));
  let p = start;
  for (let i = 0; i < count; i++) {
    const line = readLine(data, p);
    if (line.end > limit) throw new RangeError();
    const block = paragraph(id + "-" + i);
    block.styleId = "ee-prose";
    block.noteId = id;
    block.textStyle = styles?.colors.fonts.get(data.word(p)) ?? { size: defaultTextSize * .8 };
    if (!i) block.inlines.push({ kind: "text", text: label + " ", style: {}, noteLabel: id });
    const marks = new ChoiceFields();
    const runs: WordPrintMathRun[] = [];
    const writer = lineWriter(data, p + 6 + 2 * line.text.length, block.inlines, styles?.runs, styles?.math, runs, styles?.colors);
    p = line.end;
    const parts = line.text.split(/([\x04-\x08])/);
    for (const [index, text] of parts.entries()) {
      if (!(index % 2)) {
        writer.writeRun(text, p);
        p += data.controlBytes(text);
      } else if (text === "\x04") {
        p = bookmarkEnd(data, p, block, styles?.colors.getString);
      } else if (text === "\x08" && data.word(p) === 0x27) {
        marks.option(data, p, block, writer.text, !parts[index - 1]);
        p += 6;
      } else if (text === "\x08" && data.word(p) !== 0x40) {
        const eq = readEquation(data, p, 0, styles?.colors, block);
        if (data.word(p) === 0x26) marks.field(data, p, block.inlines.length, styles?.colors);
        appendEquation(block.inlines, eq, runs);
        p = eq.end;
      } else if (text === "\x08" || text === "\x05" && data.word(p) === 0x81) {
        const inline = text === "\x08";
        const art = styles?.embedded?.(p + (inline ? 6 : 10), limit, inline ? "inline" : "floating");
        if (!art) throw new RangeError();
        block.inlines.push(...art.inlines());
        p = art.end;
      } else throw new RangeError();
    }
    const style = styles?.paragraphs?.get(data.paragraphStyle(p));
    const tabs = printTabs(writer.tabs);
    const rule = rowRule(styles?.colors, style?.frame);
    if (runs.length || tabs || rule) block.print = { rowRule: rule, role: 0, blankLines: 0, mathRuns: runs.length ? runs : undefined, tabs };
    if (style?.tabs !== undefined) block.style.tabStops = styles?.colors.tabStops?.get(style.tabs);
    if (marks.starts.length >= 2 && !marks.starts[0]) block.optionStarts = marks.starts;
    if (styles) {
      marks.apply(block, styles.colors, block.textStyle.size ?? defaultTextSize * .8, style?.columns);
      setVisibility(block, questions.visibility(style, styles.colors, !!marks.starts.length));
    }
    block.style.align = style?.align;
    block.style.after = 0;
    rows.push(block);
    p = data.paragraphEnd(p);
  }
  p = data.paragraphBoxEnd(p);
  if (p > limit) throw new RangeError();
  return { ref, rows, end: p };
}
