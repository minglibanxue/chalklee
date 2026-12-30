import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { TagNameContent } from "./tagName";

function highlighted(text: string, query: string) {
  const html = renderToStaticMarkup(<TagNameContent text={text} query={query} />);
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  // Read each formula by its accessible name, independent of the typesetter's glyphs.
  for (const math of document.querySelectorAll('[role="math"]')) math.replaceWith(math.getAttribute("aria-label")!);
  return [...document.querySelectorAll("mark")].map(mark => mark.textContent);
}

it("highlights a complete mixed name and matches that cross formula boundaries", () => {
  const name = "比较 $a^0$ 和 $a^{-p}$ 的值";
  expect(highlighted(name, name)).toEqual(["比较 a^0 和 a^{-p} 的值"]);
  expect(highlighted(name, "0$ 和 $a")).toEqual(["a^0 和 a^{-p}"]);
  expect(highlighted(name, "较 $a")).toEqual(["较 a^0"]);
  expect(highlighted(name, "p}$ 的")).toEqual(["a^{-p} 的"]);
});

it("keeps formulas intact for repeated literal matches and leaves unmatched text alone", () => {
  const name = "点 $P(x,y)$ 到 $P(x,0)$ 的距离";
  expect(highlighted(name, "p(x,")).toEqual(["P(x,y)", "P(x,0)"]);
  expect(highlighted(name, "距离")).toEqual(["距离"]);
  expect(highlighted(name, "P(y")).toEqual([]);
  expect(highlighted("未闭合 $x_1", "合 $x")).toEqual(["合 $x"]);
});
