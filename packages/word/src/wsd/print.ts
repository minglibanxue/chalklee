import type { WordBlock, WordParagraph, WordSection } from "../model";
import { mathOperator } from "./composition";
import { defaultTextSize, framePadding, mixedLineHeight, paperScale } from "./metrics";

type Paper = NonNullable<WordSection["paperArt"]>;
const size = defaultTextSize, line = size * 1.5;
const imageScale = 145 * paperScale;
let metricContext: CanvasRenderingContext2D | null | undefined;
function sameFrame(print: NonNullable<WordParagraph["print"]>, other?: WordBlock) {
  if (other?.kind !== "paragraph" || !other.print?.frame) return false;
  // Boxed instructions can have separate title and body border styles.
  return other.print.frame === print.frame || (other.print.role === 0 && print.role === 0);
}
function picture(block?: WordBlock) {
  if (block?.kind !== "paragraph") return;
  const content = block.inlines.filter(i => i.kind !== "text" || i.text.trim());
  if (content.length === 1 && content[0].kind === "image") return content[0];
}

export function paperBackground(art: Paper, urls: string[], even: boolean, number: number, first = false) {
  const layer = first && art.first ? art.first : even && art.even ? art.even : art.odd;
  if (!layer || !urls[layer.asset]) return "";
  const host = document.createElement("div"), img = document.createElement("img");
  img.alt = ""; img.src = urls[layer.asset];
  img.style.cssText = "display:block;width:100%;height:100%;position:absolute;inset:0;object-fit:fill";
  host.append(img);
  for (const field of layer.fields) {
    const label = document.createElement("span");
    label.style.cssText = "position:absolute;transform:translate(-50%, -50%)";
    Object.assign(label.style, { left: field.x + "px", top: field.y + "px", color: field.color, fontSize: field.size + "px" });
    label.textContent = String(number);
    host.append(label);
  }
  return host.innerHTML;
}

/** Keep the two diagrams in the source for editing. On paper a solution
 * drawing anchored upwards over the question figure occupies its place. */
