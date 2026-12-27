import { parseHTML } from "linkedom";
import { expect, it, vi } from "vitest";
import { fitChalkLeeWideFormulas } from "./paginationMeasure";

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
