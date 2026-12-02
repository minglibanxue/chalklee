import { expect, it, vi } from "vitest";
import type { OcrLayout, OcrReference } from "./ocrReference";
import { settleTwoReadings } from "./thirdReading";

const size = { width: 1000, height: 1000 };
const block = (text: string, top = 100, type = "text"): OcrLayout => ({ id: `at_${top}`, type, box: [100, top, 600, 20], text });
const reading = (...layouts: OcrLayout[]) => ({ layouts, tables: [] }) as unknown as OcrReference;
/** The first block's words afterwards, what is left open in it, and how often it was read again. */
async function settle(first: string, second: string, third: string | undefined, more: OcrLayout[] = [], type = "text") {
  const read = vi.fn(async () => third);
  const { layouts, unsettled } = await settleTwoReadings([block(first, 100, type), ...more], reading(block(second, 101, type)), size, 16, read);
  return { text: layouts[0].text, type: layouts[0].type, open: unsettled.flatMap(item => item.places), reads: read.mock.calls.length };
}

it("takes a character two of three readings have", async () => {
  const wrong = "1. 方程中 $^{89}_{36}\\text{Kr} + 3^0_0\\text{n}$，则 X 是", right = "1. 方程中 $^{89}_{36}\\text{Kr} + 3^1_0\\text{n}$，则 X 是";
  expect(await settle(wrong, right, right)).toMatchObject({ text: right, open: [], reads: 1 });
  expect(await settle(right, wrong, right)).toMatchObject({ text: right, open: [], reads: 1 });
  expect(await settle("粮食产量在 2009 至 2018 年增加", "粮食产量在 2009 至 2019 年增加", "粮食产量在 2009 至 2019 年增加")).toMatchObject({ text: "粮食产量在 2009 至 2019 年增加", open: [] });
});

it("leaves Chinese characters as they are, which a closer look reads as the words it expects", async () => {
  // "塑" is what is printed.
  for (const [first, second] of [["他结束向南塑去是一片大海", "他结束向南望去是一片大海"], ["试图形成人工智能的技术铁幕", "试图形成人工智能的技术壁垒"]])
    expect(await settle(first, second, second)).toMatchObject({ text: first, open: [], reads: 0 });
  // Nor with a number that is settled, whether by the number alone or by the whole.
  expect(await settle("向南塑去有 18 座山和许多的河流", "向南望去有 13 座山和许多的河流", "向南望去有 13 座山和许多的河流")).toMatchObject({ text: "向南塑去有 13 座山和许多的河流" });
  expect((await settle("向南塑去，若 $\\sqrt{x-1}=x-1$ 成立", "向南望去，若 $\\sqrt[3]{x-1}=x-1$ 成立", "向南望去，若 $\\sqrt[3]{x-1}=x-1$ 成立")).text).toContain("塑");
});

it("takes no words another block has, and no reading with fewer formulas", async () => {
  const before = block("Walk Duration: 5 hours Walk 3 Moonlight Under the Stars", 60), own = "Walking at night-time is a great way to step out of your comfort zone and to see the sky above";
  const both = `Walk Duration: 5 hours Walk 3 Moonlight Under the Stars\n${own}`, inside = own.replace("Walking", "Walk Duration: 5 hours Walk 3 Moonlight Under the Stars Walking");
  for (const second of [both, inside]) expect(await settle(own, second, second, [before])).toMatchObject({ text: own, open: [] });
  const formulas = "17. 如图，$AB // CD$，$\\angle ABG=150^\\circ$，则 $\\angle BGF=$______.", plainly = "17. 如图，AB // CD，∠ABG=150°，则∠BGF=____°.";
  // A unit after the blank is put after it.
  expect(await settle(formulas, plainly, plainly)).toMatchObject({ text: "17. 如图，$AB // CD$，$\\angle ABG=150^\\circ$，则 $\\angle BGF=$______°.", open: [] });
  expect(await settle(formulas, plainly.replace("°.", "."), plainly.replace("°.", "."))).toMatchObject({ text: formulas, open: [] });
  expect(await settle("若 $R_0=3$，则 $U=IR_0$ 成立", "若 R0=3Ω，则 U=IR0 成立", "若 R0=3Ω，则 U=IR0 成立")).toMatchObject({ text: "若 $R_0=3$，则 $U=IR_0$ 成立", open: ["“（无）”还是“Ω”"] });
});

