import { describe, expect, it, vi } from "vitest";
vi.mock("pdfjs-dist", () => ({ OPS: {} }));
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { extractPdfNativeText, readPdfPageByRules, type PdfNativeGeometry } from "./pdfNativeText";
import { wordSourceText } from "../../../shared/conversion/wordSource";

const geometry: PdfNativeGeometry = { transform: [1, 0, 0, -1, 0, 800], width: 600, height: 800, rules: [], invisibleText: false, fullPageImage: false };
const item = (str: string, x: number, top: number, width = str.length * 5): TextItem => ({ str, dir: "ltr", width, height: 10, transform: [10, 0, 0, 10, x, 800 - top], fontName: "font", hasEOL: false });
const body = [item("An original reading passage with enough native text to inspect the page and preserve its exact wording.", 50, 80), item("It includes another sentence which must not be rewritten or silently removed from the document.", 50, 100)];
const extract = (items = body, extra: Partial<PdfNativeGeometry> = {}) => extractPdfNativeText({ items }, { ...geometry, ...extra }, 1);

describe("native PDF text eligibility and source extraction", () => {
  it("crops drawings at all four page edges, omitting paths wholly outside the printed page", () => {
    const page = readPdfPageByRules({ items: body }, { ...geometry, paths: [
      [552.75, -2, 50, 48], [-5, 752.5, 69, 54], [623, 300, 47, 55]
    ] }, 1);
    const figures = page?.regions?.filter(region => region.figure) ?? [];
    expect(figures).toHaveLength(2);
    const [first, last] = figures.map(region => region.box);
    expect(first[0] + first[2]).toBe(1000);
    expect(first[1]).toBe(0);
    expect(first[3]).toBeCloseTo(47 / 800 * 1000);
    expect(last[0]).toBe(0);
    expect(last[2]).toBeCloseTo(65 / 600 * 1000);
    expect(last[1] + last[3]).toBe(1000);
    for (const figure of figures) expect(page?.lines.find(line => line.ref === figure.ref)?.box).toEqual(figure.box);
  });

  it("keeps the page editable when a rail ends in a separate short stroke, leaving a nearby blank in the text", () => {
    const rail: [number, number, number, number] = [120, 225, 140, 0];
    const end: typeof rail = [106, 225.2, 12.5, 0];
    const blank: typeof rail = [72, 205, 46, 0];
    const words = [...body, item("15．如图，金属杆在导轨上运动。", 50, 150, 165), item("速度", 50, 204, 20)];
    for (const rules of [[end, rail, blank], [rail, end, blank]]) {
      const page = readPdfPageByRules({ items: words }, { ...geometry, rules, paths: [...rules, [120, 175, 140, 50]] }, 1);
      expect(page?.lines.some(line => line.text.startsWith("15．"))).toBe(true);
      const figures = page?.regions?.filter(region => region.figure);
      expect(figures).toHaveLength(1);
      expect(figures![0].box[0] * geometry.width / 1000).toBeLessThanOrEqual(end[0]);
      expect(page?.lines.find(line => line.text.startsWith("速度"))?.text).toContain("_");
    }
  });

  it.each([[116, "^"], [124, "_"]])("rebuilds a smaller script after its base as a formula instead of another paragraph (baseline %s)", (baseline, kind) => {
    const small = { ...item("2", 58, baseline, 4), height: 6, transform: [6, 0, 0, 6, 58, 800 - baseline] };
    const value = extract([...body, item("F", 50, 120, 7), small, item("offspring", 66, 120)]);
    expect(value.candidate).toBe(true);
    expect(value.lines.at(-1)?.text).toBe(`$\\mathrm{F}${kind}{2}$ offspring`);
    expect(extract([...body, item("F", 50, 120, 7), { ...small, transform: [6, 0, 0, 6, 58, 680] }, item("offspring", 66, 120)]).candidate).toBe(true);
  });
  it("rebuilds chemical formulas from their printed scripts and keeps the rest of the line as text", () => {
    const script = (text: string, x: number, top: number) => ({ ...item(text, x, top, text.length * 4), height: 7, transform: [7, 0, 0, 7, x, 800 - top] });
    const value = extract([...body, item("1L", 50, 140, 10), item("0.1mol·L", 62, 140, 40), script("-1", 102, 136), item("NaNO", 112, 140, 26), script("2", 138, 142),
      item("溶液中", 142, 140, 30), item("Na", 172, 140, 12), script("+", 184, 136), item("和", 188, 140, 10), item("NO", 198, 140, 14), script("2", 212, 142), script("-", 212, 136),
      item("与", 216, 140, 10), item("H", 226, 140, 7), script("2", 233, 142), item("SO", 237, 140, 14), script("4", 251, 142), item("H", 270, 140, 7), script("2", 277, 142), item("O溶液", 281, 140, 25)]);
    expect(value).toMatchObject({ candidate: true, reason: expect.stringContaining("原生文字") });
    expect(value.lines.at(-1)?.text).toBe("1L 0.1mol·$\\mathrm{L}^{-1}$ $\\mathrm{NaNO}_{2}$溶液中$\\mathrm{Na}^{+}$和$\\mathrm{NO}_{2}^{-}$与$\\mathrm{H}_{2}\\mathrm{SO}_{4}$ $\\mathrm{H}_{2}\\mathrm{O}$溶液");
  });
  it("rebuilds reaction conditions over and under an arrow, and leaves other stacked formulas to recognition in their reading position", () => {
    const small = (text: string, x: number, top: number, width: number) => ({ ...item(text, x, top, width), height: 7, transform: [7, 0, 0, 7, x, 800 - top] });
    const arrows = extract([...body, item("A．煤", 50, 140, 26), item("→", 78, 140, 9), item("煤油", 93, 140, 20), small("干馏", 75, 131, 14),
      item("Zn", 50, 160, 12), item("⇌", 66, 160, 9), small("放电", 63, 151, 14), small("充电", 63, 169, 14), item("Zn", 81, 160, 12), small("2+", 93, 156, 8)]);
    expect(arrows.candidate).toBe(true);
    expect(arrows.lines.slice(2).map(line => line.text)).toEqual(["A．煤 $\\xrightarrow{\\text{干馏}}$ 煤油", "Zn $\\xrightleftharpoons[\\text{充电}]{\\text{放电}}$ $\\mathrm{Zn}^{2+}$"]);
    // An arrow line that goes to recognition for a fraction on it takes its conditions along, in the text and the picture.
    const withFraction = extract([...body, ...[200, 220, 240, 260].map(top => item("另一行完整的正文内容。", 50, top, 110)),
      item("A．煤", 50, 140, 26), item("→", 78, 140, 9), item("煤油", 93, 140, 20), small("干馏", 75, 128, 14), item("1", 114, 135, 5), item("3", 114, 147, 5)]);
    const strip = withFraction.regions?.find(region => region.text.includes("煤油"));
    expect(strip?.text).toContain("干馏");
    expect(strip!.box[1]).toBeLessThan((128 - 7) / 800 * 1000);
    // Left scripts of a nuclide are not settled by position; they go to recognition together with their line only.
    const value = extract([...body, item("第一行正文", 50, 140, 50), small("14", 50, 151, 8), small("6", 50, 160, 4), item("C的衰变", 58, 157, 40), item("第三行正文", 50, 175, 50)]);
    expect(value).toMatchObject({ candidate: false, reason: "有 1 处公式需要看图识别", regions: [{ ref: "pdf_1_formula_1", text: expect.stringContaining("14"), box: expect.any(Array) }] });
    expect(value.lines.map(line => [line.ref, line.text])).toEqual([["pdf_1_line_1", expect.any(String)], ["pdf_1_line_2", expect.any(String)],
      ["pdf_1_line_3", "第一行正文"], ["pdf_1_formula_1", "14 C的衰变\n6"], ["pdf_1_line_5", "第三行正文"]]);
    // A fraction printed with its bar is settled by the bar: the halves stand centred over and under it.
    const prose = [200, 220, 240, 260].map(top => item("另一行完整的正文内容。", 50, top, 110));
    const fraction = extract([...body, ...prose, item("x=", 50, 160, 10), item("1", 63, 155, 5), item("3", 63, 168, 5), item("，下一句", 72, 160, 40)], { rules: [[62, 158, 7, 0]] });
    expect(fraction).toMatchObject({ candidate: true });
    expect(fraction.lines.find(line => line.text.startsWith("x="))?.text).toBe("x= $\\dfrac{1}{3}$，下一句");
    // A full-size fraction whose bar is a drawn path: numerator and denominator stacked against the line.
    const stacked = extract([...body, ...prose, item("B．调为总匝数的", 50, 160, 80), item("1", 131, 153, 5), item("3", 131, 165, 5)]);
    expect(stacked).toMatchObject({ candidate: false, regions: [{ text: "1\nB．调为总匝数的 3" }] });
    const crowded = extract([...body, ...Array.from({ length: 13 }, (_, line) => [item("Q", 50, 140 + line * 20, 7), { ...item("ε", 58, 136 + line * 20, 4), height: 7, transform: [7, 0, 0, 7, 58, 664 - line * 20] }]).flat()]);
    expect(crowded).toMatchObject({ candidate: false, reason: "本页公式较多，使用视觉识别" });
    // Its Chinese is still noted, with the characters of a word put together and others apart.
    const words = extract([...body, ...Array.from({ length: 13 }, (_, line) => [item("Q", 50, 140 + line * 20, 7), { ...item("ε", 58, 136 + line * 20, 4), height: 7, transform: [7, 0, 0, 7, 58, 664 - line * 20] }]).flat(),
      item("细", 200, 450, 10), item("菌", 212, 450, 10), item("溶液", 260, 450, 20), item("x", 300, 450, 5)]);
    expect(words.reason).toBe("本页公式较多，使用视觉识别");
    expect(words.words!.filter(word => /细|溶/.test(word.text)).map(word => word.text)).toEqual(["细菌", "溶液"]);
  });
  it("turns unnumbered printed underscores into editable blanks without absorbing the question number", () => {
    const value = extract([...body, item("74. A short phrase ______ fits here.", 50, 140)]);
    const paragraph = value.blocks.find(block => wordSourceText(block).startsWith("74."));
    expect(paragraph?.type === "paragraph" && paragraph.content?.filter(node => node.type === "blank")).toEqual([
      { type: "blank", attrs: { id: expect.any(String), widthPt: 40 } }
    ]);
    expect(wordSourceText(paragraph!)).toBe("74. A short phrase ________ fits here.");
  });

  it("keeps a lowered punctuation run at its horizontal sentence position", () => {
    const value = extract([...body, item("First sentence", 50, 120, 65), item(".", 116, 130, 3), item("Next sentence.", 124, 120, 70),
      item("41", 50, 150, 10), item(".", 61, 160, 3), item("Where does it begin?", 70, 150, 95)]);
    expect(value.candidate).toBe(true);
    expect(value.lines.slice(2).map(line => line.text)).toEqual(["First sentence. Next sentence.", "41. Where does it begin?"]);
    expect(extract([...body, item(".", 300, 140, 3)]).lines.at(-1)?.text).toBe(".");
  });
  it("retains actual left-script positions for pixel verification even when formulas require visual recognition", () => {
    const small = (text: string, top: number) => ({ ...item(text, 92, top, 7), height: 6, transform: [6, 0, 0, 6, 92, 800 - top] });
    const value = extract([...body, small("Z", 115), small("A", 120), item("X", 100, 120, 8), item("α", 150, 120)]);
    expect(value.candidate).toBe(false);
    expect(value.scriptRegions).toEqual([{ base: "X", aboveLeft: "Z", belowLeft: "A", box: expect.any(Array) }]);
    expect(extract([...body, small("Z", 115), small("A", 120), item("X", 100, 120, 8)], { fullPageImage: true }).scriptRegions).toBeUndefined();
  });
  it("preserves embedded-font emphasis and an underline inside a single text run", () => {
    const fonts = { font: { bold: true, italic: true, measure: (text: string) => text.length * 5 } };
    const value = extract([...body, item("A marked word stays here.", 50, 120)], { fonts, rules: [[95, 121, 20, 0]] });
    expect(value.candidate).toBe(true);
    const runs = (value.blocks.at(-1) as any).content;
    expect(runs.map((node: any) => node.text).join("")).toBe("A marked word stays here.");
    expect(runs.find((node: any) => node.text === "word").marks).toEqual(expect.arrayContaining([{ type: "bold" }, { type: "italic" }, { type: "underline" }]));
    expect(runs.filter((node: any) => node.text !== "word").every((node: any) => !node.marks.some((mark: any) => mark.type === "underline"))).toBe(true);
  });
  it("retains a new prose paragraph's physical indent separately from continuation lines", () => {
    const value = extract([...body, item("A new paragraph begins here and continues across the next printed line.", 70, 120), item("Its continued text remains aligned with the normal left edge of the passage.", 50, 140)]);
    expect(value.blocks[2].attrs).toMatchObject({ firstLineIndentPt: 20 });
    expect(value.blocks[3].attrs).not.toHaveProperty("firstLineIndentPt");
  });
  it("joins a physical line break inside an English sentence while retaining the next indented paragraph", () => {
    const value = extract([...body, item("They first learned how the original system works and", 50, 120),
      item("then used it together.", 50, 140), item("a separate indented paragraph remains a separate source even when it begins lowercase.", 70, 160)]);
    expect(value.lines.slice(2).map(line => line.text)).toEqual([
      "They first learned how the original system works and then used it together.",
      "a separate indented paragraph remains a separate source even when it begins lowercase."
    ]);
    expect(value.blocks).toHaveLength(value.lines.length);
  });
  it("keeps a question number printed in pieces out of the formula cut from its line when converting by rules", () => {
    const prose = [200, 220, 240, 260].map(top => item("另一行完整的正文内容。", 50, top, 110));
    const read = readPdfPageByRules({ items: [...body, ...prose, item("1", 50, 160, 5), item("4.", 55, 160, 8), item("原式=", 66, 160, 25), item("1", 93, 153, 5), item("3", 93, 165, 5)] }, geometry, 1);
    expect(read?.lines.map(line => line.text)).toContain("14.");
    const strip = read?.regions?.find(region => region.text.includes("原式"));
    expect(strip?.text).not.toMatch(/1\s*4\./);
    expect(strip!.box[0]).toBeGreaterThan(63 / 600 * 1000);
  });
  it("keeps a number or a solution's mark printed in one piece with its words out of the formula cut from the line, when converting by rules", () => {
    const prose = [200, 220, 240, 260].map(top => item("另一行完整的正文内容。", 50, top, 110)), fraction = [item("1", 133, 153, 5), item("3", 133, 165, 5)];
    for (const [line, label, rest] of [["3．已知斜率为", "3．", "已知斜率为"], ["(2) 已知斜率", "(2)", "已知斜率"], ["【解析】斜率为", "【解析】", "斜率为"]]) {
      const read = readPdfPageByRules({ items: [...body, ...prose, item(line, 50, 160, 80), ...fraction] }, geometry, 1);
      const strip = read?.regions?.find(region => region.text.includes(rest));
      expect(read?.lines.map(line => line.text)).toContain(label);
      expect(strip?.text).not.toContain(label);
      expect(strip!.box[0]).toBeGreaterThan(55 / 600 * 1000);
    }
    const apart = readPdfPageByRules({ items: [...body, ...prose, item("【解析】", 50, 160, 40), item("斜率为", 94, 160, 37), ...fraction] }, geometry, 1);
    expect(apart?.lines.map(line => line.text)).toContain("【解析】");
    // The words before a raised figure are cut as others are, and an answer's letter stays with its mark.
    const small = { ...item("3", 131, 156, 4), height: 6, transform: [6, 0, 0, 6, 131, 644] };
    const raised = readPdfPageByRules({ items: [...body, ...prose, item("1．已知集合 A={x", 50, 160, 80), small, item("1", 137, 153, 5), item("3", 137, 165, 5)] }, geometry, 1);
    expect(raised?.lines.map(line => line.text)).toContain("1．");
    const key = readPdfPageByRules({ items: [...body, ...prose, item("【答案】D", 50, 150, 46), item("【解析】因为斜率为", 50, 162, 80), item("1", 133, 155, 5), item("3", 133, 167, 5)] }, geometry, 1);
    expect(key?.lines.map(line => line.text)).toEqual(expect.arrayContaining(["【答案】D", "【解析】"]));
    // A decimal opens no question.
    const decimal = readPdfPageByRules({ items: [...body, ...prose, item("3.5 倍的斜率为", 50, 160, 80), ...fraction] }, geometry, 1);
    expect(decimal?.regions?.some(region => region.text.includes("3.5 倍"))).toBe(true);
    const under = readPdfPageByRules({ items: [...body, ...prose, item("3．已知斜率为", 50, 160, 80), ...fraction, item("n+1", 50, 168, 14)] }, geometry, 1);
    // A line under the number would lose its beginning to a cut after it: the number is taken out where it stands.
    expect(under?.lines.map(line => line.text)).toContain("3．");
    const whole = under!.regions!.find(region => region.text.includes("已知斜率为"))!, [number] = whole.erase!;
    expect(whole.text).toContain("n+1");
    expect(whole.box[0]).toBeLessThan(50 / 600 * 1000);
    expect(number[0] + number[2]).toBeGreaterThan(60 / 600 * 1000);
    expect(number[0] + number[2]).toBeLessThan(75 / 600 * 1000);
  });
  it("joins the lines of a paragraph the page wrapped when converting by rules, but not across a question or a short line", () => {
    const read = readPdfPageByRules({ items: [
      item("5.某部门要在一条笔直的东西方向的马路边植树，准备利用运输车将树苗从集中存放点 M 处运", 50, 80, 510),
      item("送到 A、B、C、D 四个发放点，发放点 A、B、C、D 与存放点 M 的方位如图所示．在四个发", 50, 100, 510),
      item("放点中，与集中存放点 M 距离最近的是（ ）.", 50, 120, 250),
      item("6.将一副常规三角尺（厚度不计）如图摆放，使 AB 边与 CD 边互相平行，则∠1 等于（ ）．", 50, 140, 510),
      item("材料一：农业是国民经济的基础，粮食安全关系到千家万户，也关系到社会的稳定。", 50, 160, 460),
      item("材料二：近年来各地推广新的种植方式，产量有了明显的提高。", 50, 180, 340)
    ] }, geometry, 1);
    expect(read?.lines.map(line => line.text)).toEqual([
      "5.某部门要在一条笔直的东西方向的马路边植树，准备利用运输车将树苗从集中存放点 M 处运送到 A、B、C、D 四个发放点，发放点 A、B、C、D 与存放点 M 的方位如图所示．在四个发放点中，与集中存放点 M 距离最近的是（ ）.",
      "6.将一副常规三角尺（厚度不计）如图摆放，使 AB 边与 CD 边互相平行，则∠1 等于（ ）．",
      "材料一：农业是国民经济的基础，粮食安全关系到千家万户，也关系到社会的稳定。",
      "材料二：近年来各地推广新的种植方式，产量有了明显的提高。"
    ]);
  });
  it("keeps each long printed writing rule as one editable answer line without underscore wrapping", () => {
    const value = extract([...body, item("_".repeat(92), 50, 120, 480), item("_".repeat(51), 50, 140, 266), item("Short blank ____ stays inline.", 50, 160)]);
    expect(value.blocks.slice(2, 4).map(node => node.type)).toEqual(["answerLines", "answerLines"]);
    expect(value.blocks[2].type === "answerLines" && value.blocks[2].content).toHaveLength(1);
    expect(value.blocks[4].type).toBe("paragraph");
  });
  it("orders positioned rows instead of treating a footer-first PDF stream as reading order", () => {
    const value = extract([item("第 1 页 共 2 页", 250, 770), body[1], body[0]]);
    expect(value.candidate).toBe(true);
    expect(value.omittedMargins).toEqual(["第 1 页 共 2 页"]);
    expect(value.lines.map(line => line.text)).toEqual(body.map(i => i.str));
    expect(value.lines[0].box[1]).toBeLessThan(value.lines[1].box[1]);
  });
  it("retains original kerning and word boundaries without OCR rewriting", () => {
    const value = extract([...body, item("un", 50, 120, 10), item("changed", 60, 120, 35), item("words", 102, 120, 25)]);
    expect(value.candidate).toBe(true);
    expect(value.lines.at(-1)?.text).toBe("unchanged words");
    expect(extract([...body, item("duplicate", 50, 120), item("duplicate", 50, 120)]).candidate).toBe(false);
    expect(extract([...body, item("into", 450, 120, 20), item("（", 466.3, 120, 10.5)]).candidate).toBe(true);
  });
  it("separates consecutive option columns even when the original omits a dot", () => {
    const value = extract([...body, item("C.Cats can act like liquids.", 50, 120, 120), item("D", 290, 120, 8), item("Cats love watching videos.", 301, 120, 120)]);
    expect(value.candidate).toBe(true);
    expect(value.lines.slice(-2).map(line => line.text)).toEqual(["C.Cats can act like liquids.", "D Cats love watching videos."]);
    expect(value.lines.at(-1)!.box[0]).toBeGreaterThan(value.lines.at(-2)!.box[0]);
    expect(extract([...body, item("C.Discuss vitamin", 50, 120, 80), item("D and health.", 133, 120, 70)]).lines.at(-1)?.text).toBe("C.Discuss vitamin D and health.");
    expect(extract([...body, item("A paragraph mentioning", 50, 120, 110), item("B and C.", 290, 120, 50)]).lines.at(-1)?.text).toBe("A paragraph mentioning B and C.");
    expect(extract([...body, item("A", 50, 120, 7), item("In a guide.", 60, 120, 50), item("B.In a report.", 290, 120, 70)]).lines.slice(-2).map(line => line.text))
      .toEqual(["A In a guide.", "B.In a report."]);
  });
  it("preserves horizontal synthetic italic without accepting rotated text", () => {
    const italic = { ...item("Italic words", 50, 120), transform: [10, 0, 3, 10, 50, 680] };
    const value = extract([...body, italic]);
    expect(value.candidate).toBe(true);
    expect((value.blocks.at(-1) as any).content[0].marks).toContainEqual({ type: "italic" });
    expect(extract([...body, { ...italic, transform: [10, 2, 3, 10, 50, 680] }]).candidate).toBe(false);
  });
  it("leaves compact answer ranges to the existing visual answer expansion", () => {
    const value = extract([...body, item("1-5 BCADB 6-10 ACCBD", 50, 120)]);
    expect(value.candidate).toBe(false);
    expect(value.reason).toContain("集中答案表");
  });
  it("preserves a numbered fill-in rule as an editable blank and real text underlines", () => {
    const value = extract([...body, item("They", 50, 120, 20), item("12", 100, 120, 10), item("returned.", 140, 120, 40)], { rules: [[80, 121, 50, 0], [140, 121, 40, 0]] });
    expect(value.candidate).toBe(true);
    expect(wordSourceText(value.blocks.at(-1))).toBe("They ____12____ returned.");
    const paragraph = value.blocks.at(-1)!;
    const last = paragraph.type === "paragraph" ? paragraph.content?.find(n => n.type === "text" && n.text === "returned.") : undefined;
    expect(last?.type === "text" ? last.marks : []).toContainEqual({ type: "underline" });
  });
  it("keeps table lines, fractions and partially captured underlines on the visual path", () => {
    expect(extract(body, { rules: [[50, 200, 400, 0]] }).candidate).toBe(false);
    expect(extract(body, { rules: [[70, 81, 25, 0]] }).candidate).toBe(false);
    expect(extract([...body, item("x² + √2 = α", 50, 140)]).candidate).toBe(false);
  });
  it("rejects corrupt, image-backed, hidden, rotated and insufficient native layers", () => {
    for (const text of ["bad\uFFFDencoding", "glyph\uF0B1mapping"]) expect(extract([...body, item(text, 50, 140)]).candidate).toBe(false);
    expect(extract(body, { fullPageImage: true }).candidate).toBe(false);
    expect(extract(body, { invisibleText: true }).candidate).toBe(false);
    expect(extract(body, { transform: [0, 1, 1, 0, 0, 0] }).candidate).toBe(false);
    expect(extract([item("A scan watermark", 50, 100)]).candidate).toBe(false);
  });
  it("does not drop page-like words from the middle of the actual content", () => {
    const value = extract([...body, item("第 1 页 共 2 页", 250, 170)]);
    expect(value.candidate).toBe(true);
    expect(value.omittedMargins).toEqual([]);
    expect(value.lines.at(-1)?.text).toBe("第 1 页 共 2 页");
  });
  it("leaves out a page's number at its foot, but no number of the text", () => {
    const last = (items: TextItem[]) => extract([...body, ...items]).omittedMargins;
    expect(last([item("— 13 —", 280, 770, 30)])).toEqual(["— 13 —"]);
    expect(last([item("·", 285, 770, 3), item("4", 290, 770, 5), item("·", 297, 770, 3)])).toHaveLength(1);
    expect(last([item("1", 290, 770, 5)])).toEqual(["1"]);
    // Another number, one right under the text, and one in the middle of the page.
    expect(last([item("7", 290, 770, 5)])).toEqual([]);
    expect(last([item("最后一行正文写到了页面的底部。", 50, 758, 160), item("1", 50, 772, 5)])).toEqual([]);
    expect(last([item("— 13 —", 280, 400, 30)])).toEqual([]);
  });
  it("recognizes an explicit publisher watermark and title-bearing page footer only in the bottom margin", () => {
    const value = extract([...body, { ...item("学科 网（北 京）股 份有限 公司", 50, 770, 15), height: 1, transform: [1, 0, 0, 1, 50, 30] }, item("2026 学年英语试卷 第 1 页 共 8 页", 150, 760, 300)]);
    expect(value.candidate).toBe(true);
    expect(value.omittedMargins).toHaveLength(2);
    expect(value.lines).toHaveLength(2);
    expect(extract([...body, item("第1 页 | 共11 页", 250, 780, 80)]).omittedMargins).toHaveLength(1);
  });
  it("inserts extracted figures by their source position and leaves them for the independent visual check", () => {
    const original = { id: "pdf_image_1_1", dataUrl: "data:image/png;base64,YQ==", widthPt: 100, heightPt: 60, pageBounds: [700, 95, 160, 75] as [number, number, number, number] };
    const value = extractPdfNativeText({ items: body }, geometry, 1, [original]);
    expect(value.candidate).toBe(true);
    expect(value.blocks.map(n => n.type)).toEqual(["paragraph", "image", "paragraph"]);
    expect(value.lines[1].text).toBe("[图片 pdf_image_1_1]");
    expect(extractPdfNativeText({ items: body }, geometry, 1, [{ ...original, pageBounds: undefined }]).candidate).toBe(false);
  });
});

