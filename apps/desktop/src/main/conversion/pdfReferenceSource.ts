import { editorLatex } from "../../shared/conversion/editorLatex";
import MarkdownIt from "markdown-it";
import { importQuestionAnchors } from "../../shared/conversion/questionAnchors";
import type Token from "markdown-it/lib/token.mjs";
import type { ChalkLeeBlockNode, ChalkLeeInlineNode, ChalkLeeMark } from "@chalklee/format";
import { markdownMath } from "../../shared/markdown/math";
import { compactImportAnswers, expandWordAnswerSources } from "../../shared/conversion/answerText";
import { importExampleNumber } from "../../shared/conversion/questionAnchors";
import { separateGluedQuestionNumbers, wordSourceEntries, wordSourceText, strayAnswerMarks } from "../../shared/conversion/wordSource";
import { mergeAdjacentBlanks, normalizeNumberedBlanks, splitWordSourceBlocks } from "../../shared/conversion/wordSource";
import type { ImportImage, ImportUnit } from "../../shared/conversion/types";
import type { CompiledSplitRules } from "../../shared/conversion/splitRules";
import type { ImportTranscript } from "./transcript";
import { cropImportFigure } from "./sharpFigures";
import { pixelCropBox } from "./crop";
import { restorePdfTextUnderlines } from "./pdfTextFormatting";
import { QUESTION_CAPTION } from "./ocrTranscript";
import { CONCISE_MARKS } from "../../shared/conversion/inlineText";

