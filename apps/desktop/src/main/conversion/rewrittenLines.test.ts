import { expect, it } from "vitest";
import { rewrittenBlocks } from "./rewrittenLines";

const readings = ["(5) 写出以 $\\left\\{ \\begin{array}{l} \\text{COOCH}_3 \\\\ \\text{COOCH}_3 \\end{array} \\right.$ 和 OH 为原料制备的合成路线流程图", "16. 海洋出水铁质文物表面有凝结物，研究其形成原理。SO₄²⁻ 反应"];
const found = (text: string, from = readings) => rewrittenBlocks([{ ref: "one", text }], from).map(item => item.text);

it("points to a block with a formula no reading has", () => {
  expect(found("（5）写出以 $\\mathrm{CH_2(COOCH_3)_2}$ 和 $\\mathrm{C_6H_{11}OH}$ 为原料制备的合成路线流程图")).toHaveLength(1);
  expect(found("16. 海洋出水铁质文物表面有凝结物，另外还要写出它的用途。")).toHaveLength(1);
});

it("says nothing of what is written another way, in another order, of a few characters, or a mark", () => {
  for (const text of ["（5）写出以 $\\mathrm{COOCH_3}$ 和 $\\mathrm{OH}$ 为原料制备的合成路线流程图", "16.海洋出水铁质文物表面有凝结物, 研究其形成原理", "$\\mathrm{SO_4^{2-}}$ 反应", "研究其形成原理 16", "海洋出水铁制文物", "[作答横线 5 行]", "[图片 page_1_figure_2]"])
    expect(found(text)).toEqual([]);
  expect(found("没有识别结果可以比较的一段文字", [])).toEqual([]);
});