describe("frames a page draws round words", () => {
  it("says where a frame is and which lines it holds, also when the page goes to be read from its picture", () => {
    const framed = [item("一、知识梳理", 50, 40, 60), item("方法总结：先找等量关系，再列出方程，最后检验方程的解是否符合题意。", 60, 80, 330), item("注意：不要漏掉单位。", 60, 100, 100), item("1. 解方程 x+1=2。", 50, 150, 90), ...body.map((line, at) => ({ ...line, transform: [10, 0, 0, 10, 50, 800 - 180 - at * 20] }))];
    const rules: [number, number, number, number][] = [[50, 64, 400, 0], [50, 110, 400, 0]], paths: [number, number, number, number][] = [[50, 64, 0, 46], [450, 64, 0, 46], ...rules];
    const value = extractPdfNativeText({ items: framed }, { ...geometry, rules, paths }, 1);
    expect(value.frames).toHaveLength(1);
    expect(value.frames![0].refs.map(ref => value.lines.find(line => line.ref === ref)!.text)).toEqual(["方法总结：先找等量关系，再列出方程，最后检验方程的解是否符合题意。", "注意：不要漏掉单位。"]);
    expect(readPdfPageByRules({ items: framed }, { ...geometry, rules, paths }, 1)?.frames).toHaveLength(1);
    // A title in a frame of its own is not a framed passage.
    expect(extractPdfNativeText({ items: framed }, { ...geometry, rules: [[45, 30, 100, 0], [45, 48, 100, 0]], paths: [[45, 30, 0, 18], [145, 30, 0, 18]] }, 1).frames).toBeUndefined();
  });
});

