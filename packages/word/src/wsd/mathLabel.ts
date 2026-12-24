import type { WordPrintTypography } from "../model";
import { readXml, type XmlNode } from "../xml";
import type { DrawingStyles } from "./drawing";
import { arrowPath, arrowWidth, vectorWidth } from "./equationArrows";
import { pinyinLabel } from "./pinyin";
import { circleFit } from "./circled";
import { equationBlankWidth } from "./equationBlank";
import { labelFrame } from "./equationBox";
import { alignmentMark, fenceGroup, fenceSize, limitScale } from "./equationSizes";
import { type Box, framedBox, lineBox, move, textBox } from "./labelBoxes";
import { labelMatrix } from "./labelMatrix";
import { treeGeometry } from "./treeGeometry";
import { chemicalGeometry, type Atom } from "./chemicalGeometry";

function path(d: string, color: string, em: number) {
  return `<path d="${d}" stroke="${color}" fill="none" stroke-width="${em * .05}" stroke-linejoin="round"/>`;
}

function shaft(node: XmlNode, em: number, color: string, width: number): Box {
  const vector = Number(node.attrs["data-ee-vector"] ?? 0);
  const shape = Number(node.attrs["data-ee-arrow"]) & 15;
  const height = (vector ? .38 : .7) * em, n = Math.round(100 * width / em);
  const d = arrowPath(node.text, shape, n, vector);
  return { width, above: height/2, below: height/2,
    svg: `<g transform="translate(0 ${-height/2}) scale(${em/100})">${path(d, color, 100)}</g>` };
}

function accentBox(node: XmlNode, em: number, color: string, width: number): Box {
  if (node.attrs["data-ee-vector"]) return shaft(node, em, color, vectorWidth(width/em) * em);
  const sign = node.text;
  const h = em * .21, mid = width/2, end = width;
  let d: string;
  if (sign === "¯" || sign === "_") d = `M0 0H${end}`;
  else if (sign === "⎴") d = `M0 ${h/2}V${-h/2}H${end}V${h/2}`;
  else if (sign === "⏞" || sign === "⏟") {
    const y = sign === "⏞" ? h/2 : -h/2, offset = Math.min(h, mid/2);
    d = `M0 ${y}Q0 0 ${offset} 0H${mid-offset}Q${mid} 0 ${mid} ${-y}Q${mid} 0 ${mid+offset} 0H${end-offset}Q${end} 0 ${end} ${y}`;
  } else if (sign === "⏜" || sign === "⏝" || sign === "⏠" || sign === "⏡") {
    const y = sign === "⏜" || sign === "⏠" ? h/2 : -h/2;
    d = `M0 ${y}Q${mid} ${-3*y} ${end} ${y}`;
  } else if (sign === "~") {
    d = `M0 0C${mid*.6} ${-h*1.5} ${mid*1.4} ${h*1.5} ${end} 0`;
  } else {
    const y = sign === "^" ? h/2 : -h/2;
    d = `M0 ${y}L${mid} ${-y}L${end} ${y}`;
  }
  const extent = sign === "¯" || sign === "_" ? .03 * em : h * .65;
  return { width, above: extent, below: extent, svg: path(d, color, em) };
}

function withLimits(base: Box, top: Box | undefined, bottom: Box | undefined, gap: number): Box {
  const width = Math.max(base.width, top?.width ?? 0, bottom?.width ?? 0);
  const above = base.above + (top ? top.above + top.below + gap : 0);
  const below = base.below + (bottom ? bottom.above + bottom.below + gap : 0);
  return { width, above, below, svg: move(base, (width - base.width)/2) +
    (top ? move(top, (width - top.width)/2, -above + top.above) : "") +
    (bottom ? move(bottom, (width - bottom.width)/2, below - bottom.below) : "") };
}