export function printBlocks(blocks: WordBlock[], width: number, pageHeight = Infinity, localOnly = false) {
  const result: WordBlock[] = [];
  const covered = new Set<number>();
  let beside = 0;
  for (const [i, source] of blocks.entries()) {
    if (covered.has(i)) continue;
    if (source.kind !== "paragraph" || source.styleId !== "ee-continuation" || source.pageBreakBefore) beside = 0;
    if (source.kind !== "paragraph" || !source.print) { result.push(source); continue; }
    const { role, blankLines, blankHeight, anchor, metrics, frame, font } = source.print;
    const gap = Math.min(blankHeight ?? blankLines * line, 40 * line);
    const before = source.pageBreakBefore && i ? 0 : gap;
    const print = { ...source.print };
    const next = blocks[i + 1], previous = blocks[i - 1];
    if (frame) {
      print.joinAbove = !gap && !source.pageBreakBefore && sameFrame(print, previous);
      print.joinBelow = next?.kind === "paragraph" && !next.print?.blankLines && !next.pageBreakBefore && sameFrame(print, next);
    }
    // Without a bound master, retain the content layout and its figures.
    // Only the numbered frame itself needs its native text metrics.
    if (localOnly && !print.decoration) {
      result.push(print.box?.color || print.box?.fill ? { ...source, print } : source);
      continue;
    }
    const block: WordParagraph = { ...source, print,
      textStyle: { ...source.textStyle, size: source.heading === 1 ? 24 : size, ...font },
      style: { ...source.style, lineHeight: undefined, linePixels: line, after: 0, ...metrics, before: before + (metrics?.before ?? 0) } };
    // layoutWord already starts a fresh page for a new section. A second
    // break at a nonzero top margin would produce an empty first leaf.
    if (!i) block.pageBreakBefore = false;
    const { style } = block;
    if (print.decoration) {
      const { marker, body } = print.decoration;
      block.markerStyle = { size: block.textStyle.size, bold: false, ...marker };
      if (block.styleId !== "ee-question") {
        block.marker ??= print.label;
        block.textStyle = { ...block.textStyle, latinFont: undefined, bold: false, ...body };
      }
    }
    if (block.heading && !print.illustrated) {
      style.indent = 0;
      if (block.heading === 1) block.textStyle.bold = font?.bold ?? false;
    }
    if (block.optionStarts) {
      // Move the first-line indent outside the option grid. Applying it
      // to just the first cell forces the last cell onto a separate line.
      style.left = (style.left ?? 0) + (style.indent ?? 0);
      style.indent = 0;
      style.right = Math.max(style.right ?? 0, beside);
      style.keepLines = true;
    }
    if (frame && !role && style.align === "center") style.indent = 0;
    if (!localOnly && block.pageBreakBefore && gap && previous?.kind === "paragraph" && !previous.print?.anchor) {
      // Blank lines belong to the preceding page, including those which
      // run onto a leaf of their own before an explicit page break.
      const prior = result.at(-1);
      if (prior?.kind === "paragraph" && prior !== previous) prior.style.after = gap;
    }
    if ((style.left ?? 0) + (style.right ?? 0) + (style.indent ?? 0) > width - 16) {
      style.indent = style.left = style.right = 0;
    }
    const image = picture(block);
    if (!localOnly && image?.width && image.height) {
      let art = image, w = image.width, h = image.height;
      const overlay = blocks[i + 2];
      const drawing = picture(overlay);
      const offset = overlay?.kind === "paragraph" && overlay.print?.anchor;
      if (source.styleId === "ee-continuation" && previous?.kind === "paragraph" && previous.styleId === "ee-question"
          && next?.kind === "paragraph" && next.styleId === "ee-analysis" && !next.pageBreakBefore
          && drawing?.width && drawing.height && offset && offset.y < 0 && offset.horizontal === 13
          && -offset.y * paperScale < (image.height + drawing.height) * 1.5) {
        art = drawing; w = drawing.width; h = drawing.height;
        covered.add(i + 2);
        style.left = next.print?.metrics?.left ?? 54;
        style.before = 0;
        style.after = Math.max(0, -offset.y * paperScale - drawing.height * imageScale);
        if (next.print?.blankLines) {
          // The anchor is relative to the center of a row. Any extra
          // depth of the question's last equation uses this clearance.
          print.anchorClearance = (previous.print?.metrics?.linePixels ?? line) / 2;
          style.after += print.anchorClearance;
        }
        style.keepNext = true;
      }
      const scale = Math.min(imageScale, Math.max(1, width - (style.left ?? 0) - (style.right ?? 0)) / w);
      style.indent = 0;
      const height = h * scale;
      block.inlines = [{ ...art, width: w * scale, height }];
      if (anchor && anchor.horizontal === 10 && previous?.kind === "paragraph" &&
          (previous.styleId === "ee-question" || previous.styleId === "ee-continuation")) {
        // Horizontal offsets carry a reference in their low two bits.
        // A legacy untagged negative offset is relative to the right edge.
        const tag = anchor.x & 3;
        const origin = tag === 2 ? width / 2 : tag === 3 || (!tag && anchor.x < 0) ? width : 0;
        const x = Math.min(width - w * scale, Math.max(0, origin + (anchor.x & ~3) * paperScale));
        const owner = result.at(-1);
        const subquestion = previous.styleId === "ee-continuation";
        const y = anchor.y * paperScale + (previous.print?.metrics?.linePixels ?? line) / 2;
        if (owner?.kind === "paragraph" && owner !== previous && owner.id === previous.id && !picture(owner)
            && next?.kind === "paragraph" && !next.pageBreakBefore &&
            (next.styleId === "ee-analysis" || next.styleId === "ee-continuation" ||
              (subquestion && next.styleId === "ee-question" && next.print?.answerHeight)) &&
            y >= 0 && y + height < pageHeight) {
          if (x > width / 2) {
            beside = width - x + size / 2;
            if (subquestion && y < (owner.style.linePixels ?? line)) owner.style.right = Math.max(owner.style.right ?? 0, beside);
          }
          owner.drawings = [...owner.drawings ?? [], {
            x: { relative: "margin", offset: x }, y: { relative: "paragraph", offset: y },
            width: w * scale, height, order: i, behind: false, content: art
          }];
          continue;
        }
        style.align = "right";
        style.right = Math.max(0, width - x - w * scale);
        style.before = Math.max(0, Math.min(3 * line, anchor.y * paperScale - 2.5 * line));
      }
      if (image.width / image.height > 6 && image.width * imageScale >= width * .8) {
        if (before > 10 * line) { block.pageBreakBefore = true; style.before = 0; }
        style.keepNext = true;
      }
    } else if (block.styleId === "ee-prose" && /\t\d+\s*$/.test(block.inlines.map(t => t.kind === "text" ? t.text : "").join(""))) {
      if (role !== 29) style.indent = 0;
      style.tabStops ??= [{ position: width - (style.right ?? 0) - .5, align: "right", leader: "dot" }];
      // Approximate the top inset of the first contents row with
      // half the available leading. Interior rows share their leading.
      if ((!i || block.pageBreakBefore) && print.leading && style.tabStops.some(stop => stop.leader === "dot")) {
        const room = Math.max(0, (style.linePixels ?? 0) - (block.textStyle.size ?? size));
        style.before = (style.before ?? 0) + Math.min(room, print.leading) / 2;
      }
      if (!font && role === 29) style.left = 2.4 * size;
      else if (!font) { block.textStyle.bold = true; block.textStyle.font = "黑体"; }
    } else if (frame) {
      style.align ??= "justify";
    } else if (block.heading && block.print?.illustrated) {
      if (print.decoration) style.linePixels = Math.max(style.linePixels ?? 0, print.decoration.height);
      // Template headings already carry paragraph spacing. Only synthesize
      // surrounding space when no native metrics could be read.
      if (block.heading !== 1) {
        style.before = block.pageBreakBefore ? 0 : metrics ? (metrics.before ?? before) : 10;
        style.after = metrics ? (metrics.after ?? 0) : 8;
      }
    } else if (block.styleId === "ee-analysis" || block.styleId === "ee-answer") {
      style.left = Math.max(54, style.left ?? 0); style.before = 0;
      if (block.marker) { style.indent = -style.left; block.markerStyle = { color: "#ff0000", bold: true, size: 14 }; }
    } else if (block.styleId === "ee-question") {
      const hanging = Math.max(style.indent || 0, print.decoration?.start ?? 0) || (print.illustrated ? 54 : 20);
      style.left = (style.left ?? 0) + hanging;
      if (block.marker && !block.print?.illustrated && !metrics) style.after = 3;
      style.indent = -hanging;
      style.keepNext = !!picture(next) || !!(next?.kind === "paragraph" && next.styleId === "ee-continuation" &&
        !next.optionStarts && block.inlines.length === 1 && block.inlines[0].kind === "text" &&
        /^[（(][^）)]{1,18}[）)]$/.test(block.inlines[0].text.trim()));
      if (!block.print?.illustrated && previous?.kind === "paragraph" && previous.print?.anchor && before) {
        // The reserved answer lines include the preceding floating drawing.
        const prev = picture(result.at(-1));
        const prior = result.at(-1);
        const gap = prior?.kind === "paragraph" ? prior.style.before ?? 0 : 0;
        if (prev) style.before = Math.max(0, before - (prev.height ?? 0) - gap);
      }
    }
    result.push(block);
  }
  return result;
}

