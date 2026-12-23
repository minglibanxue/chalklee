import { mathCharacter } from "../latex";
import { escapeXml } from "./binary";

// The tone mark can be much wider than the stem, especially on i.
// Use the same advance with or without a local phonetic font.
function syllableWidth(text: string) {
  let width = 0;
  for (const c of text.normalize("NFC").toLowerCase()) {
    if (/[āáǎàɑōóǒòbdgpq]/.test(c)) width += .567;
    else if (/[aēéěèev]/.test(c)) width += .56;
    else if (/[cxy]/.test(c)) width += .55;
    else if (/[hnuüūǔùǖǚǜ]/.test(c)) width += .513;
    else if (/[kzúǘń]/.test(c)) width += .525;
    else if (/[ft]/.test(c)) width += .28;
    else if (/[il]/.test(c)) width += .17;
    else if (/[íì]/.test(c)) width += .337;
    else if (c === "ī") width += .405;
    else if (c === "ǐ") width += .381;
    else if (c === "j") width += .207;
    else if (c === "r") width += .313;
    else if (c === "w" || c === "m") width += .79;
    else if (c === "o") width += .57;
    else if (c === " ") width += .25;
    else if (!/\p{M}/u.test(c)) width += /[^\x00-\x7f]/.test(c) ? 1 : .5;
  }
  return width;
}

/** The reading and the character are stored independently. A practice
 * field can hide either one in print without discarding the answer. */
export function pinyin(mode: number, base: string, reading: string, ratio: number, hide: boolean) {
  const scale = ratio * (mode === 3 ? .5 : mode === 2 ? .65 : mode === 0 ? .8 : 1);
  const width = syllableWidth(reading) * scale;
  const text = (s: string) => "\\text{" + Array.from(s, c => mathCharacter(c)).join("") + "}";
  const han = text(base), ruby = text(reading);
  const latex = mode === 7 ? ruby : mode === 5 ? han + "(" + ruby + ")" :
    mode === 6 ? ruby + "(" + han + ")" : "\\overset{" + ruby + "}{" + han + "}";
  const visibleBase = mode !== 7 && mode !== 9 && !(hide && (mode === 1 || mode === 6));
  const visibleReading = !hide || ![4, 5, 8].includes(mode);
  const fields = `data-ee-pinyin="${mode} ${scale} ${width}"`;
  const character = visibleBase ? escapeXml(base) : "";
  const pronunciation = visibleReading ? escapeXml(reading.replaceAll("a", "ɑ")) : "";
  const tag = mode === 5 || mode === 6 || mode === 7 ? "mrow" : "mover";
  return { latex, ml: `<${tag} ${fields}><mtext>${character}</mtext><mtext>${pronunciation}</mtext></${tag}>` };
}

/** Dimensions in units of the base character. The blank part of a
 * narrow syllable already contributes to the inter-syllable gap. */
export function pinyinBox(mode: number, scale: number, width: number, previous?: number, ascent = .865) {
  const over = mode === 0 || mode === 2 || mode === 3;
  const grid = mode === 1 || mode >= 8;
  const ruled = mode === 4 || mode === 8;
  const side = grid ? 3.3 : 1;
  const advance = mode === 5 ? 5.6 : mode === 6 ? width + 3.1 : mode === 7 ? width + .4 :
    grid ? side : Math.max(mode === 4 ? 3 : 1, width);
  const bearing = (advance - width) / 2;
  const gap = over && previous !== undefined ? Math.max(0, .2 - previous - bearing) : 0;
  const line = Math.max(1.125, scale * .8);
  const above = over ? scale + .1 : ruled ? line + Math.max(.5, scale * .2) + (mode === 8 ? .25 : .125) :
    grid ? scale + .4 : 0;
  const beside = mode >= 5 && mode <= 7;
  const top = beside ? Math.max(0, scale * .8 - ascent) : 0;
  const bottom = beside ? Math.max(0, scale * .2 - (1 - ascent)) : 0;
  return { width: advance, side, grid, ruled, above: above + top, below: bottom, bearing, gap, line };
}