function rowBox(node: XmlNode, boxes: Box[], em: number, color: string, styles: DrawingStyles): Box {
  let row = lineBox(boxes, em);
  let group = -1;
  for (const token of node.children) {
    if (token.attrs.fence === "true") group = Math.max(group, fenceGroup(token.text));
  }
  if (group >= 0 && row.above + row.below > em * 1.2) {
    const { top, bottom } = fenceSize(row.above/em, row.below/em, group, styles.typography);
    const stretch = boxes.map((box, i) => {
      if (node.children[i].attrs.fence !== "true") return box;
      const y = (bottom - top) * em / 2;
      const svg = `<g transform="translate(0 ${y}) scale(1 ${top+bottom})">${box.svg}</g>`;
      return { ...box, svg, above: top * em, below: bottom * em };
    });
    row = lineBox(stretch, em);
  }
  const strikes = Number(node.attrs["data-ee-strike"]);
  if (strikes) {
    const down = `M0 ${-row.above}L${row.width} ${row.below}`;
    const up = `M0 ${row.below}L${row.width} ${-row.above}`;
    const d = strikes & 4 ? `M0 0H${row.width}` : (strikes & 1 ? down : "") + (strikes & 2 ? up : "");
    row.svg += path(d, color, em);
  }
  if ("data-ee-frame" in node.attrs) {
    const frame = labelFrame(Number(node.attrs["data-ee-frame"]), styles);
    if (frame) row = framedBox(row, em, frame);
  }
  const tree = boxes.findIndex(box => box.treeRoot !== undefined);
  if (tree >= 0) {
    const before = boxes.slice(0, tree).reduce((x, box) => x + box.width, 0);
    const root = boxes[tree].treeRoot!;
    row.treeRoot = root === "previous" ? before ? before / 2 : root : before + root;
  }
  return row;
}

// A drawing label is exported as SVG, so it cannot rely on the browser
// pass that positions MathML labels and paints the connecting strokes.
function structureLabel(node: XmlNode, em: number, color: string, measure: (item: XmlNode) => Box): Box {
  const sites = new Map<number, Atom>(), records: number[] = [];
  const labels = new Map<Atom, Box>();
  for (const part of node.children) {
    const record = part.attrs["data-ee-bond"] ?? part.attrs["data-ee-ring"] ?? part.attrs["data-ee-mapping"];
    if (record !== undefined) records.push(Number(record));
    if (!("data-ee-site" in part.attrs)) continue;
    const content = part.children[0];
    const pieces = content.children.map(item => measure(item));
    const box = lineBox(pieces, em);
    const link = content.children.findIndex(child => "data-ee-link" in child.attrs);
    let left = box.width / 2;
    if (link >= 0) {
      const first = content.children[link].children[0]?.children[0];
      const width = first && /^(mi|mn|mo|mtext)$/.test(first.name) ? measure(first).width : pieces[link].width;
      left = pieces.slice(0, link).reduce((sum, piece) => sum + piece.width, width / 2);
    }
    const atom = { x: 0, y: 0, left: left/em, right: (box.width-left)/em, above: box.above/em, below: box.below/em };
    sites.set(Number(part.attrs["data-ee-site"]), atom);
    labels.set(atom, box);
  }
  const plan = chemicalGeometry(node.attrs["data-ee-chem"], Number(node.attrs["data-ee-flags"]), sites, records);
  const paths = plan.strokes.map(stroke => '<path d="' + stroke.path + '"' +
    (stroke.dashed ? ' stroke-dasharray=".25 .15"' : '') + '/>').join("");
  const strokes = '<g transform="scale(' + em + ') translate(' + (-plan.left) + ' ' + (-plan.baseline) +
    ')" stroke="' + color + '" stroke-width=".055" fill="none">' + paths + '</g>';
  return { width: (plan.right - plan.left) * em, above: (plan.baseline - plan.top) * em, below: (plan.bottom - plan.baseline) * em,
    svg: strokes + Array.from(labels, ([atom, box]) => move(box, (atom.x - atom.left - plan.left) * em, (atom.y - plan.baseline) * em)).join("") };
}

