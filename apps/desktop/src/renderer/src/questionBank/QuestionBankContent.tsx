import { imageSvgWithText } from "../../../shared/document/svgLabels";
import "mathlive/static.css";
import type { JSONContent } from "@tiptap/core";
import { renderChalkLeeMathMarkup } from "../editor/mathMarkup";
import { chalkLeeContentHasMath, chalkLeeShownFontFamilies, useChalkLeeChineseFont, useChalkLeeLatinFont } from "../editor/latinFont";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Star } from "lucide-react";
import { CHALKLEE_DIFFICULTIES, CHALKLEE_DIFFICULTY_LABELS, chalkLeeSpanFontFamily, chalkLeeGraphicPicture, chalkLeeGroupContinuesNumbers, chalkLeeQuestionNumberName, type ChalkLeeDifficulty } from "@chalklee/format";
import { fitChalkLeeEquals } from "../editor/equalsLayout";
import { chalkLeeEqualsGroups } from "../../../shared/document/equalsAlign";
import { chalkLeeTabStopsAttribute, fitChalkLeeTabStops } from "../editor/tabStops";
import { chalkLeePaperFontStyle } from "../../../shared/document/bodyFonts";
import { normalizeQuestionText, type QuestionBankEntry, type QuestionBankLocation, type QuestionBasketItem, type QuestionSnapshot } from "../../../shared/questionBank/search";
import { standingFormulaAlign } from "../../../shared/document/mathLatex";
import { highlightText } from "../ui/highlightText";
import type { QuestionBankHighlight } from "./questionPresentation";

/** Which solution parts are shown under a question. */
export interface QuestionSolutionVisibility { answer: boolean; analysis: boolean }

function assetDataUrl(asset: { mediaType: string; data: ArrayBuffer }) {
  const bytes = new Uint8Array(asset.data);
  const nativeEncode = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (nativeEncode) return `data:${asset.mediaType};base64,${nativeEncode.call(bytes)}`;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return `data:${asset.mediaType};base64,${btoa(binary)}`;
}
function latexMarkup(latex: string) {
  try { return latex.trim() ? renderChalkLeeMathMarkup(latex) : ""; }
  catch { return ""; }
}

/** Whether any copy of a question is in the basket. */
export const inQuestionBasket = (basket: readonly QuestionBasketItem[], locations: readonly QuestionBankLocation[]) =>
  basket.some(item => locations.some(location => item.relativePath === location.relativePath && item.questionId === location.questionId));

/** Paper name and question number, e.g. "高三开学考 · 第 7 题". */
export function questionSourceLabel(entry: { documentTitle: string; number: string }) {
  return `${entry.documentTitle}${entry.number ? ` · ${chalkLeeQuestionNumberName(entry.number)}` : ""}`;
}

export function QuestionTypeTag({ type }: { type: QuestionBankEntry["type"] }) {
  return <span className="question-type-tag">{type}</span>;
}

/**
 * A difficulty read at a glance down a list of questions: five stars, one lit for each step from 易 to 难, so
 * 较易 and 较难 do not look alike as their names do. The name is the tooltip; filters and properties keep the names.
 */
export function DifficultyStars({ difficulty }: { difficulty: ChalkLeeDifficulty }) {
  const lit = CHALKLEE_DIFFICULTIES.indexOf(difficulty) + 1;
  const label = `难度：${CHALKLEE_DIFFICULTY_LABELS[difficulty]}`;
  return (
    <span className="difficulty-stars" role="img" aria-label={label} title={label}>
      {CHALKLEE_DIFFICULTIES.map((step, index) => <Star key={step} size={10} strokeWidth={0} fill="currentColor" className={index < lit ? "lit" : undefined} aria-hidden="true" />)}
    </span>
  );
}

