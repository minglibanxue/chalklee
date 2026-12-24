import { chemicalGeometry, type Atom } from "./chemicalGeometry";

function measure(pad: MathMLElement, em: number): Atom {
  const text = pad.firstElementChild!, box = text.getBoundingClientRect();
  const base = pad.lastElementChild!.getBoundingClientRect().top;
  const link = text.querySelector(":scope > [data-ee-link]");
  const first = link?.querySelector("mi, mn, mo, mtext")?.getBoundingClientRect() ?? box;
  const x = (first.left + first.right) / 2;
  return { x: 0, y: 0, left: (x - box.left) / em, right: (box.right - x) / em,
    above: (base - box.top) / em, below: (box.bottom - base) / em };
}

function arrange(root: MathMLElement) {
  const em = parseFloat(getComputedStyle(root).fontSize);
  const sites = new Map<number, Atom>(), records: number[] = [];
  const labels = new Map<MathMLElement, Atom>();
  for (const child of Array.from(root.children) as MathMLElement[]) {
    if (child.dataset.eeSite !== undefined) {
      const atom = measure(child, em);
      labels.set(child, atom);
      sites.set(Number(child.dataset.eeSite), atom);
    } else if (child.dataset.eeBond || child.dataset.eeRing || child.dataset.eeMapping) {
      records.push(Number(child.dataset.eeBond ?? child.dataset.eeRing ?? child.dataset.eeMapping));
    }
  }
  const plan = chemicalGeometry(root.dataset.eeChem!, Number(root.dataset.eeFlags), sites, records);
  const size = (n: number) => n.toFixed(4) + "em";
  for (const [label, atom] of labels) {
    for (const key of ["width", "height", "depth"]) label.setAttribute(key, "0");
    label.setAttribute("lspace", size(atom.x - atom.left - plan.left));
    label.setAttribute("voffset", size(plan.baseline - atom.y));
  }
  const space = root.lastElementChild!;
  space.setAttribute("width", size(plan.right - plan.left));
  space.setAttribute("height", size(plan.baseline - plan.top));
  space.setAttribute("depth", size(plan.bottom - plan.baseline));
  return { root, em, plan };
}

/** Keep the labels in MathML. Measure after the font has loaded, from
 * inner molecules outwards, then draw the bonds at the final positions. */
export function layoutChemistry(flow: HTMLElement) {
  const formulas = new Map<HTMLElement, ReturnType<typeof arrange>[]>();
  for (const root of Array.from(flow.querySelectorAll<MathMLElement>("[data-ee-chem]")).reverse()) {
    const span = root.closest("math")?.parentElement;
    if (!span) continue;
    if (!formulas.has(span)) {
      Object.assign(span.style, { position: "relative", display: "inline-block", textIndent: "0",
        verticalAlign: "baseline", letterSpacing: "normal", lineHeight: "1" });
      formulas.set(span, []);
    }
    formulas.get(span)!.push(arrange(root));
  }
  for (const [span, items] of formulas) {
    const rect = span.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${rect.width} ${rect.height}`);
    svg.setAttribute("aria-hidden", "true");
    Object.assign(svg.style, { position: "absolute", inset: "0", width: "100%", height: "100%", pointerEvents: "none" });
    for (const { root, em, plan } of items) {
      const box = root.lastElementChild!.getBoundingClientRect();
      const group = document.createElementNS(svg.namespaceURI, "g");
      const x = box.left - rect.left - plan.left*em, y = box.top - rect.top - plan.top*em;
      group.setAttribute("transform", `translate(${x} ${y}) scale(${em})`);
      group.setAttribute("fill", "none");
      group.setAttribute("stroke", "currentColor");
      group.setAttribute("stroke-width", ".055");
      for (const stroke of plan.strokes) {
        const path = document.createElementNS(svg.namespaceURI, "path");
        path.setAttribute("d", stroke.path);
        if (stroke.dashed) path.setAttribute("stroke-dasharray", ".25 .15");
        group.append(path);
      }
      svg.append(group);
    }
    span.append(svg);
  }
}