describe("characters a Symbol font prints", () => {
  const measure = (text: string, size: number) => text.length * size * .5;
  const fonts = { font: { bold: false, italic: false, name: "TimesNewRomanPSMT", measure }, sym: { bold: false, italic: false, name: "HAGENF+KingsoftSign", measure } };
  const symbol = (str: string, x: number, top: number, width = 5) => ({ ...item(str, x, top, width), fontName: "sym" });
  const read = (items: TextItem[]) => extractPdfNativeText({ items: [...body, ...items] }, { ...geometry, fonts }, 1);

  it("reads their codes as the characters they print, those printed into a gap of the words around them in its place", () => {
    // WPS: "( 3)" with "±" printed in its gap; "∠ =" with "1" in its gap.
    const value = read([item("A．", 50, 140, 20), item("( 3)", 70, 140, 20), symbol("", 75, 140),
      symbol(" ", 50, 160, 20), item("1", 60, 160, 5), item("30", 70, 160, 10), symbol("", 80, 160, 4)]);
    expect(value).toMatchObject({ candidate: true });
    expect(value.lines.slice(2).map(line => line.text)).toEqual(["A．(±3)", "∴∠1=30°"]);
  });

  it("recognizes a row from the page where one is printed over its neighbour, as it was while it could not be read", () => {
    const value = read([item("x(x", 50, 140, 15), item("1)", 70, 140, 10), symbol("", 72, 140), item("下一行正文内容。", 50, 160, 80)]);
    expect(value).toMatchObject({ candidate: false, reason: "有 1 处公式需要看图识别", regions: [{ text: expect.stringContaining("x(x") }] });
    expect(value.lines.at(-1)?.text).toBe("下一行正文内容。");
  });

  it("keeps a full stop after a larger bracket on the line, not under it", () => {
    const bracket = { ...symbol("", 100, 140, 4), height: 13, transform: [13, 0, 0, 13, 100, 660] };
    const value = read([item("坐标为(4,0", 50, 140, 50), bracket, item(".", 104, 140.3, 2.5)]);
    expect(value.lines.at(-1)?.text).toBe("坐标为(4,0).");
  });
});

