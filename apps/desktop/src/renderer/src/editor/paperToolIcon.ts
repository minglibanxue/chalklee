const SVG = "http://www.w3.org/2000/svg";
// Lucide icons for the paper's non-React node views.
const paths = {
  "trash-2": ["M3 6h18", "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6", "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2", "M10 11v6", "M14 11v6"],
  "separator-horizontal": ["M3 12h18", "M8 8l4-4 4 4", "M8 16l4 4 4-4"]
};

export function paperToolIcon(doc: Document, name: keyof typeof paths) {
  const svg = doc.createElementNS(SVG, "svg");
  for (const [name, value] of Object.entries({
    width: "15", height: "15", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.9",
    "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true"
  })) svg.setAttribute(name, value);
  for (const d of paths[name]) {
    const path = doc.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
