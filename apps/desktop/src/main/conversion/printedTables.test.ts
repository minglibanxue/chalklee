import { expect, it, vi } from "vitest";
import type { OcrLayout, OcrReference } from "./ocrReference";

vi.mock("electron", () => ({ nativeImage: {} }));
vi.mock("./model", () => ({ runImportAgent: vi.fn() }));
const { checkTables, tableCells } = await import("./printedTables");

const size = { width: 1000, height: 1000 };
/** A page with a grid printed at these lines, read as a table there. */
function page(vertical: number[], horizontal: number[], text: string, second?: string) {
  const pixels = new Uint8Array(size.width * size.height * 4).fill(255);
  const paint = (x: number, y: number, width: number, height: number) => { for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) pixels.fill(0, (row * size.width + column) * 4, (row * size.width + column) * 4 + 3); };
  for (const x of vertical) paint(x, horizontal[0], 3, horizontal.at(-1)! - horizontal[0] + 3);
  for (const y of horizontal) paint(vertical[0], y, vertical.at(-1)! - vertical[0] + 3, 3);
  const box: OcrLayout["box"] = [vertical[0] - 4.4, horizontal[0] - 4.6, vertical.at(-1)! - vertical[0] + 11.3, horizontal.at(-1)! - horizontal[0] + 11.2];
  const table = (content: string): OcrLayout => ({ id: "t", type: "table", box, text: content });
  const result = checkTables([table(text)], second ? { layouts: [table(second)] } as unknown as OcrReference : undefined, pixels, size);
  return [result.layouts[0].type, ...result.differences.map(item => item.issue)];
}

it("keeps a rectangle cut into unequal parts as a drawing, where a table would make its sides equal", () => {
  expect(page([100, 190, 320], [100, 170, 240], "| 15 | 18 |\n| --- | --- |\n| ? | 30 |")).toEqual(["image"]);
  expect(page([100, 160, 220, 280], [100, 160, 220, 280], "| 8 | 1 | 6 |\n| --- | --- | --- |\n| 3 | 5 | 7 |\n| 4 | 9 | 2 |")).toEqual(["table"]);
  // A wide first column of words is how tables are printed.
  expect(page([100, 260, 340, 420], [100, 150, 200], "| 星期 | 一 | 二 |\n| --- | --- | --- |\n| 男生 | 3 | 4 |")).toEqual(["table"]);
});

it("says where a printed row or column was not read, or the two readings differ", () => {
  expect(page([100, 160, 220, 280], [100, 160, 220, 280], "| 红 | 黄 | 蓝 |\n| --- | --- | --- |\n| 绿 | 白 | 黑 |")).toEqual(["table", "原稿这张表格有 3 行 3 列，识别出 2 行 3 列，请对照原稿检查"]);
  const text = "| 红 | 12 |\n| --- | --- |\n| 绿 | 15 |";
  expect(page([100, 160, 220], [100, 160, 220], text, text.replace("15", "16"))).toEqual(["table", "这张表格两次识别的内容不同，请对照原稿检查"]);
  expect(page([100, 160, 220], [100, 160, 220], text, text.replace("12", "$12$"))).toEqual(["table"]);
});

it("leaves a table without printed rules, or written another way, as read", () => {
  expect(page([100], [100], "| 第一讲 | 1 |\n| --- | --- |\n| 第二讲 | 9 |")).toEqual(["table"]);
  expect(tableCells("<table><tr><td>1</td></tr></table>")).toBeUndefined();
  expect(tableCells("| a \\| b | |\n| --- | --- |\n|  | 2 |")).toEqual([["a \\| b", ""], ["", "2"]]);
});