it("reads the brackets and bars WPS draws its equations with, one shape for both sides", () => {
  const fonts = { font: { bold: false, italic: false, measure: () => 0 }, extra: { bold: false, italic: false, name: "ABCDEF+PMExtra", measure: () => 0 } };
  // Placed as drawn: smaller than the type it stands in, the closing side mirrored and set from its right edge.
  const bracket = (code: string, x: number, top: number, closing = false, height = 8.1) => ({ ...item(code, x, top, 3.5), height, transform: [closing ? -8.1 : 8.1, 0, 0, height, x, 800 - top], fontName: "extra" });
  const small = (text: string, x: number, top: number) => ({ ...item(text, x, top, 3.2), height: 6, transform: [6, 0, 0, 6, x, 800 - top] });
  const rules = (items: TextItem[], extra: Partial<PdfNativeGeometry> = {}) => extractPdfNativeText({ items: [...body, ...items] }, { ...geometry, fonts, ...extra }, 1, [], { local: true });
  const line = rules([item("点", 50, 140, 10), bracket("\uF0EE", 61, 140.9), item("1,0", 65, 140, 13), bracket("\uF0EE", 82, 140.9, true), item("到原点的距离为", 84, 140, 70), bracket("\uF0F4", 156, 140.5), item("a", 160, 140, 5), bracket("\uF0F4", 169, 140.5, true)]);
  expect(line.local?.lines.at(-1)?.text.replace(/\s/g, "")).toBe("点(1,0)到原点的距离为|a|");
  // Stretched round a fraction, it carries the square printed at its top.
  const square = rules([bracket("\uF0CB", 50, 143.6, false, 15), item("m", 55, 134.5, 6), item("2", 55.5, 146.5, 5), bracket("\uF0CB", 67, 143.6, true, 15), small("2", 67.4, 131.4), item("=1", 72, 140, 14)], { formulaRules: [[54, 137, 8, 0]] });
  expect(square.local?.lines.at(-1)?.text.replace(/\s/g, "")).toBe("($\\dfrac{\\mathrm{m}}{2})^{2}$=1");
  // One no one can name is never dropped from a formula: its line stays as printed.
  const unknown = rules([item("d=", 50, 140, 12), bracket("\uF099", 66, 134.5), item("1", 70, 134.5, 5), item("2", 70, 146.5, 5)], { formulaRules: [[65, 137, 12, 0]] });
  expect(unknown.local?.lines.at(-1)?.text).not.toContain("frac");
  expect(unknown.local?.regions).toHaveLength(1);
});

