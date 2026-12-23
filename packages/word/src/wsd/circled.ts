/** A circled expression always occupies one character. A long number
 * and a tall fraction shrink along different axes inside the same ring. */
export function circleFit(width: number, height: number, em: number) {
  const limit = em * .75;
  return { x: width > limit ? limit / width : 1, y: height > limit ? limit / height : 1 };
}

export function circled(content: string) {
  return `<mpadded data-ee-circle="" width="1em" height=".8em" depth=".2em"><mrow>${content}</mrow></mpadded>`;
}

export function sizeCircles(flow: HTMLElement) {
  const all = flow.querySelectorAll<MathMLElement>("mpadded[data-ee-circle]");
  for (let i = all.length - 1; i >= 0; i--) {
    const circle = all[i], inner = circle.firstElementChild as MathMLElement;
    const em = parseFloat(getComputedStyle(circle).fontSize);
    if (!inner || !(em > 0)) continue;
    const rect = inner.getBoundingClientRect();
    const scale = circleFit(rect.width, rect.height, em);
    Object.assign(circle.style, { display: "inline-block", position: "relative", textIndent: "0",
      width: "1em", height: "1em", verticalAlign: "-.2em" });
    // Keep the original math row intact so stretchable delimiters,
    // matrices and nested fractions are measured as a single expression.
    Object.assign(inner.style, { position: "absolute", top: "50%", left: "50%", whiteSpace: "nowrap",
      width: "max-content", transform: `translate(-50%,-50%) scale(${scale.x},${scale.y})` });
    const ring = circle.ownerDocument.createElementNS("http://www.w3.org/1998/Math/MathML", "mspace");
    ring.setAttribute("aria-hidden", "true");
    Object.assign(ring.style, { position: "absolute", display: "block", boxSizing: "border-box", borderRadius: "50%",
      left: "50%", top: 7 / 15 + "em", transform: "translate(-50%,-50%)",
      width: 44 / 45 + "em", height: 44 / 45 + "em", border: 2 / 45 + "em solid" });
    circle.append(ring);
  }
}
