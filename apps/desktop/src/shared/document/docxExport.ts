import { chalkLeeTitleAcross, chalkLeeTitleRunsIn } from "./titleAcross";
import { imageSvgWithText } from "./svgLabels";
import JSZip from "jszip";
import { chalkLeeClassFramesAsBoxes } from "./classFrames";
import { chalkLeeCssDeclarations, chalkLeeDesignSolutionLabels, chalkLeeParagraphLook, chalkLeeCategoryName, chalkLeeCategoryNumberParts, chalkLeeQuestionCategoryOf, isChineseFontFamily, isLatinFontFamily, isLettersAsChinese } from "@chalklee/format";
import { chalkLeeAnswerLineRows, chalkLeeGraphicSvgFile, chalkLeeGroupContinuesNumbers, chalkLeeQuestionLabelText, chalkLeeQuestionNumberLook, chalkLeeQuestionNumberSlotPt, chalkLeeQuestionNumberText, chalkLeePageSize, chalkLeeRedrawAtWidth, chalkLeeStaticGraphicSvg, type ChalkLeeArchive, type ChalkLeeGraphicNode, type ChalkLeeBlockNode, type ChalkLeeImageAttrs, type ChalkLeeInlineNode, type ChalkLeeMark, type ChalkLeeParagraphAttrs, type ChalkLeeQuestionNode, type ChalkLeeQuestionGroupNode, type ChalkLeeTableNode, type ChalkLeeOptionGroupNode } from "@chalklee/format";
import { docxMath, docxTitle, docxXml as xml } from "./docxMath";
import { headingTitleSource } from "./titleMath";
import { docxMathWidthEm, docxTextWidthEm } from "./docxMeasure";
import { standingFormulaAlign } from "./mathLatex";
import { outputSolutionEntries, outputSolutionHasContent, outputSolutionsTitle, type DocumentOutputOptions } from "./output";
import { questionNote } from "./note";
import { studentAnswerSpace } from "./answerSpace";
import { outputQuestionRoomView, savedQuestionRoomPt } from "./questionRoom";
import { SUBQUESTION_GAP_PT, SUBQUESTION_STEM_GAP_PT, subquestionLayoutWithin, subquestionRuns, subquestionRows } from "./subquestionColumns";
import { chalkLeeAnswerBracketFilled, chalkLeeAnswerBracketPrinted, chalkLeeAnswerBracketRoom, chalkLeeAnswerBracketText, chalkLeeAnsweredInBracket, isChalkLeeAnswerBracketPlace } from "./answerBracket";
import { CHALKLEE_ANSWER_IN_STEM_COLOR, chalkLeeBlankAnswers, chalkLeeBlanksWithOwnAnswers, chalkLeeBracketAnswer, chalkLeeStemBlanks } from "./answersInStem";
import { toldQuestionTypes } from "../questionBank/settleTypes";
import { startsChalkLeeColumn } from "./columnStart";
import { printedCitation, questionCitation } from "./citation";
import { CHALKLEE_DIFFICULTY_COLORS, chalkLeeDifficultyStep, printedDifficulty } from "./printedDifficulty";
import { chalkLeeTint } from "./colorTint";
import { chalkLeeTableLook, chalkLeeTableStyleShown } from "./tableLooks";
import { chalkLeeHeadingTypedNumber } from "./headingNumberParts";
import { chalkLeeDocumentBoxStyle, chalkLeeHeadingNumberer } from "./layouts";
import { docxBoxLines, docxBoxTitleLook, docxBodyLineHeight, docxCellLook, docxColor, docxHeadingLook, docxIndentsInPoints, docxNumberBadge, docxNumberColors, docxSubNumberWords, docxParagraphLook, docxTableLook, docxQuestionLook, docxSolutionLook, type DocxBorder, type DocxLook, type DocxWords } from "./docxLooks";
import { chalkLeeStyleTableInBlock } from "./blockText";
import { CHALKLEE_ROLE_NAMES } from "./specialParagraphs";
import { chalkLeeAutoTableColumnWeights } from "./tableColumns";
import { chalkLeeEqualsGroups, chalkLeeEqualsSplit } from "./equalsAlign";
import { lineTabStops } from "./tabStops";
import { chalkLeeQuestionNumbers } from "./numbering";
import { questionTypeRole } from "../questionBank/questionTypes";
import {
  CHALKLEE_INDENTS, CHALKLEE_ORDINARY_BADGE_SLOT_PT, chalkLeeDrawnNumbering, chalkLeeOrdinaryNumbering, chalkLeeParagraphLooks, chalkLeeQuestionLabelValue, chalkLeeQuestionSpacePt, chalkLeeQuestionStyleKeys,
  chalkLeeQuestionNumberColumnPt, chalkLeeStyleTableForOwnLook, isChalkLeeNumberedCategory, type ChalkLeeQuestionNumberWords, type ChalkLeeQuestionOwnLook, type ChalkLeeStyleTable
} from "@chalklee/format";
import { CHALKLEE_RUNNING_SLOTS, chalkLeeCoverLook, chalkLeeCoverPicture, chalkLeeCoverText, chalkLeeDocumentHeadings, chalkLeeHeaderFooter, chalkLeeTocEntries, chalkLeeTocLevels, chalkLeeTocLook, chalkLeeTocMargins, chalkLeeTocOmitted, chalkLeeTocPicture, chalkLeeTocTitle, type ChalkLeeTocEntry, type ChalkLeeTocPart, chalkLeeRunningLineFor, chalkLeeRunningLineVisible, chalkLeeRunningLook, chalkLeeRunningParts, type ChalkLeeBoxNode, type ChalkLeeBoxStyle, type ChalkLeeColumns, type ChalkLeeRunningLine } from "@chalklee/format";
import { chalkLeeIsWavy } from "./textMarks";
import { chalkLeeSolutionWritesNumber } from "./solutionNumbers";

export type DocxExportOptions = DocumentOutputOptions;
export interface DocxImage { data: Uint8Array; mediaType: string; width: number; height: number }
type ImageReader = (data: Uint8Array, mediaType: string) => Promise<DocxImage>;
type Question = ChalkLeeQuestionNode | ChalkLeeQuestionGroupNode;
/** On to a later column, in a paragraph that takes as little room as Word allows at the top of it. */
const columnBreaks = (count: number) => count < 1 ? "" : `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr><w:r>${'<w:br w:type="column"/>'.repeat(count)}</w:r></w:p>`;
const PAGE_BREAK = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const relType = (type: string) => `${R}/${type}`;
const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const twips = (pt: number) => Math.round(pt * 20);
const color = (value: string | undefined, fallback = "000000") => /^#[a-f\d]{6}$/i.test(value ?? "") ? value!.slice(1) : fallback;

/** A separate cell per part keeps the frame around all its paragraphs, including its room to write in.
 * Spaces between columns and rows stay outside the ink. The stem, if beside the parts, has a plain cell. */
async function framedSubquestions(items: ChalkLeeQuestionNode[], widths: readonly number[], look: {
  stemCell: number; beside: string; indent: number; surface: "line" | "tint"; ink: string; gap: number;
}, render: (item: ChalkLeeQuestionNode, width: number) => Promise<string>) {
  const { stemCell, beside, indent, surface, ink, gap } = look;
  const grid = [...stemCell ? [stemCell] : [], ...widths.flatMap((width, i) => i ? [SUBQUESTION_GAP_PT, width] : [width])];
  const size = (width: number) => `w:w="${twips(width)}" w:type="dxa"`;
  const edges = ["top", "left", "bottom", "right"];
  const shade = color(chalkLeeTint(ink, surface === "line" ? .45 : .07));
  const paint = surface === "line"
    ? `<w:tcBorders>${edges.map(edge => `<w:${edge} w:val="single" w:sz="4" w:color="${shade}"/>`).join("")}</w:tcBorders>`
    : `<w:shd w:val="clear" w:fill="${shade}"/>`;
  const cell = (width: number, words = "", frame = false) => `<w:tc><w:tcPr><w:tcW ${size(width)}/>${frame ? paint : ""}</w:tcPr>${words || "<w:p/>"}</w:tc>`;
  const rows: string[] = [];
  for (const row of subquestionRows(items, widths.length)) {
    const first = rows.length === 0;
    if (!first && gap) rows.push(`<w:tr><w:trPr><w:trHeight w:val="${twips(gap)}" w:hRule="exact"/></w:trPr><w:tc><w:tcPr><w:gridSpan w:val="${grid.length}"/></w:tcPr><w:p/></w:tc></w:tr>`);
    const cells = stemCell ? [cell(stemCell, first ? beside : "")] : [];
    for (const [column, width] of widths.entries()) {
      if (column) cells.push(cell(SUBQUESTION_GAP_PT));
      const item = row[column];
      cells.push(item ? cell(width, await render(item, Math.max(1, width - 10)), true) : cell(width));
    }
    rows.push(`<w:tr>${widths.length > 1 ? "<w:trPr><w:cantSplit/></w:trPr>" : ""}${cells.join("")}</w:tr>`);
  }
  const tableWidth = grid.reduce((sum, width) => sum + width, 0);
  const margins = edges.map(edge => `<w:${edge} ${size(5)}/>`).join("");
  return `<w:tbl><w:tblPr><w:tblW ${size(tableWidth)}/>${indent ? `<w:tblInd ${size(indent)}/>` : ""}<w:tblLayout w:type="fixed"/><w:tblCellMar>${margins}</w:tblCellMar></w:tblPr><w:tblGrid>${grid.map(w => `<w:gridCol w:w="${twips(w)}"/>`).join("")}</w:tblGrid>${rows.join("")}</w:tbl>`;
}

/**
 * The paragraph styles that say what a paragraph is: an editor restyles every choice at once, a typesetting program
 * maps them on import, and ChalkLee reads the structure back from them. They change no look of their own.
 */
export const DOCX_STYLES = { question: "ChalkLeeQuestion", option: "ChalkLeeOption", solution: "ChalkLeeSolution" } as const;
const STYLE_NAMES: Record<string, string> = { [DOCX_STYLES.question]: "题目", [DOCX_STYLES.option]: "选项", [DOCX_STYLES.solution]: "答案解析" };