it("keeps a line whose equation letters stand a little high and digits a little low in one row", () => {
  const value = extract([...body, item("则到", 50, 140, 20), item("x", 71, 138.4, 5), item("轴的距离为", 77, 140, 50), item("4", 128, 141.1, 5), item("．", 134, 140, 10)]);
  expect(value.lines.at(-1)?.text.replace(/\s/g, "")).toBe("则到x轴的距离为4．");
  // Two options of one line set a little apart: the first of the second is as near to both.
  const two = extract([...body, item("C. 2a", 50, 138.8, 25), item("= 4a", 80, 140, 20), item("b", 212, 141.1, 6), item("D.", 200, 142.6, 11), item("+ 9 = 3", 220, 142.6, 35)]);
  expect(two.lines.slice(-2).map(line => line.text.replace(/\s/g, ""))).toEqual(["C.2a=4a", "D.b+9=3"]);
});

it("reads a root drawn in strokes over a fraction, the short stroke it opens with taken for no line left over", () => {
  const strokes: [number, number, number, number][] = [[75, 134.5, 2.5, 1.4], [77.5, 134.5, 6.9, 13.7], [84.4, 123.3, 4.3, 24.9], [88.7, 123.3, 10.4, 0], [89, 135.2, 10.9, 0]];
  const { local } = extractPdfNativeText({ items: [...body, item("时间 t = 2", 24, 139.9, 50.6), item("2", 89.4, 132.7, 5), item("h", 94.8, 132.7, 5), item("g", 91.6, 145.6, 5)] }, { ...geometry, formulaRules: [strokes[0], strokes[3], strokes[4]], paths: strokes }, 1, [], { local: true });
  // Set against the 2 before it, as the whole sign is.
  expect(local?.lines.at(-1)?.text).toMatch(/2\$\\sqrt\{\\dfrac\{.*h.*\}\{.*g.*\}\}\$$/);
  expect(local?.regions ?? []).toHaveLength(0);
});

