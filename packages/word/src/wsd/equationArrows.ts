import type { WordPrintTypography } from "../model";

// Keep the head and stroke at the text size when a long annotation
// stretches the shaft. The upper reaction always runs to the right.
export function arrowPath(symbol: string, shape: number, width: number, vector: number) {
  const head = (x: number, y: number, dx: number, dy: number, half = false) =>
    `M${x + dx} ${y - dy}L${x} ${y}${half ? "" : `L${x + dx} ${y + dy}`}`;
  const left = 4, right = width - 4;
  if (vector) {
    const l = vector >> 4, r = vector & 15;
    return `M${left} 19H${right}` + (l ? head(left, 19, 18, 11, l > 1) : "") +
      (r ? head(right, 19, -18, 11, r > 1) : "");
  }
  if (shape >= 2 && shape <= 7) {
    const half = shape === 3 || shape >= 6;
    const up = half ? 27 : 23, down = 70 - up;
    const cut = Math.min(width * .28, 50);
    const start = left + (shape === 5 || shape === 7 ? cut : 0);
    const end = right - (shape === 4 || shape === 6 ? cut : 0);
    return `M${start} ${up}H${right}M${end} ${down}H${left}` +
      head(right, up, -23, half ? 18 : 14, half) + head(left, down, 23, half ? -18 : 14, half);
  }
  const double = "⇐⇒⇔=".includes(symbol);
  const hasLeft = "←↔⇐⇔".includes(symbol), hasRight = "→↔⇒⇔".includes(symbol);
  const inset = double ? 9 : 0;
  const start = left + (hasLeft ? inset : 0), end = right - (hasRight ? inset : 0);
  return (double ? `M${start} 28H${end}M${start} 42H${end}` : `M${start} 35H${end}`) +
    (hasLeft ? head(left, 35, 26, 20) : "") + (hasRight ? head(right, 35, -26, 20) : "");
}

export function vectorWidth(base: number) {
  return Math.max(.55, base - Math.min(1, Math.max(0, base - 1)) / 4);
}

export function arrowWidth(typography: WordPrintTypography | undefined, widest: number) {
  return Math.max(typography?.arrowWidth ?? 2, 1 + widest);
}

/** A label has half an em of clearance on either side. The glyph is
 * retained as text, including when the preview is copied. */
export function sizeEquationArrows(flow: HTMLElement, typography?: WordPrintTypography) {
  const changes = [];
  for (const op of flow.querySelectorAll<MathMLElement>("mo[data-ee-arrow], mo[data-ee-vector]")) {
    const parent = op.parentElement!;
    const em = parseFloat(getComputedStyle(op).fontSize);
    if (!em || parent.hasAttribute("data-ee-shaft")) continue;
    const vector = Number(op.getAttribute("data-ee-vector"));
    if (vector && parent.firstElementChild) {
      const base = parent.firstElementChild.getBoundingClientRect().width / em;
      const width = vectorWidth(base);
      changes.push({ op, width, vector });
      continue;
    }
    const labels = parent.firstElementChild === op && parent.matches("mover, munder, munderover")
      ? Array.from(parent.children).slice(1) : [];
    const width = arrowWidth(typography, Math.max(0, ...labels.map(l => l.getBoundingClientRect().width / em)));
    changes.push({ op, width, vector });
  }
  for (const { op, width, vector } of changes) {
    const units = Math.round(width * 100);
    const path = arrowPath(op.textContent ?? "", Number(op.getAttribute("data-ee-arrow")) & 15, units, vector);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${units} ${vector ? 38 : 70}" preserveAspectRatio="none">` +
      `<path fill="none" stroke="black" stroke-width="5" stroke-linejoin="round" d="${path}"/></svg>`;
    const box = op.ownerDocument.createElementNS(op.namespaceURI, "mpadded") as MathMLElement;
    box.setAttribute("data-ee-shaft", "");
    box.setAttribute("width", width + "em");
    box.setAttribute("height", vector ? ".33em" : ".65em");
    box.setAttribute("depth", ".05em");
    box.style.backgroundColor = "currentColor";
    box.style.mask = `url("data:image/svg+xml,${encodeURIComponent(svg)}") center / 100% 100% no-repeat`;
    op.style.color = "transparent";
    op.setAttribute("stretchy", "false");
    op.replaceWith(box);
    box.append(op);
  }
}