/** Keep a short section together when the only overflow is caused by
 * leading empty rows. Explicit page breaks and answer areas are fixed. */
export function fitSectionStart(flow: HTMLElement, blocks: WordBlock[], height: number) {
  const first = blocks[0];
  if (first?.kind !== "paragraph" || !first.print?.blankHeight || !flow.firstElementChild ||
      blocks.some(b => b.kind !== "paragraph" || b.pageBreakBefore || b.pageBreakAfter ||
        b.print?.answerHeight || b.drawings?.length)) return;
  const node = flow.firstElementChild as HTMLElement;
  const space = parseFloat(node.style.marginTop);
  const excess = Math.ceil(flow.lastElementChild!.getBoundingClientRect().bottom - flow.getBoundingClientRect().top - height);
  if (excess > 0 && excess <= Math.min(first.print.blankHeight, space)) node.style.marginTop = space - excess + "px";
}

/** Leave enough space for the whole diagram before the next question.
 * Measure first, then apply all clearances together to avoid repeated
 * layout. A taller solution or an existing writing area already suffices. */
export function clearQuestionFigures(flow: HTMLElement, blocks: WordBlock[]) {
  const nodes = Array.from(flow.children) as HTMLElement[];
  const changes: [HTMLElement, number][] = [], clearances: [HTMLElement, number][] = [];
  for (const [index, block] of blocks.entries()) {
    if (block.kind !== "paragraph" || !nodes[index]) continue;
    const clearance = block.print?.anchorClearance;
    if (clearance && nodes[index - 1]) {
      const question = nodes[index - 1];
      const pitch = parseFloat(question.style.lineHeight);
      const bottom = question.getBoundingClientRect().bottom;
      let used = 0;
      for (const math of question.querySelectorAll("math")) {
        const wrapper = math.parentElement;
        if (wrapper?.style.display !== "inline-block") continue;
        const rect = wrapper.getBoundingClientRect();
        if (bottom - rect.bottom < pitch / 2) used = Math.max(used, rect.height - pitch);
      }
      if (used > 0) clearances.push([nodes[index], Math.max(0, (block.style.after ?? 0) - Math.min(clearance, used))]);
    }
    if (!block.drawings?.length) continue;
    let next = index + 1;
    for (; next < blocks.length; next++) {
      const following = blocks[next];
      if (following.kind !== "paragraph" || following.pageBreakBefore ||
          !["ee-analysis", "ee-answer", "ee-continuation"].includes(following.styleId ?? "")) break;
    }
    const target = nodes[next];
    if (!target || target.dataset.breakBefore) continue;
    const extent = Math.max(...block.drawings.map(d => d.y.offset + d.height));
    const needed = nodes[index].getBoundingClientRect().top + extent - target.getBoundingClientRect().top;
    if (needed > 0) {
      const gap = Math.max(parseFloat(target.style.marginTop) || 0, parseFloat(nodes[next - 1].style.marginBottom) || 0);
      changes.push([target, gap + needed]);
    }
  }
  for (const [node, space] of clearances) node.style.marginBottom = space + "px";
  for (const [node, space] of changes) node.style.marginTop = space + "px";
}