function Formula({ latex, highlight, block = false }: { latex: string; highlight: QuestionBankHighlight; block?: boolean }) {
  const normalized = highlight.tokens.length ? normalizeQuestionText(`$${latex}$`) : "";
  const hit = highlight.tokens.some(token => normalized.includes(token));
  const markup = latexMarkup(latex);
  const className = `question-bank-math${block ? " block" : ""}${hit ? " hit" : ""}`;
  // The named math node conveys the formula. MathLive's visual spans would expose its glyphs again in layout order.
  return markup
    ? <span className={className} role="math" aria-label={latex}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: markup }} /></span>
    : <span className={className}>{latex}</span>;
}

/** Plain index text where formulas are kept as `$latex$`. */
export function QuestionBankText({ text, highlight, formatFormulas = true }: { text: string; highlight: QuestionBankHighlight; formatFormulas?: boolean }) {
  return <>{text.split(/(\$[^$]*\$)/).map((segment, index) => {
    if (!segment) return null;
    if (segment.length > 1 && segment.startsWith("$") && segment.endsWith("$")) {
      const latex = segment.slice(1, -1);
      return formatFormulas ? <Formula key={index} latex={latex} highlight={highlight} />
        : <span key={index} className="question-bank-math-source" role="math" aria-label={latex}>{latex}</span>;
    }
    return <Fragment key={index}>{highlightText(segment.replace(/＄/g, "$"), highlight.words)}</Fragment>;
  })}</>;
}

type Node = { type?: string; text?: string; attrs?: Record<string, any>; marks?: Array<{ type: string; attrs?: Record<string, any> }>; content?: Node[] };

const useCardLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
const NEAR_BLACK = /^(#0{3}(0{3})?|black|rgb\(0,\s*0,\s*0\))$/i;
/** The look a text run carries on the paper. Plain black follows the card, so it stays readable in dark appearance. */
const WAVY: CSSProperties = { textDecoration: "underline wavy", textDecorationThickness: ".06em", textUnderlineOffset: ".16em" };
function textRunStyle(attrs: Record<string, any> | undefined, bodySizePt: number | undefined): CSSProperties {
  const style: CSSProperties = {};
  if (attrs?.fontFamily) style.fontFamily = chalkLeeSpanFontFamily(String(attrs.fontFamily));
  if (attrs?.fontWeight === "normal") style.fontWeight = 400;
  if (attrs?.fontSizePt && bodySizePt) style.fontSize = `${Number(attrs.fontSizePt) / bodySizePt}em`;
  if (attrs?.color && !NEAR_BLACK.test(String(attrs.color))) style.color = String(attrs.color);
  if (attrs?.backgroundColor) { style.backgroundColor = String(attrs.backgroundColor); style.color ??= "#000"; }
  if (attrs?.emphasis === "dot") { style.textEmphasis = "filled dot"; style.textEmphasisPosition = "under right"; }
  return style;
}
const pt = (value: unknown) => typeof value === "number" && value !== 0 ? `${value}pt` : undefined;
const blockStyle = (attrs: Record<string, any> | undefined): CSSProperties => ({
  textAlign: attrs?.textAlign ?? undefined, paddingLeft: pt(attrs?.indentLeftPt), paddingRight: pt(attrs?.indentRightPt), textIndent: attrs?.firstLineIndentChars ? `${attrs.firstLineIndentChars}em` : pt(attrs?.firstLineIndentPt)
});
const figureAlign = (align: unknown) => align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center";

/** Gives a viewBox-only SVG explicit pixel dimensions at its target preview width so shrink-to-fit containers do not collapse it. */
export function questionBankGraphicPicture(svg: string, widthPx: number) {
  const sized = svg.replace(/^(\s*<svg\b)([^>]*)(>)/i, (tag, open: string, attributes: string, close: string) => {
    const box = attributes.match(/\sviewBox\s*=\s*["']\s*[+-]?[\d.eE+-]+[\s,]+[+-]?[\d.eE+-]+[\s,]+([+-]?[\d.eE+-]+)[\s,]+([+-]?[\d.eE+-]+)/i);
    if (!box) return tag;
    const width = Number(box[1]), height = Number(box[2]);
    if (!(width > 0 && height > 0)) return tag;
    const cleaned = attributes.replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, "");
    return `${open}${cleaned} width="${Math.round(widthPx)}" height="${Math.max(1, Math.round(widthPx * height / width))}"${close}`;
  });
  return chalkLeeGraphicPicture(sized);
}

const region = (node: Node, type: string) => node.content?.find(child => child.type === type);
const plainLength = (node: Node | undefined): number => !node ? 0 : node.type === "text" ? (node.text ?? "").length
  : node.type === "image" || node.type === "imageInline" ? 99 : node.type === "mathInline" ? 6 : (node.content ?? []).reduce((total, child) => total + plainLength(child), 0);

function questionNumber(node: Node, ordinal: number) {
  const number = node.attrs?.number;
  if (number?.mode === "fixed") return String(number.label ?? "");
  if (number?.mode === "none") return "";
  return String(ordinal);
}

function tableColumns(table: Node) {
  const widths = Array.isArray(table.attrs?.columnWidthsPt) ? table.attrs!.columnWidthsPt.map(Number) as number[] : [];
  const total = widths.reduce((sum, width) => sum + width, 0);
  if (!total || widths.some(width => !Number.isFinite(width) || width <= 0)) return null;
  return <colgroup>{widths.map((width, index) => <col key={index} style={{ width: `${width / total * 100}%` }} />)}</colgroup>;
}

/** Read-only blocks shared by saved questions and the current editor's unsaved solutions. */
export function questionBlockRenderer(imageUrl: (node: Node) => string | undefined,
  { highlight = { words: [], tokens: [] }, fontSizePt, pendingAssets }: {
    highlight?: QuestionBankHighlight; fontSizePt?: number; pendingAssets?: readonly string[];
  } = {}) {
  const inline = (nodes: Node[] | undefined, tabStops = false): ReactNode => (nodes ?? []).map((node, index) => {
    switch (node.type) {
      case "text": {
        let content: ReactNode = tabStops && node.text?.includes("\t")
          ? node.text.split(/(\t)/).map((part, at) => part === "\t" ? <span key={at} className="chalklee-tab">{part}</span> : <Fragment key={at}>{highlightText(part, highlight.words)}</Fragment>)
          : highlightText(node.text ?? "", highlight.words);
        for (const mark of node.marks ?? []) {
          if (mark.type === "bold") content = <strong>{content}</strong>;
          else if (mark.type === "italic") content = <em>{content}</em>;
          else if (mark.type === "underline") content = <u style={mark.attrs?.style === "wavy" ? WAVY : undefined}>{content}</u>;
          else if (mark.type === "strike") content = <s>{content}</s>;
          else if (mark.type === "superscript") content = <sup>{content}</sup>;
          else if (mark.type === "subscript") content = <sub>{content}</sub>;
          else if (mark.type === "textStyle") content = <span style={textRunStyle(mark.attrs, fontSizePt)}>{content}</span>;
          // Reads as a link, as on the paper, without leaving the app from a list of questions.
          else if (mark.type === "link") content = <span className="question-bank-link-text" title={String(mark.attrs?.href ?? "")}>{content}</span>;
        }
        return <Fragment key={index}>{content}</Fragment>;
      }
      case "mathInline": return <Formula key={index} latex={String(node.attrs?.latex ?? "")} highlight={highlight} />;
      case "blank": return node.attrs?.shape
        ? <span key={index} className="question-bank-blank" data-shape={String(node.attrs.shape)}>{node.attrs?.label ?? ""}</span>
        : <span key={index} className="question-bank-blank" style={{ width: `${Number(node.attrs?.widthPt ?? 72)}pt` }}>{node.attrs?.label ?? ""}</span>;
      case "hardBreak": return <br key={index} />;
      case "imageInline": return image(node, index, true);
      default: return <Fragment key={index}>{inline(node.content)}</Fragment>;
    }
  });

  function image(node: Node, key: number, inlineImage = false) {
    const id = String(node.attrs?.assetId ?? "");
    const redraw = node.attrs?.redraw?.svg;
    const url = redraw ? chalkLeeGraphicPicture(redraw) : imageUrl(node);
    if (!url) return <span key={key} className="question-bank-figure-missing">{pendingAssets?.includes(id) ? "正在读取图片…" : "图片缺失"}</span>;
    const widthPt = Number(node.attrs?.widthPt);
    const sized = Number.isFinite(widthPt) && widthPt > 0;
    const style = (sized ? { "--question-image-width": `${Math.round(widthPt * 4 / 3)}px`, width: `${Math.round(widthPt * 4 / 3)}px`, ...(inlineImage ? { maxHeight: "none" } : {}) } : {}) as CSSProperties;
    return <img key={key} className={inlineImage ? "question-bank-image inline" : "question-bank-image"} src={url} alt={String(node.attrs?.alt ?? "题目配图")} style={style} draggable={false} />;
  }

  const blocks = (nodes: Node[] | undefined): ReactNode => {
    const aligned = new Map(chalkLeeEqualsGroups(nodes ?? []).flatMap(group => group.map(({ index, role, place }) =>
      [index, { "data-equals-head": role === "head" ? "" : undefined, "data-equals-sign": place.nth }] as const)));
    let listNumber = 0;
    return (nodes ?? []).map((node, index) => {
    const listType = node.type === "paragraph" ? node.attrs?.listType : undefined;
    const tabStops = chalkLeeTabStopsAttribute(node.attrs?.tabStops) ?? undefined;
    if (listType === "ordered") listNumber = nodes![index - 1]?.attrs?.listType === "ordered" ? listNumber + 1 : Number(node.attrs?.listStart ?? 1);
    switch (node.type) {
      case "paragraph": return <p key={index} {...aligned.get(index)} style={blockStyle(node.attrs)} data-tab-stops={tabStops} className={listType ? "question-bank-list-item" : undefined}>
        {listType ? <span className="question-bank-list-mark">{listType === "ordered" ? `${listNumber}.` : "•"}</span> : null}{inline(node.content, Boolean(tabStops))}
      </p>;
      case "heading": return <p key={index} className="question-bank-heading" style={blockStyle(node.attrs)} data-tab-stops={tabStops}>{inline(node.content, Boolean(tabStops))}</p>;
      case "blockMath": return <div key={index} {...aligned.get(index)} className="question-bank-math-row" style={{ textAlign: standingFormulaAlign(node.attrs ?? {}) }}><Formula latex={String(node.attrs?.latex ?? "")} highlight={highlight} block /></div>;
      case "image": return <div key={index} className="question-bank-figure" style={node.attrs?.textAlign ? { justifyContent: figureAlign(node.attrs.textAlign) } : undefined}>{image(node, index)}</div>;
      case "graphic": {
        const percent = Number(node.attrs?.widthPercent);
        const widthPx = Math.max(40, Math.round((Number.isFinite(percent) && percent > 0 ? percent : 100) * 4));
        return <div key={index} className="question-bank-figure" style={node.attrs?.textAlign ? { justifyContent: figureAlign(node.attrs.textAlign) } : undefined}><img className="question-bank-image" src={questionBankGraphicPicture(String(node.attrs?.svg ?? ""), widthPx)}
          alt={String(node.attrs?.alt ?? node.attrs?.caption ?? "图形")} style={{ "--question-image-width": `${widthPx}px` } as CSSProperties} draggable={false} /></div>;
      }
      case "table": return (
        <div key={index} className="question-bank-table"><table style={node.attrs?.widthPt ? { width: `${node.attrs.widthPt}pt`, maxWidth: "100%" } : undefined}>{tableColumns(node)}<tbody>{(node.content ?? []).map((row, rowIndex) => (
          <tr key={rowIndex}>{(row.content ?? []).map((cell, cellIndex) => (
            <td key={cellIndex} colSpan={cell.attrs?.colspan ?? undefined} rowSpan={cell.attrs?.rowspan ?? undefined}>{blocks(cell.content)}</td>
          ))}</tr>
        ))}</tbody></table></div>
      );
      // Only the words printed on answer lines show; the bank leaves out the empty lines.
      case "answerLine": return node.content?.length ? <p key={index}>{inline(node.content)}</p> : null;
      case "pageBreak": return null;
      default: return <Fragment key={index}>{blocks(node.content)}</Fragment>;
    }
    });
  };
  return blocks;
}

/** Read-only rendering of a saved question: the paper's type, formats, figures, tables and option layout, without its page layout. */
export function QuestionSnapshotView({ snapshot: preview, highlight, showSolutions }: { snapshot: QuestionSnapshot; highlight: QuestionBankHighlight; showSolutions: QuestionSolutionVisibility }) {
  const [loaded, setLoaded] = useState<{ preview: QuestionSnapshot; full: QuestionSnapshot | null }>();
  const requested = useRef<{ preview: QuestionSnapshot; promise: Promise<QuestionSnapshot | null> }>();
  const latinFont = useChalkLeeLatinFont();
  const chineseFont = useChalkLeeChineseFont();
  const deferred = Boolean(preview.deferredAssetIds?.length && (showSolutions.answer || showSolutions.analysis));
  useEffect(() => {
    if (!deferred) return;
    const { path, questionId } = preview.location;
    if (requested.current?.preview !== preview) {
      requested.current = { preview, promise: window.chalkLee.readQuestionSnapshot(path, questionId).catch(() => null) };
    }
    const request = requested.current;
    let live = true;
    void request.promise.then(full => {
      if (!full && requested.current === request) requested.current = undefined;
      if (live) setLoaded(current => current?.preview === preview && current.full === full ? current : { preview, full });
    });
    return () => { live = false; };
  }, [deferred, preview]);
  const snapshot = (loaded?.preview === preview ? loaded.full : null) ?? preview;
  const pendingAssets = loaded?.preview === preview ? undefined : preview.deferredAssetIds;

  // Encode only rendered images. Folded answers and analysis can contain large figures.
  const assets = useMemo(() => new Map(snapshot.assets.map(asset => [asset.id, asset])), [snapshot]);
  const urls = useMemo(() => new Map<string, string>(), [preview]);

  // As on the paper, the text after a tab lines up with the paragraph's stops, where the card is wide enough for them.
  const richRef = useRef<HTMLDivElement>(null);
  useCardLayoutEffect(() => {
    if (!richRef.current) return;
    fitChalkLeeEquals(richRef.current, 1);
    fitChalkLeeTabStops(richRef.current, 1);
  });

  const blocks = questionBlockRenderer(node => {
    const id = String(node.attrs?.assetId ?? "");
    const asset = assets.get(id);
    if (!asset) return;
    const urlKey = `${asset.mediaType}/${asset.sha256}`;
    let url = urls.get(urlKey);
    if (asset.mediaType === "image/svg+xml" && node.attrs?.svgText) {
      const source = new TextDecoder().decode(asset.data);
      try {
        const svg = imageSvgWithText(source, node.attrs.svgText);
        if (svg !== source) url = chalkLeeGraphicPicture(svg);
      } catch { /* Show the original when the text cannot be applied. */ }
    }
    if (!url) {
      url = assetDataUrl(asset);
      urls.set(urlKey, url);
    }
    return url;
  }, { highlight, fontSizePt: snapshot.paper?.fontSizePt, pendingAssets });

  const options = (group: Node | undefined) => {
    const items = group?.content ?? [];
    if (!items.length) return null;
    // Mirror the paper's option layout; "auto" flows like the paper instead of guessing from text length.
    const layout = String(group?.attrs?.layout ?? "");
    const wide = items.some(option => plainLength(option) > 16);
    const className =
      layout === "one-column" || (!layout && wide) ? "question-bank-options wide"
      : layout === "four-column" ? "question-bank-options four"
      : layout === "inline" || layout === "auto" ? "question-bank-options flow"
      : "question-bank-options";
    return <div className={className}>{items.map((option, index) => (
      <div key={index}><b>{option.attrs?.label}.</b><div>{blocks(option.content)}</div></div>
    ))}</div>;
  };

  const solutions = (node: Node) => (["questionAnswer", "questionAnalysis"] as const).map(type => {
    const part = (type === "questionAnswer" ? showSolutions.answer : showSolutions.analysis) ? region(node, type) : undefined;
    return part ? <div key={type} className="question-bank-solution"><span>{type === "questionAnswer" ? "答案" : "解析"}</span><div>{blocks(part.content)}</div></div> : null;
  });

  const question = (node: Node): ReactNode => {
    const group = node.type === "questionGroup";
    const subs = region(node, "subQuestionList")?.content ?? [];
    // A group whose subquestions take the paper's numbers was indexed by them, as 33–36, and counts on from the first.
    const first = chalkLeeGroupContinuesNumbers(node) ? Number(/^\d+/.exec(snapshot.location.number)?.[0] ?? 1) : 1;
    let number = first;
    return <>
      {blocks(region(node, group ? "questionMaterial" : "questionStem")?.content)}
      {options(region(node, "optionGroup"))}
      {subs.length ? <ol className="question-bank-subquestions">{subs.map((sub, index) => sub.type === "questionMaterial" ? <li key={index}><div>{blocks(sub.content)}</div></li> : (
        <li key={index}><span className="question-bank-sub-number">{questionNumber(sub, number++)}</span><div>{question(sub)}</div></li>
      ))}</ol> : null}
      {solutions(node)}
    </>;
  };

  const shownFonts = snapshot.paper?.fontFamilies.length
    ? chalkLeeShownFontFamilies(snapshot.paper.fontFamilies, latinFont, chineseFont, snapshot.paper.hasMath ?? chalkLeeContentHasMath(snapshot.node as JSONContent)) : null;
  // As on the paper: text in faces named for one script keeps the paper's face for the other, words in formulas its faces.
  const paperType = shownFonts ? chalkLeePaperFontStyle(shownFonts) as CSSProperties : undefined;
  return <div ref={richRef} className="question-bank-rich" style={paperType}>{question(snapshot.node as Node)}</div>;
}

/**
 * The saved question read fresh from disk, answers and analysis folded; `children` adds actions below. `part` reads
 * subquestion `questionId` with its group's material, as the basket holds one taken by itself.
 */
export function QuestionPreview({ path, questionId, part = false, contentHash, fallback, highlight, hasSolutions, children }: {
  path: string;
  questionId: string;
  part?: boolean;
  contentHash: string;
  fallback: string;
  highlight: QuestionBankHighlight;
  hasSolutions: boolean;
  children?: ReactNode;
}) {
  const [snapshot, setSnapshot] = useState<QuestionSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSolutions, setShowSolutions] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setSnapshot(null); setError(null);
    window.chalkLee.readQuestionSnapshot(path, questionId, true, part)
      .then(result => { if (!cancelled) setSnapshot(result); })
      .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { cancelled = true; };
  }, [path, questionId, part, contentHash]);
  return (
    <div className="question-bank-preview">
      {error ? <p className="question-bank-preview-error">{error}</p>
        : snapshot ? <QuestionSnapshotView snapshot={snapshot} highlight={highlight} showSolutions={{ answer: showSolutions, analysis: showSolutions }} />
        : <div className="question-bank-preview-loading"><QuestionBankText text={fallback} highlight={highlight} /></div>}
      {hasSolutions || children ? (
        <div className="question-bank-preview-actions">
          {hasSolutions ? (
            <button type="button" className="question-bank-link" aria-expanded={showSolutions} onClick={() => setShowSolutions(value => !value)}>
              {showSolutions ? <ChevronDown size={12} /> : <ChevronRight size={12} />}答案与解析
            </button>
          ) : null}
          {children}
        </div>
      ) : null}
    </div>
  );
}