function treeLabel(node: XmlNode, em: number, color: string, measure: (item: XmlNode) => Box): Box {
  const children: Box[] = [];
  let parent: Box | undefined;
  function collect(item: XmlNode) {
    if ("data-ee-parent" in item.attrs) parent = measure(item);
    else if ("data-ee-child" in item.attrs) children.push(measure(item));
    else item.children.forEach(collect);
  }
  node.children.forEach(collect);
  const size = (box: Box) => ({ width: box.width, height: box.above + box.below, axis: box.above,
    link: typeof box.treeRoot === "number" ? box.treeRoot : undefined });
  const layout = treeGeometry(Number(node.attrs["data-ee-tree"]), em, Number(node.attrs["data-ee-sibling-gap"]),
    children.map(size), parent && size(parent));
  const place = (box: Box, p: { x: number; y: number }) => move(box, p.x, p.y + box.above - layout.axis);
  const branches = `<path d="${layout.strokes}" stroke="${color}" stroke-width="${layout.weight}" fill="none"/>`
    + (layout.tips ? `<path d="${layout.tips}" fill="${color}"/>` : "");
  return { width: layout.width, above: layout.axis, below: layout.height - layout.axis,
    treeRoot: layout.link ?? "previous",
    svg: `<g transform="translate(0 ${-layout.axis})">${branches}</g>` + (parent ? place(parent, layout.root) : "")
      + children.map((box, i) => place(box, layout.children[i])).join("") };
}

function fraction(top: Box, bottom: Box, em: number, color: string, bar: boolean, typography?: WordPrintTypography): Box {
  const ruleWidth = Math.max(top.width, bottom.width, .6*em) + (bar ? .3 : 0)*em;
  const width = ruleWidth + (bar ? .2 : 0)*em;
  const over = bar ? .12*em : .05*em, under = bar ? (typography?.denominatorGap ?? .2)*em : .05*em;
  const rule = bar ? path(`M${em*.05} 0h${ruleWidth}`, color, em) : "";
  return { width, above: top.above + top.below + over, below: bottom.above + bottom.below + under,
    svg: move(top, (width - top.width)/2, -top.below-over) + rule + move(bottom, (width-bottom.width)/2, bottom.above+under) };
}

function root(base: Box, index: Box | undefined, em: number, color: string): Box {
  const x = index ? Math.max(index.width - .25*em, 0) : 0;
  const left = .66*em, width = x + left + base.width + em*.06;
  const y = -base.above - .1*em, raised = Math.min(-.1*em, y*.42);
  const d = `M${x} 0l${em*.13} ${-em*.05}L${x+em*.32} ${base.below*.85}L${x+left*.91} ${y}H${width}`;
  return { width, above: Math.max(-y + .025*em, index ? index.above + index.below - raised : 0), below: base.below,
    svg: (index ? move(index, 0, raised - index.below) : "") + path(d, color, em) + move(base, x+left) };
}

/** Diagram images must be self-contained. Work from the same MathML tokens
 * and type sizes as the page, in paper units rather than CSS pixels. */