function applyFontMetrics(el: HTMLElement, block: WordParagraph, print: NonNullable<WordParagraph["print"]>) {
  const pitch = block.style.linePixels, family = el.style.fontFamily;
  if (!pitch || !family) return .8;
  const context = metricContext ??= document.createElement("canvas").getContext?.("2d");
  if (!context) return .8;
  const font = (el.style.fontWeight || "normal") + " 1000px ";
  context.font = font + family;
  const { fontBoundingBoxAscent: above, fontBoundingBoxDescent: below } = context.measureText("国");
  if (!(above > 0 && below > 0 && Number.isFinite(above + below))) return .8;
  const ascent = above / (above + below);
  if (!el.dataset.eeLeaders && !print.mathRuns) return ascent;

  const em = block.textStyle.size ?? size;
  let height = mixedLineHeight(em, pitch, above, below, print.leading);
  if (!el.dataset.eeLeaders && block.textStyle.latinFont && block.textStyle.font && family.includes(",") &&
      block.inlines.some(item => item.kind === "text" && /[\p{Script=Han}，、；：．]/u.test(item.text))) {
    // Canvas can report the first family's metrics even when it lacks
    // the requested ideograph. Measure the CJK fallback independently.
    context.font = font + family.slice(family.indexOf(",") + 1);
    const cjk = context.measureText("国");
    const total = cjk.fontBoundingBoxAscent + cjk.fontBoundingBoxDescent;
    if (total > 0 && Number.isFinite(total)) {
      const extra = em * Math.abs(cjk.fontBoundingBoxAscent / total - ascent);
      height = Math.max(height, Math.min(pitch, em + (print.leading ?? 0)) + extra);
    }
  }
  el.style.lineHeight = height + "px";
  // Empty rows for working use the same baseline interval as the
  // question. Explicit answer dimensions remain unchanged.
  const { blankHeight, blankLines, answerHeight } = print;
  if (height > pitch && block.styleId === "ee-question" && !answerHeight && !block.pageBreakBefore &&
      blankHeight === blankLines * pitch && blankLines <= 40 && block.style.before) {
    el.style.marginTop = block.style.before + blankLines * (height - pitch) + "px";
  }
  return ascent;
}

