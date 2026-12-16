import { describe, expect, it } from "vitest";
import { paragraph, type WordParagraph } from "../model";
import { clearQuestionFigures, fitSectionStart, printBlocks } from "./print";

describe("EE print layout", () => {
  const text = (styleId: string, role: number): WordParagraph => ({
    ...paragraph(styleId), styleId, print: { blankLines: 0, role }, inlines: [{ kind: "text", text: "正文", style: {} }]
  });
  const drawing = (asset: number) => ({ kind: "image" as const, asset, width: 100, height: 100, alt: "图" });
  it("shows an overlapping solution figure once and retains both illustrations for conversion", () => {
    const base = { ...text("ee-continuation", 8), inlines: [drawing(0)] };
    const anchor = { x: -6000, y: -14000, horizontal: 13 };
    const overlay = { ...paragraph("overlay"), print: { role: 0, blankLines: 0, anchor }, inlines: [drawing(1)] };
    const content = [text("ee-question", 8), base, text("ee-analysis", 10), overlay];
    const before = JSON.stringify(content);
    const printed = printBlocks(content, 550);
    expect(printed).toHaveLength(3);
    expect(printed[1]).toMatchObject({ inlines: [{ kind: "image", asset: 1 }] });
    expect(JSON.stringify(content)).toBe(before);
    anchor.y = 1200;
    expect(printBlocks(content, 550)).toHaveLength(4);
    anchor.y = -14000;
    base.inlines.push(drawing(2));
    expect(printBlocks(content, 550)).toHaveLength(4);
  });

  it("uses only the last line's extra formula depth to reduce a solution diagram's clearance", () => {
    const question = text("ee-question", 8);
    const diagram = text("ee-continuation", 8);
    diagram.print!.anchorClearance = 10;
    diagram.style.after = 16;
    const equation = (bottom: number, height: number) => ({
      parentElement: { style: { display: "inline-block" }, getBoundingClientRect: () => ({ bottom, height }) }
    });
    const elements = [equation(64, 41), equation(100, 27)];
    const frame = { style: { marginBottom: "16px" } };
    const flow = { children: [{ style: { lineHeight: "21px" }, querySelectorAll: () => elements,
      getBoundingClientRect: () => ({ bottom: 100 }) }, frame] } as unknown as HTMLElement;
    clearQuestionFigures(flow, [question, diagram]);
    expect(parseFloat(frame.style.marginBottom)).toBe(10);
    elements.push(equation(100, 38));
    clearQuestionFigures(flow, [question, diagram]);
    expect(parseFloat(frame.style.marginBottom)).toBe(6);
    expect(diagram.style.after).toBe(16);
  });

  it("floats a right-hand illustration alongside its solution without consuming or moving the editable graphic", () => {
    const figure = { ...paragraph("float"), inlines: [drawing(2)], print: {
      role: 0, blankLines: 0, anchor: { x: -16000, y: 6500, horizontal: 10 }
    } };
    const content = [text("ee-question", 8), figure, text("ee-analysis", 10)];
    const before = JSON.stringify(content);
    const result = printBlocks(content, 500, 700);
    expect(result).toMatchObject([
      { styleId: "ee-question", drawings: [{ content: { asset: 2 }, x: { relative: "margin" }, y: { relative: "paragraph" } }] },
      { styleId: "ee-analysis" }
    ]);
    expect(printBlocks(content, 500, 160)).toHaveLength(3);
    expect(JSON.stringify(content)).toBe(before);
  });

  it("places a subquestion diagram relative to the encoded margin and keeps the next answer gap", () => {
    const anchor = { horizontal: 10, x: -19997, y: 1800 };
    const figure = { ...paragraph("float"), inlines: [drawing(1)], print: { role: 0, blankLines: 0, anchor } };
    const next = text("ee-question", 8);
    next.print = { role: 8, blankLines: 4, blankHeight: 150, answerHeight: 210 };
    const blocks = [text("ee-continuation", 8), figure, next];
    const result = () => printBlocks(blocks, 500, 700) as WordParagraph[];
    const [part, following] = result();
    expect(part.drawings![0].x.offset).toBeCloseTo(500 - 20000 * 96 / 10160);
    expect(following.style.before).toBe(150);
    anchor.x = -3998;
    expect(result()[0].drawings![0].x.offset).toBeCloseTo(250 - 4000 * 96 / 10160);
    anchor.x = 4001;
    expect(result()[0].drawings![0].x.offset).toBeCloseTo(4000 * 96 / 10160);
    expect(blocks[0]).not.toHaveProperty("drawings");
    next.pageBreakBefore = true;
    expect(result()).toHaveLength(3);
  });

  it("reserves leading only for the first contents row on a new page", () => {
    const row = (pageBreakBefore = false): WordParagraph => ({
      ...text("ee-prose", 0), pageBreakBefore,
      inlines: [{ kind: "text", text: "章节\t12", style: {} }],
      print: { role: 0, blankLines: 0, leading: 8, font: { size: 16 }, metrics: { linePixels: 24 } }
    });
    const first = row(), next = row(), restart = row(true), tight = row(true);
    first.print!.blankHeight = 48;
    tight.print!.metrics!.linePixels = 16;
    const input = [first, next, restart, tight];
    const before = JSON.stringify(input);
    const output = printBlocks(input, 400) as WordParagraph[];
    expect(output.map(b => b.style.before)).toEqual([52, 0, 4, 0]);
    expect(output[2].pageBreakBefore).toBe(true);
    expect(JSON.stringify(input)).toBe(before);
  });

  it("only consumes the leading empty rows needed to keep a short section on its page", () => {
    const first = text("ee-prose", 0), second = text("ee-prose", 0);
    first.print!.blankHeight = 40;
    const style = { marginTop: "44px" };
    const flow = { firstElementChild: { style }, lastElementChild: { getBoundingClientRect: () => ({ bottom: 518.5 }) },
      getBoundingClientRect: () => ({ top: 10 }) } as unknown as HTMLElement;
    fitSectionStart(flow, [first, second], 450);
    expect(style.marginTop).toBe("44px");
    second.pageBreakBefore = true;
    fitSectionStart(flow, [first, second], 500);
    expect(style.marginTop).toBe("44px");
    second.pageBreakBefore = false;
    fitSectionStart(flow, [first, second], 500);
    expect(style.marginTop).toBe("35px");
    expect(first.print?.blankHeight).toBe(40);
  });

  it("keeps the content layout for local frames without a matching page master", () => {
    const box = { color: "#445566", width: 1, dash: 0, rounded: false, withIndent: false };
    const first = { ...text("ee-prose", 0), print: { role: 0, frame: 2, box, blankLines: 0 } };
    const second = { ...first, id: "second", print: { ...first.print } };
    const picture = { ...text("ee-prose", 0), inlines: [drawing(1)] };
    const blocks = [first, second, picture];
    const printed = printBlocks(blocks, 500, 700, true) as WordParagraph[];
    expect(printed.map(b => b.style)).toEqual(blocks.map(b => b.style));
    expect(printed[0].print?.joinBelow).toBe(true);
    expect(printed[1].print?.joinAbove).toBe(true);
    expect(printed[2].inlines).toEqual(picture.inlines);
    expect(first.print).not.toHaveProperty("joinBelow");
  });

  it("joins adjacent paragraphs sharing a frame, stopping at an explicit blank", () => {
    const blocks = [1, 2, 3].map(i => ({ ...text("ee-prose", 13), print: { role: 13, frame: 2, blankLines: i === 3 ? 1 : 0 } }));
    expect(printBlocks(blocks, 500)).toMatchObject([
      { print: { joinAbove: false, joinBelow: true } },
      { print: { joinAbove: true, joinBelow: false } },
      { print: { joinAbove: false, joinBelow: false } }
    ]);
  });

  it("keeps space for writing around a right-hand figure and aligns contents page numbers", () => {
    const toc = text("ee-prose", 29);
    toc.inlines = ["小节", "\t", "2"].map(text => ({ kind: "text", text, style: {} }));
    const exercise = text("ee-question", 8), next = text("ee-question", 8);
    next.print!.blankLines = 10;
    const right = { ...paragraph("float"), inlines: [drawing(1)], print: { role: 0, blankLines: 0, anchor: { x: -16000, y: 6500, horizontal: 10 } } };
    const result = printBlocks([toc, exercise, right, next], 500) as WordParagraph[];
    expect(result[0].style.tabStops).toMatchObject([{ align: "right", leader: "dot" }]);
    expect(result[2].style.align).toBe("right");
    const image = result[2].inlines[0];
    expect(image.kind === "image" && image.height! + result[2].style.before! + result[3].style.before!).toBeCloseTo(10 * result[3].style.linePixels!);
  });
});