/** Both the paper and drawing labels use the same geometry in em. */
function layout(fields: string, character: string, reading: string, previous?: number, ascent = .865) {
  const [mode, scale, width] = fields.split(" ").map(Number);
  const box = pinyinBox(mode, scale, width, previous, ascent);
  const { width: advance, side, above, below, grid, ruled, line } = box;
  const height = above + side + below;
  const han = mode === 5 ? .7 : mode === 6 ? width + 1.65 : advance / 2;
  const ruby = mode === 5 ? 3.4 : mode === 6 ? width / 2 + .2 : advance / 2;
  const enlarged = mode >= 8 ? 2.5 : 1;
  const readingTop = ruled ? line - scale * .8 : grid ? .2 :
    mode === 5 || mode === 6 || mode === 7 ? Math.max(0, ascent - scale * .8) : 0;
  const parts = [
    { text: character, x: han, y: above + side / 2, size: enlarged },
    { text: reading, x: ruby, y: readingTop + scale / 2, size: scale }
  ];
  let rules = "";
  if (mode === 5 || mode === 6) {
    const left = mode === 5 ? 1.275 : .2 + width, right = advance - .7;
    rules += `<path transform="translate(0 ${above})" stroke-width=".045" d="M${left+.25} 0q-.46 .5 0 1M${right} 0q.46 .5 0 1"/>`;
  }
  if (grid) {
    const half = side / 2;
    const cross = mode === 1 && character
      ? `M0 ${half}h${half/2}m${half} 0h${half/2}M${half} 0v${half/2}m0 ${half}v${half/2}`
      : `M0 ${half}H${side}M${half} 0V${side}`;
    rules += `<g transform="translate(0 ${above})"><rect width="${side}" height="${side}" stroke-width=".1"/>` +
      `<path stroke-width=".06667" stroke-dasharray=".18 .1" d="${cross}"/></g>`;
  }
  if (ruled) {
    const lines = Array.from({ length: 4 }, (_, i) => `M0 ${line - 1 + i / 2}h${advance}`).join("");
    rules += `<path stroke-width="${reading ? 1/60 : 1/45}" opacity="${reading ? .25 : 1}" d="${lines}"/>`;
  }
  return { ...box, height, parts, rules };
}

export function pinyinLabel(fields: string, character: string, reading: string, em: number, color: string) {
  const { width, height, parts, rules } = layout(fields, character, reading);
  const text = parts.map(({ text, x, y, size }, i) => !text ? "" :
    `<text x="${x}" y="${y}" font-size="${size}" text-anchor="middle" dominant-baseline="central"` +
    (i ? ' font-family="细等线拼音字体, Arial, sans-serif"' : "") + ">" + escapeXml(text) + "</text>").join("");
  return { width: width * em, above: (height - .5) * em, below: .5 * em,
    svg: `<g transform="scale(${em}) translate(0 ${.5-height})" fill="${color}"><g fill="none" stroke="${color}">${rules}</g>${text}</g>` };
}

export function stylePinyin(node: MathMLElement, holder: HTMLElement, em: number, leading: number, ascent: number) {
  const preceding = holder.previousElementSibling?.getAttribute("data-ee-ruby-bearing");
  const previous = preceding != null ? Number(preceding) / em : undefined;
  const [character, reading] = Array.from(node.children) as MathMLElement[];
  const { width, height, grid, below, side, bearing, gap, parts, rules } = layout(
    node.getAttribute("data-ee-pinyin")!, character.textContent ?? "", reading.textContent ?? "", previous, ascent);
  const math = node.parentElement!;
  const px = (n: number) => n * em + "px";
  const bottom = grid ? side * .4 : 1 - ascent + below;
  holder.dataset.eeRubyBearing = String(bearing * em);
  Object.assign(holder.style, { display: "inline-block", position: "relative", textIndent: "0", lineHeight: "1",
    whiteSpace: "nowrap", width: px(width), height: height * em + leading + "px",
    marginLeft: px(gap), verticalAlign: -bottom * em - leading / 2 + "px" });
  Object.assign(math.style, { display: "block", position: "absolute", left: "0", top: leading / 2 + "px",
    height: px(height), width: "100%" });
  Object.assign(node.style, { display: "block", textAlign: "center", fontStyle: "normal" });
  [character, reading].forEach((part, index) => {
    const { x, y, size } = parts[index];
    part.setAttribute("scriptlevel", "0");
    Object.assign(part.style, { display: "block", position: "absolute", left: px(x), top: px(y),
      transform: "translate(-50%,-50%)", fontSize: px(size), lineHeight: "1", whiteSpace: "pre" });
  });
  reading.style.fontFamily = '"细等线拼音字体", "Century Gothic", "Arial", sans-serif';
  if (rules) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" fill="none" stroke="black">${rules}</svg>`;
    const guide = node.ownerDocument.createElementNS(node.namespaceURI, "mspace") as MathMLElement;
    guide.setAttribute("aria-hidden", "true");
    Object.assign(guide.style, { display: "block", position: "absolute", inset: "0", backgroundColor: "currentColor",
      mask: `url("data:image/svg+xml,${encodeURIComponent(svg)}") center / 100% 100% no-repeat` });
    node.prepend(guide);
  }
}