it("keeps a line as printed when a root sign drawn on it is not made out", () => {
  const sign: [number, number, number, number] = [68, 130, 60, 12], bar: [number, number, number, number] = [76, 130, 52, 0];
  const read = (words: TextItem[]) => extractPdfNativeText({ items: [...body, item("r=", 50, 140, 12), ...words] }, { ...geometry, formulaRules: [bar], paths: [sign, [20, 40, 560, 740]], signs: new Set([sign]) }, 1, [], { local: true });
  // Its shape says what it is, whatever is drawn round it.
  expect(read([item("1+4", 78, 140, 40)]).local?.lines.at(-1)?.text).toContain("\\sqrt{1+4}");
  const kept = read([item("1+4=5 runs on past the bar", 78, 140, 160)]).local;
  expect(kept?.lines.at(-1)?.text).not.toContain("sqrt");
  expect(kept?.regions).toHaveLength(1);
});

it("reads a question number's stop squeezed against the bracket after it as Chinese layout sets them", () => {
  const value = extractPdfNativeText({ items: [...body, item("4", 50, 140, 5), item("．", 55, 140, 10), item("（", 56.6, 140, 10), item("2 分）如图，判定的依据是", 66.6, 140, 110)] }, geometry, 1);
  expect(value).toMatchObject({ candidate: true });
  expect(value.lines.at(-1)?.text).toBe("4．（2 分）如图，判定的依据是");
});