export function mathLabel(ml: string | XmlNode, size: number, ink: string, styles: DrawingStyles): Box {
  const typography = styles.typography;
  function measure(node: XmlNode, em: number, color: string, nested = false): Box {
    const [a, b, c] = node.children, name = node.name;
    const style = node.attrs.style ?? "";
    color = /(?:^|;)color:(#[\da-f]{6,8})(?:$|;)/i.exec(style)?.[1] ?? color;
    const small = /^font-size:([\d.]+)(em|%)/.exec(style);
    if (small) em *= Number(small[1]) / (small[2] === "%" ? 100 : 1);
    const inside = nested || "data-ee-box" in node.attrs;
    const script = (inside ? typography?.nestedScript : typography?.script) ?? .65;
    const sub = (item: XmlNode, scale = 1, reduced = inside) => {
      const limit = item.attrs["data-ee-limit"];
      return measure(item, em * (limit ? limitScale(typography, limit, inside) : scale), color, reduced || !!limit);
    };
    if ("data-ee-chem" in node.attrs) return structureLabel(node, em, color, sub);
    if ("data-ee-pinyin" in node.attrs) {
      return pinyinLabel(node.attrs["data-ee-pinyin"], a.text, b.text, em, color);
    }
    if ("data-ee-circle" in node.attrs || name === "mover" && b?.text === "◯" && node.attrs.accent === "true") {
      const row = sub(a);
      const { x, y } = circleFit(row.width, row.above + row.below, em);
      const content = move(row, -row.width / 2, (row.above - row.below) / 2);
      const ring = `<circle cx="${em/2}" cy="${-em/30}" r="${em*7/15}" fill="none" stroke="${color}" stroke-width="${em*2/45}"/>`;
      return { width: em, above: em / 2, below: em / 2,
        svg: `<g transform="translate(${em/2} 0) scale(${x} ${y})">${content}</g>` + ring };
    }
    if (name === "menclose" && node.attrs.notation === "box") {
      const row = sub(a);
      const gap = em * .18, width = row.width + 2 * gap, above = row.above + gap, below = row.below + gap;
      const d = "M0 " + -above + "H" + width + "V" + below + "H0Z";
      return { width, above, below, svg: path(d, color, em) + move(row, gap) };
    }
    if (name === "menclose" && node.attrs.notation === "horizontalstrike") {
      const base = sub(a);
      return { ...base, svg: base.svg + path("M0 0H" + base.width, color, em) };
    }
    if (name === "mfrac") {
      const factor = "data-ee-small" in node.attrs ? (inside ? typography?.boxFraction : typography?.smallFraction) ?? .8 : 1;
      return fraction(sub(a, factor), sub(b, factor), factor*em, color, node.attrs.linethickness !== "0", typography);
    }
    if (name === "msqrt" || name === "mroot") {
      return root(name === "mroot" ? sub(a) : lineBox(node.children.map(item => sub(item)), em),
        name === "mroot" ? sub(b, script, true) : undefined, em, color);
    }
    if (name === "msub" || name === "msup" || name === "msubsup") {
      const base = sub(a);
      const top = c ? sub(c, script, true) : name === "msup" ? sub(b, script, true) : undefined;
      const bottom = name !== "msup" ? sub(b, script, true) : undefined;
      const y1 = -Math.max(base.above, (top?.below ?? 0) + .04*em);
      const y2 = Math.max(base.below, (bottom?.above ?? 0) + .04*em);
      return { width: base.width + Math.max(top?.width ?? 0, bottom?.width ?? 0),
        above: top ? top.above-y1 : base.above, below: bottom ? bottom.below+y2 : base.below,
        svg: base.svg + (top ? move(top, base.width, y1) : "") + (bottom ? move(bottom, base.width, y2) : "") };
    }
    if (name === "munder" || name === "mover" || name === "munderover") {
      const arrow = "data-ee-arrow" in a.attrs;
      const mark = b.name === "mo" && /^[⏞⏟_]$/.test(b.text);
      const accent = mark || !!(node.attrs.accent || node.attrs.accentunder);
      const scale = arrow || "data-ee-shaft" in a.attrs ? 1 : script;
      let base = arrow ? undefined : sub(a);
      const label = (item: XmlNode) => {
        if (base && accent && (mark || item.attrs.stretchy === "true")) return accentBox(item, em, color, Math.max(base.width, em*.35));
        if (accent && item.name === "mo" && item.text === "¯") return accentBox(item, em, color, .48*em);
        return sub(item, scale);
      };
      const top = c ? label(c) : name === "mover" ? label(b) : undefined;
      const bottom = name === "mover" ? undefined : label(b);
      if (!base) base = shaft(a, em, color, em * arrowWidth(typography, Math.max(top?.width ?? 0, bottom?.width ?? 0) / em));
      return withLimits(base, top, bottom, em * (accent ? .035 : .075));
    }
    if ("data-ee-tree" in node.attrs) return treeLabel(node, em, color, item => sub(item));
    if (name === "mtable") {
      return labelMatrix(node, em, color, typography, cell => {
        const code = cell.attrs["data-ee-align"];
        const items = code && cell.children.length === 1 && cell.children[0].name === "mrow"
          ? cell.children[0].children : cell.children;
        const boxes = items.map(item => sub(item)), box = lineBox(boxes, em);
        if (!code) return box;
        const marker = alignmentMark(items.map(item => item.name === "mo" || item.name === "mn" ? item.text : null), code === "4");
        const anchor = marker < 0 ? 0 : boxes.slice(0, marker).reduce((x, b) => x + b.width, 0);
        if (anchor <= 0 && "data-ee-inner" in node.attrs) return box;
        return { ...box, anchor };
      });
    }
    if (name === "root" || name === "math" || name === "mrow" || name === "mstyle") {
      return rowBox(node, node.children.map(item => sub(item)), em, color, styles);
    }
    const length = (key: string, fallback = 0) => node.attrs[key] ? parseFloat(node.attrs[key]) * em : fallback;
    if (name === "mpadded" && node.attrs["data-ee-field"]) {
      const answer = sub(a);
      const width = equationBlankWidth(node.attrs["data-ee-field"], answer.width / em) * em;
      const rule = /border-bottom:([\d.]+)em solid (#[\da-f]{6}|currentColor)/i.exec(style);
      const below = Math.max(.2 * em, answer.below);
      let svg = move(answer, (width - answer.width) / 2, 0);
      if (rule) {
        const fill = rule[2] === "currentColor" ? color : rule[2], h = Number(rule[1]) * em;
        svg += `<rect y="${below - h}" width="${width}" height="${h}" fill="${fill}"/>`;
      }
      return { width, above: answer.above, below, svg };
    }
    if (name === "mpadded") {
      const box = lineBox(node.children.map(item => sub(item)), em);
      const x = length("lspace"), y = length("voffset");
      const extent = (key: string, value: number, offset: number) =>
        node.attrs[key]?.startsWith("+") ? value + length(key) : length(key, Math.max(0, value+offset));
      return { width: length("width", box.width), above: extent("height", box.above, y), below: extent("depth", box.below, -y),
        svg: move(box, x, -y) };
    }
    if (name === "mspace") {
      const width = length("width"), above = length("height"), below = length("depth");
      if (style.includes("clip-path:polygon(")) {
        const fill = /background-color:(#[\da-f]{6})/i.exec(style)?.[1] ?? color;
        return { width, above, below, svg: `<path d="M0 0L${width / 2} ${-above}L${width} 0Z" fill="${fill}"/>` };
      }
      return { width, above, below,
        svg: style.includes("border-bottom:") ? path(`M0 ${Math.max(below, .45*em)}H${width}`, color, em) : "" };
    }
    if ("data-ee-arrow" in node.attrs) return shaft(node, em, color, em * arrowWidth(typography, 0));
    if (a) throw new RangeError();
    const italic = name === "mi" && node.attrs.mathvariant !== "normal";
    return textBox(node.text, em, { color, italic });
  }
  const box = measure(typeof ml === "string" ? readXml(ml) : ml, size, ink);
  if (!Number.isFinite(box.width + box.above + box.below)) throw new RangeError();
  return box;
}

/** Draw an edited formula in the same coordinate system as a diagram's original lettering. */
export function drawMathLabel(expression: XmlNode, size: number, color: string): Box {
  if (!(size > 0) || !/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(color)) throw new RangeError();
  return mathLabel(expression, size, color, { fonts: new Map(), theme: color, palette: [] });
}