// Run properties in the order Word's schema wants them.
const RUN_ORDER = ["rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "smallCaps", "strike", "dstrike", "outline", "shadow", "emboss", "imprint", "noProof", "snapToGrid", "vanish", "webHidden", "color", "spacing", "w", "kern", "position", "sz", "szCs", "highlight", "u", "effect", "bdr", "shd", "fitText", "vertAlign", "rtl", "cs", "em", "lang"];
const runProperties = (parts: string[]) => {
  const rank = (part: string) => RUN_ORDER.indexOf(/^<w:(\w+)/.exec(part)?.[1] ?? "");
  const seen = new Set<string>();
  // A later setting of the same property wins, as marks applied over a style's do.
  const kept = parts.filter(Boolean).reverse().filter(part => { const name = /^<w:(\w+)/.exec(part)?.[1] ?? part; if (seen.has(name)) return false; seen.add(name); return true; }).reverse();
  return kept.length ? `<w:rPr>${kept.sort((a, b) => rank(a) - rank(b)).join("")}</w:rPr>` : "";
};

/** A paragraph's own properties; anything left out comes from its style, and the body text's from Normal. */
type Paragraph = {
  style?: string; keepNext?: boolean; keepLines?: boolean; pageBreakBefore?: boolean; borders?: string; shading?: string;
  frame?: { leftPt: number; topPt: number; widthPt: number };
  tabs?: { val: "left" | "center" | "right"; pos: number }[];
  beforePt?: number; afterPt?: number; lineHeight?: number; lineExactPt?: number;
  leftPt?: number; rightPt?: number; hangingPt?: number; firstLinePt?: number; align?: string;
  /** In a style: its indents in characters, beside the same in points; a first line hanging is less than none. */
  leftChars?: number; rightChars?: number; firstLineChars?: number;
  /** Its indents are its own, also where they are none, over a style that sets some. */
  ownLeft?: boolean; ownFirst?: boolean;
  /** Says left too, where the paragraph's style would set it elsewhere. */
  alignLeft?: boolean;
  outlineLevel?: number;
};
function paragraphProperties(p: Paragraph): string {
  let out = "";
  if (p.style) out += `<w:pStyle w:val="${p.style}"/>`;
  if (p.keepNext) out += "<w:keepNext/>";
  if (p.keepLines) out += "<w:keepLines/>";
  if (p.pageBreakBefore) out += "<w:pageBreakBefore/>";
  if (p.frame) out += `<w:framePr w:w="${twips(p.frame.widthPt)}" w:wrap="none" w:hAnchor="text" w:vAnchor="text" w:x="${twips(p.frame.leftPt)}" w:y="${twips(p.frame.topPt)}"/>`;
  if (p.borders) out += `<w:pBdr>${p.borders}</w:pBdr>`;
  if (p.shading) out += p.shading;
  if (p.tabs?.length) out += `<w:tabs>${p.tabs.map(tab => `<w:tab w:val="${tab.val}" w:pos="${twips(tab.pos)}"/>`).join("")}</w:tabs>`;
  const spacing = [
    p.beforePt !== undefined ? `w:before="${twips(p.beforePt)}"` : "",
    p.afterPt !== undefined ? `w:after="${twips(p.afterPt)}"` : "",
    p.lineExactPt !== undefined ? `w:line="${twips(p.lineExactPt)}" w:lineRule="exact"` : p.lineHeight !== undefined ? `w:line="${Math.round(p.lineHeight * 240)}" w:lineRule="auto"` : ""
  ].filter(Boolean).join(" ");
  if (spacing) out += `<w:spacing ${spacing}/>`;
  const left = Math.max(0, p.leftPt ?? 0), right = p.rightPt ?? 0, hanging = p.hangingPt ?? 0, first = p.firstLinePt ?? 0;
  if (left || right || hanging || first || p.ownLeft || p.ownFirst) {
    // Word takes the characters over the points, so a paragraph's own points need a style's characters taken off.
    const characters = (name: string, value: number | undefined, own: boolean | undefined) => value ? ` w:${name}Chars="${Math.round(value * 100)}"` : own ? ` w:${name}Chars="0"` : "";
    out += `<w:ind${characters("left", p.leftChars, p.ownLeft)}${left || p.ownLeft ? ` w:left="${twips(left)}"` : ""}${characters("right", p.rightChars, p.ownLeft && right > 0)}${right ? ` w:right="${twips(right)}"` : ""}`
      + `${(p.firstLineChars ?? 0) < 0 ? characters("hanging", -p.firstLineChars!, false) : characters("firstLine", p.firstLineChars, p.ownFirst)}${hanging ? ` w:hanging="${twips(hanging)}"` : first || p.ownFirst ? ` w:firstLine="${twips(first)}"` : ""}/>`;
  }
  if (p.align && (p.align !== "left" || p.alignLeft)) out += `<w:jc w:val="${p.align === "justify" ? "both" : p.align}"/>`;
  if (p.outlineLevel !== undefined) out += `<w:outlineLvl w:val="${p.outlineLevel}"/>`;
  return out ? `<w:pPr>${out}</w:pPr>` : "";
}

/**
 * The opening of a block's first paragraph: a question's number standing in the number column, its text after a tab
 * that lines it up with the lines below, and words that run on into the text, such as 【答案】 or a citation.
 */
/** What opens a question's first paragraph: its number in a column `slot` wide, `fromPt` from the margin, and words after it. */
type Lead = { number?: string; slot: number; words?: string; fromPt?: number };
/** Where a run of blocks stands: how far in from the left, the style its paragraphs take, and their opening. */
type Place = {
  leftPt: number; width: number; style?: string; optionStyle?: string; inCell?: boolean;
  /** Where the paragraphs' own indents and tab stops count from, when not from `leftPt`: a stem's start under its number. */
  zeroPt?: number;
  /** A frame's blocks, which keep no space of their own above the first and under the last. */
  inFrame?: boolean;
  lead?: Lead; inQuestion?: boolean; keepLines?: boolean;
  /** The blocks, from and up to, that stay on the page with the block after them. */
  keep?: [number, number];
  /** The question region the blocks fill, where plain pictures share rows. */
  region?: string;
  /** The words of a cell in the middle, where a paragraph has no place of its own. */
  centred?: boolean;
  /** The bracket to answer in, at the right end of the last line of one of the blocks. */
  bracket?: { text: string; block: number; letters?: string };
};

/**
 * What only the laid out paper tells, by id: the page each heading is on, as the paper's contents lists them (Word writes
 * its own as it updates the contents), and how many columns each break to a later column goes on by, none where the text
 * already reaches it.
 */
export type DocxLaidOut = Record<string, number>;
/** What the solutions collected at the end are listed as in the contents. */
export const DOCX_SOLUTIONS_ID = "solutions-at-end";

/** A DOCX contains structured Word content, never screenshots or HTML import instructions. */
export async function createChalkLeeDocx(archive: ChalkLeeArchive, options: DocxExportOptions, readImage: ImageReader, laidOut: DocxLaidOut = {}): Promise<Uint8Array> {
  // A student version leaves its worked questions room to write in, even where the document holds none.
  // A question of a framed class is written in its frame, as a box numbered by its title (例1).
  const { document, columnContents } = chalkLeeClassFramesAsBoxes(studentAnswerSpace(archive.document, options).document);
  const zip = new JSZip(), body = document.appearance.body;
  const fontPt = body.fontSizePt;
  const relationships: string[] = [], contentTypes = new Map<string, string>();
  let drawingId = 0;
  const relate = (type: string, target: string, external = false) => {
    const id = `rId${relationships.length + 1}`;
    relationships.push(`<Relationship Id="${id}" Type="${relType(type)}" Target="${xml(target)}"${external ? ' TargetMode="External"' : ""}/>`);
    return id;
  };
  const page = document.appearance.page;
  const { width: pageWidth, height: pageHeight } = chalkLeePageSize(page);
  const contentWidth = (pageWidth - page.marginsPt.left - page.marginsPt.right - ((page.columnCount ?? 1) - 1) * (page.columnGapPt ?? 24)) / (page.columnCount ?? 1);
  const pageTextHeight = pageHeight - page.marginsPt.top - page.marginsPt.bottom;
  // Runs of the body set in columns, each a section of its own in Word, marked in the body as it is written.
  const columnRuns: ChalkLeeColumns[] = [], newPageRuns = new Set<number>();
  const columnsMark = (index: number | "end") => `\u0001columns:${index}\u0001`;
  // A title across the columns is a section of its own too, in one; Word evens out the columns above it, as the paper does.
  const titleRuns = chalkLeeTitleAcross(page) ? chalkLeeTitleRunsIn(document.content.content) : [];

  type Embedded = { id: string; width: number; height: number };
  const images = new Map<string, Embedded>();
  const embed = async (key: string, data: Uint8Array, mediaType: string) => {
    let embedded = images.get(key);
    if (embedded) return embedded;
    const prepared = await readImage(data, mediaType);
    const extension = ({ "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif", "image/svg+xml": "svg" } as Record<string, string>)[prepared.mediaType];
    if (!extension || !(prepared.width > 0 && prepared.height > 0)) throw new Error("这份文档中有无法导出的图片，请替换后重试。");
    const target = `media/image${images.size + 1}.${extension}`;
    zip.file(`word/${target}`, prepared.data);
    contentTypes.set(extension, prepared.mediaType);
    embedded = { id: relate("image", target), width: prepared.width * .75, height: prepared.height * .75 };
    images.set(key, embedded);
    return embedded;
  };
  type Placed = { embedded: Embedded; width: number; height: number; alt: string };
  const placed = (embedded: Embedded, attrs: { widthPt?: number; heightPt?: number; alt?: string }, room = contentWidth): Placed => {
    const width = attrs.widthPt ?? (attrs.heightPt ? attrs.heightPt * embedded.width / embedded.height : Math.min(embedded.width, room));
    return { embedded, width, height: attrs.heightPt ?? width * embedded.height / embedded.width, alt: attrs.alt ?? "" };
  };
  // Embed only referenced pictures; missing pictures fail the export without writing a partial document.
  const placeImage = async (attrs: ChalkLeeImageAttrs): Promise<Placed> => {
    const drawing = attrs.redraw?.svg ?? (attrs.svgText && imageSvgWithText(new TextDecoder().decode(archive.assets[attrs.assetId]), attrs.svgText));
    if (drawing) {
      // It takes the original picture's place. Pictures are drawn at twice their size, so ask for twice the size on
      // the page, which makes lines and letters sharp enough to print.
      const size = chalkLeeRedrawAtWidth(drawing);
      const widthPt = attrs.widthPt ?? (attrs.heightPt ? attrs.heightPt * size.width / size.height : Math.min(size.width * .75, contentWidth));
      const { svg } = chalkLeeRedrawAtWidth(drawing, widthPt / 72 * 96 * 2);
      const data = new TextEncoder().encode(chalkLeeGraphicSvgFile(svg));
      return placed(await embed(`redraw:${attrs.id}`, data, "image/svg+xml"), { ...attrs, widthPt });
    }
    const asset = archive.manifest.assets.find(asset => asset.id === attrs.assetId), data = archive.assets[attrs.assetId];
    if (!asset || !data) throw new Error(`图片“${attrs.alt || attrs.assetId}”缺失，请补齐后再导出。`);
    return placed(await embed(attrs.assetId, data, asset.mediaType), attrs);
  };
  const picture = (image: Placed, id: number) => {
    const cx = Math.round(image.width * 12700), cy = Math.round(image.height * 12700);
    return `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="图片 ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${image.embedded.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
  };
  const inlineDrawing = (image: Placed) => {
    const cx = Math.round(image.width * 12700), cy = Math.round(image.height * 12700), id = ++drawingId;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="图片 ${id}" descr="${xml(image.alt)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>${picture(image, id)}</wp:inline></w:drawing></w:r>`;
  };
  /** A picture the words flow around, as on the paper: Word's square wrapping, beside the paragraph it stands at. */
  const floatingDrawing = (image: Placed, side: "left" | "right" | "center", leftPt: number | undefined, topPt: number) => {
    const cx = Math.round(image.width * 12700), cy = Math.round(image.height * 12700), id = ++drawingId;
    const across = side === "center" ? "<wp:align>center</wp:align>" : leftPt === undefined ? "<wp:align>right</wp:align>" : `<wp:posOffset>${Math.round(leftPt * 12700)}</wp:posOffset>`;
    const gap = 12 * 12700, below = 6 * 12700;
    return `<w:r><w:drawing><wp:anchor distT="0" distB="${below}" distL="${side === "right" ? gap : 0}" distR="${side === "left" ? gap : 0}" simplePos="0" relativeHeight="${251658240 + id}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="0"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column">${across}</wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>${Math.round(topPt * 12700)}</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>${side === "center" ? "<wp:wrapTopAndBottom/>" : `<wp:wrapSquare wrapText="${side === "right" ? "left" : "right"}"/>`}<wp:docPr id="${id}" name="图片 ${id}" descr="${xml(image.alt)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>${picture(image, id)}</wp:anchor></w:drawing></w:r>`;
  };
  // A drawing goes to Word as the picture it prints as, at its share of the text width.
  const graphicPlaced = async (attrs: ChalkLeeGraphicNode["attrs"], width: number): Promise<Placed> => {
    // Give the picture the viewBox's size, so it keeps its proportions when drawn as PNG.
    const file = chalkLeeGraphicSvgFile(chalkLeeStaticGraphicSvg(attrs)).replace(/^<svg\b([^>]*)>/i, (tag, attributes: string) => {
      const box = attributes.match(/\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
      return box ? `<svg${attributes.replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/gi, "")} width="${box[1]}" height="${box[2]}">` : tag;
    });
    const data = new TextEncoder().encode(file);
    return placed(await embed(`graphic:${attrs.id}`, data, "image/svg+xml"), { widthPt: width * (attrs.widthPercent ?? 100) / 100, alt: attrs.alt ?? attrs.caption });
  };
  const graphic = async (attrs: ChalkLeeGraphicNode["attrs"], width: number) => inlineDrawing(await graphicPlaced(attrs, width));

  const bodyFaces = docxRunFonts(body.fontFamilies);
  // Words set bold take the look the document gives them, in running text: a heading's are bold as they are.
  const strongLook = document.appearance.styles?.strong;
  const strongMarks: ChalkLeeMark[] | null = strongLook && Object.keys(strongLook).length ? [
    ...strongLook.fontWeight === "normal" ? [] : [{ type: "bold" as const }],
    { type: "textStyle", attrs: { ...strongLook.fontFamilies?.length ? { fontFamily: strongLook.fontFamilies.join(", ") } : {}, ...strongLook.color ? { color: strongLook.color } : {}, ...strongLook.background ? { backgroundColor: strongLook.background } : {} } }
  ] : null;
  let inHeading = false;
  const withStrongLook = (marks: ChalkLeeMark[] | undefined) => strongMarks && !inHeading && marks?.some(mark => mark.type === "bold")
    ? [...strongMarks, ...marks.filter(mark => mark.type !== "bold")] : marks;
  const run = (text: string, marks: ChalkLeeMark[] = [], own: string[] = [], around = bodyFaces) => {
    if (!text) return "";
    const properties = [...own, ...marks.flatMap(mark => {
      switch (mark.type) {
        case "bold": return ["<w:b/>"];
        case "italic": return ["<w:i/>"];
        case "underline": return [`<w:u w:val="${chalkLeeIsWavy(mark) ? "wave" : "single"}"/>`];
        case "strike": return ["<w:strike/>"];
        case "superscript": case "subscript": return [`<w:vertAlign w:val="${mark.type}"/>`];
        case "textStyle": {
          const { fontFamily, fontSizePt, color: foreground, backgroundColor, fontWeight, emphasis } = mark.attrs;
          return [
            fontFamily ? docxInlineRunFonts(fontFamily, around) : "",
            // "Not bold" turns off the bold a heading's style gives it.
            ...(fontWeight === "normal" ? ['<w:b w:val="0"/>', '<w:bCs w:val="0"/>'] : []),
            ...(fontSizePt ? [`<w:sz w:val="${Math.round(fontSizePt * 2)}"/>`, `<w:szCs w:val="${Math.round(fontSizePt * 2)}"/>`] : []),
            foreground ? `<w:color w:val="${color(foreground)}"/>` : "",
            backgroundColor ? `<w:shd w:val="clear" w:color="auto" w:fill="${color(backgroundColor, "FFFFFF")}"/>` : "",
            emphasis === "dot" ? '<w:em w:val="dot"/>' : ""
          ];
        }
        default: return [];
      }
    })];
    const content = text.split(/(\n|\t)/).map(part => part === "\n" ? "<w:br/>" : part === "\t" ? "<w:tab/>" : part ? `<w:t xml:space="preserve">${xml(part)}</w:t>` : "").join("");
    const result = `<w:r>${runProperties(properties)}${content}</w:r>`;
    const link = marks.find(mark => mark.type === "link");
    return link?.type === "link" && /^(https?:|mailto:)/i.test(link.attrs.href)
      ? `<w:hyperlink r:id="${relate("hyperlink", link.attrs.href, true)}">${result}</w:hyperlink>` : result;
  };
  const TAB = "<w:r><w:tab/></w:r>";
  /** A fill-in line as Word papers write it, in underscores: an editor sees it, and the number of a cloze blank sits in it. */
  const blankRuns = (attrs: Extract<ChalkLeeInlineNode, { type: "blank" }>["attrs"]) => {
    // A box or a circle prints as a bordered character cell; Word has no round border, so a circle without
    // writing is the ○ character itself.
    if (attrs.shape === "circle" && !attrs.label) return run("○", [{ type: "textStyle", attrs: { fontSizePt: fontPt * 1.4 } }]);
    if (attrs.shape) return run(attrs.label ?? "　", [], ['<w:bdr w:val="single" w:sz="6" w:space="0" w:color="000000"/>']);
    const label = attrs.label ?? "", count = Math.max(4, Math.round((attrs.widthPt ?? 60) / (fontPt * .5)) - docxTextWidthEm(label) * 2);
    const left = Math.max(2, Math.floor(count / 2)), right = Math.max(2, Math.ceil(count / 2));
    return run(label ? "_".repeat(left) + label + "_".repeat(right) : "_".repeat(Math.max(4, Math.round(count))));
  };
  // The teacher's answers printed in the questions themselves, on a teacher's paper with answers under each question:
  // in their colour, the answer under such a question then left out.
  const inStem = document.appearance.answersInStem && options.answers !== false && options.solutionPlacement !== "end" ? document.appearance.answersInStem : null;
  const ink: ChalkLeeMark[] = [{ type: "textStyle", attrs: { color: inStem?.color ?? CHALKLEE_ANSWER_IN_STEM_COLOR } }];
  const blankAnswers = new Map<ChalkLeeInlineNode, ChalkLeeInlineNode[]>(), answersTaken = new Set<unknown>();
  // A line in the explanation keeps the words it was made from: the teacher's paper prints them on it.
  if (options.answers !== false) chalkLeeBlanksWithOwnAnswers(document.content as never, (blank, answer) => blankAnswers.set(blank as never, answer as never));
  /** A line with its answer on it, as wide as the line or the answer with room on each side. */
  const blankAnswerRuns = async (attrs: Extract<ChalkLeeInlineNode, { type: "blank" }>["attrs"], answer: ChalkLeeInlineNode[], around: DocxFaces) => {
    const line: ChalkLeeMark = { type: "underline" };
    const side = "\u3000".repeat(Math.max(1, Math.round(((attrs.widthPt ?? 60) - await inlineWidthPt(answer)) / 2 / fontPt)));
    return run(side, [line]) + await inline(answer.map(part => part.type === "text" ? { ...part, marks: [...part.marks ?? [], line, ...ink] } : part), around) + run(side, [line]);
  };
  const boldAnswers = inStem?.fontWeight === "normal" ? [] : [{ type: "bold" as const }];
  /** A bracket printed away from the words, with the teacher's letters in it. */
  const bracketRuns = (bracket: { text: string; letters?: string }) => {
    const at = bracket.letters ? bracket.text.indexOf(bracket.letters) : -1;
    return at < 0 ? run(bracket.text) : run(bracket.text.slice(0, at)) + run(bracket.letters!, [...boldAnswers, ...ink]) + run(bracket.text.slice(at + bracket.letters!.length));
  };
  /** `around`: the faces of the paragraph the content stands in, for words that set one script by the other. */
  /** How 排版 writes a heading level's numbers apart from its words, as marks. */
  const numberWordMarks = (level: number): ChalkLeeMark[] => {
    const look = chalkLeeParagraphLook(document.appearance.styles, `h${level}`).number;
    if (!look) return [];
    const style = { ...(look.fontFamilies?.length ? { fontFamily: look.fontFamilies.join(", ") } : {}), ...(look.fontSizePt ? { fontSizePt: look.fontSizePt } : {}), ...(look.color ? { color: look.color } : {}), ...(look.fontWeight === "normal" ? { fontWeight: "normal" } : {}) };
    return [...look.fontWeight === "bold" ? [{ type: "bold" }] : [], ...look.italic ? [{ type: "italic" }] : [], ...look.underline ? [{ type: "underline" }] : [],
      ...Object.keys(style).length ? [{ type: "textStyle", attrs: style }] : []] as ChalkLeeMark[];
  };
  const inline = async (nodes: ChalkLeeInlineNode[] = [], around = bodyFaces): Promise<string> => {
    const parts: string[] = [];
    for (const node of nodes) {
      switch (node.type) {
        case "text": parts.push(run(node.text, withStrongLook(node.marks), [], around)); break;
        case "hardBreak": parts.push("<w:r><w:br/></w:r>"); break;
        case "mathInline": if (node.attrs.latex.trim()) parts.push(docxMath(node.attrs.latex)); break;
        case "imageInline": parts.push(inlineDrawing(await placeImage(node.attrs))); break;
        case "blank": { const answer = blankAnswers.get(node); parts.push(answer ? await blankAnswerRuns(node.attrs, answer, around) : blankRuns(node.attrs)); break; }
      }
    }
    return parts.join("");
  };
  /** About how wide a line of inline content comes out in Word; a line break makes it too wide for a row of choices. */
  const inlineWidthPt = async (nodes: ChalkLeeInlineNode[] = []): Promise<number> => {
    let width = 0;
    for (const node of nodes) {
      switch (node.type) {
        case "text": {
          const size = node.marks?.find(mark => mark.type === "textStyle")?.attrs as { fontSizePt?: number } | undefined;
          width += docxTextWidthEm(node.text, node.marks?.some(mark => mark.type === "bold")) * (size?.fontSizePt ?? fontPt);
          break;
        }
        case "mathInline": width += docxMathWidthEm(node.attrs.latex) * fontPt; break;
        case "imageInline": width += (await placeImage(node.attrs)).width + 2; break;
        case "blank": width += node.attrs.shape ? fontPt * 1.4 : Math.max(4 * fontPt * .5, node.attrs.widthPt ?? 60); break;
        case "hardBreak": return Infinity;
      }
    }
    return width;
  };
  const textOf = (nodes: ChalkLeeInlineNode[] = []) => nodes.map(node => node.type === "text" ? node.text : "").join("");

  // Pictures the words flow around wait for the next paragraph, which holds them: Word anchors a picture in one.
  let floats: string[] = [];
  // What the next paragraph opens with: the gap after a frame or before a question, instead of an empty paragraph,
  // and a question that starts a new page.
  let upcoming: { beforePt?: number; pageBreakBefore?: boolean } = {};
  /** Whether a kind's style sets its paragraphs in: one that stands elsewhere then says where it does. */
  const setIn = [...Object.values(document.appearance.styles?.paragraphs ?? {}).map(style => style.look), ...Object.values(document.appearance.boxStyles ?? {}).map(style => style.text)]
    .some(look => look && CHALKLEE_INDENTS.some(({ points, characters }) => look[points] || look[characters]));
  const p = (contents: string, props: Paragraph = {}) => {
    const anchored = floats.splice(0).join("");
    const next = upcoming; upcoming = {};
    const properties = { ...props, beforePt: props.beforePt ?? next.beforePt, pageBreakBefore: props.pageBreakBefore || next.pageBreakBefore };
    properties.ownLeft = setIn && (props.ownLeft || Boolean(props.leftPt));
    properties.ownFirst = setIn && (props.ownFirst || Boolean(props.hangingPt || props.firstLinePt));
    return `<w:p>${paragraphProperties(properties)}${anchored}${contents}</w:p>`;
  };
  const flushFloats = () => floats.length ? p("") : "";

  let orderedNumber = 0;
  // As on the paper, only question numbers stand in the leftmost column: a list starts where a stem's text does,
  // its marker hanging before the item's text.
  const listMarkerPt = fontPt * 1.75;
  const numbering = chalkLeeQuestionNumberLook(document.appearance.questionNumbering);
  const css = document.appearance.design?.css, styleTable = document.appearance.styles;
  const headingLooks = Array.from({ length: 6 }, (_, i) => docxIndentsInPoints(docxHeadingLook(css, styleTable, i + 1, fontPt), fontPt));
  const solutionLook = docxSolutionLook(css), bodyLineHeight = docxBodyLineHeight(css) ?? body.lineHeight;
  // Every kind of paragraph 排版 sets a look for is a Word style of its own, so it is changed in one place in Word too.
  const ownStyles = new Map<string, string>(), styleFaces = new Map(headingLooks.map((look, i) => [`Heading${i + 1}`, docxRunFonts(look.fontFamilies, bodyFaces)]));
  const styleLooks = new Map<string, DocxLook>(headingLooks.map((look, i) => [`Heading${i + 1}`, look]));
  const facesIn = (style: string | undefined) => styleFaces.get(style ?? "") ?? bodyFaces;
  // The headings the contents leads to, each under a bookmark; those left out of it take a style of their own, alike but
  // for its name, as Word lists the paragraphs in its heading styles when it updates the contents.
  const tocHeadings = document.appearance.tableOfContents ? chalkLeeDocumentHeadings(document) : [];
  const tocLeftOut = chalkLeeTocOmitted(tocHeadings);
  const tocOmitted = new Set(tocHeadings.filter((_, index) => tocLeftOut[index]).map(heading => heading.id));
  const bookmarks = new Map<string, string>();
  const bookmarked = (id: string, contents: string) => {
    if (!document.appearance.tableOfContents || tocOmitted.has(id)) return contents;
    const number = bookmarks.size + 1, name = `_Toc${String(number).padStart(9, "0")}`;
    bookmarks.set(id, name);
    return `<w:bookmarkStart w:id="${number}" w:name="${name}"/>${contents}<w:bookmarkEnd w:id="${number}"/>`;
  };
  const styleOf = (id: string, name: string, basedOn: string | undefined, look: DocxLook): string | undefined => {
    if (!Object.keys(look).length) return basedOn;
    if (!ownStyles.has(id)) {
      const resolved = docxIndentsInPoints(look, fontPt);
      ownStyles.set(id, styleXml(id, name, basedOn ?? "Normal", resolved, bodyFaces));
      styleLooks.set(id, resolved);
      styleFaces.set(id, docxRunFonts(look.fontFamilies, bodyFaces));
    }
    return id;
  };
  // Numbers, titles and labels keep their colours in character styles: an editor who wants them black changes one
  // style, not every question.
  const labelStyles = new Map<string, string>();
  const labelStyle = (name: string, look: DocxWords): string[] => {
    const properties = wordsProperties(look).join("");
    if (!properties) return [];
    const key = `${name}\n${properties}`;
    if (!labelStyles.has(key)) {
      const id = `ChalkLeeLabel${labelStyles.size + 1}`, same = [...labelStyles.keys()].filter(other => other.startsWith(`${name}\n`)).length;
      labelStyles.set(key, id);
      ownStyles.set(id, `<w:style w:type="character" w:customStyle="1" w:styleId="${id}"><w:name w:val="${xml(same ? `${name} ${same + 1}` : name)}"/><w:qFormat/><w:rPr>${runProperties(wordsProperties(look)).replace(/^<w:rPr>|<\/w:rPr>$/g, "")}</w:rPr></w:style>`);
    }
    return [`<w:rStyle w:val="${labelStyles.get(key)}"/>`];
  };
  const paragraphStyle = (role: unknown, inCell = false) => {
    const key = typeof role === "string" && role.trim() ? role.trim() : "";
    if (inCell && !key) {
      const body = docxParagraphLook(styleTable, "body", fontPt), words = docxCellLook(body);
      if (Object.keys(words).length < Object.keys(body).length) return styleOf("ChalkLeeCell", "表格文字", undefined, words);
    }
    const look = docxParagraphLook(styleTable, key ? `role.${key}` : "body", fontPt);
    return key ? styleOf(`ChalkLeeRole-${key.replace(/[^\w-]/g, "")}`, styleTable?.paragraphs?.[`role.${key}`]?.name ?? CHALKLEE_ROLE_NAMES[key] ?? key, undefined, look) : styleOf("ChalkLeeBody", "正文文字", undefined, look);
  };
  const PARTS = { stem: ["Stem", DOCX_STYLES.question, "题干"], option: ["Choice", DOCX_STYLES.option, "选项"], answer: ["Answer", DOCX_STYLES.solution, "答案"], analysis: ["Analysis", DOCX_STYLES.solution, "解析"] } as const;
  /** The words of questions written their own way, each a style of its own by how it looks. */
  const aloneStyles = new Map<string, number>();
  const partStyle = (category: unknown, part: keyof typeof PARTS, alone?: ChalkLeeQuestionOwnLook) => {
    const [id, base, name] = PARTS[part], kind = chalkLeeQuestionCategoryOf(category);
    // Answers the document marks in a colour (红字) keep it, whatever colour the question's words are in.
    const colouredAnswers = Boolean(solutionLook.text);
    const lookIn = (table: ChalkLeeStyleTable | undefined) => {
      const look = docxQuestionLook(table, kind, part);
      const fill = part === "answer" || part === "analysis" ? docxColor(table?.categories?.[String(kind)]?.solutionFill) : null;
      if (fill && !look.fill) look.fill = fill;
      if (colouredAnswers && (part === "answer" || part === "analysis") && !chalkLeeParagraphLooks(table, chalkLeeQuestionStyleKeys(kind, part)).color) delete look.color;
      return look;
    };
    const look = lookIn(styleTable), own = JSON.stringify(look) !== JSON.stringify(docxQuestionLook(styleTable, 1, part));
    const words = alone?.text ? lookIn(chalkLeeStyleTableForOwnLook(styleTable, kind, alone)) : look;
    if (JSON.stringify(words) !== JSON.stringify(look)) {
      const key = JSON.stringify([part, words]);
      if (!aloneStyles.has(key)) aloneStyles.set(key, [...aloneStyles.keys()].filter(other => other.startsWith(`["${part}"`)).length + 1);
      return styleOf(`ChalkLee${id}One${aloneStyles.get(key)}`, `${name}（单独 ${aloneStyles.get(key)}）`, base, words)!;
    }
    return styleOf(`ChalkLee${id}${own ? kind : ""}`, own ? `${chalkLeeCategoryName(styleTable, kind)}${name}` : name, base, look)!;
  };
  // A template can give the numbers more room, as its CSS says to the paper.
  const slotPt = chalkLeeQuestionNumberColumnPt(document.appearance.questionNumbering) ?? /^(\d+(?:\.\d+)?)pt$/.exec(chalkLeeCssDeclarations(document.appearance.design?.css, [":root"]).get("--design-number-slot")?.trim() ?? "")?.slice(1).map(Number)[0]
    ?? chalkLeeQuestionNumberSlotPt(document.appearance.questionNumbering);
  const subSlotPt = numbering.subStyle === "paren" ? 22 : 18;
  const paragraphProps = (attrs: Partial<ChalkLeeParagraphAttrs>, at: Place): Paragraph => {
    const zeroPt = attrs.listType ? at.leftPt : at.zeroPt ?? at.leftPt;
    const props: Paragraph = { style: at.style, leftPt: attrs.indentLeftPt == null ? at.leftPt : zeroPt + attrs.indentLeftPt, rightPt: attrs.indentRightPt, align: attrs.textAlign ?? (at.centred ? "center" : undefined),
      beforePt: attrs.spaceBeforePt, afterPt: attrs.spaceAfterPt, lineHeight: attrs.lineHeight, keepLines: at.keepLines };
    if (attrs.listType) {
      props.leftPt! += (at.inQuestion ? 0 : slotPt) + listMarkerPt;
      props.hangingPt = listMarkerPt;
    } else if (attrs.firstLineIndentPt) {
      if (attrs.firstLineIndentPt < 0) props.hangingPt = -attrs.firstLineIndentPt; else props.firstLinePt = attrs.firstLineIndentPt;
      props.firstLineChars = attrs.firstLineIndentChars;
    }
    // A line centred by hand stays in the middle, and an indent taken back to none is none.
    if (attrs.firstLineIndentPt === 0 || attrs.firstLineIndentPt == null && (attrs.textAlign === "center" || attrs.textAlign === "right")) props.ownFirst = true;
    if (attrs.indentLeftPt === 0) props.ownLeft = true;
    return props;
  };
  /** A hanging first line can reach stops before the left indent, unless a number or list marker occupies that space. */
  const tabStops = (attrs: Partial<ChalkLeeParagraphAttrs>, at: Place, props: Paragraph, numbered = false): NonNullable<Paragraph["tabs"]> => {
    if (!attrs.tabStops?.length) return [];
    const left = props.leftPt ?? 0, zeroPt = at.zeroPt ?? (numbered ? left : at.leftPt);
    const start = numbered || attrs.listType ? left : left - (props.hangingPt ?? 0);
    const look = props.style ? styleLooks.get(props.style) : undefined;
    const stops = lineTabStops(attrs.tabStops, props.align ?? look?.align, at.width - zeroPt - (props.rightPt ?? look?.rightPt ?? 0));
    return stops.map(stop => ({ val: stop.align ?? "left" as const, pos: zeroPt + stop.positionPt })).filter(tab => tab.pos > start + .5);
  };
  const listMarker = (attrs: Partial<ChalkLeeParagraphAttrs>) => {
    if (attrs.listType === "ordered") { orderedNumber = attrs.listStart ?? orderedNumber + 1; return run(`${orderedNumber}.\t`); }
    orderedNumber = 0;
    return attrs.listType === "bullet" ? run("•\t") : "";
  };
  /** The opening of a lead, and the indent it needs: a number hangs in its column, words run into the text. */
  const opening = (lead: Lead | undefined, at: Place): { runs: string; props: Paragraph; numbered: boolean } => {
    if (!lead) return { runs: "", props: {}, numbered: false };
    if (!lead.number) return { runs: lead.words ?? "", props: {}, numbered: false };
    return { runs: lead.number + TAB + (lead.words ?? ""), props: { leftPt: Math.max(at.leftPt, (lead.fromPt ?? 0) + lead.slot), hangingPt: lead.slot, firstLinePt: undefined }, numbered: true };
  };
  // Ignore spaces after a number, but keep an authored tab that advances to a paragraph stop beyond the number.
  const trimmedStart = (nodes: ChalkLeeInlineNode[] = [], keepTabs = false): ChalkLeeInlineNode[] => {
    const spaces = keepTabs ? /^[^\S\t]+/ : /^\s+/;
    const index = nodes.findIndex(node => node.type !== "text" || node.text.replace(spaces, ""));
    const first = nodes[index];
    if (index < 0) return [];
    return first.type === "text" ? [{ ...first, text: first.text.replace(spaces, "") }, ...nodes.slice(index + 1)] : nodes.slice(index);
  };

  const headingNumber = chalkLeeHeadingNumberer(document.appearance.headingNumbering);
  // Questions are numbered through the whole document, boxes included, as on the paper.
  const { places, frames, boxes, names } = chalkLeeQuestionNumbers(document.content.content, document.appearance);
  // The questions whose box's title opens their stem, with the title written as it prints.
  const titledQuestions = new Map<string, { text: string; runs: string; tagged: boolean }>();

  // Pictures of two neighbouring questions printed side by side, in one row after the second question's choices.
  const pairRows = new Map<string, { images: ChalkLeeImageAttrs[]; labels: string[] }>();
  const pairedImages = new Set<string>();
  {
    const found = new Map<string, { index: number; question: ChalkLeeQuestionNode; image: ChalkLeeImageAttrs }[]>();
    document.content.content.forEach((block, index) => {
      if (block.type !== "question" || block.attrs.sourceBlankId) return;
      const stem = block.content[0];
      if (stem?.type !== "questionStem") return;
      for (const node of stem.content) if (node.type === "image" && node.attrs.imagePairId) found.set(node.attrs.imagePairId, [...found.get(node.attrs.imagePairId) ?? [], { index, question: block, image: node.attrs }]);
    });
    for (const all of found.values()) {
      // As the paper shows it: two to four questions one after another, the longest such run of the row.
      let items: typeof all = [], current: typeof all = [];
      for (const item of all) {
        current = current.length && item.index === current[current.length - 1].index + 1 && current.length < 4 ? [...current, item] : [item];
        if (current.length > items.length) items = current;
      }
      if (items.length < 2) continue;
      const name = (question: ChalkLeeQuestionNode) => question.attrs.number.mode === "none" ? "" : question.attrs.number.mode === "fixed"
        ? question.attrs.number.label.trim().replace(/^[（(]\s*(.+?)\s*[)）]$/, "$1").replace(/(.)[.．、]$/, "$1") : String(places.get(question.attrs.id) ?? "");
      // Captioned as Word papers caption a question's picture, 第2题图, which no reader takes for a question's number.
      const caption = (label: string) => !label ? "" : /^\d+$/.test(label) ? `第${label}题图` : `${label}图`;
      pairRows.set(items[items.length - 1].question.attrs.id, { images: items.map(item => item.image), labels: items.map(item => caption(name(item.question))) });
      items.forEach(item => pairedImages.add(item.image.id));
    }
  }
  // Pictures placed free beside the question just before their own: anchored there, from that question's top.
  const liftedInto = new Map<string, ChalkLeeImageAttrs[]>();
  const liftedImages = new Set<string>();
  document.content.content.forEach((block, index) => {
    const before = document.content.content[index - 1];
    if (!before || (before.type !== "question" && before.type !== "questionGroup") || (block.type !== "question" && block.type !== "questionGroup")) return;
    const region = block.content[0];
    if (region?.type !== (block.type === "question" ? "questionStem" : "questionMaterial")) return;
    for (const node of region.content) {
      if (node.type !== "image" || !node.attrs.freeFloat || node.attrs.besideQuestionId !== before.attrs.id || !String(node.attrs.layout ?? "").startsWith("wrap-")) continue;
      liftedInto.set(before.attrs.id, [...liftedInto.get(before.attrs.id) ?? [], node.attrs]);
      liftedImages.add(node.attrs.id);
    }
  });
  // Queue each drawing on its own visible paragraph, even when the picture occurs later in the file.
  const anchoredAt = new Map<string, ChalkLeeImageAttrs[]>();
  const afterQuestion = new Map<string, ChalkLeeImageAttrs[]>();
  const shown = new Set<string>(), hidden = new Set<string>();
  const student = options.analysis === false && options.answers === false;
  const placements: { ownerId: string; attrs: ChalkLeeImageAttrs }[] = [];
  for (const root of document.content.content) {
    if (root.type === "paragraph") shown.add(root.attrs.id);
    if (root.type === "image" && root.attrs.freeFloat && root.attrs.pictureAnchor?.blockId) {
      placements.push({ ownerId: root.attrs.id, attrs: root.attrs });
    }
    if (root.type !== "question" && root.type !== "questionGroup") continue;
    const questions = [root, ...root.content.flatMap(part => part.type === "subQuestionList" ? part.content.filter(child => child.type === "question") : [])];
    for (const item of questions) {
      shown.add(item.attrs.id);
      for (const part of item.content) {
        const solution = part.type === "questionAnswer" || part.type === "questionAnalysis";
        const ids = solution && (options.solutionPlacement === "end" || (part.type === "questionAnswer" ? options.answers : options.analysis) === false) ? hidden : shown;
        if (solution || part.type === "optionGroup" || part.type === "answerLines") ids.add(part.attrs.id);
        if (part.type === "questionStem" || part.type === "questionMaterial" || solution) for (const child of part.content) {
          if (child.type === "paragraph") ids.add(child.attrs.id);
          if (!solution && child.type === "image" && child.attrs.freeFloat && (child.attrs.pictureAnchor || student && child.attrs.studentAnchor)) {
            placements.push({ ownerId: root.attrs.id, attrs: child.attrs });
          }
        }
      }
    }
  }
  for (const { ownerId, attrs } of placements) {
    const normal = attrs.pictureAnchor;
    const fallback = normal?.blockId && hidden.has(normal.blockId);
    const anchor = (fallback || student) && attrs.studentAnchor || normal;
    if (!anchor) continue;
    const missing = anchor.blockId && !shown.has(anchor.blockId);
    // If a body picture loses its reference it can still print at its own insertion point.
    if (missing && ownerId === attrs.id) continue;
    const target = missing && fallback ? afterQuestion : anchoredAt;
    const id = !missing && anchor.blockId || ownerId;
    target.set(id, [...target.get(id) ?? [], { ...attrs, pictureAnchor: missing ? { ...anchor, offsetPt: 0 } : anchor }]);
    liftedImages.add(attrs.id);
  }
  const anchorPictures = async (id: string, width: number, table = anchoredAt) => {
    for (const attrs of table.get(id) ?? []) {
      const { side, offsetPt, insetPt } = attrs.pictureAnchor!;
      const image = await placeImage(attrs);
      const inset = Math.min(insetPt, Math.max(0, width - image.width));
      const left = side === "left" ? inset : inset ? width - image.width - inset : undefined;
      floats.push(floatingDrawing(image, side, left, Math.min(offsetPt, Math.max(0, pageTextHeight - image.height))));
    }
    table.delete(id);
  };
  /** Pictures that sit side by side on the paper by themselves: consecutive plain pictures of one region that fit a row. */
  const rowWidth = contentWidth - 24;
  const rowable = (node: ChalkLeeBlockNode): node is Extract<ChalkLeeBlockNode, { type: "image" }> => node.type === "image" && node.attrs.layout == null && !node.attrs.imagePairId
    && (node.attrs.textAlign == null || node.attrs.textAlign === "center") && node.attrs.spaceBeforePt == null && node.attrs.spaceAfterPt == null
    && !(Number(node.attrs.heightPt) > pageTextHeight - 18) && Number.isFinite(node.attrs.widthPt) && node.attrs.widthPt! > 0 && node.attrs.widthPt! <= rowWidth;
  const imageRow = async (row: ChalkLeeImageAttrs[], at: Place) => {
    const pictures = await Promise.all(row.map(placeImage));
    // The paper's 12pt between pictures: one space, opened up.
    const gap = `<w:r><w:rPr><w:spacing w:val="${twips(12 - fontPt * .25)}"/></w:rPr><w:t xml:space="preserve"> </w:t></w:r>`;
    return p(pictures.map(inlineDrawing).join(gap), { style: at.style, leftPt: at.leftPt, align: "center" });
  };

  type WrappedPicture = { side: "left" | "right"; width: number; remaining: number; free?: boolean };
  const clearPicture = '<w:r><w:br w:type="textWrapping" w:clear="all"/></w:r>';
  const inColumns = (page.columnCount ?? 1) > 1;
  /** A break before a block that already starts it on a new page or in a column of its own. */
  const startsAnew = (node: ChalkLeeBlockNode) => node.type === "pageBreak" && (inColumns || !startsChalkLeeColumn(node));
  const startsPage = (node: Question) => {
    const style = document.appearance.questionStyles[node.attrs.styleRef ?? document.appearance.defaults.questionStyleRef];
    const category = chalkLeeQuestionCategoryOf(node.attrs.category);
    return style?.breakBefore === "page" || chalkLeeParagraphLook(styleTable, `q.${category}`).pageBreakBefore === true;
  };
  /** In Word each step is still an editable paragraph. A shared tab stop puts its sign at the same position
   * even when the widths of the words or equations on the left differ from the estimates here. */
  type AlignedLine = { before: ChalkLeeInlineNode[]; after: ChalkLeeInlineNode[]; stop: number };
  const alignedLines = async (nodes: readonly ChalkLeeBlockNode[], at: Place) => {
    const result = new Map<number, AlignedLine>();
    for (const group of chalkLeeEqualsGroups(nodes)) {
      const lines: [number, Omit<AlignedLine, "stop">][] = [];
      let stop = 0, room = at.width;
      for (const { index, place, role } of group) {
        const node = nodes[index];
        if (node.type !== "paragraph" && node.type !== "blockMath") continue;
        const attrs: Partial<ChalkLeeParagraphAttrs> = node.type === "paragraph" ? node.attrs : {};
        const content: ChalkLeeInlineNode[] = node.type === "paragraph" ? node.content ?? [] : [{ type: "mathInline", attrs: { latex: node.attrs.latex } }];
        // A tab the teacher wrote has a stop of its own.
        if (content.some(part => part.type === "text" && part.text.includes("\t"))) break;
        const [before, after] = chalkLeeEqualsSplit(role === "step" ? trimmedStart(content) : content, place);
        const lead = !index && node.type === "paragraph" ? at.lead : undefined;
        const label = (lead?.words ?? "").replace(/<[^>]+>/g, "");
        const left = Math.max(at.leftPt + (attrs.indentLeftPt ?? 0), (lead?.fromPt ?? 0) + (lead?.slot ?? 0));
        const width = left + Math.max(0, attrs.firstLineIndentPt ?? 0) + docxTextWidthEm(label) * fontPt + await inlineWidthPt(before);
        stop = Math.max(stop, width + fontPt * .6);
        room = Math.min(room, at.width - (attrs.indentRightPt ?? 0));
        lines.push([index, { before, after }]);
      }
      // For an unusually long left side keep the original formula whole and let Word wrap it.
      if (lines.length === group.length && stop < room - fontPt * 2) {
        for (const [index, line] of lines) result.set(index, { ...line, stop });
      }
    }
    return result;
  };
  const alignedRuns = async (line: AlignedLine, style?: string) =>
    await inline(line.before, facesIn(style)) + TAB + await inline(line.after, facesIn(style));
  const blocks = async (nodes: readonly ChalkLeeBlockNode[], at: Place, wrapChoices?: (picture: WrappedPicture) => void): Promise<string> => {
    const parts: string[] = [];
    let lead = at.lead;
    const aligned = await alignedLines(nodes, at);
    // A picture the words flow around, and about how much of its height the words beside it have not yet filled.
    let beside: WrappedPicture | undefined;
    const across = nodes === document.content.content ? titleRuns : [];
    for (let index = 0; index < nodes.length; index++) {
      const node = nodes[index];
      if (across.some(([, end]) => end === index)) parts.push(columnsMark("end"));
      if (across.some(([start]) => start === index)) {
        const run = columnRuns.push({ count: 1 }) - 1;
        // A title after a page break starts its section on the new page: a break inside the columns before it would leave them a line there.
        if (index > 1 && parts.at(-1) === PAGE_BREAK) { parts.pop(); newPageRuns.add(run); }
        parts.push(columnsMark(run));
      }
      if (beside) {
        // Words beside the picture take the width it leaves; other content goes below it.
        if (node.type === "paragraph") {
          const room = Math.max(fontPt * 4, at.width - at.leftPt - (node.attrs.indentLeftPt ?? 0) - beside.width);
          const lines = Math.max(1, Math.ceil(await inlineWidthPt(node.content) / room));
          beside.remaining -= lines * fontPt * 1.2 * (node.attrs.lineHeight ?? bodyLineHeight) + (node.attrs.spaceAfterPt ?? body.paragraphSpaceAfterPt ?? 0);
        } else beside.remaining = 0;
      }
      const keepNext = at.keep !== undefined && index >= at.keep[0] && index < at.keep[1] || undefined;
      const currentLead = lead;
      const open = opening(currentLead, at);
      const calculation = aligned.get(index);
      lead = undefined;
      // The paragraph that holds a numbered lead hangs the number in its column.
      const leading = (props: Paragraph): Paragraph => ({ ...props, ...open.props, keepNext: keepNext || props.keepNext });
      switch (node.type) {
        case "paragraph": {
          if (anchoredAt.has(node.attrs.id)) await anchorPictures(node.attrs.id, at.width);
          const content = open.numbered ? trimmedStart(node.content, Boolean(node.attrs.tabStops?.length)) : node.content;
          const props = paragraphProps(node.attrs, at);
          if (at.inFrame && index === 0) props.beforePt ??= 0;
          if (at.inFrame && index === nodes.length - 1) props.afterPt ??= 0;
          // Set in further, the first line takes the number hanging before it along, as on the paper.
          if (open.numbered && !node.attrs.listType && node.attrs.indentLeftPt != null) open.props.leftPt = Math.max(open.props.leftPt!, props.leftPt!);
          const style = at.style ?? paragraphStyle(node.attrs.role, at.inCell);
          props.style = style;
          if (props.align === "left" && style && styleLooks.get(style)?.align) props.alignLeft = true;
          const stops = tabStops(node.attrs, at, leading(props), open.numbered);
          if (stops.length) props.tabs = stops;
          let ending = "";
          if (at.bracket?.block === index) {
            const right = at.width - (node.attrs.indentRightPt ?? 0) - (beside?.side === "right" ? beside.width : 0), left = Math.max(at.leftPt, open.props.leftPt ?? 0);
            // On a line the words fill, the tab has nowhere to go and the bracket would start the next line at its left.
            const filled = await inlineWidthPt(content) % Math.max(1, right - left), room = (docxTextWidthEm(at.bracket.text) + 1) * fontPt;
            ending = (filled + room > right - left ? "<w:r><w:br/></w:r>" : "") + TAB + bracketRuns(at.bracket);
            // The number's own tab, which Word finds in the hanging indent, is said too for readers that do not.
            // Only the stops the words use: the bracket's own tab goes on to the right end.
            const used = (JSON.stringify(content ?? []).match(/\\t/g) ?? []).length;
            props.tabs = [...(open.numbered ? [{ val: "left" as const, pos: open.props.leftPt! }] : []), ...stops.slice(0, used).filter(tab => tab.pos < right), { val: "right", pos: right }];
          }
          if (calculation) {
            props.align = "left";
            props.alignLeft = true;
            props.tabs = [...(open.numbered ? [{ val: "left" as const, pos: open.props.leftPt! }] : []),
              { val: "left", pos: calculation.stop }, ...(props.tabs ?? []).filter(tab => tab.pos > calculation.stop)];
          }
          const words = calculation ? await alignedRuns(calculation, style) : await inline(content, facesIn(style));
          parts.push(p(open.runs + listMarker(node.attrs) + words + ending, leading(props)));
          break;
        }
        case "heading": {
          // Only body headings are numbered, as on the paper.
          const numbered = nodes === document.content.content ? headingNumber(node.attrs.level) : "";
          const label = numbered ? `${numbered}${/[、）.]$/.test(numbered) ? "" : " "}` : "";
          const props = paragraphProps(node.attrs, at);
          const style = `Heading${node.attrs.level}`, inBody = nodes === document.content.content;
          const stops = tabStops(node.attrs, at, leading({ ...props, style }), open.numbered);
          if (stops.length) props.tabs = stops;
          if (inBody && tocOmitted.has(node.attrs.id) && !ownStyles.has(`${style}Unlisted`)) ownStyles.set(`${style}Unlisted`, unlistedHeadingStyle(node.attrs.level));
          const numberMarks = numberWordMarks(node.attrs.level), typed = numbered || !numberMarks.length ? 0 : headingNumberPart(node);
          inHeading = true;
          const words = open.runs + run(label, numberMarks) + await inline(typed ? withLeadingMarks(node.content, typed, numberMarks) : node.content, facesIn(style));
          inHeading = false;
          parts.push(p(inBody ? bookmarked(node.attrs.id, words) : words, { ...props, ...open.props, style: inBody && tocOmitted.has(node.attrs.id) ? `${style}Unlisted` : style, keepNext: true, keepLines: true,
            alignLeft: !/^(left|undefined)$/.test(String(headingLooks[node.attrs.level - 1]?.align)) }));
          break;
        }
        case "image": {
          if (pairedImages.has(node.attrs.id) || liftedImages.has(node.attrs.id)) { if (open.runs) parts.push(p(open.runs, leading({ style: at.style, leftPt: at.leftPt }))); break; }
          if (node.attrs.freeFloat && node.attrs.pictureAnchor) {
            anchoredAt.set(node.attrs.id, [node.attrs]);
            await anchorPictures(node.attrs.id, at.width);
            if (index === 0) lead = at.lead;
            break;
          }
          // A picture with words after it in its region floats beside them; with none, it stands at its side. One placed
          // free of its region floats beside whatever comes next: the next paragraph written holds it.
          const flowing = nodes[index + 1]?.type === "paragraph" || Boolean(node.attrs.freeFloat);
          if ((node.attrs.layout === "wrap-left" || node.attrs.layout === "wrap-right") && flowing) {
            const side = node.attrs.layout === "wrap-left" ? "left" : "right", image = await placeImage(node.attrs);
            const room = Math.max(0, at.width - at.leftPt);
            if ((node.attrs.insetPt || node.attrs.offsetYPt) && image.width > room * .55 && room > 0) {
              image.height *= room * .55 / image.width;
              image.width = room * .55;
            }
            const inset = Math.min(node.attrs.insetPt ?? 0, Math.max(0, room * .78 - image.width));
            const top = Math.min(node.attrs.offsetYPt ?? 0, Math.max(0, pageTextHeight - image.height - 12));
            const left = side === "left" ? at.leftPt + inset : inset ? at.width - image.width - inset : undefined;
            floats.push(floatingDrawing(image, side, left, top));
            beside = { side, width: image.width + inset + 12, remaining: image.height + top + 6, free: Boolean(node.attrs.freeFloat) };
            // The number belongs to the first line of the stem, alongside the anchored picture.
            if (index === 0) lead = at.lead;
            break;
          }
          const align = node.attrs.layout === "wrap-left" ? "left" : node.attrs.layout === "wrap-right" ? "right" : node.attrs.textAlign;
          // Plain pictures of a question's region that fit side by side share a row, as on the paper.
          if (at.region && !open.runs && rowable(node)) {
            const row: ChalkLeeImageAttrs[] = [];
            let used = 0, next = index;
            while (next < nodes.length) {
              const candidate = nodes[next];
              if (!rowable(candidate)) break;
              const width = candidate.attrs.widthPt!;
              if (row.length && used + 12 + width > rowWidth) break;
              used += (row.length ? 12 : 0) + width; row.push(candidate.attrs); next++;
            }
            if (row.length > 1) { parts.push(await imageRow(row, at)); index = next - 1; break; }
          }
          const image = await placeImage(node.attrs);
          const inset = Math.min(node.attrs.insetPt ?? 0, Math.max(0, at.width - at.leftPt - image.width));
          const above = node.attrs.offsetYPt ? (node.attrs.spaceBeforePt ?? 0) + Math.min(node.attrs.offsetYPt, Math.max(0, pageTextHeight - image.height - 12)) : node.attrs.spaceBeforePt;
          const props = leading({ style: at.style, leftPt: at.leftPt, align, beforePt: above, afterPt: node.attrs.spaceAfterPt });
          if (align === "right") props.rightPt = inset;
          if (align === "left" && inset) {
            props.leftPt = (props.leftPt ?? 0) + inset;
            if (props.hangingPt) props.hangingPt += inset;
          }
          parts.push(p(open.runs + inlineDrawing(image), props));
          if (node.attrs.caption) parts.push(p(run(node.attrs.caption), { style: at.style, leftPt: at.leftPt, align: "center" }));
          break;
        }
        case "graphic": {
          if (open.runs) parts.push(p(open.runs, leading({ style: at.style, leftPt: at.leftPt })));
          // Beside the text after it, the paragraph after it holds it, as a picture the words flow around.
          if ((node.attrs.layout === "wrap-left" || node.attrs.layout === "wrap-right") && nodes[index + 1]?.type === "paragraph") {
            const side = node.attrs.layout === "wrap-left" ? "left" : "right", image = await graphicPlaced(node.attrs, at.width - at.leftPt);
            floats.push(floatingDrawing(image, side, side === "left" ? at.leftPt : undefined, 0));
            beside = { side, width: image.width + 12, remaining: image.height + 6, free: false };
            break;
          }
          parts.push(p(await graphic(node.attrs, at.width - at.leftPt), { style: at.style, leftPt: at.leftPt, align: node.attrs.textAlign ?? "center", keepNext }));
          if (node.attrs.caption) parts.push(p(run(node.attrs.caption), { style: at.style, leftPt: at.leftPt, align: "center" }));
          break;
        }
        case "blockMath":
          if (open.runs) parts.push(p(open.runs, leading({ style: at.style, leftPt: at.leftPt })));
          if (calculation) parts.push(p(await alignedRuns(calculation, at.style), {
            style: at.style, leftPt: at.leftPt, align: "left", alignLeft: true, tabs: [{ val: "left", pos: calculation.stop }], keepNext
          }));
          else parts.push(p(docxMath(node.attrs.latex, true), { style: at.style, leftPt: at.leftPt, align: standingFormulaAlign(node.attrs), keepNext }));
          break;
        case "pageBreak":
          if (!startsChalkLeeColumn(node)) parts.push(PAGE_BREAK);
          // A title across the columns stands in none.
          else if (inColumns && !across.some(([start]) => start === index + 1)) parts.push(columnBreaks(laidOut[node.attrs.id] ?? 1));
          break;
        case "divider": parts.push(p("", { leftPt: at.leftPt, borders: '<w:bottom w:val="single" w:sz="6" w:space="1" w:color="000000"/>' })); break;
        case "answerLines": {
          if (open.runs) parts.push(p(open.runs, leading({ style: at.style, leftPt: at.leftPt })));
          // Blank rows are the space for a worked answer; without room to write in, only rows with printed words stay.
          const rules = node.attrs.style === "blank" ? undefined : '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:between w:val="single" w:sz="4" w:space="0" w:color="000000"/>';
          for (const row of chalkLeeAnswerLineRows(node).content ?? []) {
            if (options.answerSpace === false && !outputSolutionHasContent(row)) continue;
            parts.push(p(await inline(row.content), { leftPt: at.leftPt, borders: rules, beforePt: 0, afterPt: 0, lineExactPt: node.attrs.spacingPt ?? 24 }));
          }
          break;
        }
        case "table": {
          const inStem = at.region === "questionStem" || at.region === "questionMaterial";
          let indent = inStem ? at.zeroPt ?? at.leftPt : at.leftPt;
          if (inStem && currentLead?.number && !currentLead.words) {
            parts.push(tableNumber(node, currentLead.number, indent, currentLead.slot, at.style));
            indent += currentLead.slot;
          } else if (open.runs) {
            // A citation or difficulty label shares the number's line above the table.
            parts.push(p(open.runs, leading({ style: at.style, leftPt: at.leftPt, keepNext: true })));
          }
          parts.push(await table(node, at.width, indent));
          // The words after a table keep a little apart from its last rule, as on the paper.
          upcoming = { ...upcoming, beforePt: Math.max(upcoming.beforePt ?? 0, 6) };
          break;
        }
        case "box": {
          const first = node.content[0];
          const breakBefore = index > 0 && !startsAnew(nodes[index - 1])
            && (first?.type === "question" || first?.type === "questionGroup") && startsPage(first);
          parts.push(await box(node, at.width, breakBefore));
          break;
        }
        case "question": case "questionGroup": {
          parts.push(await question(node, at.width, { pageBreak: index > 0 && !startsAnew(nodes[index - 1]) && startsPage(node) }));
          break;
        }
      }
    }
    if (lead) {
      const open = opening(lead, at);
      if (open.runs) parts.push(p(open.runs, { ...open.props, style: at.style }));
    }
    if (across.some(([, end]) => end === nodes.length)) parts.push(columnsMark("end"));
    // Only the stem's own choices can continue alongside its picture, with room for a readable row.
    if (beside && beside.remaining > fontPt / 2) {
      if (wrapChoices && at.width - at.leftPt - beside.width >= Math.max(at.width / 2, 12 * fontPt)) wrapChoices(beside);
      // A free picture is not cleared: what follows goes around it, as on the paper.
      else if (!beside.free) return parts.join("").replace(/<\/w:p>(?![\s\S]*<\/w:p>)/, clearPicture + "</w:p>");
    }
    return parts.join("");
  };
  /** A cell's own content: its pictures anchored inside it, and the paragraph Word wants it to end with. */
  const cellContent = async (render: () => Promise<string>) => {
    const outer = floats, next = upcoming;
    floats = []; upcoming = {};
    let contents = await render();
    contents += flushFloats();
    floats = outer; upcoming = next;
    return contents && !contents.endsWith("</w:tbl>") ? contents : `${contents}<w:p/>`;
  };
  // The tables in the document's look, as the paper draws them (tables.css): lines of its colour, near-black unless
  // coloured, Word's black for the standard grid; a header and every other row on pale shades; header words bold,
  // through a table style's first row and column so each run keeps its own properties.
  const tableMain = `#${docxColor(chalkLeeCssDeclarations(document.appearance.design?.css, [":root"]).get("--design-primary")) ?? "113264"}`;
  // A table's look: its own, or the document's.
  const tableLookOf = (node: ChalkLeeTableNode) => {
    const style = chalkLeeTableStyleShown(node.attrs.style, document.appearance.tableStyle);
    const look = chalkLeeTableLook(style, tableMain);
    return { ...look, edge: style.color || look.bold ? color(look.line) : "000000", markedHeader: (look.bold || look.filled) && (look.headerRow || look.headerColumn) };
  };
  type TableLook = ReturnType<typeof tableLookOf>;
  // Keep the number editable beside the first row, outside the table's grid and repeating headers.
  // Word anchors a frame to the next paragraph. Give that paragraph only the space before the
  // question (at least one twip), and keep it with the table even across a page or column break.
  const tableNumber = (node: ChalkLeeTableNode, number: string, leftPt: number, widthPt: number, style?: string) => {
    const gap = Math.max(1 / 20, upcoming.beforePt ?? 0);
    const anchor = p("", { keepNext: true, beforePt: 0, afterPt: 0, lineExactPt: gap });
    const padding = node.attrs.borderless ? 0 : tableLookOf(node).room?.[0] ?? 0;
    const topPt = gap + padding + Math.max(0, bodyLineHeight - 1) * fontPt * .6;
    return p(number, { style, frame: { leftPt, topPt, widthPt }, beforePt: 0, afterPt: 0,
      ownLeft: true, ownFirst: true, align: "left", alignLeft: true }) + anchor;
  };
  /** A line's width in Word's eighths of a point, as many times as wide as the look's usual as the style has it. */
  const tableWeight = (tableLook: TableLook, size: number) => Math.min(96, Math.max(2, Math.round((size === 4 && tableLook.weight !== 1 ? 6 : size) * tableLook.weight)));
  const tableEdge = (tableLook: TableLook, size: number) => `w:val="single" w:sz="${tableWeight(tableLook, size)}" w:space="0" w:color="${tableLook.edge}"`;
  const tableBorders = (tableLook: TableLook): Record<string, string> => {
    const wide = (size: number) => tableWeight(tableLook, size), thin = tableEdge(tableLook, 4), heavy = (size: number) => tableEdge(tableLook, size), none = 'w:val="nil"';
    if (tableLook.look === "threeLine") return { top: heavy(12), left: none, bottom: heavy(12), right: none, insideH: tableLook.rowLine ? `w:val="single" w:sz="${wide(4)}" w:space="0" w:color="${color(tableLook.rowLine)}"` : none, insideV: none };
    if (tableLook.look === "stripes") return { top: thin, left: none, bottom: thin, right: none, insideH: none, insideV: none };
    if (tableLook.look === "frame") {
      const fine = `w:val="single" w:sz="${wide(4)}" w:space="0" w:color="${color(tableLook.innerLine ?? tableLook.line)}"`;
      return { top: heavy(16), left: heavy(16), bottom: heavy(16), right: heavy(16), insideH: fine, insideV: fine };
    }
    const outer = tableLook.open ? none : thin;
    return { top: outer, left: outer, bottom: outer, right: outer, insideH: thin, insideV: thin };
  };
  // The table styles that set a header's words: bold, white on a dark ground, or both. Each written if used.
  const headerStyles = { ChalkLeeTableHeader: "ChalkLee Table Header", ChalkLeeTableFilledHeader: "ChalkLee Table Filled Header", ChalkLeeTableWhiteHeader: "ChalkLee Table White Header" } as const;
  const tableHeaders = new Set<keyof typeof headerStyles>();
  const tableHeaderStyle = (id: keyof typeof headerStyles) => {
    const words = `<w:rPr>${id === "ChalkLeeTableWhiteHeader" ? "" : "<w:b/><w:bCs/>"}${id === "ChalkLeeTableHeader" ? "" : '<w:color w:val="FFFFFF"/>'}</w:rPr>`;
    return `<w:style w:type="table" w:styleId="${id}"><w:name w:val="${headerStyles[id]}"/><w:basedOn w:val="TableNormal"/><w:tblPr/>`
      + `<w:tblStylePr w:type="firstRow">${words}</w:tblStylePr><w:tblStylePr w:type="firstCol">${words}</w:tblStylePr></w:style>`;
  };
  /** How a cell's words stand and are written: a header's own way is a style, so an editor changes them all in one place. */
  const headerWordStyles = new Map<string, string>();
  const cellPlace = (tableLook: TableLook, row: number, column: number): Pick<Place, "style" | "centred"> => {
    const head = (tableLook.headerRow && row === 0) || (tableLook.headerColumn && column === 0), words = head ? tableLook.headerWords : null;
    const centred = tableLook.centred === "all" || tableLook.centred === "header" && head;
    if (!words) return centred ? { centred } : {};
    const key = JSON.stringify(words);
    if (!headerWordStyles.has(key)) {
      const look = docxCellLook({ ...docxParagraphLook(styleTable, "body", fontPt), ...docxTableLook(words) }), same = headerWordStyles.size;
      headerWordStyles.set(key, styleOf(`ChalkLeeTableHeadWords${same ? same + 1 : ""}`, `表头文字${same ? ` ${same + 1}` : ""}`, undefined, look)!);
    }
    return { style: headerWordStyles.get(key), ...centred ? { centred } : {} };
  };
  /** A cell's own lines and shade in the look: the thin rule under three-line's and 斑马's header, a header's or band's ground. */
  const tableCell = (tableLook: TableLook, row: number, column: number) => {
    const head = (tableLook.headerRow && row === 0) || (tableLook.headerColumn && column === 0);
    const band = tableLook.stripeFill && !head && (tableLook.headerRow ? row >= 2 && row % 2 === 0 : row % 2 === 1);
    const sides = tableLook.look === "stripes" ? (tableLook.headerRow && row === 0 ? [`<w:bottom ${tableEdge(tableLook, 4)}/>`] : []) : tableLook.look === "threeLine"
      ? [...tableLook.headerRow && row === 0 ? [`<w:bottom ${tableEdge(tableLook, 6)}/>`] : [], ...tableLook.headerColumn && column === 0 ? [`<w:right ${tableEdge(tableLook, 6)}/>`] : []]
      : [];
    const fill = head ? tableLook.headerFill : band ? tableLook.stripeFill : null;
    return `${sides.length ? `<w:tcBorders>${sides.join("")}</w:tcBorders>` : ""}${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${color(fill)}"/>` : ""}`;
  };
  const table = async (node: ChalkLeeTableNode, width: number, indentPt = 0): Promise<string> => {
    const columns = Math.max(...node.content.map(row => row.content.reduce((n, cell) => n + (cell.attrs.colspan ?? 1), 0)));
    // Columns share the table's width as on screen: saved widths in proportion, otherwise by their content.
    const saved = node.attrs.columnWidthsPt?.length === columns && node.attrs.columnWidthsPt.every(value => Number.isFinite(value) && value > 0) ? node.attrs.columnWidthsPt : null;
    const content = chalkLeeAutoTableColumnWeights(node);
    const weights = saved ?? (content.length === columns ? content : Array.from({ length: columns }, () => 1));
    const tableWidth = Math.min(node.attrs.widthPt ?? width - indentPt, width - indentPt), total = weights.reduce((sum, value) => sum + value, 0);
    const widths = weights.map(value => tableWidth * value / total);
    const plain = node.attrs.borderless === true, tableLook = tableLookOf(node), edges = tableBorders(tableLook);
    const headerStyle = !tableLook.filled ? "ChalkLeeTableHeader" as const : tableLook.bold ? "ChalkLeeTableFilledHeader" as const : "ChalkLeeTableWhiteHeader" as const;
    if (!plain && tableLook.markedHeader) tableHeaders.add(headerStyle);
    const borders = ["top", "left", "bottom", "right", "insideH", "insideV"].map(side => `<w:${side} ${plain ? 'w:val="nil"' : edges[side]}/>`).join("");
    const spans = new Map<number, { remaining: number; colspan: number }>();
    const rows: string[] = [];
    for (const [rowIndex, row] of node.content.entries()) {
      const cells: string[] = []; let col = 0;
      const continuation = () => {
        const span = spans.get(col);
        if (!span) return false;
        cells.push(`<w:tc><w:tcPr><w:tcW w:w="${twips(widths.slice(col, col + span.colspan).reduce((a, b) => a + b, 0))}" w:type="dxa"/><w:gridSpan w:val="${span.colspan}"/><w:vMerge/>${plain ? "" : tableCell(tableLook, rowIndex, col)}</w:tcPr><w:p/></w:tc>`);
        span.remaining--; if (!span.remaining) spans.delete(col);
        col += span.colspan; return true;
      };
      for (const cell of row.content) {
        while (continuation()) { /* Skip columns occupied by a vertical merge. */ }
        const colspan = cell.attrs.colspan ?? 1, cellWidth = widths.slice(col, col + colspan).reduce((a, b) => a + b, 0);
        const rowspan = cell.attrs.rowspan ?? 1;
        if (rowspan > 1) spans.set(col, { remaining: rowspan - 1, colspan });
        const contents = await cellContent(() => blocks(cell.content, { leftPt: 0, width: cellWidth - 10.8, inCell: true, ...plain ? {} : cellPlace(tableLook, rowIndex, col) }));
        cells.push(`<w:tc><w:tcPr><w:tcW w:w="${twips(cellWidth)}" w:type="dxa"/>${colspan > 1 ? `<w:gridSpan w:val="${colspan}"/>` : ""}${rowspan > 1 ? '<w:vMerge w:val="restart"/>' : ""}${plain ? "" : tableCell(tableLook, rowIndex, col)}<w:vAlign w:val="center"/></w:tcPr>${contents}</w:tc>`);
        col += colspan;
      }
      while (continuation()) { /* Merged cells may finish the row. */ }
      const rowProps = `${row.attrs.repeatAsHeader ? "<w:tblHeader/>" : ""}${row.attrs.heightPt ? `<w:trHeight w:val="${twips(row.attrs.heightPt)}" w:hRule="atLeast"/>` : ""}`;
      rows.push(`<w:tr>${rowProps ? `<w:trPr>${rowProps}</w:trPr>` : ""}${cells.join("")}</w:tr>`);
    }
    const boldRow = !plain && tableLook.markedHeader && tableLook.headerRow, boldColumn = !plain && tableLook.markedHeader && tableLook.headerColumn;
    const lookValue = ((boldRow ? 0x20 : 0) | (boldColumn ? 0x80 : 0) | 0x600).toString(16).toUpperCase().padStart(4, "0");
    // A narrower table centred or on the right: across the page by Word's own alignment, within an indented part of a
    // question by its indent, which Word's alignment would not keep to.
    const align = node.attrs.align === "center" || node.attrs.align === "right" ? node.attrs.align : null, room = width - indentPt - tableWidth;
    const shift = align && room > .5 ? (align === "center" ? room / 2 : room) : 0;
    const margins = !plain && tableLook.room ? `<w:tblCellMar>${([["top", 0], ["left", 1], ["bottom", 0], ["right", 1]] as const).map(([side, which]) => `<w:${side} w:w="${twips(tableLook.room![which])}" w:type="dxa"/>`).join("")}</w:tblCellMar>` : "";
    const place = shift && !indentPt ? `<w:jc w:val="${align}"/>` : "", offset = indentPt + (indentPt ? shift : 0);
    return `<w:tbl><w:tblPr>${boldRow || boldColumn ? `<w:tblStyle w:val="${headerStyle}"/>` : ""}<w:tblW w:w="${twips(widths.reduce((a, b) => a + b, 0))}" w:type="dxa"/>${place}${offset ? `<w:tblInd w:w="${twips(offset)}" w:type="dxa"/>` : ""}<w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/>${margins}<w:tblLook w:val="${lookValue}" w:firstRow="${boldRow ? 1 : 0}" w:lastRow="0" w:firstColumn="${boldColumn ? 1 : 0}" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr><w:tblGrid>${widths.map(w => `<w:gridCol w:w="${twips(w)}"/>`).join("")}</w:tblGrid>${rows.join("")}</w:tbl>`;
  };
  // A number in the paper's style and weight, and in the colour the document or its class chose; the blue the
  // application gives numbers until then is for reading on screen, and Word prints them black.
  type Numbered = { category?: unknown; ownLook?: ChalkLeeQuestionOwnLook };
  const numberTable = ({ category, ownLook }: Numbered) => ownLook ? chalkLeeStyleTableForOwnLook(styleTable, category as number | undefined, ownLook) : styleTable;
  /** Whose numbers a group's subquestions are drawn as: the paper's own (1), or the group's where they go on with 33, 34. */
  const subNumbers = (continued: boolean, group: Numbered): Numbered | null => continued && !isChalkLeeNumberedCategory(group.category) ? group : null;
  /** The room before a stem: more for a 普通题's number drawn as one piece, as on the paper. */
  const slotOf = (numbered: Numbered | null, slot: number) =>
    numbered && !isChalkLeeNumberedCategory(numbered.category) && chalkLeeOrdinaryNumbering(numberTable(numbered))?.badge ? chalkLeeQuestionNumberColumnPt(document.appearance.questionNumbering) ?? CHALKLEE_ORDINARY_BADGE_SLOT_PT : slot;
  /** The face and size a kind's numbers are written in, where it sets any. */
  const numberFace = (words: ChalkLeeQuestionNumberWords | undefined): DocxWords => ({
    ...words?.fontFamilies?.length ? { fonts: docxInlineRunFonts(words.fontFamilies.join(", "), bodyFaces) } : {}, ...words?.fontSizePt ? { sizePt: words.fontSizePt } : {}
  });
  const numberRuns = (written: string, framed: boolean, numbered: Numbered | null, weight: "normal" | "bold" = numbering.fontWeight, ownInk?: string) => {
    // A question drawn its own way is as if its class were drawn so.
    const styled = numbered?.ownLook ? { ...document, appearance: { ...document.appearance, styles: numberTable(numbered) } } : document, category = numbered && numbered.category;
    const look = numbered && chalkLeeDrawnNumbering(styled.appearance.styles, category), badge = numbered && docxNumberBadge(styled, category);
    // A 普通题's piece holds the number alone: 1, not 1.
    const text = badge && !isChalkLeeNumberedCategory(category) ? String(chalkLeeQuestionLabelValue(written) ?? written) : written;
    // A number drawn as one piece: its words and number each on their fill or in their edge, a space inside each.
    if (look && badge) {
      const { prefix, number } = isChalkLeeNumberedCategory(category) ? chalkLeeCategoryNumberParts(look, text) : { prefix: "", number: text };
      const piece = (words: string, own: DocxWords, kind: string) => words ? run(`\u00a0${words}\u00a0`, look.words?.fontWeight === "normal" ? [] : [{ type: "bold" }], labelStyle(kind, { ...own, ...numberFace(look.words) })) : "";
      return look.badge === "filled" || look.badge === "pill" ? piece(text, badge.number, "题号")
        : piece(prefix, badge.label, "题号前缀") + piece(number, badge.number, "题号");
    }
    const drawn = docxNumberColors(styled, category), colors = ownInk ? { label: ownInk, number: ownInk } : drawn, prefix = look?.label ?? "";
    const bold = (look?.words?.fontWeight ?? weight) === "bold";
    const part = (words: string, ink: string | undefined) => run(words, [], [bold ? "<w:b/>" : "", bold ? "<w:bCs/>" : "", ...labelStyle("题号", { ...ink ? { color: ink } : {}, ...numberFace(look?.words) }),
      framed ? '<w:bdr w:val="single" w:sz="4" w:space="0" w:color="auto"/>' : ""]);
    const cut = colors.label !== colors.number && prefix && text.includes(prefix) ? text.indexOf(prefix) + prefix.length : 0;
    return part(text.slice(0, cut), colors.label) + part(text.slice(cut), colors.number);
  };
  /** A box's title as its style draws it: a badge's words and number each on their own colour, or a title on a tag. */
  const boxTitle = (text: string, style: ChalkLeeBoxStyle) => {
    const look = docxBoxTitleLook(style), words = look.bare ? unbracketed(text) : text;
    const cut = JSON.stringify(look.label) === JSON.stringify(look.number) ? null : /^(.*?)(\d+(?:-\d+)?|[一二三四五六七八九十]+)$/.exec(words);
    const name = unbracketed(cut?.[1] ?? words).trim().slice(0, 20);
    const title = (part: string, kind: string, own: DocxWords) =>
      docxTitle(part, value => run(value, [{ type: "bold" }], labelStyle(`${kind}（${name}）`, own)));
    return cut ? title(cut[1], "框标题", look.label) + title(cut[2], "框标题编号", look.number) : title(words, "框标题", look.label);
  };
  /** A box with a frame or a tint keeps them in a one-cell table; one that only numbers its examples adds no table. */
  const box = async (node: ChalkLeeBoxNode, width: number, breakBefore: boolean): Promise<string> => {
    const children = columnContents.get(node) ?? node.content;
    const style = chalkLeeDocumentBoxStyle(document.appearance, node.attrs.styleRef);
    // A box its title numbers says its count, as 例1, the title being hidden or shown as on the paper.
    const numbered = boxes.get(node.attrs.id);
    const label = numbered ? numbered.title : typeof node.attrs.label === "string" ? node.attrs.label : style.frame?.label ?? "";
    const bordered = Boolean(style.border && style.border.style !== "none" && style.border.widthPt > 0), lines = bordered ? {} : docxBoxLines(style);
    const lined = Object.keys(lines).length > 0, framed = bordered || lined || Boolean(style.backgroundColor);
    const room = style.paddingPt ?? { top: 10, right: 12, bottom: 10, left: 12 };
    // The room above is the paper's for a title it sets there by itself; here the title is the first line in the box.
    const padding = framed ? lined ? { ...room, top: Math.min(room.top, room.bottom) } : room : { top: 0, right: 0, bottom: 0, left: 0 };
    const flush = framed && style.textFlush === true, out = flush ? padding.left : 0, whole = flush ? width + padding.left + padding.right : width;
    const inner = whole - padding.left - padding.right;
    const titleRuns = label.trim() && !docxBoxTitleLook(style).hidden ? boxTitle(label, style) : "";
    // A title set to the left of the words (例1 as a number) opens the first line, as on the paper: before the stem
    // of the question it names, or before the first paragraph.
    const first = node.content[0];
    // Its words in their own font and size are a Word style too.
    const words = style.text ? styleOf(`ChalkLeeBlock-${(node.attrs.styleRef ?? document.appearance.defaults.boxStyleRef ?? "default").replace(/[^\w-]/g, "-")}`, `${style.name ?? (style.frame?.label.trim() || "知识")}文字`,
      undefined, docxParagraphLook(chalkLeeStyleTableInBlock(styleTable, style.text), "body", fontPt)) : undefined;
    const inFrame = framed && Boolean(style.text?.spaceBeforePt || style.text?.spaceAfterPt);
    // A run in columns without a frame is a section of Word's own in as many columns; Word sets no columns in a frame.
    const columns = !framed && (page.columnCount ?? 1) <= 1 && (node.attrs.columns?.count ?? 1) >= 2 ? node.attrs.columns as ChalkLeeColumns : null;
    if (columns) {
      const count = Math.min(4, columns.count), gap = columns.gapPt ?? 18;
      const render = () => blocks(children, { leftPt: 0, width: (inner - (count - 1) * gap) / count, style: words });
      columnRuns.push({ ...columns, count });
      return columnsMark(columnRuns.length - 1) + await render() + flushFloats() + columnsMark("end");
    }
    const render = async () => {
      // A framed question starts with its title, whether that is a separate paragraph or part of the stem.
      if (breakBefore) upcoming.pageBreakBefore = true;
      const look = docxBoxTitleLook(style);
      if (titleRuns && look.beside) {
        const named = (first?.type === "question" || first?.type === "questionGroup") && frames.has(first.attrs.id);
        if (named) { titledQuestions.set(first.attrs.id, { text: look.bare ? unbracketed(label) : label, runs: titleRuns, tagged: Boolean(look.label.fill || look.number.fill) }); return blocks(children, { leftPt: 0, width: inner }); }
        return blocks(children, { leftPt: 0, width: inner, style: words, inFrame, lead: { words: titleRuns + run(" "), slot: 0 } });
      }
      return (titleRuns ? p(titleRuns, { afterPt: 4, keepNext: true }) : "") + await blocks(children, { leftPt: 0, width: inner, style: words, inFrame });
    };
    if (!framed) return await render() + flushFloats();
    const line = style.border && style.border.style !== "none"
      ? `w:val="${style.border.style === "dashed" ? "dashed" : style.border.style === "dotted" ? "dotted" : "single"}" w:sz="${Math.max(2, Math.round(style.border.widthPt * 8))}" w:space="0" w:color="${color(style.border.color)}"`
      : 'w:val="nil"';
    const edge = (side: "top" | "left" | "bottom" | "right") => {
      const own = lines[side];
      return own ? `w:val="${own.style}" w:sz="${Math.max(2, Math.round(own.widthPt * 8))}" w:space="0" w:color="${own.color}"` : line;
    };
    const contents = await cellContent(render);
    upcoming = { beforePt: 6 };
    return `<w:tbl><w:tblPr><w:tblW w:w="${twips(whole)}" w:type="dxa"/>${out ? `<w:tblInd w:w="${twips(-out)}" w:type="dxa"/>` : ""}<w:tblBorders>${(["top", "left", "bottom", "right"] as const).map(side => `<w:${side} ${edge(side)}/>`).join("")}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="${twips(padding.top)}" w:type="dxa"/><w:left w:w="${twips(padding.left)}" w:type="dxa"/><w:bottom w:w="${twips(padding.bottom)}" w:type="dxa"/><w:right w:w="${twips(padding.right)}" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="0000" w:firstRow="0" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr><w:tblGrid><w:gridCol w:w="${twips(whole)}"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="${twips(whole)}" w:type="dxa"/>${style.backgroundColor ? `<w:shd w:val="clear" w:color="auto" w:fill="${color(style.backgroundColor, "FFFFFF")}"/>` : ""}</w:tcPr>${contents}</w:tc></w:tr></w:tbl>`;
  };
  /** The number a question prints, as text, or "" when it prints none. */
  const numberText = (node: Question, inGroup: boolean, continued: boolean) => {
    if (node.attrs.number.mode === "none" || chalkLeeGroupContinuesNumbers(node)) return "";
    const style = !inGroup || continued ? numbering.style : numbering.subStyle;
    // A question of a 题类 prints its 题类's number, 例1, as the paper does, a number of its own too (例5).
    const named = !frames.has(node.attrs.id) ? names.get(node.attrs.id) : undefined;
    if (named) return named;
    if (node.attrs.number.mode === "fixed") return chalkLeeQuestionLabelText(style, node.attrs.number.label);
    // A question a numbered box names takes no place of its own.
    const place = places.get(node.attrs.id);
    return place === undefined ? "" : chalkLeeQuestionNumberText(style, place);
  };
  // The difficulty in its look: in its colour, or its difficulty's own, smaller than the words; a label white on its
  // colour or the template's main one, or its difficulty's dark on pale; the bar as five squares, the empty ones a light shade of the filled.
  const difficultyStyle = document.appearance.difficultyStyle;
  const difficultyRun = (value: unknown, text: string) => {
    const look = difficultyStyle?.look;
    const level = difficultyStyle?.colorBy === "level" ? CHALKLEE_DIFFICULTY_COLORS[value as keyof typeof CHALKLEE_DIFFICULTY_COLORS] : undefined;
    const own = level ? (look === "words" ? level.ink : level.mark) : difficultyStyle?.color;
    const size = `<w:sz w:val="${Math.round(fontPt * (look === "tag" ? 1.44 : look === "meter" ? 1.2 : 1.6))}"/>`;
    const ink = (hex: string | undefined) => hex ? [`<w:color w:val="${color(hex)}"/>`] : [];
    if (look === "meter") {
      const step = chalkLeeDifficultyStep(value);
      return (step ? run("■".repeat(step), [], [size, ...ink(own)]) : "")
        + (step < 5 ? run("■".repeat(5 - step), [], [size, ...ink(chalkLeeTint(own ?? "#1c2024", .2))]) : "");
    }
    if (look !== "tag") return run(text, [], [size, ...ink(own)]);
    const fill = level ? color(chalkLeeTint(level.mark, .18)) : color(own, docxColor(chalkLeeCssDeclarations(document.appearance.design?.css, [":root"]).get("--design-primary")) ?? "113264");
    return run(`\u00a0${text}\u00a0`, [], [size, `<w:color w:val="${color(level?.ink, "FFFFFF").toUpperCase()}"/>`, `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>`]);
  };
  // The citation in its look: in brackets in its colour, smaller and grey, or on a pale label or in a thin outline of
  // its colour, the template's main one where it has none.
  const citationStyle = document.appearance.citationStyle;
  const citationRun = (citation: string) => {
    const look = citationStyle?.look;
    const text = printedCitation(citation, look);
    if (look !== "tag" && look !== "outline") {
      const own = citationStyle?.color ?? (look === "small" ? "#60646c" : undefined);
      return run(text, [], [...look === "small" ? [`<w:sz w:val="${Math.round(fontPt * 1.64)}"/>`] : [], ...own ? [`<w:color w:val="${color(own)}"/>`] : []]);
    }
    const main = citationStyle?.color ?? `#${docxColor(chalkLeeCssDeclarations(document.appearance.design?.css, [":root"]).get("--design-primary")) ?? "113264"}`;
    const frame = look === "tag"
      ? `<w:shd w:val="clear" w:color="auto" w:fill="${color(chalkLeeTint(main, .12))}"/>`
      : `<w:bdr w:val="single" w:sz="4" w:space="0" w:color="${color(chalkLeeTint(main, .45))}"/>`;
    return run(`\u00a0${text}\u00a0`, [], [`<w:sz w:val="${Math.round(fontPt * 1.56)}"/>`, `<w:color w:val="${color(main)}"/>`, frame]) + run(" ");
  };
  const subWords = docxSubNumberWords(document);
  const subNumberRun = (text: string, words: DocxWords) => {
    const settings = document.appearance.questionNumbering, value = chalkLeeQuestionLabelValue(text);
    const label = value == null ? text : settings?.subLook === "disc" ? chalkLeeQuestionNumberText("circle", value)
      : settings?.subLook === "rounded" || settings?.subLook === "outline" ? String(value) : text;
    return run(label, (settings?.subFontWeight ?? numbering.fontWeight) === "bold" ? [{ type: "bold" }] : [], labelStyle("小题号", words));
  };
  /** A question's opening: its number, or the title of the box that names it (例1), then its difficulty and citation. */
  const questionLead = (node: Question, inGroup: boolean, continued: boolean, slot: number, numbered: Numbered | null = node.attrs): Lead | undefined => {
    const citation = inGroup || document.appearance.hideCitations ? null : questionCitation(node.attrs.citation);
    const stars = inGroup || !document.appearance.showDifficulty ? null : printedDifficulty(node.attrs.difficulty, difficultyStyle?.look);
    const words = (stars ? difficultyRun(node.attrs.difficulty, stars) + (citation ? "" : run(" ")) : "") + (citation ? citationRun(citation) : "");
    // The question a numbered box names (例1) has its name in the box's title, and no number of its own.
    const titled = !inGroup && frames.has(node.attrs.id) ? titledQuestions.get(node.attrs.id) ?? null : undefined;
    const text = titled === undefined ? numberText(node, inGroup, continued) : titled?.text ?? "";
    if (!text) return words ? { words, slot: 0 } : undefined;
    const part = inGroup && !continued;
    const runs = titled ? titled.runs : part && subWords ? subNumberRun(text, subWords)
      : numberRuns(text, numbering.frame && !part, numbered, part ? document.appearance.questionNumbering?.subFontWeight : undefined, part ? docxColor(document.appearance.questionNumbering?.subColor) ?? undefined : undefined);
    // A long label, as 【例1】, widens its question's number column, as on the paper.
    return { number: runs, words, slot: Math.max(slot, docxTextWidthEm(text, true) * fontPt + fontPt * (titled?.tagged ? 1 : .4)) };
  };
  /** The labels set on the panel, and those the document's own CSS writes out where none is. */
  const writtenLabels = { ...chalkLeeDesignSolutionLabels(document.appearance.design?.css), ...document.appearance.solutionLabels };
  const regionLabel = (type: "questionAnswer" | "questionAnalysis", styleRef: unknown) => {
    const named = writtenLabels[type === "questionAnswer" ? "answer" : "analysis"];
    if (named) return named;
    const styles = type === "questionAnswer" ? document.appearance.answerStyles : document.appearance.analysisStyles;
    const own = typeof styleRef === "string" ? styles[styleRef] : undefined;
    const label = (own ?? styles[type === "questionAnswer" ? document.appearance.defaults.answerStyleRef : document.appearance.defaults.analysisStyleRef])?.label;
    return label ?? (type === "questionAnswer" ? "答案" : "解析");
  };
  // 【答案】 and 【解析】, as Word papers mark them: what other papers' editors, question banks and ChalkLee read back.
  const labelWords = document.appearance.solutionLabels?.words, labelInk = docxColor(labelWords?.color);
  const labelMarks = [...labelWords?.fontWeight === "normal" ? [] : [{ type: "bold" as const }], ...labelWords?.italic ? [{ type: "italic" as const }] : []];
  const bracketed = (label: string, ai: boolean, drawn: DocxWords) => {
    const look: DocxWords = { ...drawn, ...numberFace(labelWords), ...labelInk ? { color: labelInk } : {} };
    const name = label.trim().replace(/^【(.*)】$/, "$1").replace(/[:：]$/, "");
    // One the teacher wrote with its own colon, as 解：, is printed as it is written.
    const colon = Object.values(writtenLabels).includes(label) ? /[:：]$/.exec(label)?.[0] : undefined;
    if (name && colon) return run(`${name}${ai ? "（AI）" : ""}${colon}`, labelMarks, labelStyle(`${name}标签`, look));
    return name ? run(`【${name}${ai ? "（AI）" : ""}】`, labelMarks, labelStyle(`${name}标签`, look)) : "";
  };
  /** Whether a region's content is one line of text, which a group's list of answers can run on with. */
  const oneLine = (nodes: readonly ChalkLeeBlockNode[]) => nodes.length === 1 && nodes[0].type === "paragraph" && !nodes[0].attrs.listType
    && !(nodes[0].content ?? []).some(node => node.type === "hardBreak");
  /**
   * A question's answer and analysis, as Word papers write them: each opens with its label, in the question's text
   * column. A group's follow it, under one label, each after its subquestion's number: on one line when they are
   * short, as 【答案】(1) A　(2) C, a paragraph each when not.
   */
  /** The paper prints a group's answers and analyses under each subquestion, not together after it. */
  const labelsHang = Boolean(document.appearance.solutionLabels?.place), labelsClose = document.appearance.solutionLabels?.place === "close";
  const solutionsUnderEach = document.appearance.subquestionSolutions === "each" && options.solutionPlacement !== "end";
  const solutions = async (node: Question, leftPt: number, width: number, number?: Lead, category: unknown = node.attrs.category, ownLook: ChalkLeeQuestionOwnLook | undefined = node.attrs.ownLook): Promise<string> => {
    const parts: string[] = [];
    const children = node.type === "questionGroup" && !solutionsUnderEach ? node.content.flatMap(part => part.type === "subQuestionList" ? part.content.filter(child => child.type === "question") : []) : [];
    const continued = chalkLeeGroupContinuesNumbers(node);
    // The question's number, in the summary at the end, opens the first paragraph.
    let pending = number;
    // Under the number: the label hangs in the numbers' column, the words after it where the stem's are.
    const hanging = (words: string): Lead | null => !pending && labelsHang && leftPt > 0 ? { number: words, slot: labelsClose ? fontPt * 2.4 : Math.max(leftPt, fontPt * 3.6) } : null;
    const lead = (words: string): Lead => { const result = words && hanging(words) || (pending ? { ...pending, words: (pending.words ?? "") + words } : { words, slot: 0 }); pending = undefined; return result; };
    for (const type of ["questionAnswer", "questionAnalysis"] as const) {
      const at: Place = { leftPt, width, style: partStyle(category, type === "questionAnswer" ? "answer" : "analysis", ownLook), inQuestion: true };
      if (type === "questionAnswer" ? options.answers === false : options.analysis === false) continue;
      const shown = [node, ...children].flatMap((owner, index) => {
        const region = owner.content.find(part => part.type === type);
        return region?.type === type && outputSolutionHasContent(region) && !answersTaken.has(region) ? [{ owner, index, region }] : [];
      });
      if (!shown.length) continue;
      // As on the paper: ChalkLee AI's unchecked answers say so, under one label when it wrote them all, unless the
      // teacher's paper leaves the marks out.
      const marked = ({ region }: { region: { attrs: { origin?: string } } }) => options.aiMarks !== false && region.attrs.origin === "ai";
      const allAi = shown.every(marked);
      let label = bracketed(regionLabel(type, shown[0].region.attrs.styleRef), allAi, solutionLook[type === "questionAnswer" ? "answer" : "analysis"]);
      const named = shown.map(({ owner, index, region }) => {
        if (owner === node) return { region, name: "" };
        // As on the paper: the number the subquestion prints, unless the words open with it already.
        const { number } = owner.attrs, own = number.mode === "fixed" ? number.label : continued ? String(places.get(owner.attrs.id) ?? "") : `(${index})`;
        const name = chalkLeeSolutionWritesNumber(region, own) ? "" : numberText(owner as Question, true, continued);
        return { region, name: `${name}${!allAi && marked({ region }) ? "（AI）" : ""}` };
      });
      // Short answers, as letters or numbers, share the line; longer ones each start their own paragraph.
      const short = async ({ region }: { region: { content: ChalkLeeBlockNode[] } }) =>
        oneLine(region.content) && await inlineWidthPt((region.content[0] as Extract<ChalkLeeBlockNode, { type: "paragraph" }>).content) <= (width - leftPt) / 3;
      if (named.length > 1 && (await Promise.all(named.map(short))).every(Boolean)) {
        const items: string[] = [];
        for (const { region, name } of named) {
          const paragraph = region.content[0] as Extract<ChalkLeeBlockNode, { type: "paragraph" }>;
          if (anchoredAt.has(region.attrs.id)) await anchorPictures(region.attrs.id, width);
          if (anchoredAt.has(paragraph.attrs.id)) await anchorPictures(paragraph.attrs.id, width);
          items.push((name ? run(`${name} `) : "") + await inline(trimmedStart(paragraph.content), facesIn(at.style)));
        }
        const opened = opening(lead(label), at);
        parts.push(p(opened.runs + items.join(run("　")), { style: at.style, leftPt: at.leftPt, ...opened.props }));
        continue;
      }
      for (const { region, name } of named) {
        if (anchoredAt.has(region.attrs.id)) await anchorPictures(region.attrs.id, width);
        parts.push(await blocks(region.content, { ...at, lead: lead(label + (name ? run(`${name} `) : "")) }));
        label = "";
      }
    }
    return parts.join("");
  };
  /** The teacher's note under a question, in its text column, opening with 【备注】. */
  const noteParagraphs = (node: Question, leftPt: number) => {
    const note = questionNote(node.attrs.note);
    if (!note) return "";
    return note.split(/\r?\n/).map((text, index) => p((index ? "" : run("【备注】", [{ type: "bold" }])) + run(text), { style: DOCX_STYLES.solution, leftPt })).join("");
  };
  /**
   * Choices as Word papers set them: rows of a paragraph each, the choices of a row apart at tab stops, as many to a
   * row as fit in Word, like the paper's four, two or one. Choices of several paragraphs take a row of their own.
   */
  const choices = async (part: ChalkLeeOptionGroupNode, at: Place, lead: Lead | undefined, keepAll: boolean, picture?: WrappedPicture): Promise<string> => {
    type Option = ChalkLeeOptionGroupNode["content"][number];
    const style = document.appearance.optionStyles[part.attrs.styleRef ?? document.appearance.defaults.optionStyleRef];
    const layout = part.attrs.layout ?? style?.layout ?? "auto";
    const marker = style?.marker ?? "label";
    const gap = style?.columnGapPt ?? 16;
    const label = (option: Option) => marker === "none" || marker === "square-after" ? "" : marker === "square" ? "□" : marker === "circle" ? "○" : `${option.attrs.label}.`;
    const after = marker === "square-after" ? run(" □") : "";
    // A cloze's choices follow its number, as the paper sets them.
    const opened = opening(lead, at);
    const rowLeft = (opened.numbered ? opened.props.leftPt! : at.leftPt) + (picture?.side === "left" ? picture.width : 0);
    const rightPt = picture?.side === "right" ? picture.width : undefined;
    const room = at.width - rowLeft - (rightPt ?? 0);
    const plain = part.content.every(option => oneLine(option.content));
    let columns = !plain || layout === "one-column" ? 1 : layout === "two-column" ? 2 : 4;
    const widths = plain ? await Promise.all(part.content.map(async option => docxTextWidthEm(`${label(option)} `) * fontPt
      + await inlineWidthPt((option.content[0] as Extract<ChalkLeeBlockNode, { type: "paragraph" }>).content) + (after ? fontPt : 0))) : [];
    // Choices that do not fit their column in Word take fewer to a row, rather than running past the next tab.
    while (columns > 1 && widths.some(width => width > (room - (columns - 1) * gap) / columns - fontPt * .3)) columns = columns === 4 ? 2 : 1;
    const column = (room - (columns - 1) * gap) / columns;
    const rows: string[] = [];
    if (plain) {
      const tabs = Array.from({ length: columns - 1 }, (_, i) => ({ val: "left" as const, pos: rowLeft + (i + 1) * (column + gap) }));
      for (let start = 0; start < part.content.length; start += columns) {
        let runs = start === 0 ? opened.runs : "";
        for (const [i, option] of part.content.slice(start, start + columns).entries()) {
          const paragraph = option.content[0] as Extract<ChalkLeeBlockNode, { type: "paragraph" }>;
          runs += (i ? TAB : "") + (label(option) ? run(`${label(option)} `) : "") + await inline(trimmedStart(paragraph.content), facesIn(at.optionStyle)) + after;
        }
        const last = start + columns >= part.content.length;
        if (picture) {
          picture.remaining -= fontPt * 1.2 * bodyLineHeight + (body.paragraphSpaceAfterPt ?? 0);
          // A free picture goes on beside what follows, as on the paper.
          if (last && picture.remaining > fontPt / 2 && !picture.free) runs += clearPicture;
        }
        rows.push(p(runs, { style: at.optionStyle ?? DOCX_STYLES.option, leftPt: rowLeft, rightPt, tabs, ...(start === 0 ? opened.props : {}), keepNext: !last || keepAll || undefined, keepLines: at.keepLines }));
      }
      return rows.join("");
    }
    // A choice of several paragraphs, or with a picture of its own: its label hangs before its first line.
    if (opened.runs) rows.push(p(opened.runs, { style: at.optionStyle ?? DOCX_STYLES.option, ...opened.props, keepNext: true }));
    const labelSlot = Math.max(fontPt * 1.5, ...part.content.map(option => docxTextWidthEm(label(option)) * fontPt + fontPt * .4));
    for (const [index, option] of part.content.entries()) {
      const text = label(option);
      const keep = index < part.content.length - 1 || keepAll;
      const content = await blocks(option.content, { leftPt: rowLeft + labelSlot, width: at.width, style: at.optionStyle ?? DOCX_STYLES.option, inQuestion: true,
        lead: text ? { number: run(text), slot: labelSlot } : undefined, keep: keep ? [0, option.content.length] : undefined, keepLines: at.keepLines });
      rows.push(after ? content.replace(/<\/w:p>(?![\s\S]*<\/w:p>)/, `${after}</w:p>`) : content);
    }
    return rows.join("");
  };
  /** The row of neighbouring questions' pictures, each centred over its share of the line, with its caption below. */
  const pairRow = async (pair: { images: ChalkLeeImageAttrs[]; labels: string[] }, width: number) => {
    const count = pair.images.length, share = width / count;
    // Each picture fits its share, as the paper shrinks it there.
    const pictures = (await Promise.all(pair.images.map(placeImage))).map(picture => {
      const scale = Math.min(1, (share - 18) / picture.width);
      return scale < 1 ? { ...picture, width: picture.width * scale, height: picture.height * scale } : picture;
    });
    const tabs = Array.from({ length: count }, (_, index) => ({ val: "center" as const, pos: share * (index + .5) }));
    const named = pair.labels.some(Boolean);
    return p(pictures.map(picture => TAB + inlineDrawing(picture)).join(""), { tabs, keepNext: named || undefined, beforePt: 6, afterPt: named ? 0 : 6 })
      + (named ? p(pair.labels.map(label => TAB + run(label, [], ['<w:sz w:val="18"/>', '<w:szCs w:val="18"/>'])).join(""), { tabs, afterPt: 6 }) : "");
  };
  const solutionsAfter = options.solutionPlacement !== "end", roomView = outputQuestionRoomView(options);
  const bracketPlace = isChalkLeeAnswerBracketPlace(document.appearance.answerBracket) ? document.appearance.answerBracket : null;
  const bracketWidth = document.appearance.answerBracketWidth;
  const types = bracketPlace || bracketWidth || inStem ? toldQuestionTypes(document, "") : null;
  /**
   * A question's stem with the bracket it is answered in as wide as the paper's all are, or taken out to print where
   * they are, with the teacher's letters in it where the paper prints answers in the questions; a fill-in question's
   * answer goes on its lines.
   */
  const bracketOf = (node: Question, group?: { type?: string; options: boolean }) => {
    const stem = types && node.content.find(part => part.type === "questionStem");
    if (!stem || node.type !== "question") return null;
    const adds = chalkLeeAnsweredInBracket(node.content.some(part => part.type === "optionGroup" && part.content.length > 0), node.attrs.typeName || types?.get(node.attrs.id) || group?.type);
    const answer = inStem ? node.content.find(part => part.type === "questionAnswer") : undefined;
    if (!adds && !group?.options) {
      const lines = answer ? chalkLeeStemBlanks(stem as never) as unknown as ChalkLeeInlineNode[] : [];
      const parts = lines.length ? chalkLeeBlankAnswers(answer as never, lines.length) as unknown as ChalkLeeInlineNode[][] | null : null;
      if (parts) { lines.forEach((line, index) => blankAnswers.set(line, parts[index])); answersTaken.add(answer); }
      return null;
    }
    const printed = bracketPlace || bracketWidth ? chalkLeeAnswerBracketPrinted(stem, bracketPlace ?? "stem", bracketWidth) : null;
    const shown = printed && (adds || printed.moved?.block !== -1) ? { moved: printed.moved as { text: string; block: number; letters?: string } | null, content: printed.content as unknown as ChalkLeeBlockNode[] } : null;
    const letters = answer ? chalkLeeBracketAnswer(answer as never) : null;
    if (!letters) return shown;
    if (shown?.moved) {
      const inner = shown.moved.text.slice(1, -1);
      answersTaken.add(answer);
      return { ...shown, moved: { ...shown.moved, letters, text: chalkLeeAnswerBracketText(letters, Math.max(chalkLeeAnswerBracketRoom(inner), chalkLeeAnswerBracketRoom(letters) + 1)) } };
    }
    const filled = chalkLeeAnswerBracketFilled(shown?.content ?? stem.content, letters, [...boldAnswers, ...ink]);
    if (!filled) return shown;
    answersTaken.add(answer);
    return { moved: null, content: filled as unknown as ChalkLeeBlockNode[] };
  };
  /**
   * “2. 计算：（1）…（2）…”, a row to a line with its subquestions at tab stops, as choices are set: `startPt` from the margin
   * the first begins, after the stem. Null where one is more than a line of words, which cells hold better.
   */
  const stemRows = async (group: Question, lead: Lead | undefined, startPt: number, widthsPt: readonly number[], style: string, gapPt: number | undefined, numberOf: (child: Question) => Lead | undefined): Promise<string | null> => {
    const list = group.content.find(part => part.type === "subQuestionList"), stem = group.content.find(part => part.type === "questionMaterial")?.content[0];
    if (types || !list || stem?.type !== "paragraph") return null;
    // With its answer under it a subquestion is no single line.
    if (solutionsUnderEach && solutionsAfter && list.content.some(child => child.content.some(part => part.type === "questionAnswer" || part.type === "questionAnalysis"))) return null;
    const items: { lead?: Lead; content: ChalkLeeInlineNode[]; roomPt: number }[] = [];
    for (const child of list.content) {
      if (child.type !== "question") return null;
      const [words, ...rest] = child.content.filter(part => part.type !== "questionAnswer" && part.type !== "questionAnalysis");
      if (rest.length || words?.type !== "questionStem" || !oneLine(words.content) || anchoredAt.has(child.attrs.id) || afterQuestion.has(child.attrs.id)) return null;
      const paragraph = words.content[0] as Extract<ChalkLeeBlockNode, { type: "paragraph" }>, content = trimmedStart(paragraph.content), own = numberOf(child);
      if (anchoredAt.has(paragraph.attrs.id) || (own?.slot ?? 0) + await inlineWidthPt(content) > widthsPt[items.length % widthsPt.length]) return null;
      items.push({ lead: own, content, roomPt: savedQuestionRoomPt(child as never, roomView) });
    }
    const starts = widthsPt.map((_, column) => startPt + widthsPt.slice(0, column).reduce((sum, each) => sum + each + SUBQUESTION_GAP_PT, 0));
    const stop = (pos: number) => ({ val: "left" as const, pos }), rows: string[] = [];
    for (const row of subquestionRows(items, widthsPt.length)) {
      const first = !rows.length;
      let runs = first ? (lead?.number ? lead.number + TAB : "") + (lead?.words ?? "") + await inline(trimmedStart(stem.content), facesIn(style)) + TAB : "";
      for (const [column, item] of row.entries()) runs += (column ? TAB : "") + (item.lead?.number ? item.lead.number + TAB : "") + await inline(item.content, facesIn(style));
      const tabs = [...(first && lead?.number ? [stop(lead.slot)] : []), ...row.flatMap((item, column) => [...(first || column ? [stop(starts[column])] : []), ...(item.lead?.number ? [stop(starts[column] + item.lead.slot)] : [])])];
      const roomPt = Math.max(...row.map(item => item.roomPt));
      rows.push(p(runs, { style, leftPt: startPt, beforePt: first ? undefined : gapPt, hangingPt: first ? startPt : undefined, tabs, keepLines: true, keepNext: roomPt > 0 || undefined }) + (roomPt ? p("", { lineExactPt: 1, beforePt: 0, afterPt: roomPt }) : ""));
    }
    return rows.join("");
  };
  const question = async (node: Question, width: number, context: { group?: { type?: string; options: boolean }; fromPt?: number; inGroup?: boolean; continued?: boolean; pageBreak?: boolean; category?: unknown; ownLook?: ChalkLeeQuestionOwnLook } = {}): Promise<string> => {
    const { inGroup = false, continued = false } = context;
    const parts: string[] = [];
    // The parts of a question in a class look as the class says, a group's subquestions with it.
    const category = context.category ?? node.attrs.category, ownLook = context.ownLook ?? node.attrs.ownLook;
    const numbered = inGroup ? subNumbers(continued, { category, ownLook }) : node.attrs;
    const slot = inGroup && !continued ? subSlotPt : slotOf(numbered, slotPt);
    const look = document.appearance.questionStyles[node.attrs.styleRef ?? document.appearance.defaults.questionStyleRef];
    const keepTogether = look?.breakInside === "avoid" || undefined;
    // The gap the paper leaves before each question, and a question that starts a new page, open its first paragraph.
    if (!inGroup) upcoming = { beforePt: (look?.spaceBeforePt ?? look?.gapPt) || upcoming.beforePt, pageBreakBefore: context.pageBreak || upcoming.pageBreakBefore };
    // A class's 题间距 is the paper's when the class has none: set in 排版, it is what the teacher sees there.
    const classSpace = inGroup ? null : chalkLeeQuestionSpacePt(numberTable(node.attrs), chalkLeeQuestionCategoryOf(category));
    if (classSpace !== null) upcoming = { ...upcoming, beforePt: Math.max(classSpace, upcoming.beforePt ?? 0) };
    let lead = questionLead(node, inGroup, continued, slot, numbered);
    // A question whose number is in a blank of its own words, and an essay printed without a number, start at the margin.
    const stem = node.content.find(part => part.type === "questionStem");
    const ownsBlank = Boolean(node.attrs.sourceBlankId) && JSON.stringify(stem?.content ?? []).includes(`"id":"${node.attrs.sourceBlankId}"`);
    const unnumberedEssay = node.attrs.number.mode === "none" && questionTypeRole((node.attrs as { typeName?: string }).typeName) === "writing";
    if (ownsBlank && lead?.number) lead = lead.words ? { words: lead.words, slot: 0 } : undefined;
    // A group's subquestion that starts where the group's words do.
    const fromPt = context.fromPt ?? 0;
    if (fromPt && lead?.number) lead = { ...lead, fromPt };
    // A question a box names by its title above it (例1) has no number column either.
    const namedByBox = !inGroup && frames.has(node.attrs.id) && !lead?.number;
    let leftPt = node.type === "questionGroup" || ownsBlank || unnumberedEssay || namedByBox ? fromPt : fromPt + Math.max(slot, lead?.number ? lead.slot : 0);
    // A group's answers and its note start where its words do after the number, in line with those of the questions around it.
    const groupLeftPt = namedByBox ? 0 : Math.max(slot, lead?.number ? lead.slot : 0);
    const bracket = bracketOf(node, context.group);
    if (bracket?.moved && bracketPlace === "beforeNumber") {
      // （　　）1. in the number's column, which the question's lines start after.
      const room = docxTextWidthEm(bracket.moved.text) * fontPt + (leftPt ? 0 : fontPt * .4);
      leftPt += room;
      lead = { words: lead?.words, number: bracketRuns(bracket.moved) + (lead?.number ?? ""), slot: lead?.number ? lead.slot + room : leftPt };
    }
    const choiceGroups = node.content.filter(part => part.type === "optionGroup");
    let choicePicture: WrappedPicture | undefined;
    if (anchoredAt.has(node.attrs.id)) await anchorPictures(node.attrs.id, width);
    // The next question's picture placed beside this one: its first paragraph holds it, as the paper starts it there.
    for (const attrs of inGroup ? [] : liftedInto.get(node.attrs.id) ?? []) {
      const side = attrs.layout === "wrap-left" ? "left" : "right", image = await placeImage(attrs);
      const room = Math.max(0, width - leftPt);
      if (image.width > room * .55 && room > 0) {
        image.height *= room * .55 / image.width;
        image.width = room * .55;
      }
      const inset = Math.min(attrs.insetPt ?? 0, Math.max(0, room * .78 - image.width));
      const top = Math.min(attrs.offsetYPt ?? 0, Math.max(0, pageTextHeight - image.height - 12));
      floats.push(floatingDrawing(image, side, side === "left" ? leftPt + inset : inset ? width - image.width - inset : undefined, top));
    }
    // 小题排列: the columns of a row, and how wide the stem is that the first row goes on after (“计算：（1）…”).
    const continuedParts = chalkLeeGroupContinuesNumbers(node);
    const partsLook = node.type === "questionGroup" && !continuedParts && !choiceGroups.length
      && !node.content.some(part => part.type === "subQuestionList" && part.content.some(child => child.type === "question" && child.attrs.sourceBlankId))
      ? document.appearance.questionNumbering : undefined;
    const surface = partsLook?.subFrame, gapPt = partsLook?.subGapPt;
    const framed = surface === "line" || surface === "tint";
    const indent = partsLook?.subIndent ? groupLeftPt : 0;
    const layoutOf = (group: Question) => subquestionLayoutWithin(group, width - (framed ? indent : 0), (continuedParts ? slotPt : subSlotPt) + (framed ? 10 : 0), lead ? Math.max(slot, lead.slot) : 0,
      { text: words => docxTextWidthEm(words) * fontPt, math: latex => docxMathWidthEm(latex) * fontPt });
    const onStem = layoutOf(node), stemPt = onStem.stemPt;
    const inlineParts = stemPt && !floats.length && !anchoredAt.has(node.attrs.id);
    const rowsOnStem = inlineParts && !framed
      ? await stemRows(node, lead, stemPt + SUBQUESTION_STEM_GAP_PT, onStem.widthsPt, partStyle(category, "stem", ownLook), gapPt, child => questionLead(child, true, continuedParts, continuedParts ? slotPt : subSlotPt, subNumbers(continuedParts, { category, ownLook }))) : null;
    const stemCell = inlineParts && framed ? stemPt + SUBQUESTION_STEM_GAP_PT : 0;
    const { widthsPt } = stemPt && !rowsOnStem && !stemCell ? layoutOf({ ...node, content: node.content.map(part => part.type === "subQuestionList" ? { ...part, attrs: { ...part.attrs, besideStem: undefined } } : part) } as Question) : onStem;
    if (rowsOnStem) { parts.push(rowsOnStem); lead = undefined; }
    let beside = "";
    for (const [index, part] of node.content.entries()) {
      if (rowsOnStem && (part.type === "questionMaterial" || part.type === "subQuestionList")) continue;
      if (part.type === "questionStem" || part.type === "questionMaterial") {
        // A blank's question with no words of its own (a cloze's) prints its number before its choices.
        if (node.attrs.sourceBlankId && !part.content.some(block => block.type !== "paragraph" || block.content?.length)) continue;
        const material = part.type === "questionMaterial", content = !material && bracket ? bracket.content : part.content;
        // The last lines of the stem stay with the choices below them, and a question kept together stays whole.
        const keep: [number, number] | undefined = keepTogether ? [0, part.content.length] : !material && choiceGroups.length ? [Math.max(0, part.content.length - 3), part.content.length] : undefined;
        const next = node.content[index + 1];
        const wrapChoices = !material && next?.type === "optionGroup" && next.content.every(option => oneLine(option.content));
        const printed = await blocks(content, { leftPt: material ? 0 : leftPt, zeroPt: material ? 0 : fromPt, width: stemCell || width, style: partStyle(category, "stem", ownLook), inQuestion: true, lead, keep, keepLines: keepTogether, region: part.type,
          bracket: bracketPlace === "right" ? bracket?.moved ?? undefined : undefined },
          wrapChoices ? picture => { choicePicture = picture; } : undefined);
        if (material && stemCell) beside = printed; else parts.push(printed);
        lead = undefined;
      } else if (part.type === "optionGroup") {
        if (anchoredAt.has(part.attrs.id)) await anchorPictures(part.attrs.id, width);
        parts.push(await choices(part, { leftPt, width, optionStyle: partStyle(category, "option", ownLook), keepLines: keepTogether }, lead, part !== choiceGroups.at(-1) || Boolean(keepTogether), choicePicture));
        choicePicture = undefined;
        lead = undefined;
      } else if (part.type === "answerLines") {
        if (anchoredAt.has(part.attrs.id)) await anchorPictures(part.attrs.id, width);
        // Room to write in under the options, lined up with them.
        parts.push(await blocks([part], { leftPt, width, style: partStyle(category, "stem", ownLook), inQuestion: true }));
      } else if (part.type === "subQuestionList") {
        const group = { type: (node.attrs as { typeName?: string }).typeName || types?.get(node.attrs.id), options: choiceGroups.length > 0 };
        const own = (child: Question, room: number, fromPt = 0) => question(child, room, { group, fromPt, inGroup: true, continued: chalkLeeGroupContinuesNumbers(node), category, ownLook });
        const columns = widthsPt.length;
        for (const run of subquestionRuns(part.content, item => item.type === "questionMaterial")) {
          if (!Array.isArray(run)) {
            if (run.type === "questionMaterial") parts.push(await blocks(run.content, {
              leftPt: groupLeftPt, width, style: partStyle(category, "stem", ownLook), inQuestion: true,
              region: "questionMaterial", keep: [Math.max(0, run.content.length - 1), run.content.length]
            }));
            continue;
          }
          const questions = run.filter(child => child.type === "question");
          if (framed) {
            const ink = partsLook?.subColor ?? numbering.color;
            parts.push(await framedSubquestions(questions, widthsPt, { stemCell, beside, indent: stemCell ? 0 : indent, surface, ink, gap: gapPt ?? 0 },
              (child, room) => cellContent(() => own(child, room))));
          } else if (columns === 1) for (const [index, child] of questions.entries()) {
            if (index && gapPt != null) upcoming = { ...upcoming, beforePt: gapPt };
            parts.push(await own(child, width, document.appearance.questionNumbering?.subIndent && !continuedParts ? groupLeftPt : 0));
          }
          else {
            // Side by side in cells without lines, so each keeps its lines, pictures and room to write in under it.
            const last = columns - 1;
            const cellWidth = (column: number) => twips(widthsPt[column] + (column < last ? SUBQUESTION_GAP_PT : 0));
            const rows: string[] = [];
            for (const row of subquestionRows(questions, columns)) {
              const cells: string[] = [];
              for (let column = 0; column < columns; column++) {
                if (rows.length && gapPt != null && row[column]) upcoming = { ...upcoming, beforePt: gapPt };
                const words = row[column] ? await own(row[column], widthsPt[column]) : "";
                cells.push(`<w:tc><w:tcPr><w:tcW w:w="${cellWidth(column)}" w:type="dxa"/>${column < last ? `<w:tcMar><w:right w:w="${twips(SUBQUESTION_GAP_PT)}" w:type="dxa"/></w:tcMar>` : ""}</w:tcPr>${words}${!words || words.endsWith("</w:tbl>") ? "<w:p/>" : ""}</w:tc>`);
              }
              rows.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.join("")}</w:tr>`);
            }
            parts.push(`<w:tbl><w:tblPr><w:tblW w:w="${twips(width)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${Array.from({ length: columns }, (_, column) => `<w:gridCol w:w="${cellWidth(column)}"/>`).join("")}</w:tblGrid>${rows.join("")}</w:tbl>`);
          }
        }
      }
    }
    // A question with nothing printed of its own still shows its number.
    if (lead) {
      const opened = opening(lead, { leftPt, width });
      if (opened.runs) parts.push(p(opened.runs, { style: partStyle(category, "stem", ownLook), ...opened.props }));
    }
    const pair = pairRows.get(node.attrs.id);
    if (pair) parts.push(await pairRow(pair, width));
    if ((!inGroup || solutionsUnderEach) && solutionsAfter) parts.push(await solutions(node, node.type === "questionGroup" ? groupLeftPt : leftPt, width, undefined, category, ownLook));
    if (afterQuestion.has(node.attrs.id)) await anchorPictures(node.attrs.id, width, afterQuestion);
    if (!inGroup && options.notes !== false) parts.push(noteParagraphs(node, node.type === "questionGroup" ? groupLeftPt : leftPt));
    parts.push(flushFloats());
    // Room under the question is space after a line of no height: Word drops what runs past the foot of a page.
    const roomPt = savedQuestionRoomPt(node as never, roomView);
    if (roomPt) parts.push(p("", { lineExactPt: 1, beforePt: 0, afterPt: roomPt }));
    return parts.join("");
  };

  let content = await blocks(document.content.content, { leftPt: 0, width: contentWidth });
  content += flushFloats();
  if (options.solutionPlacement === "end") {
    const entries = outputSolutionEntries(document, options);
    // With a contents they stand with its highest headings, so Word lists them there too.
    const listed = document.appearance.tableOfContents ? chalkLeeTocEntries(tocHeadings, document.appearance.tableOfContents) : [];
    const level = listed.length ? Math.min(...listed.map(entry => entry.level)) : 2;
    if (entries.length) content += p(bookmarked(DOCX_SOLUTIONS_ID, run(outputSolutionsTitle(options))), { style: `Heading${level}`, keepNext: true, pageBreakBefore: true });
    // Their sections are not listed.
    const sectionStyle = document.appearance.tableOfContents ? "Heading3Unlisted" : "Heading3";
    if (document.appearance.tableOfContents) ownStyles.set(sectionStyle, unlistedHeadingStyle(3));
    let sectionId: string | undefined;
    for (const entry of entries) {
      if (entry.section?.id !== sectionId && entry.section?.title) content += p(run(entry.section.title), { style: sectionStyle, keepNext: true });
      sectionId = entry.section?.id;
      const node = entry.question;
      if (node.type === "questionGroup" && chalkLeeGroupContinuesNumbers(node)) {
        // A group numbered with the paper lists its subquestions by their own numbers, as 33. 【答案】….
        for (const child of node.content.flatMap(part => part.type === "subQuestionList" ? part.content.filter(child => child.type === "question") : [])) {
          const numbered = subNumbers(true, node.attrs), slot = slotOf(numbered, slotPt), lead = questionLead(child, true, true, slot, numbered);
          content += await solutions(child, Math.max(slot, lead?.number ? lead.slot : 0), contentWidth, lead?.number ? { number: lead.number, slot: lead.slot } : undefined, node.attrs.category, node.attrs.ownLook);
        }
        continue;
      }
      // A question a numbered box names is listed by the box's title, as 例1.
      const text = numberText(node, false, false) || frames.get(node.attrs.id)?.title || "";
      const lead: Lead | undefined = text ? { number: numberRuns(text, false, node.attrs), slot: Math.max(slotOf(node.attrs, slotPt), docxTextWidthEm(text, true) * fontPt + fontPt * .4) } : undefined;
      content += await solutions(node, lead ? lead.slot : 0, contentWidth, lead);
    }
  }
  // A cover is a section of its own before the body: no header or footer, and the body's pages count from 1.
  const cover = document.appearance.cover;
  const coverSection = cover ? await (async () => {
    const look = chalkLeeCoverLook(cover.style);
    const fonts = look.fontFamilies?.length ? docxRFonts(docxRunFonts(look.fontFamilies, bodyFaces)) : "";
    const text = (value: string, sizePt: number, ink: string, bold = false, ownFonts = "") =>
      `<w:r>${runProperties([ownFonts, bold ? "<w:b/>" : "", `<w:sz w:val="${Math.round(sizePt * 2)}"/>`, `<w:color w:val="${color(ink, "1C2024")}"/>`])}<w:t xml:space="preserve">${xml(value)}</w:t></w:r>`;
    const width = pageWidth - page.marginsPt.left - page.marginsPt.right;
    const align = look.align === "left" ? "left" : "center";
    const framed = (frame: string, contents: string, afterPt: number) =>
      `<w:p><w:pPr><w:framePr w:w="${twips(width)}" w:hAnchor="margin" w:xAlign="${align}" ${frame}/><w:spacing w:before="0" w:after="${twips(afterPt)}"/><w:jc w:val="${align}"/></w:pPr>${contents}</w:p>`;
    const heading = `w:vAnchor="page" w:y="${twips(look.titleTop * pageHeight)}"`, foot = `w:vAnchor="margin" w:yAlign="bottom"`;
    const first = document.content.content.find(node => node.type === "heading" && node.attrs.level === 1);
    const source = first?.type === "heading" && headingTitleSource(first) || document.metadata.title;
    const title = chalkLeeCoverText(cover, "title", source), subtitle = chalkLeeCoverText(cover, "subtitle", "");
    const details = (["subject", "author", "date"] as const).map(field => chalkLeeCoverText(cover, field, "")).filter(Boolean);
    let paragraphs = "";
    if (title) paragraphs += framed(heading, docxTitle(title, value => text(value, look.titleSizePt, look.titleColor, look.titleWeight === "bold", fonts)), 12);
    if (subtitle) paragraphs += framed(heading, docxTitle(subtitle, value => text(value, 16, look.color)), 0);
    for (const detail of details) paragraphs += framed(foot, text(detail, 12, look.color), 6);
    // The drawing lies behind the text over the whole sheet, margins included.
    const coverPicture = chalkLeeCoverPicture(document.appearance, document.metadata.title);
    const background = coverPicture ? sheetPicture((await embedPicture("cover", coverPicture)).id, "封面底图") : "";
    return `${paragraphs}<w:p><w:pPr>${sectionProperties("")}</w:pPr>${background}</w:p>`;
  })() : "";
  /** A drawing of the page as a file of the document's. */
  function embedPicture(key: string, picture: string) {
    return embed(key, new TextEncoder().encode(decodeURIComponent(picture.slice(picture.indexOf(",") + 1))), "image/svg+xml");
  }
  /** A picture behind the text over the whole sheet, margins included. */
  function sheetPicture(relId: string, name: string) {
    const cx = Math.round(pageWidth * 12700), cy = Math.round(pageHeight * 12700), id = ++drawingId;
    return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="0" behindDoc="1" locked="1" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${id}" name="${name} ${id}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${name} ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
  }
  function sectionProperties(inner: string, extra = "", marginsPt = page.marginsPt) {
    return `<w:sectPr>${inner}<w:pgSz w:w="${twips(pageWidth)}" w:h="${twips(pageHeight)}" w:orient="${page.orientation}"/><w:pgMar ${Object.entries(marginsPt).map(([side, pt]) => `w:${side}="${twips(pt)}"`).join(" ")} w:header="360" w:footer="360" w:gutter="0"/>${extra}</w:sectPr>`;
  }
  // The contents is a section of its own after the cover: a Word contents field over the headings, which Word
  // updates with its own page numbers when the document opens; until then each entry has the page it is on in the paper.
  const toc = document.appearance.tableOfContents;
  const tocLook = toc ? chalkLeeTocLook(toc.style, chalkLeeCssDeclarations(document.appearance.design?.css, [":root"]).get("--design-primary")?.trim()) : null;
  // Contents, header and footer in faces of their own, where they have them, as on the paper.
  const ownFonts = (fontFamilies: readonly string[] | undefined) => fontFamilies?.length ? docxRFonts(docxRunFonts(fontFamilies, bodyFaces)) : "";
  const tocFonts = ownFonts(tocLook?.fontFamilies), tocMargins = chalkLeeTocMargins(page, toc?.style);
  // Its drawing is on every page of its section: in a header of its own, which the body's then takes the place of.
  const tocPicture = chalkLeeTocPicture(page, toc?.style, document.metadata.title);
  const tocPictureTarget = tocPicture ? await embedPicture("contents", tocPicture).then(({ id }) => relationships.find(item => item.includes(`Id="${id}"`))!.match(/Target="([^"]*)"/)![1]) : null;
  const headerPart = (part: string, contents: string) => {
    zip.file(`word/${part}`, header + `<w:hdr xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">${contents}</w:hdr>`);
    contentTypes.set(`/word/${part}`, "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml");
    return relate("header", part);
  };
  let tocTop = 1;
  const tocSection = toc && tocLook ? (() => {
    const entries = chalkLeeTocEntries(tocHeadings, toc, document.appearance.headingNumbering,
      bookmarks.has(DOCX_SOLUTIONS_ID) ? { id: DOCX_SOLUTIONS_ID, title: outputSolutionsTitle(options) } : undefined);
    const top = entries.length ? Math.min(...entries.map(entry => entry.level)) : 1;
    const words = (part: ChalkLeeTocPart) => "latex" in part ? docxMath(part.latex) : run(part.text, part.script ? [{ type: part.script === "sub" ? "subscript" : "superscript" }] : []);
    const numbered = ({ number, parts: [first, ...rest] }: ChalkLeeTocEntry): ChalkLeeTocPart[] => {
      const lead = number ? `${number}${/[、）.]$/.test(number) ? "" : " "}` : "";
      return !lead ? [first, ...rest] : "text" in first && !first.script ? [{ text: lead + first.text }, ...rest] : [{ text: lead }, first, ...rest];
    };
    // The page is a field of its own in the entry, as Word writes it.
    const pageOf = (id: string) => laidOut[id] === undefined ? "" : `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGEREF ${bookmarks.get(id)} \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run(String(laidOut[id]))}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
    const title = chalkLeeTocTitle(toc);
    const titleRun = (value: string) => `<w:r>${runProperties([tocFonts, "<w:b/>", '<w:sz w:val="36"/>', `<w:color w:val="${color(tocLook.accentColor, "1C2024")}"/>`])}<w:t xml:space="preserve">${xml(value)}</w:t></w:r>`;
    const heading = title ? `<w:p><w:pPr><w:spacing w:before="0" w:after="${twips(24)}"/><w:jc w:val="${tocLook.titleAlign === "left" ? "left" : "center"}"/></w:pPr>${docxTitle(title, titleRun)}</w:p>` : "";
    const begin = `<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "${top}-${Math.min(9, top + chalkLeeTocLevels(toc) - 1)}" \\h \\z </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`;
    const end = `<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
    const rows = entries.length
      ? entries.map((entry, index) => `<w:p><w:pPr><w:pStyle w:val="TOC${entry.level}"/></w:pPr>${index ? "" : begin}<w:hyperlink w:anchor="${bookmarks.get(entry.id)}" w:history="1">${numbered(entry).map(words).join("")}<w:r><w:tab/></w:r>${pageOf(entry.id)}</w:hyperlink>${index === entries.length - 1 ? end : ""}</w:p>`).join("")
      : `<w:p><w:pPr><w:pStyle w:val="TOC1"/></w:pPr>${begin}${end}</w:p>`;
    tocTop = top;
    let tocHeaders = "";
    if (tocPictureTarget) {
      zip.file("word/_rels/contentsHeader.xml.rels", header + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relType("image")}" Target="${tocPictureTarget}"/></Relationships>`);
      const id = headerPart("contentsHeader.xml", `<w:p>${sheetPicture("rId1", "目录底图")}</w:p>`);
      tocHeaders = (page.differentOddEven ? ["default", "even"] : ["default"]).map(type => `<w:headerReference w:type="${type}" r:id="${id}"/>`).join("");
    }
    return `${heading}${rows}<w:p><w:pPr>${sectionProperties(tocHeaders, "", tocMargins)}</w:pPr></w:p>`;
  })() : "";
  const front = Boolean(cover || toc);
  // The paper's header and footer, with Word's own page and page-count fields.
  const headerFooter = chalkLeeHeaderFooter(document.appearance);
  const pageContentWidth = pageWidth - page.marginsPt.left - page.marginsPt.right;
  const runningLine = (line: ChalkLeeRunningLine, edge: "top" | "bottom", even = false) => {
    const look = chalkLeeRunningLook(headerFooter, line);
    const runStyle = runProperties([ownFonts(line.style?.fontFamilies ?? headerFooter.fontFamilies), look.fontWeight === "bold" ? "<w:b/>" : "", look.letterSpacingEm ? `<w:spacing w:val="${Math.round(look.letterSpacingEm * look.fontSizePt * 20)}"/>` : "", `<w:sz w:val="${Math.round(look.fontSizePt * 2)}"/>`, `<w:color w:val="${color(look.color, "1F2937")}"/>`]);
    // The chapter and section are Word's own: it writes on each page the last 大标题 or 标题 1 before or on it.
    const field = (instruction: string, shown: string) => `<w:fldSimple w:instr="${xml(instruction)}"><w:r><w:t xml:space="preserve">${xml(shown)}</w:t></w:r></w:fldSimple>`;
    const text = (value = "") => chalkLeeRunningParts(value.trim()).map(part => typeof part !== "string"
      ? part.field === "title" ? run(document.metadata.title)
      : part.field === "chapter" || part.field === "section" ? field(`STYLEREF "heading ${part.field === "chapter" ? 1 : 2}"`, "")
      : field(part.field === "page" ? "PAGE" : front ? "SECTIONPAGES" : "NUMPAGES", "1")
      : run(part)).join("");
    // Word measures borders in eighths of a point; its double border is two lines of that width.
    const border = (side: "top" | "bottom") => look.rule
      ? `<w:${side} w:val="${look.rule.style === "solid" ? "single" : look.rule.style}" w:sz="${Math.max(2, Math.min(96, Math.round(look.rule.widthPt * 8)))}" w:space="3" w:color="${color(look.rule.color, "374151")}"/>` : "";
    const near = edge === "top" ? "bottom" : "top";
    const rule = look.rule ? `<w:pBdr>${look.rule.bothSides ? border("top") + border("bottom") : border(near)}</w:pBdr>` : "";
    const parts = CHALKLEE_RUNNING_SLOTS.map(slot => text(line[slot]));
    // The outer margin's words on a centred tab in that margin: after the right one, or on an even page before the
    // left one, the paragraph reaching out into the margin.
    const outerPt = page.marginsPt.right, outer = line.outer?.trim() ? parts[3] : "";
    const tabs = `<w:tabs>${outer && even ? `<w:tab w:val="center" w:pos="${twips(-outerPt / 2)}"/><w:tab w:val="left" w:pos="0"/>` : ""}<w:tab w:val="center" w:pos="${twips(pageContentWidth / 2)}"/><w:tab w:val="right" w:pos="${twips(pageContentWidth)}"/>${outer && !even ? `<w:tab w:val="center" w:pos="${twips(pageContentWidth + outerPt / 2)}"/>` : ""}</w:tabs>`;
    const tab = "<w:r><w:tab/></w:r>";
    const across = `${parts[0]}${tab}${parts[1]}${tab}${parts[2]}`;
    return `<w:p><w:pPr>${rule}${tabs}<w:spacing w:before="0" w:after="0"/>${outer && even ? `<w:ind w:left="${twips(-outerPt)}"/>` : ""}${runStyle}</w:pPr>${!outer ? across : even ? `${tab}${outer}${tab}${across}` : `${across}${tab}${outer}`}</w:p>`
      .replace(/<w:r>(?:<w:rPr>)?/g, match => match === "<w:r>" ? `<w:r>${runStyle}` : match);
  };
  const references: string[] = [];
  // A book whose odd and even pages differ has headers and footers of its own on the even pages, as Word shows them.
  const sides = page.differentOddEven ? [["default", 1], ["even", 2]] as const : [["default", 1]] as const;
  for (const [place, tag, edge] of [["header", "hdr", "top"], ["footer", "ftr", "bottom"]] as const) {
    for (const [type, sample] of sides) {
      const line = chalkLeeRunningLineFor(headerFooter, place, sample, page.differentOddEven);
      if (!chalkLeeRunningLineVisible(line)) {
        // Without one of its own the body would take the header of the contents, and with it its drawing.
        if (place === "header" && tocPicture) references.push(`<w:headerReference w:type="${type}" r:id="${headerPart(`header${sample}.xml`, "<w:p/>")}"/>`);
        continue;
      }
      const part = `${place}${sample}.xml`;
      const id = relate(place, part);
      zip.file(`word/${part}`, header + `<w:${tag} xmlns:w="${W}" xmlns:r="${R}">${runningLine(line, edge, sample === 2)}</w:${tag}>`);
      contentTypes.set(`/word/${part}`, `application/vnd.openxmlformats-officedocument.wordprocessingml.${place}+xml`);
      references.push(`<w:${place}Reference w:type="${type}" r:id="${id}"/>`);
    }
  }
  relate("styles", "styles.xml");
  relate("settings", "settings.xml");
  // The paper's columns, with Word's line between them where the paper draws one; Word draws it as a thin line.
  const pageColumns = `<w:cols w:num="${page.columnCount ?? 1}" w:space="${twips(page.columnGapPt ?? 24)}"${page.columnRule && (page.columnCount ?? 1) > 1 ? ' w:sep="1"' : ""}/>`;
  // Word wants a paragraph between two tables, which would otherwise join, and at the end of a cell and of the body.
  const separated = (xmlText: string, last = true) => {
    const joined = xmlText.replace(/<\/w:tbl><w:tbl>/g, '</w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p><w:tbl>');
    return last ? joined.replace(/<\/w:tbl>$/, "</w:tbl><w:p/>") : joined;
  };
  // The body in sections: one for each run in columns, and one for each stretch across the page between them. Each
  // after the first goes on from the same page, and Word evens out the columns of each before the next, as the paper does.
  const sections: Array<{ columns: string; body: string; newPage?: boolean }> = [];
  for (const [index, piece] of content.split(/\u0001columns:(\d+|end)\u0001/).entries()) {
    if (index % 2) { sections.push({ columns: piece === "end" ? pageColumns : (() => { const run = columnRuns[Number(piece)]; return `<w:cols w:num="${run.count}" w:space="${twips(run.gapPt ?? 18)}"${run.rule ? ' w:sep="1"' : ""}/>`; })(), body: "", newPage: piece !== "end" && newPageRuns.has(Number(piece)) }); continue; }
    if (!sections.length) sections.push({ columns: pageColumns, body: "" });
    sections[sections.length - 1].body += piece;
  }
  const bodySections = sections.filter((part, index) => part.body || index === sections.length - 1);
  const sectionFor = (part: { columns: string; newPage?: boolean }, index: number) => sectionProperties(references.join("") + (index ? `<w:type w:val="${part.newPage ? "nextPage" : "continuous"}"/>` : ""),
    `${!index && front ? '<w:pgNumType w:start="1"/>' : ""}${part.columns}${!index && headerFooter.differentFirstPage ? "<w:titlePg/>" : ""}`);
  const bodyXml = bodySections.map((part, index) => index < bodySections.length - 1
    // The paragraph ending a section takes as little room as Word allows.
    ? `${separated(part.body, false)}<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr>${sectionFor(part, index)}</w:pPr></w:p>`
    : separated(part.body) + sectionFor(part, index)).join("");
  zip.file("word/document.xml", header + `<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${coverSection}${tocSection}${bodyXml}</w:body></w:document>`);
  const { ascii, eastAsia } = bodyFaces;
  const semanticStyles = Object.values(DOCX_STYLES).map(id => styleXml(id, STYLE_NAMES[id], "Normal", id === DOCX_STYLES.solution && solutionLook.text ? { color: solutionLook.text } : {}, bodyFaces)).join("") + [...ownStyles.values()].join("");
  zip.file("word/styles.xml", header + `<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${xml(ascii)}" w:hAnsi="${xml(ascii)}" w:eastAsia="${xml(eastAsia)}"/><w:color w:val="${color(body.color)}"/><w:sz w:val="${Math.round(fontPt * 2)}"/><w:szCs w:val="${Math.round(fontPt * 2)}"/><w:lang w:val="en-US" w:eastAsia="zh-CN" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="${twips(body.paragraphSpaceAfterPt ?? 0)}" w:line="${Math.round(bodyLineHeight * 240)}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${headingLooks.map((look, i) => styleXml(`Heading${i + 1}`, `heading ${i + 1}`, "Normal", look, bodyFaces, i)).join("")}${semanticStyles}${tocLook ? tocStyles(tocLook, pageWidth - tocMargins.left - tocMargins.right, fontPt, tocFonts, ownFonts(tocLook.firstLevelFontFamilies), tocTop) : ""}<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>${[...tableHeaders].map(style => tableHeaderStyle(style)).join("")}</w:styles>`);
  // A current Word document, not one opened in compatibility mode; tabs every two characters, as Chinese Word sets them.
  zip.file("word/settings.xml", header + `<w:settings xmlns:w="${W}" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">${page.differentOddEven && page.marginsPt.left !== page.marginsPt.right ? "<w:mirrorMargins/>" : ""}<w:defaultTabStop w:val="${twips(fontPt * 2)}"/>${page.differentOddEven ? "<w:evenAndOddHeaders/>" : ""}<w:characterSpacingControl w:val="doNotCompress"/>${toc ? '<w:updateFields w:val="true"/>' : ""}<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/><w:compatSetting w:name="overrideTableStyleFontSizeAndJustification" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/><w:compatSetting w:name="enableOpenTypeFeatures" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/><w:compatSetting w:name="doNotFlipMirrorIndents" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/></w:compat><m:mathPr><m:mathFont m:val="Cambria Math"/><m:brkBin m:val="before"/><m:brkBinSub m:val="--"/><m:smallFrac m:val="0"/><m:dispDef/><m:lMargin m:val="0"/><m:rMargin m:val="0"/><m:defJc m:val="centerGroup"/><m:wrapIndent m:val="1440"/><m:intLim m:val="subSup"/><m:naryLim m:val="undOvr"/></m:mathPr><w:themeFontLang w:val="en-US" w:eastAsia="zh-CN"/></w:settings>`);
  contentTypes.set("/word/settings.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml");
  zip.file("word/_rels/document.xml.rels", header + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships.join("")}</Relationships>`);
  // The document's title, as Word shows it in the file's properties.
  zip.file("docProps/core.xml", header + `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(document.metadata.title)}</dc:title></cp:coreProperties>`);
  contentTypes.set("/docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml");
  zip.file("_rels/.rels", header + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relType("officeDocument")}" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  zip.file("[Content_Types].xml", header + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...contentTypes].map(([extension, type]) => extension.startsWith("/") ? "" : `<Default Extension="${extension}" ContentType="${type}"/>`).join("")}${[...contentTypes].map(([part, type]) => part.startsWith("/") ? `<Override PartName="${part}" ContentType="${type}"/>` : "").join("")}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

/** Chinese faces as Word names them, by their names in lower case, as CSS matches them. */
const DOCX_EAST_ASIA_NAMES: Record<string, string> = {
  "songti sc": "宋体", simsun: "宋体", stsong: "宋体", "noto serif sc": "宋体", "noto serif cjk sc": "宋体",
  "kaiti sc": "楷体", kaiti: "楷体", stkaiti: "楷体",
  stfangsong: "仿宋", fangsong: "仿宋",
  "heiti sc": "黑体", simhei: "黑体", stheiti: "黑体", stxihei: "黑体", "noto sans cjk sc": "黑体",
  "microsoft yahei": "微软雅黑", "pingfang sc": "微软雅黑",
  dengxian: "等线",
  fangsong_gb2312: "仿宋_GB2312",
  kaiti_gb2312: "楷体_GB2312",
  "fzxiaobiaosong-b05s": "方正小标宋简体",
  "microsoft jhenghei": "微软正黑体",
  pmingliu: "新细明体",
  stzhongsong: "华文中宋", stxingkai: "华文行楷", lisu: "隶书", youyuan: "幼圆",
  // The faces shipped with ChalkLee, as the faces every Word has that come nearest them.
  "lxgw wenkai lite": "楷体", "noto sans sc black": "黑体"
};
const GENERIC_FONTS = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "math", "emoji", "fangsong", "-apple-system", "blinkmacsystemfont"]);

function normalizeDocxFontFamilies(fontFamilies: readonly string[] | undefined): string[] {
  return (fontFamilies ?? [])
    .map(name => name.trim().replace(/^(['"])(.*)\1$/, "$2").trim())
    .filter(name => name && !GENERIC_FONTS.has(name.toLowerCase()) && !/^var\(/i.test(name))
    // KaTeX_Main (Computer Modern) is bundled with ChalkLee; fall back to Times New Roman in Word.
    .map(name => /^katex_main$/i.test(name) ? "Times New Roman" : name);
}

/** The faces words stand in, and whether letters are set in the Chinese one, whichever it is (`CHALKLEE_LETTERS_AS_CHINESE`). */
type DocxFaces = { ascii: string; eastAsia: string; lettersAsChinese?: boolean };

/**
 * The Latin and the Chinese face a CSS fallback list names, each by the rule the paper uses to tell them apart, the
 * Chinese one as Word names it (宋体 for Songti SC). Either may be missing: then that script keeps the face around it,
 * letters that go by the Chinese face taking the list's own, which Word has to be told by name.
 */
function docxFaces(fontFamilies: readonly string[] | undefined, around: DocxFaces): { latin?: string; eastAsia?: string; lettersAsChinese?: boolean } {
  const concrete = normalizeDocxFontFamilies(fontFamilies);
  const chinese = concrete.find(isChineseFontFamily), eastAsia = chinese && (DOCX_EAST_ASIA_NAMES[chinese.toLowerCase()] ?? chinese);
  const latin = concrete.find(isLatinFontFamily);
  if (latin && isLettersAsChinese(latin)) return { latin: eastAsia ?? around.eastAsia, eastAsia, lettersAsChinese: true };
  return latin || !around.lettersAsChinese ? { latin, eastAsia } : { latin: eastAsia, eastAsia, lettersAsChinese: true };
}

/** Word's body faces for a list, as on the paper: a script the list names no face for keeps `around`. */
function docxRunFonts(fontFamilies: readonly string[] | undefined, around: DocxFaces = { ascii: "Times New Roman", eastAsia: "宋体" }): DocxFaces {
  const { latin, eastAsia, lettersAsChinese } = docxFaces(fontFamilies, around);
  return { ascii: latin ?? around.ascii, eastAsia: eastAsia ?? around.eastAsia, lettersAsChinese };
}

const docxRFonts = ({ ascii, eastAsia }: { ascii: string; eastAsia: string }) => `<w:rFonts w:ascii="${xml(ascii)}" w:hAnsi="${xml(ascii)}" w:eastAsia="${xml(eastAsia)}"/>`;

/** Where the number typed at a heading's start ends, in its words; 0 where it has none. */
function headingNumberPart(heading: { attrs: { numberLength?: number | null }; content?: ChalkLeeInlineNode[] }): number {
  const text = (heading.content ?? []).map(node => node.type === "text" ? node.text : "\uFFFC").join(""), set = heading.attrs.numberLength;
  if (typeof set === "number") return text.slice(set).trim() ? set : 0;
  return chalkLeeHeadingTypedNumber(text)?.to ?? 0;
}

/** Inline content with its first `length` characters in further marks; a mark the words carry themselves stays over them. */
function withLeadingMarks(nodes: readonly ChalkLeeInlineNode[] = [], length: number, marks: readonly ChalkLeeMark[]): ChalkLeeInlineNode[] {
  let left = length;
  return nodes.flatMap(node => {
    if (left <= 0 || node.type !== "text") { left -= left > 0 ? 1 : 0; return [node]; }
    const head = node.text.slice(0, left), rest = node.text.slice(left), own = node.marks ?? [];
    left -= head.length;
    const merged = [...marks.filter(mark => !own.some(item => item.type === mark.type)), ...own.map(item => {
      const under = item.type === "textStyle" && marks.find(mark => mark.type === "textStyle");
      return under ? { ...item, attrs: { ...under.attrs, ...item.attrs } } : item;
    })] as ChalkLeeMark[];
    return [{ ...node, text: head, marks: merged }, ...rest ? [{ ...node, text: rest }] : []];
  });
}

/** An inline CSS font-family value as Word rFonts: a Chinese face sets Chinese text, a Latin one letters. */
function docxInlineRunFonts(fontFamily: string, around: DocxFaces): string {
  const { latin, eastAsia } = docxFaces(fontFamily.split(","), around);
  if (!latin && !eastAsia) return "";
  return `<w:rFonts${latin ? ` w:ascii="${xml(latin)}" w:hAnsi="${xml(latin)}"` : ""}${eastAsia ? ` w:eastAsia="${xml(eastAsia)}"` : ""}/>`;
}

const unbracketed = (title: string) => title.replace(/^【(.*)】$/, "$1");

const borderXml = (side: string, { style, widthPt, color: ink, spacePt }: DocxBorder) => `<w:${side} w:val="${style}" w:sz="${Math.max(2, Math.min(96, Math.round(widthPt * 8)))}" w:space="${spacePt}" w:color="${ink}"/>`;

/** Words in a colour or on a tag. Word fills no more than the words, so the tag's room is a border in its own colour. */
function wordsProperties({ color: ink, fill, border, fonts, sizePt }: DocxWords, roomPt = 2): string[] {
  const line = !roomPt && !border ? null : fill && (!border || border === fill || fill === "FFFFFF") ? { ink: border ?? fill, width: roomPt } : border ? { ink: border, width: .75 } : null;
  return [fonts ?? "", sizePt ? `<w:sz w:val="${Math.round(sizePt * 2)}"/>` : "", sizePt ? `<w:szCs w:val="${Math.round(sizePt * 2)}"/>` : "", ink ? `<w:color w:val="${ink}"/>` : "", fill && fill !== "FFFFFF" ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : "",
    line && line.ink !== "FFFFFF" ? `<w:bdr w:val="single" w:sz="${Math.round((fill === "FFFFFF" ? .75 : line.width) * 8)}" w:space="0" w:color="${line.ink}"/>` : ""];
}

/** A Word paragraph style holding a look, on a page in the faces `around`; `level` makes it one of Word's headings. */
function styleXml(id: string, name: string, basedOn: string, look: DocxLook, around: DocxFaces, level?: number): string {
  const { latin, eastAsia } = docxFaces(look.fontFamilies, around), letters = latin ?? (look.chineseLetters ? eastAsia : undefined);
  const fonts = letters || eastAsia ? `<w:rFonts${letters ? ` w:ascii="${xml(letters)}" w:hAnsi="${xml(letters)}"` : ""}${eastAsia ? ` w:eastAsia="${xml(eastAsia)}"` : ""}/>` : "";
  const heading = level !== undefined, size = look.sizePt === undefined ? null : Math.round(look.sizePt * 2);
  const sides = (["top", "left", "bottom", "right"] as const).flatMap(side => look.borders?.[side] ? [borderXml(side, look.borders[side]!)] : []);
  return `<w:style w:type="paragraph"${heading ? "" : ' w:customStyle="1"'} w:styleId="${id}"><w:name w:val="${xml(name)}"/><w:basedOn w:val="${basedOn}"/>${heading ? '<w:next w:val="Normal"/>' : ""}<w:qFormat/>`
    + paragraphProperties({
      keepNext: heading || look.keepNext, keepLines: heading, pageBreakBefore: look.pageBreakBefore, borders: sides.join(""), shading: look.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${look.fill}"/>` : undefined,
      beforePt: look.beforePt, afterPt: look.afterPt, lineHeight: look.lineHeight, leftPt: look.leftPt, rightPt: look.rightPt,
      leftChars: look.leftChars, rightChars: look.rightChars, firstLineChars: look.firstLineChars,
      ...((look.firstLinePt ?? 0) < 0 ? { hangingPt: -look.firstLinePt! } : { firstLinePt: look.firstLinePt }), align: look.align, alignLeft: true, outlineLevel: level
    })
    + runProperties([fonts, look.bold === undefined ? "" : look.bold ? "<w:b/>" : '<w:b w:val="0"/>', look.bold === false ? '<w:bCs w:val="0"/>' : "", look.italic === undefined ? "" : look.italic ? "<w:i/>" : '<w:i w:val="0"/>',
      look.letterSpacingPt ? `<w:spacing w:val="${twips(look.letterSpacingPt)}"/>` : "", size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : "",
      look.underline === undefined ? "" : `<w:u w:val="${look.underline ? "single" : "none"}"/>`,
      // White words keep a fill of their own inside a band: a preview that draws no paragraph's fill would lose them.
      ...wordsProperties({ color: look.color, fill: look.wordsFill ?? (look.color === "FFFFFF" ? look.fill : undefined) }, look.wordsFill ? 4 : 0)]) + "</w:style>";
}

