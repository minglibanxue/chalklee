import { parseHTML } from "linkedom";
import { expect, it, vi } from "vitest";
import { fitChalkLeeWideFormulas, measuredColumnFit, restoreColumnFit } from "./paginationMeasure";

it.each([true, false])("fits a long term on the first pass and keeps the next term at its own size (column range %s)", columnRange => {
  const { document, HTMLElement, Element } = parseHTML(`<html><body><div><p><span data-chalklee-inline-math>
    <span class="chalklee-math-render" aria-label="a+b+c+d+e=f"></span></span></p></div></body></html>`) as unknown as Window & typeof globalThis;
  const content = document.querySelector("div")!;
  const remounted = content.cloneNode(true) as HTMLElement;
  const render = content.querySelector<HTMLElement>(".chalklee-math-render")!;
  vi.stubGlobal("getComputedStyle", () => ({ paddingLeft: "0", paddingRight: "0", textIndent: "0" }));
  vi.stubGlobal("HTMLElement", HTMLElement); vi.stubGlobal("Element", Element);
  try {
    content.querySelector("p")!.getClientRects = () => [{ width: 80 }] as unknown as DOMRectList;
    render.getBoundingClientRect = () => ({ width: 180 }) as DOMRect;
    const draw = render.replaceChildren.bind(render);
    render.replaceChildren = (...nodes) => {
      draw(...nodes);
      render.querySelectorAll<HTMLElement>(".chalklee-math-piece").forEach((piece, index) => {
        piece.getBoundingClientRect = () => ({ width: index ? 20 : 160 }) as DOMRect;
      });
    };
    expect(fitChalkLeeWideFormulas(content, 0.8, columnRange)).toBe(true);
    if (columnRange) expect(fitChalkLeeWideFormulas(content, 0.8, true)).toBe(false);
    expect([...render.querySelectorAll<HTMLElement>(".chalklee-math-piece")].map(part => part.style.zoom || "")).toEqual(["0.5", ""]);
    const fit = measuredColumnFit(content);
    if (!Array.isArray(fit)) throw new Error("Missing column formula sizes");
    expect(restoreColumnFit(remounted, fit)).toBe(true);
    expect([...remounted.querySelectorAll<HTMLElement>(".chalklee-math-piece")].map(part => part.style.zoom || "")).toEqual(["0.5", ""]);
    remounted.querySelector(".chalklee-math-render")!.setAttribute("aria-label", "b=c");
    expect(restoreColumnFit(remounted, fit)).toBe(false);
  } finally { vi.unstubAllGlobals(); }
});

it("measures every wide formula before any is broken, so a book of them is laid out once", () => {
  const { document, HTMLElement, Element } = parseHTML(`<html><body><div>${["a=b=c", "d=e", "x"].map(latex =>
    `<p><span data-chalklee-inline-math><span class="chalklee-math-render" aria-label="${latex}">${latex}</span></span></p>`).join("")}</div></body></html>`) as unknown as Window & typeof globalThis;
  const log: string[] = [], content = document.querySelector("div") as HTMLElement;
  vi.stubGlobal("getComputedStyle", () => ({ paddingLeft: "0", paddingRight: "0", textIndent: "0" }));
  vi.stubGlobal("HTMLElement", HTMLElement); vi.stubGlobal("Element", Element);
  try {
    for (const line of content.querySelectorAll("p")) line.getClientRects = () => [{ width: 100 }] as unknown as DOMRectList;
    for (const render of content.querySelectorAll<HTMLElement>(".chalklee-math-render")) {
      const latex = render.getAttribute("aria-label")!, draw = render.replaceChildren.bind(render);
      render.getBoundingClientRect = () => { log.push(`measure ${latex}`); return { width: latex === "x" ? 160 : 150 } as DOMRect; };
      render.replaceChildren = (...nodes) => { log.push(`break ${latex}`); draw(...nodes); };
    }
    expect(fitChalkLeeWideFormulas(content, 1)).toBe(true);
    expect(log).toEqual(["measure a=b=c", "measure d=e", "measure x", "break a=b=c", "break d=e"]);
    expect([...content.querySelectorAll(".chalklee-math-render")].map(render => render.querySelectorAll(".chalklee-math-piece").length)).toEqual([3, 2, 0]);
    // With nothing to break at, it is made smaller.
    expect(content.querySelector<HTMLElement>("[aria-label=x]")!.style.zoom).toBe("0.625");
  } finally { vi.unstubAllGlobals(); }
});