// Printed numbers are source data. Markdown's list renumbering must not change them.
// Indented lines are words of the page set in from its side, with their formulas and pictures, not code.
const markdown = new MarkdownIt({ html: true, typographer: false }).use(markdownMath).disable(["list", "code"]);
// Printed bracket labels are commonly bold directly before Chinese prose.
// CommonMark's punctuation flanking rule otherwise prints their ** markers.
markdown.inline.ruler.before("emphasis", "pdf_bracket_label", (state, silent) => {
  const match = state.src.slice(state.pos).match(/^\*\*(【[^】\n]+】)\*\*/);
  if (!match) return false;
  if (!silent) {
    state.push("strong_open", "strong", 1);
    state.push("text", "", 0).content = match[1];
    state.push("strong_close", "strong", -1);
  }
  state.pos += match[0].length;
  return true;
});
// An asterisk alone between quotes or brackets is a printed symbol, as in “图中只有“*”号”. Two of them would otherwise
// be read as the ends of italic text, and both symbols lost.
markdown.inline.ruler.before("emphasis", "pdf_quoted_asterisk", (state, silent) => {
  const match = state.src.slice(state.pos).match(/^(\*{1,3})[”’"'）)」』】》]/);
  if (!match || !/[“‘"'（(「『【《]/.test(state.src[state.pos - 1] ?? "")) return false;
  if (!silent) state.push("text", "", 0).content = match[1];
  state.pos += match[1].length;
  return true;
});
// Markdown permits pipe-free lines to continue a table. A transcription's
// following prose is a new source paragraph, even without an empty separator.
function separateTableProse(source: string): string {
  const lines = source.split("\n"), result: string[] = [];
  let table = false;
  for (const line of lines) {
    const pipe = /(^|[^\\])\|/.test(line);
    if (table && !pipe) { if (line.trim()) result.push(""); table = false; }
    result.push(line);
    if (pipe && /^\s*\|?\s*:?-{3,}:?\s*\|(?:\s*:?-{3,}:?\s*\|?)*\s*$/.test(line)) table = true;
  }
  return result.join("\n");
}
// A printed "x² − 9 = ____" comes back as `$x^2 - 9 = $____`. The shared math rule reads a space before the closing $
// as money ("$5 和 $10") and would print this formula raw, so an expression left open for a blank gets its edge closed.
const OPEN_EXPRESSION = /(?:[=+\-−×÷<>≈≠≤≥]|\\(?:times|div|cdot|approx|neq?|leq?|geq?|pm|mp))\s+$/;
function closeFormulasBeforeBlanks(source: string): string {
  return source.replace(/(?<!\\)\$\$[\s\S]*?\$\$|(?<!\\)\$([^$\n]+?)(?<!\\)\$/g, (whole, latex: string | undefined, offset: number) =>
    latex && OPEN_EXPRESSION.test(latex) && !/\d/.test(source[offset + whole.length] ?? "") ? `$${latex.trim()}$` : whole);
}
// A box or circle printed for the answer ("[□]+3=7", "7+2 [○] 9") is a blank of that shape, not a link's brackets.
markdown.inline.ruler.before("link", "pdf_shape_blank", (state, silent) => {
  const match = state.src.slice(state.pos).match(/^\[([□○])\]/);
  if (!match) return false;
  if (!silent) state.push("pdf_shape_blank", "", 0).content = match[1] === "□" ? "box" : "circle";
  state.pos += match[0].length;
  return true;
});
markdown.inline.ruler.before("emphasis", "pdf_blank", (state, silent) => {
  const match = state.src.slice(state.pos).match(/^_{2,}(\d{1,3})_{2,}|^_{3,}/);
  if (!match) return false;
  if (!silent) { const token = state.push("pdf_blank", "", 0); token.content = match[1] ?? ""; }
  state.pos += match[0].length;
  return true;
});

/**
 * A frame written as a table of one cell with its lines still quoted ("> ..."), both ways of writing what a page frames
 * at once: the lines lose their marks and are a paragraph each, as quoted lines are.
 */
function unquoteFramedTable(table: any, id: () => string) {
  const cell = table.content.length === 1 && table.content[0].content.length === 1 ? table.content[0].content[0] : undefined;
  if (!cell?.content.length || !cell.content.every((block: any) => block.type === "paragraph")) return;
  const lines: any[][] = [];
  for (const block of cell.content) {
    lines.push([]);
    for (const inline of block.content) inline.type === "hardBreak" ? lines.push([]) : lines.at(-1)!.push(inline);
  }
  const written = lines.filter(line => line.length);
  if (!written.length || !written.every(line => line[0].type === "text" && /^\s*>/.test(line[0].text))) return;
  cell.content = written.map((line, index) => {
    const [first, ...rest] = line, text = first.text.replace(/^\s*>\s?/, "");
    return { type: "paragraph", attrs: { id: index ? id() : cell.content[0].attrs.id }, content: [...text ? [{ ...first, text }] : [], ...rest] };
  });
}

/** Freeze a page's transcription into the same editable source blocks as Word.
 * No question structure is inferred here; the shared reference agent owns it. */
export function pdfTranscriptReferences(unit: ImportUnit, transcript: ImportTranscript): ImportUnit {
  let sequence = 0;
  const id = () => `${unit.id}_source_${++sequence}`;
  const page = unit.images.find(image => image.id === unit.id);
  if (!page) throw new Error("PDF 缺少原稿页面。");
  const figures = new Map<string, ImportImage>();
  for (const figure of transcript.figures) {
    const assetId = `${unit.id}_${figure.id}`;
    const original = figure.assetId && unit.images.find(image => image.id === figure.assetId);
    // Only a printed question's own number: a subquestion's "(2)" is not how the paper's questions are told apart.
    const owner = figure.questionNumber && /^\d{1,3}$/.test(figure.questionNumber) ? { questionNumber: figure.questionNumber } : {};
    if (original) figures.set(figure.id, { ...original, id: assetId, ...owner });
    else if (figure.crop) {
      const { dataUrl, rect, size } = cropImportFigure(unit, page, figure.crop, figure.prefixMask, figure.eraseInk);
      const widthPt = Math.min(420, page.widthPt * rect.width / size.width);
      figures.set(figure.id, { id: assetId, dataUrl, widthPt, heightPt: widthPt * rect.height / rect.width, ...(figure.prefixMask ? { prefixMask: figure.prefixMask } : {}), ...(figure.eraseInk ? { eraseInk: figure.eraseInk } : {}),
        pageBounds: pixelCropBox([rect.x, rect.y, rect.x + rect.width, rect.y + rect.height], size), ...owner });
    } else throw new Error(`题图 ${figure.id} 缺少原图或裁框。`);
  }
  const inline = (tokens: Token[]): ChalkLeeInlineNode[] => {
    const result: ChalkLeeInlineNode[] = [], marks: ChalkLeeMark[] = [];
    const text = (value: string) => {
      for (const part of value.split(/(\[\[figure_\d+\]\])/g)) {
        if (!part) continue;
        const figure = figures.get(part.slice(2, -2));
        if (figure && /^\[\[figure_\d+\]\]$/.test(part)) result.push({ type: "imageInline", attrs: { id: id(), assetId: figure.id, widthPt: figure.widthPt } });
        else result.push({ type: "text", text: part, ...(marks.length ? { marks: structuredClone(marks) } : {}) });
      }
    };
    for (const token of tokens) {
      const style = token.type.match(/^(strong|em|s)_(open|close)$/);
      const html = token.type === "html_inline" ? token.content.match(/^<(\/)?(u|b|strong|i|em|sup|sub|wave|dot)>$/i) : null;
      if (style || html) {
        const mark: ChalkLeeMark = style ? { type: ({ strong: "bold", em: "italic", s: "strike" } as const)[style[1] as "strong" | "em" | "s"] }
          : CONCISE_MARKS[html![2].toLowerCase()] ?? { type: html![2].toLowerCase() === "sup" ? "superscript" : "subscript" };
        const closing = style ? style[2] === "close" : Boolean(html![1]);
        if (closing) { const at = marks.map(mark => mark.type).lastIndexOf(mark.type); if (at >= 0) marks.splice(at, 1); }
        else marks.push(structuredClone(mark));
      } else if (token.type === "math_inline") result.push({ type: "mathInline", attrs: { latex: editorLatex(token.content) } });
      else if (token.type === "pdf_shape_blank") result.push({ type: "blank", attrs: { id: id(), shape: token.content as "box" | "circle" } });
      else if (token.type === "pdf_blank") result.push({ type: "blank", attrs: { id: id(), ...(token.content ? { label: token.content } : {}), widthPt: 60 } });
      else if (["softbreak", "hardbreak"].includes(token.type) || token.type === "html_inline" && /^<br\s*\/?>$/i.test(token.content)) result.push({ type: "hardBreak" });
      else if (token.type === "image") throw new Error("PDF 转录中的图片必须使用已定位的题图编号。");
      else if (!/^(link_open|link_close)$/.test(token.type)) text(token.content);
    }
    // Markdown tokenizes a printed `word50____` into text plus a blank. Bind
    // that explicit number before freezing refs, just as raw Word runs do.
    return mergeAdjacentBlanks(normalizeNumberedBlanks(result, id), true);
  };
  const blocks: any[] = [];
  let paragraph: any, table: any, row: any, cell: any, quoted = false, headingInCell = false;
  const add = (block: any) => (cell ? cell.content : blocks).push(block);
  for (const token of markdown.parse(separateTableProse(closeFormulasBeforeBlanks(transcript.markdown)), {})) {
    switch (token.type) {
      // Lines quoted with ">" are what the page frames, as a box of working or a passage set in a frame of its own: one
      // table of one cell, as a Word original draws it. A title in it is a bold line; a table in it stays the table.
      case "blockquote_open":
        if (!table) { table = { type: "table", attrs: { id: id() }, content: [] }; add(table); row = { type: "tableRow", attrs: { id: id() }, content: [] }; table.content.push(row);
          cell = { type: "tableCell", attrs: { id: id() }, content: [] }; row.content.push(cell); quoted = true; }
        break;
      case "blockquote_close":
        if (quoted) {
          // A title framed on its own (a lesson's "二、例题精讲") is a line of the page, not a framed passage.
          const only = cell.content.length === 1 && cell.content[0].type === "paragraph" ? cell.content[0] : undefined;
          if (only && wordSourceText(only).trim().length <= 24) blocks.splice(blocks.indexOf(table), 1, only);
          table = row = cell = paragraph = undefined; quoted = false;
        }
        break;
      case "paragraph_open": case "heading_open":
        paragraph = { type: token.type === "heading_open" && !cell ? "heading" : "paragraph", attrs: { id: id(), ...(token.type === "heading_open" && !cell ? { level: Number(token.tag.slice(1)) } : {}) }, content: [] };
        if (token.type === "heading_open" && cell) headingInCell = true;
        add(paragraph); break;
      case "paragraph_close": case "heading_close":
        if (headingInCell && paragraph) paragraph.content = paragraph.content.map((inline: any) => inline.type === "text" && !inline.marks?.some((mark: any) => mark.type === "bold") ? { ...inline, marks: [...inline.marks ?? [], { type: "bold" }] } : inline);
        paragraph = undefined; headingInCell = false; break;
      case "inline":
        if (!paragraph) { paragraph = { type: "paragraph", attrs: { id: id() }, content: [] }; add(paragraph); }
        if (!cell && token.content.trim().split(/\r?\n/).every(line => /^_{40,}$/.test(line.trim()))) {
          paragraph.type = "answerLines";
          paragraph.content = token.content.trim().split(/\r?\n/).map(() => ({ type: "answerLine", attrs: { id: id() } }));
          break;
        }
        for (const child of inline(token.children ?? [])) {
          // Each line is a paragraph, in a frame too; a table's cell keeps its lines as they were written.
          if ((!cell || quoted) && child.type === "hardBreak") {
            paragraph = { type: "paragraph", attrs: { id: id() }, content: [] }; add(paragraph);
          } else paragraph.content.push(child);
        }
        break;
      case "math_block": add({ type: "blockMath", attrs: { id: id(), latex: editorLatex(token.content) } }); break;
      case "table_open":
        // A table quoted in a frame stands after it: a cell holds no table.
        if (quoted) { table = row = cell = paragraph = undefined; quoted = false; }
        table = { type: "table", attrs: { id: id() }, content: [] }; add(table); break;
      case "table_close":
        if (table) unquoteFramedTable(table, id);
        table = undefined; break;
      case "thead_close":
        // Markdown requires a header even for a source table without one.
        // Its empty placeholder must not become a visible or repeated row.
        table.content = table.content.filter((header: any) => !header.content.every((cell: any) => cell.content.every((block: any) =>
          block.type === "paragraph" && block.content.every((inline: any) => inline.type === "text" && !inline.text.trim()))));
        break;
      case "tr_open": row = { type: "tableRow", attrs: { id: id() }, content: [] }; table.content.push(row); break;
      case "th_open": case "td_open":
        cell = { type: "tableCell", attrs: { id: id() }, content: [] }; row.content.push(cell); break;
      case "th_close": case "td_close": cell = undefined; paragraph = undefined; break;
      case "html_block": {
        // A recognizer may encode a printed title's alignment as a simple
        // HTML wrapper. Preserve its content and alignment, not the markup.
        const wrapper = token.content.trim().match(/^<(div|p)(?:\s+align\s*=\s*["']?(left|center|right)["']?)?\s*>([\s\S]*?)<\/\1>$/i);
        if (!wrapper || /<\/?(?:div|p)\b/i.test(wrapper[3])) throw new Error("PDF 转录包含不支持的 HTML 排版，请用 Markdown 保留完整正文和表格。");
        const attrs = { ...(wrapper[2] ? { textAlign: wrapper[2].toLowerCase() } : {}) };
        let block: any = { type: "paragraph", attrs: { id: id(), ...attrs }, content: [] };
        add(block);
        for (const child of inline(markdown.parseInline(wrapper[3].trim(), {})[0]?.children ?? [])) {
          if (child.type === "hardBreak" && !cell) {
            block = { type: "paragraph", attrs: { id: id(), ...attrs }, content: [] }; add(block);
          } else block.content.push(child);
        }
        paragraph = undefined;
        break;
      }
      case "fence": case "code_block":
        add({ type: "paragraph", attrs: { id: id() }, content: [{ type: "text", text: token.content }] }); break;
      case "hr":
        if (!cell) {
          const previous = blocks.at(-1);
          const line = { type: "answerLine", attrs: { id: id() } };
          if (previous?.type === "answerLines") previous.content.push(line);
          else add({ type: "answerLines", attrs: { id: id() }, content: [line] });
        } else add({ type: "paragraph", attrs: { id: id() }, content: [{ type: "text", text: "────────" }] });
        break;
    }
  }
  restorePdfTextUnderlines(blocks, unit.pdfText?.blocks ?? []);
  const sourceBlocks = splitWordSourceBlocks(blocks as ChalkLeeBlockNode[]);
  if (!sourceBlocks.length) throw new Error("PDF 页面没有可引用的内容。");
  const usedImages = new Map<string, number>();
  const visit = (node: any) => { if (node.attrs?.assetId) usedImages.set(node.attrs.assetId, (usedImages.get(node.attrs.assetId) ?? 0) + 1); node.content?.forEach(visit); };
  sourceBlocks.forEach(visit);
  for (const figure of figures.values()) if (usedImages.get(figure.id) !== 1) throw new Error(`题图 ${figure.id} 未完整保留在原文位置。`);
  // The visual answer flag alone is insufficient on a mixed question/key page.
  // Start only at a complete row of at least three explicit choice answers.
  // OCR gives no answer flag at all: a longer row ("1.B 2.C 3.D … 10.C") is then the evidence on its own.
  const answerStartRef = transcript.hasAnswers !== false ? sourceBlocks.find(block => {
    const answers = compactImportAnswers(wordSourceText(block));
    return answers && answers.length >= (transcript.hasAnswers ? 3 : 5) && answers.every(answer => /^[A-H]+$/.test(answer.text));
  })?.attrs.id : undefined;
  return { ...unit, nativeReferences: true, blocks: sourceBlocks, images: [page, ...figures.values()], ...(answerStartRef ? { answerStartRef } : {}) };
}

/** Assign answer roles across the complete source after page recognition is fixed. */
/**
 * Questions whose number is misprinted, with a mark before it, "(1) 22. 网格画图", or a comma after it, "15，下列", and
 * the lines that are theirs. The line reads like a part or a line of the question before. "(1) 36. (2) 48." in a
 * solution and "0，所以" begin the same way, so the numbers around it have to leave just this one out: 21 is the one
 * before it and 23 the one after, and no line has 22 for its own.
 */
export function misprintedQuestionStarts(entries: readonly { ref: string; text: string; role: string; questionNumber?: string }[]): { number: string; refs: string[] }[] {
  const starts = entries.flatMap((entry, index) => {
    const number = entry.role === "body" ? importQuestionAnchors(entry.text).find(match => match.index === 0)?.[1] : undefined;
    return number ? [{ index, number: Number(number) }] : [];
  });
  return starts.flatMap((start, at) => {
    const next = starts[at + 1];
    if (!next || next.number !== start.number + 2 || starts.some(other => other.number === start.number + 1)) return [];
    const number = String(start.number + 1), found = entries.slice(start.index + 1, next.index).flatMap((entry, offset) =>
      entry.role === "body" && entry.text.match(/^\s*(?:[（(]\s*\d{1,2}\s*[）)]\s*(?=\d+\s*[.．、])|(?=\d+\s*[,，]))(\d{1,3})\s*[.．、,，](?!\d)\s*[A-Za-z\p{Script=Han}]/u)?.[1] === number ? [start.index + 1 + offset] : []);
    return found.length === 1 ? [{ number, refs: entries.slice(found[0], next.index).filter(entry => entry.role === "body").map(entry => entry.ref) }] : [];
  });
}

/** `rules`: the teacher's own markers, when the conversion follows them. */
export function assignPdfSourceRoles(units: ImportUnit[], rules?: CompiledSplitRules): void {
  for (const unit of units) unit.blocks = groupPdfFigureRows(unit);
  // Answers continued on the next page inherit their role from the whole source.
  const owners = new Map<string, string>();
  for (const unit of units) for (const block of unit.blocks) if (!owners.has(block.attrs.id)) owners.set(block.attrs.id, unit.id);
  const answerStarts = new Set(units.flatMap(unit => unit.answerStartRef ? [unit.answerStartRef] : []));
  /** Figures split off the end of a subquestion's line: printed in it. */
  const inLine = new Set<string>();
  let printed = units.flatMap(unit => unit.blocks.flatMap((block): ChalkLeeBlockNode[] => {
    let sequence = 0;
    if (block.type !== "paragraph") return [block];
    const normalized = { ...block, content: mergeAdjacentBlanks(normalizeNumberedBlanks(block.content ?? [], () => `${block.attrs.id}_blank_${++sequence}`, true), true) };
    // A floating illustration can land at the end of a printed subquestion.
    // Give it its own immutable ref so the shared stem can own it when that
    // stem, rather than this child, explicitly refers to the drawing.
    const firstImage = normalized.content.findIndex(node => node.type === "imageInline");
    if (firstImage > 0 && /^[（(]\d+[）)]/.test(wordSourceText(normalized).trim())
      && normalized.content.slice(firstImage).every(node => node.type === "imageInline" || node.type === "text" && !node.text.trim())
      && inLine.add(`${block.attrs.id}_figure`))
      return [{ ...normalized, content: normalized.content.slice(0, firstImage) },
        { ...normalized, attrs: { ...normalized.attrs, id: `${block.attrs.id}_figure` }, content: normalized.content.slice(firstImage) }];
    return [normalized];
  }));
  printed = separateGluedQuestionNumbers(printed);
  // A lone "答案" read in from a mark on the page is no line of it: left there, the question after it was taken for its answer.
  const marks = strayAnswerMarks(printed);
  if (marks.size) {
    printed = printed.filter(block => !marks.has(block.attrs.id));
    for (const unit of units) unit.blocks = unit.blocks.filter(block => !marks.has(block.attrs.id));
  }
  // Roles come from the lines as printed, as for Word. The label split off
  // "【答案】6．A　7．D" answers those questions; it is not the title of an
  // answer key that would claim every later question as an answer.
  const original = wordSourceEntries(printed, undefined, undefined, answerStarts, rules);
  const roles = Object.fromEntries(original.map(entry => [entry.ref, entry.role]));
  const numbers: Record<string, string> = Object.fromEntries(original.filter(entry => entry.questionNumber).map(entry => [entry.ref, entry.questionNumber!]));
  for (const { number, refs } of misprintedQuestionStarts(original)) for (const ref of refs) numbers[ref] = number;
  // A figure printed away from its question, as a row of figures captioned "第5题图" "第6题图" at the top of the next
  // page, belongs to the question its caption names, not to the question it is printed after; so does that caption.
  const captioned = captionedFigures(units, printed);
  printed.forEach((block, index) => {
    const number = captioned.get(figureOnly(block) ?? "");
    if (!number) return;
    const next = printed[index + 1], caption = next?.type === "paragraph" && QUESTION_CAPTION.test(wordSourceText(next).trim());
    // A figure printed in a subquestion's line is that subquestion's. The number a reading gave it may be a guess, such
    // as the first number seen on the page, and would take it to another question; only a caption printed under it can.
    if (inLine.has(block.attrs.id) && !caption) return;
    numbers[block.attrs.id] = number;
    if (caption) numbers[next.attrs.id] = number;
  });
  const blocks = expandWordAnswerSources(printed, (ref, number, kind) => {
    roles[ref] = number ? "answer" : kind === "unsure" ? "body" : "heading";
    if (number) numbers[ref] = number; else delete numbers[ref];
  }, answerStarts);
  const entries = wordSourceEntries(blocks, roles, numbers, new Set(), rules);
  // A line split off another ("page_1_source_3_answer_2") is on that line's page.
  const ownerOf = (id: string): string | undefined => {
    for (let end = id.length; end > 0; end = id.lastIndexOf("_", end - 1)) {
      const owner = owners.get(id.slice(0, end));
      if (owner) return owner;
    }
    return undefined;
  };
  const placed = new Map<string, ChalkLeeBlockNode[]>(units.map(unit => [unit.id, []]));
  for (const block of blocks) placed.get(ownerOf(block.attrs.id) ?? "")?.push(block);
  const byRef = new Map(entries.map(entry => [entry.ref, entry]));
  for (const unit of units) {
    unit.blocks = placed.get(unit.id)!;
    const own = unit.blocks.flatMap(block => byRef.get(block.attrs.id) ?? []);
    unit.sourceRoles = Object.fromEntries(own.map(entry => [entry.ref, entry.role]));
    unit.sourceQuestionNumbers = Object.fromEntries(own.filter(entry => entry.questionNumber).map(entry => [entry.ref, entry.questionNumber!]));
  }
}

/**
 * The question each figure is captioned for. The figure of "例 6" may be read as number 6 too, so a number an example
 * also has doesn't say which of the two the figure is for, unless the caption itself ("第6题图") is printed below it.
 */
export function captionedFigures(units: ImportUnit[], blocks: ChalkLeeBlockNode[] = units.flatMap(unit => unit.blocks)): Map<string, string> {
  const examples = new Set(blocks.flatMap(block => importExampleNumber(wordSourceText(block)) ?? []));
  const captions = new Set(blocks.flatMap((block, index) => {
    const figure = figureOnly(block), next = blocks[index + 1];
    return figure && next?.type === "paragraph" && QUESTION_CAPTION.test(wordSourceText(next).trim()) ? [figure] : [];
  }));
  return new Map(units.flatMap(unit => unit.images.flatMap(image => image.questionNumber && (!examples.has(image.questionNumber) || captions.has(image.id))
    ? [[image.id, image.questionNumber] as const] : [])));
}

/** The image a paragraph holds and nothing else. */
function figureOnly(block: ChalkLeeBlockNode): string | undefined {
  if (block.type !== "paragraph" || !block.content?.length || block.content.some(node => node.type !== "imageInline" && !(node.type === "text" && !node.text.trim()))) return;
  const images = block.content.filter(node => node.type === "imageInline");
  return images.length === 1 && images[0].type === "imageInline" ? images[0].attrs.assetId : undefined;
}

/** Restore a printed row of detached figures, including images added during
 * crop repair. Keep text, options and vertically separated drawings intact.
 * Figures whose captions name different questions stay apart, each to go to its own question,
 * also when the row was written as one line. */
function groupPdfFigureRows(unit: ImportUnit): ImportUnit["blocks"] {
  const owner = (asset: string) => unit.images.find(image => image.id === asset)?.questionNumber;
  const lines = unit.blocks.flatMap((block): ImportUnit["blocks"] => {
    if (block.type !== "paragraph" || !block.content) return [block];
    const images = block.content.filter(node => node.type === "imageInline");
    if (images.length < 2 || block.content.some(node => node.type !== "imageInline" && !(node.type === "text" && !node.text.trim()))) return [block];
    if (new Set(images.map(node => node.type === "imageInline" ? owner(node.attrs.assetId) : undefined)).size < 2) return [block];
    return images.map((node, index) => ({ ...block, attrs: { ...block.attrs, id: index ? `${block.attrs.id}_figure_${index + 1}` : block.attrs.id }, content: [node] }));
  });
  const figure = (block: any) => {
    if (block.type !== "paragraph" || block.content?.some((node: any) => node.type !== "imageInline" && !(node.type === "text" && !node.text.trim()))) return;
    const images = block.content?.filter((node: any) => node.type === "imageInline");
    if (images?.length !== 1) return;
    const bounds = unit.images.find(image => image.id === images[0].attrs.assetId)?.pageBounds;
    return bounds ? { block, bounds, asset: images[0].attrs.assetId as string } : undefined;
  };
  const blocks: ImportUnit["blocks"] = [];
  for (let index = 0; index < lines.length; index++) {
    const first = figure(lines[index]);
    if (!first) { blocks.push(lines[index]); continue; }
    const row = [first];
    while (index + 1 < lines.length) {
      const next = figure(lines[index + 1]);
      if (!next) break;
      const a = first.bounds, b = next.bounds;
      const overlap = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
      if (overlap < Math.min(a[3], b[3]) * .4) break;
      const owners = new Set([first, next].map(item => owner(item.asset)));
      if (owners.size > 1) break;
      row.push(next); index++;
    }
    blocks.push(row.length === 1 ? first.block : { ...first.block,
      content: row.sort((a, b) => a.bounds[0] - b.bounds[0]).flatMap(item => item.block.content) });
  }
  return blocks;
}