describe("formulas set as large as the words round them", () => {
  const fonts = { font: { bold: false, italic: false, measure: () => 0 }, extra: { bold: false, italic: false, name: "ABCDEF+PMExtra,Bold", measure: () => 0 } };
  const read = (items: TextItem[], formulaRules: [number, number, number, number][] = [], extra: Partial<PdfNativeGeometry> = {}) =>
    extractPdfNativeText({ items: [...body, ...items] }, { ...geometry, fonts, formulaRules, ...extra }, 1, [], { local: true }).local!;
  const last = (value: ReturnType<typeof read>) => value.lines.at(-1)?.text.replace(/\s/g, "");
  const small = (text: string, x: number, top: number, width = text.length * 3) => ({ ...item(text, x, top, width), height: 6, transform: [6, 0, 0, 6, x, 800 - top] });
  const mark = (code: string, x: number, top: number, height = 10) => ({ ...item(code, x, top, 4), height, transform: [height, 0, 0, height, x, 800 - top], fontName: "extra" });

  it("reads a fraction whose lower half stands so close under the bar that its type reaches over it", () => {
    const value = read([item("AC=", 50, 140, 20), item("1", 74, 134.5, 5), item("2", 74, 146.3, 5), item("AB，求DC的长", 84, 140, 70)], [[72, 137.1, 9, 0]]);
    expect(last(value)).toBe("AC=$\\dfrac{1}{2}$AB，求DC的长");
    expect(value.regions ?? []).toHaveLength(0);
  });

  it("reads the primes, leaders and three-piece braces of WPS's equation font", () => {
    expect(last(read([item("作点A", 50, 140, 25), mark("\uF00A", 75, 136.4, 6), item("关于x轴", 79, 140, 35)]))).toBe("作点$\\mathrm{A}'$关于x轴");
    expect(last(read([item("第1讲二次根式", 50, 140, 70), mark("\uF001".repeat(20), 121, 140, 6), item("2", 145, 140, 5)]))).toBe(`第1讲二次根式${".".repeat(20)}2`);
    const system = read([item("∴", 50, 140, 8), mark("\uF0E0", 60, 139.5, 14), mark("\uF0E1", 60, 145.8, 14), mark("\uF0E2", 60, 146, 14), item("x=46，", 66, 133.5, 25), item("y=30．", 66, 147, 25)]);
    expect(last(system)).toBe("∴$\\begin{cases}\\mathrm{x}=46,\\\\\\mathrm{y}=30\\text{．}\\end{cases}$");
    expect(system.regions ?? []).toHaveLength(0);
  });

  it("only interprets a private spacing glyph in the font that defines it", () => {
    const line = (gap: TextItem) => read([item("从", 50, 140, 10), gap, item("原点出发", 64, 140, 40)]);
    expect(last(line(mark("\uEF02", 60, 140)))).toBe("从原点出发");
    expect(line(item("\uEF02", 60, 140, 4)).regions).toHaveLength(1);
  });

  it("reads the tall square brackets WPS prints in pieces, and the arrow over a vector", () => {
    const flipped = (code: string, x: number, top: number) => ({ ...mark(code, x, top), transform: [-10, 0, 0, 10, x + 4, 800 - top] });
    const value = read([item("α∈", 50, 140, 12), mark("\uF0E8", 64, 136.5), mark("\uF0EA", 64, 140.8), mark("\uF0E9", 64, 144.7), item("0，", 70, 140, 8), item("π", 81, 134.5, 5), item("3", 81, 146.8, 5),
      flipped("\uF0E8", 90, 136.5), flipped("\uF0EA", 90, 140.8), flipped("\uF0E9", 90, 144.7), item("时", 97, 140, 10)], [[79, 137.3, 9, 0]]);
    expect(last(value)).toBe("α∈[0，$\\dfrac{\\pi}{3}$]时");
    expect(value.regions ?? []).toHaveLength(0);
    const vector = read([item("由", 50, 140, 10), item("PM", 62, 140, 11), mark("\uF099", 65, 131), mark("\uF097", 70, 131), item("=3", 76, 140, 10), item("v", 90, 140, 5), mark("\uF029", 91, 134), item("，得", 98, 140, 15)]);
    expect(last(vector)).toMatch(/^由\$\\overrightarrow\{.*PM.*\}\$=3\$\\overrightarrow\{.*v.*\}\$，得$/);
    expect(vector.regions ?? []).toHaveLength(0);
  });

  it("reads an equation that stands on the words' line with its foot in the gap it is printed in", () => {
    const raised = (gapAfter: TextItem[]) => read([item("所需时间分别为", 50, 160, 70), item("t", 122, 148, 4), small("1", 126, 150.5), item("=", 131, 148, 6), item("3", 142, 142, 5), item("10", 140, 157, 10), item("s", 152, 148, 5), ...gapAfter],
      [[139, 145.5, 12, 0]]);
    expect(last(raised([item("，然后停下", 158, 160, 50)]))).toBe("所需时间分别为$\\mathrm{t}_{1}$=$\\dfrac{3}{10}\\mathrm{s}$，然后停下");
    // Words on the fraction's own line keep it there, whatever is printed under them.
    const own = raised([item("，然后停下", 158, 148, 50)]);
    expect(own.lines.at(-1)?.text).not.toContain("dfrac");
  });

  it("does not count the space a sign ends with as printed over the fraction after it", () => {
    const measured = { ...fonts, font: { bold: false, italic: false, measure: (text: string) => text.length * 5 } };
    const value = read([item("d= ", 50, 140, 22), item("1", 63, 134.5, 5), item("2", 63, 146.8, 5), item("时", 72, 140, 10)], [[61, 137.3, 9, 0]], { fonts: measured });
    expect(last(value)).toBe("d=$\\dfrac{1}{2}$时");
    expect(value.regions ?? []).toHaveLength(0);
  });

  it("reads what a quantity is of, in words or a figure's sign under its letter", () => {
    expect(last(read([item("则", 50, 140, 10), item("S", 60, 140, 5), small("四边形", 65, 142.2, 18), small("ABCD", 83, 142.2, 14), item("=6", 98, 140, 10)]))).toBe("则$\\mathrm{S}_{\\text{四边形}\\mathrm{ABCD}}$=6");
    expect(last(read([item("则", 50, 140, 10), item("S", 60, 140, 5), small("△", 65, 141.7, 5), small("BCD", 70, 141.7, 11), item("=6", 82, 140, 10)]))).toBe("则$\\mathrm{S}_{\\triangle\\mathrm{BCD}}$=6");
    // The words of the line after a small letter are none of its.
    const after = read([{ ...item("R", 50, 140, 8), height: 13, transform: [13, 0, 0, 13, 50, 660] }, small("1", 58, 142, 4), item("的电流为", 62, 140, 40)]);
    expect(last(after)).toBe("$\\mathrm{R}_{1}$的电流为");
  });

  it("gives each letter of a run the script printed in the gap after it, not all of them to the last", () => {
    const measured = { ...fonts, font: { bold: false, italic: false, measure: (text: string) => text.length * 5 } };
    const value = read([item("I R", 50, 140, 16), small("3", 55.4, 142.6), small("3", 66.2, 142.6), item("=U", 72, 140, 10)], [], { fonts: measured });
    expect(last(value)).toBe("$\\mathrm{I}_{3}$$\\mathrm{R}_{3}$=U".replace("$$", ""));
    const over = read([item("b m", 60, 134.5, 16), small("2", 65.4, 130.4), small("2", 76.2, 130.4), item("4", 67, 147, 5), item("=", 50, 140, 6)], [[59, 137, 21, 0]], { fonts: measured });
    expect(last(over)).toBe("=$\\frac{\\mathrm{b}^{2}\\mathrm{m}^{2}}{4}$");
  });

  it("reads TeX's root signs and tall braces, which hang from a line of their own", () => {
    const value = read([item("A=", 50, 140, 10), item("{", 62, 128, 6), item("√", 70, 123.6, 8), item("3", 78, 132.5, 5), item("2", 74, 147.5, 5), item("，1", 85, 140, 15), item("}", 101, 128, 6), item("则", 108, 140, 10)],
      [[78, 123.8, 5, 0], [70, 136.2, 13, 0]]);
    expect(last(value)).toBe("A={$\\dfrac{\\sqrt{3}}{2}$，1}则");
  });

  it("cuts the stop after a root from what the root covers", () => {
    const value = read([item("=2", 50, 140, 10), item("7 .", 68, 140, 10)], [[68, 130.5, 5.6, 0]], { paths: [[60.5, 130.5, 13.1, 9.4]], signs: new Set() });
    expect(last(value)).toMatch(/^=2\$\\sqrt\{7\}/);
  });
});