/** Apply print treatments without changing the editable paragraph. */
export function stylePrintNode(el: HTMLElement, block: WordBlock, theme: string, urls: string[]) {
  if (block.kind !== "paragraph" || !block.print) return;
  if (!block.textStyle.bold) el.style.fontWeight = "normal";
  if (block.style.tabStops?.some(stop => stop.leader === "dot")) {
    // A dot leader is a repeating baseline glyph with a quarter-em advance.
    el.dataset.eeLeaders = block.textStyle.bold ? "bold" : "normal";
    // Forced breaks are cut at the border box, excluding margins.
    if (block.pageBreakBefore && block.style.before) {
      el.style.paddingTop = block.style.before + "px";
      el.style.marginTop = "0";
    }
  }
  const edge = block.print.decoration;
  const ascent = el.dataset.eeLeaders || block.print.mathRuns || edge
    ? applyFontMetrics(el, block, block.print) : .8;
  if (block.heading === 1 && block.style.align === "center") {
    // A trailing tab on a centered title carries a right-aligned note.
    const tab = el.querySelector<HTMLElement>("[data-word-tab]");
    const note = el.lastElementChild as HTMLElement | null;
    if (tab && note && !tab.parentElement?.textContent && tab.parentElement?.nextElementSibling === note &&
        !note.querySelector("img, math")) {
      el.style.position = "relative";
      tab.remove();
      Object.assign(note.style, { position: "absolute", right: "0", bottom: "0" });
    }
  }
  if (block.optionStarts) {
    el.style.paddingBlock = ".25em";
    for (const option of el.querySelectorAll<HTMLElement>(":scope > span")) {
      option.style.paddingRight = "2.5em";
      const label = option.firstElementChild?.firstChild;
      if (label?.nodeType !== 3 || !/^[A-Z]．/.test(label.textContent ?? "")) continue;
      const mark = document.createElement("span");
      mark.style.color = theme;
      mark.textContent = (label.textContent ?? "").slice(0, 2);
      label.textContent = (label.textContent ?? "").slice(2);
      label.before(mark);
    }
  }
  if (block.print.mathRuns && !block.optionStarts && !block.style.align &&
      (block.styleId === "ee-analysis" || block.styleId === "ee-question")) el.style.textAlign = "justify";
  if (block.styleId === "ee-question") {
    if (!block.print.mathRuns) el.style.letterSpacing = "-.008em";
    if (block.pageBreakBefore && block.print.metrics?.before) el.style.paddingTop = block.print.metrics.before + "px";
  }
  if (block.styleId === "ee-analysis" && !block.print.mathRuns) el.style.letterSpacing = "-.012em";
  for (const fraction of el.querySelectorAll("mfrac")) fraction.setAttribute("displaystyle", "true");
  // The ink of a stacked fraction or equation system can extend beyond
  // the text strut. Allow clearance above and below its bounding box.
  for (const math of el.querySelectorAll("math")) {
    const fraction = math.querySelector("mfrac"), rows = math.querySelectorAll("mtr");
    if ((!fraction && !rows.length) || !math.parentElement) continue;
    if (rows.length) {
      math.style.fontFamily = '"Cambria Math", "STIX Two Math", math';
      // Short rows need a full text strut. A stacked fraction already
      // provides much of that clearance on both sides of the baseline.
      for (const row of rows) {
        const padding = row.querySelector("mfrac") ? ".12em" : ".375em";
        for (const cell of row.querySelectorAll<MathMLElement>(":scope > mtd")) cell.style.paddingBlock = padding;
      }
    }
    Object.assign(math.parentElement.style, { display: "inline-block", verticalAlign: "middle", textIndent: "0",
      letterSpacing: "normal", lineHeight: "1", paddingBlock: !fraction ? "0" : rows.length ? ".09em" : ".28em" });
  }
  // Use the reduced script size of the print face. Nested fractions
  // and limits retain MathML's own scaling.
  for (const script of el.querySelectorAll<MathMLElement>("msub > :last-child, msup > :last-child, msubsup > :not(:first-child)")) {
    if (!script.closest("mfrac, mtable")) script.style.fontSize = "60%";
  }
  // The normal inter-operator gap is halved within equation boxes.
  for (const op of el.querySelectorAll("math mo")) {
    if (!mathOperator(op.textContent ?? "")) continue;
    if (op.previousElementSibling) op.setAttribute("lspace", ".09em");
    if (op.nextElementSibling && op.previousElementSibling) op.setAttribute("rspace", ".09em");
  }
  for (const op of el.querySelectorAll("msub mo")) {
    op.setAttribute("lspace", "0"); op.setAttribute("rspace", "0");
  }
  let marker = el.querySelector<HTMLElement>(".chalk-word-marker");
  if (block.print.frame) {
    if (block.print.role === 61) el.style.letterSpacing = ".018em";
    const { joinAbove, joinBelow, box } = block.print;
    const radius = box && !box.rounded ? "0" : ".55em";
    const top = joinAbove ? "0" : radius, bottom = joinBelow ? "0" : radius;
    const lineStyle = box?.dash === 2 ? "dotted" : box?.dash ? "dashed" : "solid";
    Object.assign(el.style, { boxSizing: "border-box", background: box?.fill ?? "transparent",
      border: box && !box.color ? "none" : Math.max(.5, box?.width ?? 1) + "px " + lineStyle + " " + (box?.color ?? theme),
      borderRadius: [top, top, bottom, bottom].join(" ") });
    if (joinAbove) el.style.borderTop = "none";
    if (joinBelow) el.style.borderBottom = "none";
  }
  if (!marker && edge && urls[edge.asset] && block.styleId !== "ee-question") {
    marker = document.createElement("span");
    el.prepend(marker);
  }
  if (!marker && block.heading && block.print.illustrated && block.textStyle.color === "#ffffff") {
    const title = document.createElement("span");
    Object.assign(title.style, { display: "inline-block", color: "white", background: theme, paddingInline: ".8em",
      borderRadius: ".25em", maxWidth: "100%", boxSizing: "border-box", verticalAlign: "top" });
    while (el.firstChild) title.append(el.firstChild);
    el.append(title);
  }
  if (!marker) return;
  marker.style.textIndent = "0";
  if (edge && urls[edge.asset]) {
    const strip = document.createElement("span");
    const heading = block.styleId !== "ee-question";
    const width = heading ? edge.width : Math.abs(block.style.indent || edge.start);
    Object.assign(strip.style, { position: "relative", display: "inline-block", textIndent: "0", boxSizing: "border-box",
      minWidth: `min(100%, ${width}px)`, minHeight: edge.height + "px", verticalAlign: heading ? "top" : "middle", maxWidth: "100%" });
    const image = `url("${urls[edge.asset]}")`;
    if (heading) {
      // Extend the middle of the graphic for long text. The numbering
      // and the end caps retain their original position and proportions.
      const left = edge.start, right = edge.width - edge.end;
      if (edge.full) strip.style.width = "100%";
      strip.style.paddingInline = left + "px " + right + "px";
      const background = document.createElement("span");
      Object.assign(background.style, { position: "absolute", inset: "0", pointerEvents: "none", borderStyle: "solid",
        borderWidth: "0 " + right + "px 0 " + left + "px", borderColor: "transparent", borderImageSource: image,
        borderImageSlice: `0 ${right / width * 100}% 0 ${left / width * 100}% fill` });
      strip.append(background);
    } else {
      strip.style.background = image + " 0 0 / " + edge.width + "px " + edge.height + "px no-repeat";
    }
    Object.assign(marker.style, { position: "absolute", whiteSpace: "nowrap", transform: "translateX(-50%)",
      left: edge.labelX + "px", top: (edge.labelY - (block.markerStyle?.size ?? size) * .34) + "px",
      lineHeight: "0", textAlign: "center" });
    marker.textContent = block.marker ?? "";
    // A pictorial prefix is part of the paths. Keep its text in the
    // marker for selection and accessibility, but print the digits once.
    if (!heading && block.print.label && block.marker !== block.print.label) {
      const label = block.print.label;
      const index = block.marker?.indexOf(label) ?? -1;
      if (index < 0) marker.textContent = label;
      else {
        const hidden = (text: string) => {
          const part = document.createElement("span");
          part.style.fontSize = "0";
          part.textContent = text;
          return part;
        };
        const text = block.marker!;
        marker.replaceChildren(hidden(text.slice(0, index)), label, hidden(text.slice(index + label.length)));
      }
    }
    marker.replaceWith(strip);
    strip.append(marker);
    if (heading) {
      const pad = framePadding(edge.height, edge.baseline, block.textStyle.size ?? size,
        block.print.metrics?.linePixels ?? edge.height, ascent);
      const before = block.heading && block.pageBreakBefore ? block.print.metrics?.before ?? size : 0;
      el.style.paddingTop = before + pad.top + "px";
      el.style.paddingBottom = pad.bottom + "px";
      const content = document.createElement("span");
      Object.assign(content.style, { display: "block", textAlign: edge.align === 2 ? "center" : edge.align === 1 ? "right" : "left",
        lineHeight: edge.height + "px", position: "relative",
        top: (edge.baseline - edge.height / 2 - (block.textStyle.size ?? size) * .34) + "px" });
      while (strip.nextSibling) content.append(strip.nextSibling);
      strip.append(content);
    }
  } else if (block.styleId === "ee-question") {
    Object.assign(marker.style, { display: "inline-block", width: Math.abs(block.style.indent ?? 20) + "px", textAlign: "right", fontWeight: "normal" });
    marker.textContent = block.marker?.replace(/．$/, ". ") ?? "";
  } else if (block.styleId === "ee-analysis" || block.styleId === "ee-answer") {
    Object.assign(marker.style, { display: "inline-block", width: Math.abs(block.style.indent ?? 54) + "px", whiteSpace: "nowrap", marginLeft: "-7px", marginRight: "7px" });
  }
}