it("takes a root's index, a unit or a condition only with the whole of a reading that the third is the same as", async () => {
  const root = "12. 若 $\\sqrt{x-1}=x-1$，则 $x^2+x$ 的值为____", cube = "12. 若 $\\sqrt[3]{x-1}=x-1$，则 $x^2+x$ 的值为____";
  expect(await settle(root, cube, cube)).toMatchObject({ text: cube, open: [] });
  expect(await settle(root, cube, root)).toMatchObject({ text: root, open: [] });
  // Nor without what is to be filled in.
  for (const blank of ["____", "（　　）", "\\_\\_\\_\\_"]) expect(await settle(`${root}${blank}`.replace("____", ""), cube.replace("____", ""), cube.replace("____", ""))).toMatchObject({ text: `${root}${blank}`.replace("____", ""), open: ["“（无）”还是“3”"] });
  // Never put into the other's formula, where "\sqrt3{x-1}" would say something else.
  expect(await settle(root, cube, cube.replace("x^2+x", "x^2-x"))).toMatchObject({ text: root, open: ["“（无）”还是“3”"] });
  expect(await settle("定值电阻的阻值为 $R_0=3$", "定值电阻的阻值为 $R_0=3\\Omega$", "定值电阻的阻值为 $R_0=3\\Omega$")).toMatchObject({ text: "定值电阻的阻值为 $R_0=3\\Omega$" });
  expect(await settle("$$ \\sqrt{16} + (-1)^3 - \\sqrt{8} $$", "计算 $\\sqrt{16} + (-1)^3 - \\sqrt[3]{-8}$", "", [], "display_formula")).toMatchObject({ type: "display_formula" });
  expect(await settle("$$ \\sqrt{16} + (-1)^3 - \\sqrt{8} $$", "$\\sqrt{16} + (-1)^3 - \\sqrt[3]{-8}$", "$\\sqrt{16} + (-1)^3 - \\sqrt[3]{-8}$", [], "display_formula"))
    .toMatchObject({ text: "$\\sqrt{16} + (-1)^3 - \\sqrt[3]{-8}$", type: "text", open: [] });
});

it("finds a block's words in the second reading where that has several lines as one block", async () => {
  const lines = ["11. 计算 $\\sqrt{16}$ 的算术平方根", "12. 若 $\\sqrt[3]{x-1}=x-1$，则 $x^2+x$ 的值为____", "13. 如图，点在直线上并且角相等"].join("\n");
  const first = "12. 若 $\\sqrt{x-1}=x-1$，则 $x^2+x$ 的值为____", third = "12. 若 $\\sqrt[3]{x-1}=x-1$，则 $x^2+x$ 的值为____";
  const run = async (second: string, own = first) => (await settleTwoReadings([block(own)], reading({ ...block(second, 100), box: [100, 60, 600, 400] }), size, 16, async () => third)).layouts[0].text;
  expect(await run(lines)).toBe(third);
  // Not where its beginning or end is there twice, or what is between them is much longer.
  expect(await run(`${lines}\n12. 若 $\\sqrt{x-1}=x-1$，则 $x^2+x$ 的值为____`)).toBe(first);
  expect(await run(lines.replace("，则", "，这里还有许多许多原来没有印出来的文字内容让它变得很长很长很长，则"))).toBe(first);
  expect(await run("A. ①③ B. ①④\nC. ②③ D. ②④", "A. ①③")).toBe("A. ①③");
});

it("says where all three differ, or the third did not come", async () => {
  expect(await settle("粮食产量增加了 18 万吨左右", "粮食产量增加了 13 万吨左右", "粮食产量增加了 16 万吨左右")).toMatchObject({ text: "粮食产量增加了 18 万吨左右", open: ["“8”还是“3”"] });
  expect(await settle("粮食产量增加了 18 万吨左右", "粮食产量增加了 13 万吨左右", undefined)).toMatchObject({ text: "粮食产量增加了 18 万吨左右", open: ["“8”还是“3”"] });
});

it("leaves alone what is written differently, another line, and what stands before or after the block", async () => {
  for (const [first, second] of [["如图，$AB \\parallel CD$，求角的度数", "如图，AB // CD，求角的度数"], ["浓度为 $5mol·L^{−1}$ 的溶液", "浓度为 $5molL^{-1}$ 的溶液"], ["【答案】A", "【答案】B"],
    ["关于蛋白质的叙述正确的是", "1. 关于蛋白质的叙述正确的是"], ["催化作用受接触面积和温度影响", "催化作用受接触面积和温度影响\n水蒸气过量能防止活性下降"],
    ["这一行说的是粮食的产量和面积", "这一行说的是另一件完全无关的事"]])
    expect(await settle(first, second, second)).toMatchObject({ text: first, open: [], reads: 0 });
  // The words of the next line, where its place was read for this one's.
  const next = block("B. 外电路每通过 0.02mol 电子", 140);
  expect(await settle("A. 外电路每通过 0.01mol 电子", "B. 外电路每通过 0.02mol 电子", "B. 外电路每通过 0.02mol 电子", [next])).toMatchObject({ text: "A. 外电路每通过 0.01mol 电子" });
  const none = vi.fn();
  expect((await settleTwoReadings([block("甲")], undefined, size, 16, none)).unsettled).toEqual([]);
  expect(none).not.toHaveBeenCalled();
});

it("takes no notice of a hyphen inside a word, but does of a minus sign", async () => {
  expect(await settle("What is a feature of AI by Design in the text?", "What is a feature of AI-by-Design in the text?", undefined)).toMatchObject({ open: [], reads: 0 });
  expect((await settle("这里的答案应该等于 $3+x$ 才对", "这里的答案应该等于 $-3+x$ 才对", undefined)).open).toHaveLength(1);
});

it("reads no more than sixteen blocks of a page again", async () => {
  const read = vi.fn(async () => undefined), lines = (digit: string) => Array.from({ length: 30 }, (_, at) => block(`第${at + 10}行有这样一些文字和一个数${digit}`, 20 + at * 30));
  await settleTwoReadings(lines("1"), reading(...lines("7")), size, 16, read);
  expect(read).toHaveBeenCalledTimes(16);
});
