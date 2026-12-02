import { expect, it, vi } from "vitest";
import type { OcrLayout } from "./ocrReference";
import { settleRootIndexes } from "./rootIndexes";

const block = (text: string, type = "text"): OcrLayout => ({ id: "one", type, box: [100, 100, 600, 20], text });
/** The block's words afterwards, what is left open, and how often it was read, at two sizes. */
async function settle(text: string, two: string | undefined, three: string | undefined, type = "text") {
  const read = vi.fn(async (_layout: OcrLayout, zoom: number) => zoom === 2 ? two : three);
  const { layouts, unsettled } = await settleRootIndexes([block(text, type)], read);
  return { text: layouts[0].text, open: unsettled.flatMap(item => item.places), reads: read.mock.calls.length };
}
const sum = "$$ (1) \\sqrt{9} + |\\sqrt{3} - 2| + \\sqrt{27} $$", cube = "(1) $\\sqrt{9}+|\\sqrt{3}-2|+\\sqrt[3]{27}$";

it("puts in an index that both closer readings have, on its own root alone", async () => {
  expect(await settle(sum, cube, cube, "display_formula")).toEqual({ text: "$$ (1) \\sqrt{9} + |\\sqrt{3} - 2| + \\sqrt[3]{27} $$", open: [], reads: 2 });
  // Nothing else of theirs is taken.
  expect((await settle("$\\sqrt{x-1}=x-1$ 的值为____", "$\\sqrt[3]{x−1}=x+1$", "$\\sqrt[3]{x-1}$")).text).toBe("$\\sqrt[3]{x-1}=x-1$ 的值为____");
  expect((await settle("$\\sqrt{\\frac{1}{8}}+\\sqrt[3]{8}$", "$\\sqrt[3]{\\frac{1}{8}}+\\sqrt[3]{8}$", "$\\sqrt[3]{\\frac{1}{8}} + \\sqrt[3]{8}$")).text).toBe("$\\sqrt[3]{\\frac{1}{8}}+\\sqrt[3]{8}$");
});

it("says where only one of them has it, or they differ", async () => {
  const open = ["“√27”还是“3 次根号 27”"];
  expect(await settle(sum, cube, cube.replace("[3]", ""))).toMatchObject({ text: sum, open });
  expect(await settle(sum, cube, undefined)).toMatchObject({ text: sum, open });
  expect((await settle(sum, cube, cube.replace("[3]", "[5]"))).open).toHaveLength(1);
});

it("leaves square roots, other roots, and blocks without any alone", async () => {
  expect(await settle(sum, cube.replace("[3]", ""), undefined)).toMatchObject({ text: sum, open: [] });
  expect(await settle(sum, "$\\sqrt[3]{9}$", "$\\sqrt[3]{9}$")).toMatchObject({ text: sum, open: [] });
  expect(await settle("$\\sqrt[3]{27}$", cube, cube)).toMatchObject({ reads: 0 });
  expect(await settle("没有根号", cube, cube)).toMatchObject({ reads: 0 });
  expect(await settle("$\\sqrt{27$", cube, cube)).toMatchObject({ text: "$\\sqrt{27$", reads: 0 });
  expect(await settle(sum, cube, cube, "table")).toMatchObject({ reads: 0 });
});

it("reads no more than twelve blocks of a page", async () => {
  const read = vi.fn(async () => undefined);
  await settleRootIndexes(Array.from({ length: 20 }, () => block("$\\sqrt{2}$")), read);
  expect(read).toHaveBeenCalledTimes(24);
});
