import { describe, expect, it } from "vitest";
import { chalkLeeRedrawSvg } from "@chalklee/format";
import { renderTikz } from "@chalklee/tikz";
import { guidesOfRedraw } from "./figureGuides";

const tikz = "\\begin{tikzpicture}\n\\draw (0,0) -- (4,0) -- (0,3) -- cycle;\n\\end{tikzpicture}";

describe("guides of a redrawn figure", () => {
  it("gives its corners and sides as shares of the picture, whatever page it is on", async () => {
    const { svg } = renderTikz(tikz);
    for (const size of [{ width: 800, height: 600 }, { width: 1200, height: 400 }]) {
      const page = chalkLeeRedrawSvg(svg, size), [left, top, width, height] = /viewBox="([^"]+)"/.exec(page)![1].split(" ").map(Number);
      const guides = (await guidesOfRedraw({ tikz, svg: page }))!;
      expect(guides.points).toHaveLength(3);
      expect(guides.lines).toHaveLength(3);
      // The corners as the picture itself draws them.
      const drawn = [...page.matchAll(/[ML]([\d.-]+) ([\d.-]+)/g)].map(([, x, y]) => [(Number(x) - left) / width, (Number(y) - top) / height]);
      for (const [x, y] of guides.points) expect(Math.min(...drawn.map(([a, b]) => Math.hypot(a - x, b - y)))).toBeLessThan(2e-3);
    }
  });

  it("gives none when the source no longer draws what is shown", async () => {
    const svg = chalkLeeRedrawSvg(renderTikz(tikz).svg, { width: 800, height: 600 });
    expect(await guidesOfRedraw({ tikz: tikz.replace("(4,0)", "(7,1)"), svg })).toBeNull();
  });
});