/** A heading Word does not list as it updates the contents: set as its level is, under a name of its own. */
const unlistedHeadingStyle = (level: number) => `<w:style w:type="paragraph" w:customStyle="1" w:styleId="Heading${level}Unlisted"><w:name w:val="标题 ${level}（不列入目录）"/><w:basedOn w:val="Heading${level}"/><w:next w:val="Normal"/><w:qFormat/></w:style>`;

/**
 * Word's own contents styles, with the leader to the page number at the right edge. Word sets each entry in the style of
 * its heading's level as it updates the contents, so the highest level listed, `top`, takes the look of the first.
 */
function tocStyles(look: ReturnType<typeof chalkLeeTocLook>, widthPt: number, bodySizePt: number, fonts: string, firstFonts: string, top: number) {
  const leader = look.leader === "dots" ? "dot" : look.leader === "line" ? "underscore" : "none";
  return [0, 1, 2].map(depth => {
    const first = depth === 0, level = top + depth;
    const ink = color(first ? look.firstLevelColor : look.color, "1C2024");
    const size = look.fontSizePt ? ["sz", "szCs"].map(name => `<w:${name} w:val="${Math.round(look.fontSizePt! * 2)}"/>`) : [];
    return `<w:style w:type="paragraph" w:styleId="TOC${level}"><w:name w:val="toc ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:tabs><w:tab w:val="right" w:leader="${leader}" w:pos="${twips(widthPt)}"/></w:tabs><w:spacing w:before="${first ? twips(look.groupSpacePt) : 0}" w:after="0" w:line="${twips(look.rowHeightPt)}" w:lineRule="atLeast"/><w:ind w:left="${look.indent ? twips(depth * bodySizePt * 2) : 0}" w:right="${twips(40)}"/></w:pPr>${runProperties([first ? firstFonts : fonts, first && look.firstLevelBold ? "<w:b/>" : "", `<w:color w:val="${ink}"/>`, ...size])}</w:style>`;
  }).join("");
}
