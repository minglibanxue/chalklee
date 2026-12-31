import JSZip from "jszip";
import { XMLValidator } from "fast-xml-parser";
import { describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeDocument, type ChalkLeeParagraphAttrs, type ChalkLeeQuestionNode } from "@chalklee/format";
import { parseDocx, type WordBlock, type WordDocument } from "@chalklee/word";
import { createChalkLeeMarkdown } from "./mdExport";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { createChalkLeeDocx, DOCX_SOLUTIONS_ID, type DocxExportOptions } from "./docxExport";
import { chalkLeeDesignWithHeadingLevelLook } from "./headingPresets";
import { chalkLeeLayoutSampleDocument } from "./layoutSample";
import { applyChalkLeeLayout, CHALKLEE_BUILTIN_LAYOUTS } from "./layouts";
import { CHALKLEE_FRAMELESS_STYLE } from "./boxPresets";

const paragraph = (id: string, text: string) => ({ type: "paragraph" as const, attrs: { id }, content: [{ type: "text" as const, text }] });
const png = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=", "base64"));
const reader = vi.fn(async (data: Uint8Array) => ({ data, mediaType: "image/png", width: 100, height: 50 }));
const question = (id: string): ChalkLeeQuestionNode => ({ type: "question", attrs: { id, number: { mode: "auto" } }, content: [
  { type: "questionStem", attrs: { id: `${id}-stem` }, content: [paragraph(`${id}-p`, "选择正确的结果")] },
  { type: "optionGroup", attrs: { id: `${id}-options`, layout: "two-column" }, content: ["A", "B"].map(label => ({ type: "option", attrs: { id: `${id}-${label}`, label }, content: [paragraph(`${id}-${label}-p`, label === "A" ? "甲" : "乙")] })) },
  { type: "questionAnswer", attrs: { id: `${id}-answer` }, content: [paragraph(`${id}-answer-p`, "正确答案甲")] },
  { type: "questionAnalysis", attrs: { id: `${id}-analysis` }, content: [paragraph(`${id}-analysis-p`, "推理过程乙")] }
] });
async function archive(document: ChalkLeeDocument) {
  return readChalkLeeArchive(await createChalkLeeArchive(document, [{ id: "picture", path: "assets/picture.png", mediaType: "image/png", data: png }]));
}
function text(model: WordDocument): string {
  const blocks = (items: WordBlock[]): string => items.map(block => block.kind === "table" ? block.rows.map(row => row.map(cell => blocks(cell.blocks)).join("|")).join("\n") : block.inlines.map(i => i.kind === "text" ? i.text : i.kind === "math" ? i.latex : "").join("")).join("\n");
  return model.sections.map(section => blocks(section.blocks)).join("\n");
}

describe("editable Word export", () => {
  it("resumes subquestion columns after a full-width condition and keeps it out of the key", async () => {
    const document = createEmptyChalkLeeDocument("分步问题");
    const part = (id: string, words: string): ChalkLeeQuestionNode => ({ ...question(id), content: [
      { type: "questionStem", attrs: { id: id + "stem" }, content: [paragraph(id + "p", words)] }, question(id).content[2]] });
    document.content.content = [{ type: "questionGroup", attrs: { id: "g", number: { mode: "auto" } }, content: [
      { type: "questionMaterial", attrs: { id: "m" }, content: [paragraph("p", "已知长方形")] },
      { type: "subQuestionList", attrs: { id: "list", columns: 2 }, content: [
        part("a", "求宽"), { type: "questionMaterial", attrs: { id: "m2" }, content: [paragraph("p2", "若长增加一米")] },
        part("b", "求面积"), part("c", "求周长")] }
    ] }];
    const saved = await archive(document);
    const options = { solutionPlacement: "end" as const };
    const xml = await (await JSZip.loadAsync(await createChalkLeeDocx(saved, options, reader))).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(xml)).toBe(true);
    expect(xml).toMatch(/求宽.*?<\/w:tbl>.*?若长增加一米.*?<w:tbl>.*?求面积.*?求周长/s);
    for (const out of [xml, createChalkLeeMarkdown(saved, options).markdown]) {
      expect(out).toMatch(/求宽.*若长增加一米.*求面积.*求周长/s);
      expect(out.split("若长增加一米")).toHaveLength(2);
    }
  });

  it("keeps a calculation in separate editable paragraphs sharing an equals tab stop", async () => {
    const document = createEmptyChalkLeeDocument("步骤");
    document.content.content = [
      { type: "paragraph", attrs: { id: "a", alignEquals: "start" }, content: [
        { type: "text", text: "原式" }, { type: "mathInline", attrs: { latex: "=2+3" } }
      ] },
      { type: "blockMath", attrs: { id: "b", latex: "=5" } },
      paragraph("other", "无关文字")
    ];
    const saved = await archive(document);
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(saved, {}, reader))).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    const rows = body.match(/<w:p>.*?<\/w:p>/gs)!;
    const stops = rows.map(row => row.match(/<w:tab w:val="left" w:pos="(\d+)"/)?.[1]);
    expect(Number(stops[0])).toBeGreaterThan(0);
    expect(stops[1]).toBe(stops[0]);
    expect(stops[2]).toBeUndefined();
    expect(rows[0]).toMatch(/原式.*<w:tab\/>.*<m:oMath>.*=/);
    expect(rows[1]).toMatch(/<w:tab\/>.*<m:oMath>.*=.*5/);
    expect(saved.document.content).toEqual(document.content);
  });

  it("writes a paragraph's tab stops, leaving out one the lines start past", async () => {
    const document = createEmptyChalkLeeDocument("制表位");
    const line = (id: string, attrs: Partial<ChalkLeeParagraphAttrs>) => ({ type: "paragraph" as const, attrs: { id, ...attrs }, content: [{ type: "text" as const, text: `${id}\t后` }] });
    document.content.content = [
      line("plain", { tabStops: [{ positionPt: 72 }, { positionPt: 144, align: "center" }, { positionPt: 300, align: "right" }] }),
      line("listed", { listType: "bullet", tabStops: [{ positionPt: 6 }, { positionPt: 144 }] }),
      line("none", {})
    ];
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader))).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    const tabs = (id: string) => body.split("<w:p>").find(part => part.includes(`>${id}<`))!.match(/<w:tabs>.*<\/w:tabs>/)?.[0];
    expect(tabs("plain")).toBe('<w:tabs><w:tab w:val="left" w:pos="1440"/><w:tab w:val="center" w:pos="2880"/><w:tab w:val="right" w:pos="6000"/></w:tabs>');
    expect(tabs("listed")).toBe('<w:tabs><w:tab w:val="left" w:pos="2880"/></w:tabs>');
    expect(tabs("none")).toBeUndefined();
  });

  it("keeps stops a hanging first line can reach without diverting a question number's tab", async () => {
    const document = createEmptyChalkLeeDocument("悬挂缩进");
    const tabStops = [{ positionPt: 42 }, { positionPt: 120 }];
    const line = (id: string, attrs: Partial<ChalkLeeParagraphAttrs> = {}) => ({ ...paragraph(id, "甲\t乙"), attrs: { id, indentLeftPt: 63, tabStops, ...attrs } });
    const asked = question("q");
    asked.content[0].content = [line("stem")];
    document.content.content = [line("body", { firstLineIndentPt: -63, firstLineIndentChars: -6 }), asked];
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader))).file("word/document.xml")!.async("string");
    const tabs = (body.match(/<w:p>.*?<\/w:p>/gs) ?? []).slice(0, 2).map(p => [...p.matchAll(/<w:tab w:val="left" w:pos="(\d+)"/g)].map(m => Number(m[1])));
    expect(tabs).toEqual([[840, 2400], [2400]]);
  });

  it("exports only stops the column, right indent and paragraph alignment allow, without removing them from the paper", async () => {
    const document = createEmptyChalkLeeDocument("分栏");
    document.appearance.page.columnCount = 2;
    const tabStops = [{ positionPt: 72 }, { positionPt: 220 }, { positionPt: 360, align: "right" as const }];
    const line = (id: string, attrs: Partial<ChalkLeeParagraphAttrs>) => ({ ...paragraph(id, `${id}\t后`), attrs: { id, tabStops, ...attrs } });
    document.content.content = [line("narrow", {}), line("indent", { indentRightPt: 24 }), line("centre", { role: "subtitle" }), line("left", { role: "subtitle", textAlign: "left" })];
    const saved = await archive(document);
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(saved, { answers: false, analysis: false }, reader))).file("word/document.xml")!.async("string");
    const paragraphs = body.match(/<w:p>.*?<\/w:p>/gs)!;
    const positions = paragraphs.map(para => [...para.matchAll(/<w:tab w:val="\w+" w:pos="(\d+)"/g)].map(m => Number(m[1])));
    expect(positions).toEqual([[1440, 4400], [1440], [], [1440, 4400]]);
    expect(paragraphs[3]).toContain('<w:jc w:val="left"/>');
    expect(saved.document.content).toEqual(document.content);
  });

  it("keeps heading stops and the teacher's leading tab after a question number across save and Word export", async () => {
    const document = createEmptyChalkLeeDocument("制表位");
    const tabStops = [{ positionPt: 120, align: "right" as const }];
    const asked = question("q");
    asked.content[0].content = [{ type: "paragraph", attrs: { id: "stem", tabStops }, content: [
      { type: "text", text: "  " }, { type: "text", text: "\t", marks: [{ type: "bold" }] }, { type: "text", text: "得分" }
    ] }];
    document.content.content = [
      { type: "heading", attrs: { id: "h", level: 2, textAlign: "left", tabStops }, content: [{ type: "text", text: "姓名\t班级" }] },
      { type: "heading", attrs: { id: "c", level: 2, textAlign: "center", tabStops }, content: [{ type: "text", text: "标题" }] },
      asked
    ];
    const saved = await archive(document);
    expect(saved.document.content).toEqual(document.content);
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(saved, { answers: false, analysis: false }, reader))).file("word/document.xml")!.async("string");
    const paragraphs = body.match(/<w:p>.*?<\/w:p>/gs)!;
    const stop = '<w:tab w:val="right" w:pos="2400"/>';
    expect(paragraphs[0]).toContain(stop);
    expect(paragraphs[0]).toContain("<w:tab/>");
    expect(paragraphs[1]).not.toContain("<w:tabs>");
    expect(paragraphs[2]).toContain(stop);
    expect(paragraphs[2].match(/<w:tab\/>/g)).toHaveLength(2);
    expect(paragraphs[2]).toContain("得分");
  });

  it("counts a stem's indents and tab stops from under its number, as the paper does", async () => {
    const document = createEmptyChalkLeeDocument("题干");
    const stem = (id: string, attrs: Partial<ChalkLeeParagraphAttrs>) => ({ type: "paragraph" as const, attrs: { id, ...attrs }, content: [{ type: "text" as const, text: `${id}\t后` }] });
    const asked = question("q");
    asked.content[0].content = [stem("first", { tabStops: [{ positionPt: 150 }] }), stem("later", { tabStops: [{ positionPt: 6 }, { positionPt: 150 }] }), stem("under", { indentLeftPt: 0 }), stem("further", { indentLeftPt: 36 })];
    const deep = question("d");
    deep.content[0].content = [stem("deep", { indentLeftPt: 36 })];
    document.content.content = [asked, deep];
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader))).file("word/document.xml")!.async("string");
    const props = (id: string) => body.split("<w:p>").find(part => part.includes(`>${id}<`))!.match(/<w:pPr>.*?<\/w:pPr>/)![0];
    expect(props("first")).toContain('<w:tabs><w:tab w:val="left" w:pos="3000"/></w:tabs>');
    expect(props("later")).toContain('<w:tabs><w:tab w:val="left" w:pos="3000"/></w:tabs>');
    // The stem's style has no indent, so none is the edge.
    expect(props("under")).not.toContain("<w:ind");
    expect(props("further")).toMatch(/w:left="720"/);
    // The number goes in with the words it hangs before.
    expect(props("deep")).toMatch(/w:left="720"[^>]*w:hanging="360"/);
  });

  it("keeps the chosen subquestion surface and gaps through save, reopen and editable export", async () => {
    const document = createEmptyChalkLeeDocument("练习");
    const items = ["甲", "乙", "丙"].map((words, i): ChalkLeeQuestionNode => ({
      type: "question", attrs: { id: `q${i}`, number: { mode: "auto" } }, content: [
        { type: "questionStem", attrs: { id: `s${i}` }, content: [paragraph(`p${i}`, words)] }
      ]
    }));
    for (const [subFrame, beside] of [["line", true], ["tint", true], ["none", true], ["line", false], ["none", false]] as const) {
      document.content.content = [{ type: "questionGroup", attrs: { id: "g", number: { mode: "auto" } }, content: [
        { type: "questionMaterial", attrs: { id: "m" }, content: [paragraph("mp", "计算")] },
        { type: "subQuestionList", attrs: beside ? { id: "list", columns: 2, besideStem: true } : { id: "list" }, content: items }
      ] }];
      document.appearance.questionNumbering = { subFrame, subColor: "#113264", subGapPt: 9 };
      const saved = await archive(document);
      expect(saved.document.appearance.questionNumbering).toEqual(document.appearance.questionNumbering);
      const file = await createChalkLeeDocx(saved, {}, reader);
      const body = await (await JSZip.loadAsync(file)).file("word/document.xml")!.async("string");
      expect(XMLValidator.validate(body)).toBe(true);
      expect(text(await parseDocx(file))).toMatch(/计算.*\(1\).*甲.*\(2\).*乙.*\(3\).*丙/s);
      expect(body.match(/<w:tcBorders>/g) ?? []).toHaveLength(subFrame === "line" ? 3 : 0);
      if (subFrame === "tint") expect(body.match(/<w:shd /g)).toHaveLength(3);
      if (subFrame === "none") expect(body).toContain('w:before="180"');
      else expect(body).toContain('w:trHeight w:val="180"');
    }
  });

  it("keeps subquestion numbers as editable text with their own ink, shading or border", async () => {
    const document = createEmptyChalkLeeDocument("练习");
    document.content.content = [{ type: "questionGroup", attrs: { id: "g", number: { mode: "auto" } }, content: [
      { type: "questionMaterial", attrs: { id: "m" }, content: [paragraph("mp", "计算")] },
      { type: "subQuestionList", attrs: { id: "list" }, content: [question("part")] }
    ] }];
    for (const subLook of ["disc", "rounded", "outline", undefined] as const) {
      if (subLook) document.appearance.questionNumbering = { subLook, subColor: "#113264" };
      else {
        delete document.appearance.questionNumbering;
        document.appearance.design = { css: "[data-chalklee-subquestions] { --design-number-color: #731234; --design-number-background: #f6d5e2; }" };
      }
      const file = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
      const styles = await file.file("word/styles.xml")!.async("string");
      const part = styles.split("<w:style ").find(style => style.includes('w:val="小题号"'))!;
      expect(part).toContain(subLook ? 'w:val="113264"' : 'w:val="731234"');
      if (subLook === "rounded") expect(part).toContain("<w:shd ");
      if (subLook === "outline") expect(part).toContain("<w:bdr ");
      if (!subLook) expect(part).toContain('w:fill="F6D5E2"');
      const body = await file.file("word/document.xml")!.async("string");
      const id = part.match(/w:styleId="([^"]+)"/)![1];
      const number = body.split("</w:r>").find(run => run.includes(`<w:rStyle w:val="${id}"`));
      expect(number).toContain(`>${subLook === "disc" ? "①" : subLook ? "1" : "(1)"}</w:t>`);
    }
  });

  it("sets subquestions side by side in columns of one width, each with its room, and reads them back", async () => {
    const document = createEmptyChalkLeeDocument("计算");
    const part = (id: string, words: string): ChalkLeeQuestionNode => ({ type: "question", attrs: { id, number: { mode: "auto" }, roomPt: 60 }, content: [{ type: "questionStem", attrs: { id: `${id}-stem` }, content: [paragraph(`${id}-p`, words)] }] });
    document.content.content.push({ type: "questionGroup", attrs: { id: "g", number: { mode: "auto" } }, content: [
      { type: "questionMaterial", attrs: { id: "m" }, content: [paragraph("mp", "计算")] },
      { type: "subQuestionList", attrs: { id: "l", columns: 2 }, content: [part("a", "3+4"), part("b", "5+6"), part("c", "7+8")] }
    ] });
    const docx = await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader);
    const body = await (await JSZip.loadAsync(docx)).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    const table = body.match(/<w:tbl>.*?<\/w:tbl>/s)![0];
    expect(table.match(/<w:tr>/g)).toHaveLength(2);
    const [first, second] = [...table.matchAll(/<w:gridCol w:w="(\d+)"/g)].map(match => Number(match[1]));
    expect(first - second).toBe(320);
    expect(table.match(/w:after="1200"/g)).toHaveLength(3);
    expect(text(await parseDocx(docx))).toMatch(/3\+4.*\|.*5\+6.*\n.*7\+8/s);
    // “计算：（1）…（2）…” on a line: each at a tab stop, the rows below lined up with the first, the room under each row.
    Object.assign((document.content.content.at(-1) as { content: { attrs: object }[] }).content[1].attrs, { besideStem: true });
    const beside = await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader);
    const line = await (await JSZip.loadAsync(beside)).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(line)).toBe(true);
    expect(line).not.toContain("<w:tbl>");
    expect(text(await parseDocx(beside))).toMatch(/1\..*计算.*\(1\).*3\+4.*\(2\).*5\+6\s*\n\s*\(3\).*7\+8/);
    expect(line.match(/w:after="1200"/g)).toHaveLength(2);
    // One of more than a line needs cells, which have the whole width under the stem.
    const list = (document.content.content.at(-1) as { content: { content: ChalkLeeQuestionNode[] }[] }).content[1], stem = list.content[1].content[0] as { content: unknown[] }, words = stem.content;
    stem.content = [...words, paragraph("b-more", "写出过程")];
    const cells = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader))).file("word/document.xml")!.async("string");
    expect(cells.match(/<w:gridCol w:w="\d+"/g)).toEqual(table.match(/<w:gridCol w:w="\d+"/g));
    stem.content = words;
    // Their answers follow in the teacher's copy, as they do under a stem of its own line.
    list.content[0].content.push({ type: "questionAnswer", attrs: { id: "a-answer" }, content: [paragraph("a-answer-p", "得七")] });
    expect(text(await parseDocx(await createChalkLeeDocx(await archive(document), { answers: true, analysis: true }, reader)))).toMatch(/3\+4[\s\S]*7\+8[\s\S]*得七/);
    list.content[0].content.pop();
    // A formula wider than half the page puts them one under another, as on the paper.
    const group = document.content.content.at(-1) as { content: { content: ChalkLeeQuestionNode[] }[] };
    const wide = "\\frac{3x+5}{(x-1)(x+2)}-\\frac{2x-7}{(x+2)(x+3)}+\\frac{x^2-4x+9}{(x-1)(x+3)}=\\frac{12x-5}{(x-1)(x+2)(x+3)}";
    (group.content[1].content[1].content[0].content[0] as { content: unknown[] }).content = [{ type: "mathInline", attrs: { id: "w", latex: wide } }];
    const single = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader))).file("word/document.xml")!.async("string");
    expect(single).not.toContain("<w:tbl>");
  });

  it("keeps an editable table at the end of a cell", async () => {
    const document = createEmptyChalkLeeDocument("数据");
    document.content.content.push({ type: "table", attrs: { id: "outer" }, content: [
      { type: "tableRow", attrs: { id: "r" }, content: [
        { type: "tableCell", attrs: { id: "c" }, content: [paragraph("intro", "说明"),
          { type: "table", attrs: { id: "inner" }, content: [
            { type: "tableRow", attrs: { id: "r1" }, content: ["甲", "乙"].map(value => ({
              type: "tableCell", attrs: { id: "c" + value }, content: [paragraph("p" + value, value)]
            })) }
          ] }
        ] }
      ] }
    ] });
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    expect(body).toMatch(/<w:tbl>.*说明.*<w:tbl>.*甲.*乙.*<\/w:tbl><w:p\/><\/w:tc>.*<\/w:tbl>/s);
  });

  it("draws each placement with its own labels and leaves the original vector picture unchanged", async () => {
    const document = createEmptyChalkLeeDocument("表单");
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 30"><path d="M1 1L2 2"/><text>甲</text></svg>';
    document.content.content.push({ type: "image", attrs: { id: "i", assetId: "a", svgText: ["姓名&班级"], widthPt: 60 } },
      { type: "paragraph", attrs: { id: "p" }, content: [{ type: "imageInline", attrs: { id: "j", assetId: "a", svgText: ["乙"], widthPt: 30 } }] });
    const original = await readChalkLeeArchive(await createChalkLeeArchive(document, [
      { id: "a", path: "assets/a.svg", mediaType: "image/svg+xml", data: new TextEncoder().encode(svg) }
    ]));
    const rendered = vi.fn(async (_data: Uint8Array) => ({ data: png, mediaType: "image/png", width: 100, height: 50 }));
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(original, {}, rendered));
    expect(rendered.mock.calls.map(([data]) => new TextDecoder().decode(data))).toEqual([
      expect.stringContaining("<text>姓名&amp;班级</text>"), expect.stringContaining("<text>乙</text>")
    ]);
    expect((await zip.file("word/document.xml")!.async("text")).match(/<w:drawing>/g)).toHaveLength(2);
    expect(new TextDecoder().decode(original.assets.a)).toBe(svg);
  });

  it("shares a table's width among its columns as the screen does", async () => {
    const document = createEmptyChalkLeeDocument("词汇");
    const row = (id: string, cells: string[]) => ({ type: "tableRow" as const, attrs: { id }, content: cells.map((value, index) => ({ type: "tableCell" as const, attrs: { id: `${id}-${index}` }, content: [paragraph(`${id}-${index}-p`, value)] })) });
    document.content.content.push(
      { type: "table", attrs: { id: "by-content" }, content: [row("a", ["单词", "词性与释义", "页码"]), row("b", ["intelligent", "adj. 有才智的；聪明的", "p.5"])] },
      { type: "table", attrs: { id: "by-width", columnWidthsPt: [10, 30] }, content: [row("c", ["英文", "默写"])] }
    );
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    const [byContent, byWidth] = [...body.matchAll(/<w:tblGrid>(.*?)<\/w:tblGrid>/g)].map(grid => [...grid[1].matchAll(/w:w="(\d+)"/g)].map(width => Number(width[1])));
    expect(byContent[2]).toBeLessThan(byContent[0]);
    expect(byContent[0]).toBeLessThan(byContent[1]);
    expect(byWidth[1] / byWidth[0]).toBeCloseTo(3, 2);
    // Both fill the A4 text width, as they do on screen.
    for (const grid of [byContent, byWidth]) expect(Math.abs(grid.reduce((sum, width) => sum + width, 0) - (595.28 - 108) * 20)).toBeLessThan(3);
  });

  it("puts the number beside the opening table of a stem or group and leaves later tables full width", async () => {
    const document = createEmptyChalkLeeDocument("题干表格");
    const table = (id: string) => ({ type: "table" as const, attrs: { id }, content: [
      { type: "tableRow" as const, attrs: { id: id + "-r" }, content: [
        { type: "tableCell" as const, attrs: { id: id + "-c" }, content: [paragraph(id + "-p", "甲")] }
      ] }
    ] });
    document.content.content.push(table("body"), {
      ...question("q"), content: [{ type: "questionStem", attrs: { id: "stem" }, content: [
        table("first"), paragraph("intro", "再看下表"), table("next")
      ] }]
    }, {
      type: "question", attrs: { id: "plain", number: { mode: "none" } },
      content: [{ type: "questionStem", attrs: { id: "plain-stem" }, content: [table("unnumbered")] }]
    }, {
      type: "questionGroup", attrs: { id: "group", number: { mode: "fixed", label: "8" } }, content: [
        { type: "questionMaterial", attrs: { id: "material" }, content: [
          table("start"), paragraph("more", "另见下表"), table("later")
        ] },
        { type: "subQuestionList", attrs: { id: "parts" }, content: [question("part")] }
      ]
    }, {
      type: "question", attrs: { id: "source", number: { mode: "auto" }, citation: "期末测试" },
      content: [{ type: "questionStem", attrs: { id: "source-stem" }, content: [table("cited")] }]
    });
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    const [outside, first, next, unnumbered, start, later, cited] = [...body.matchAll(/<w:tblPr>(.*?)<\/w:tblPr>/g)].map(([, properties]) => ({
      width: Number(/<w:tblW w:w="(\d+)"/.exec(properties)?.[1]),
      indent: Number(/<w:tblInd w:w="(\d+)"/.exec(properties)?.[1] ?? 0)
    }));
    expect(first.indent).toBeGreaterThan(0);
    expect(first.width + first.indent).toBeCloseTo(outside.width, -1);
    expect(start).toEqual(first);
    for (const full of [next, unnumbered, later, cited]) expect(full).toEqual({ width: outside.width, indent: 0 });
    const paragraphs = [...body.matchAll(/<w:p>(.*?)<\/w:p>/g)].map(match => match[1]);
    const numbers = paragraphs.filter(p => p.includes("<w:framePr"));
    expect(numbers.map(p => p.replace(/<[^>]+>/g, ""))).toEqual(["1.", "8."]);
    for (const number of numbers) {
      const frame = /<w:framePr [^>]+/.exec(number)![0];
      expect(Number(/w:w="(\d+)"/.exec(frame)?.[1])).toBe(first.indent);
      expect(frame).toContain('w:vAnchor="text"');
      const anchor = paragraphs[paragraphs.indexOf(number) + 1];
      expect(anchor).toContain("<w:keepNext/>");
      expect(anchor).not.toContain("<w:t ");
    }
    expect(body.match(/>8\.<\/w:t>/g)).toHaveLength(1);
    expect(body).toContain("（期末测试）");
  });

  it("places a narrower table as on the paper: by Word's alignment on the page, by its indent within a question", async () => {
    const document = createEmptyChalkLeeDocument("表格位置");
    const row = (id: string) => ({ type: "tableRow" as const, attrs: { id }, content: [{ type: "tableCell" as const, attrs: { id: `${id}-c` }, content: [paragraph(`${id}-p`, "甲")] }] });
    document.content.content.push(
      { type: "table", attrs: { id: "left", widthPt: 200 }, content: [row("a")] },
      { type: "table", attrs: { id: "centre", widthPt: 200, align: "center" }, content: [row("b")] },
      { type: "table", attrs: { id: "right", widthPt: 200, align: "right" }, content: [row("c")] },
      { type: "table", attrs: { id: "full", align: "center" }, content: [row("d")] }
    );
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    const tables = [...body.matchAll(/<w:tblPr>(.*?)<\/w:tblPr>/g)].map(match => match[1]);
    expect(tables.map(table => /<w:jc w:val="(\w+)"\/>/.exec(table)?.[1] ?? null)).toEqual([null, "center", "right", null]);
    expect(tables.every(table => !table.includes("<w:tblInd"))).toBe(true);
  });

  it("draws tables in the document's look: three rules, a shaded bold header, bands, a heavy frame", async () => {
    const document = createEmptyChalkLeeDocument("表格");
    const row = (id: string, cells: string[]) => ({ type: "tableRow" as const, attrs: { id }, content: cells.map((value, index) => ({ type: "tableCell" as const, attrs: { id: `${id}-${index}` }, content: [paragraph(`${id}-${index}-p`, value)] })) });
    document.content.content.push(
      { type: "table", attrs: { id: "drawn" }, content: [row("h", ["单词", "释义"]), row("a", ["apple", "苹果"]), row("b", ["pear", "梨"]), row("c", ["plum", "李子"])] },
      { type: "table", attrs: { id: "plain", borderless: true }, content: [row("p", ["甲", "乙"])] }
    );
    const files = async () => {
      const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
      const body = await zip.file("word/document.xml")!.async("string"), styles = await zip.file("word/styles.xml")!.async("string");
      expect(XMLValidator.validate(body)).toBe(true);
      const [drawn, plain] = [...body.matchAll(/<w:tbl>.*?<\/w:tbl>/g)].map(match => match[0]);
      const rows = [...drawn.matchAll(/<w:tr>.*?<\/w:tr>/g)].map(match => match[0]);
      return { drawn, plain, rows, styles };
    };
    // The standard grid: thin black lines everywhere, as tables have always been written.
    let { drawn, plain, rows, styles } = await files();
    expect(drawn).toContain('<w:insideV w:val="single" w:sz="4" w:space="0" w:color="000000"/>');
    expect(drawn).not.toContain("<w:shd");
    expect(styles).not.toContain("ChalkLeeTableHeader");
    // Three lines: heavy above and below, a thin rule under the header, nothing down; a table without lines stays so.
    document.appearance.tableStyle = { look: "threeLine" };
    ({ drawn, plain, rows } = await files());
    expect(drawn).toContain('<w:top w:val="single" w:sz="12" w:space="0" w:color="000000"/>');
    expect(drawn).toContain('<w:insideV w:val="nil"/>');
    expect(rows[0]).toContain('<w:tcBorders><w:bottom w:val="single" w:sz="6" w:space="0" w:color="000000"/></w:tcBorders>');
    expect(rows[1]).not.toContain("<w:tcBorders>");
    expect(plain).toContain('<w:top w:val="nil"/>');
    // Stripes in red: a line above and under the header and at the foot only, the header and every other row after it on paler shades, header words bold.
    document.appearance.tableStyle = { look: "stripes", color: "#e5484d" };
    ({ drawn, plain, rows, styles } = await files());
    expect(drawn).toContain('<w:insideV w:val="nil"/>');
    expect(drawn).toContain('<w:tblStyle w:val="ChalkLeeTableHeader"/>');
    expect(drawn).toContain('w:firstRow="1"');
    expect(styles).toContain('<w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:bCs/></w:rPr></w:tblStylePr>');
    expect(rows.map(row => row.match(/w:fill="([0-9a-f]+)"/i)?.[1] ?? null)).toEqual(["fadedf", null, "fdf2f3", null]);
    expect(drawn).toContain('<w:insideH w:val="nil"/>');
    expect(rows.map(row => row.includes("<w:tcBorders><w:bottom "))).toEqual([true, false, false, false]);
    expect(plain).not.toContain("<w:shd");
    // The header filled: white bold words on the colour itself. Three lines with fine ones between the rows.
    document.appearance.tableStyle = { look: "header", color: "#e5484d", filled: true };
    ({ drawn, rows, styles } = await files());
    expect(drawn).toContain('<w:tblStyle w:val="ChalkLeeTableFilledHeader"/>');
    expect(styles).toContain('<w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:bCs/><w:color w:val="FFFFFF"/></w:rPr></w:tblStylePr>');
    expect(rows.map(row => row.match(/w:fill="([0-9a-f]+)"/i)?.[1].toLowerCase() ?? null)).toEqual(["e5484d", null, null, null]);
    expect(rows[0]).not.toContain("<w:color");
    // A header's ground of its own on the plain grid, its words white where that is dark; the lines twice as wide.
    document.appearance.tableStyle = { headerFill: "#1d4ed8", lineWidthPt: 1.5 };
    ({ drawn, rows, styles } = await files());
    expect(drawn).toContain('<w:tblStyle w:val="ChalkLeeTableWhiteHeader"/>');
    expect(styles).toContain('<w:tblStylePr w:type="firstRow"><w:rPr><w:color w:val="FFFFFF"/></w:rPr></w:tblStylePr>');
    expect(drawn).toContain('<w:insideV w:val="single" w:sz="12" w:space="0" w:color="000000"/>');
    expect(rows.map(row => row.match(/w:fill="([0-9a-f]+)"/i)?.[1].toLowerCase() ?? null)).toEqual(["1d4ed8", null, null, null]);
    // The header's words in a style of their own, every cell's in the middle.
    document.appearance.tableStyle = { headerWords: { fontFamilies: ["KaiTi"], color: "#ff7242" }, cellAlign: "all" };
    ({ rows, styles } = await files());
    expect(styles).toMatch(/w:styleId="ChalkLeeTableHeadWords"[^]*?w:val="FF7242"/i);
    expect(rows.map(row => row.includes('<w:pStyle w:val="ChalkLeeTableHeadWords"/>'))).toEqual([true, false, false, false]);
    expect(rows.every(row => row.includes('<w:jc w:val="center"/>'))).toBe(true);
    document.appearance.tableStyle = { look: "threeLine", ruled: true };
    ({ drawn } = await files());
    expect(drawn).toMatch(/<w:insideH w:val="single" w:sz="4"/);
    // Headed by the first column instead; a heavy frame round thin, paler lines.
    document.appearance.tableStyle = { look: "header", header: "column" };
    ({ rows } = await files());
    expect(rows.every(row => /<w:tc><w:tcPr>[^]*?<w:shd/.test(row.split("</w:tc>")[0]) && !row.split("</w:tc>")[1].includes("<w:shd"))).toBe(true);
    document.appearance.tableStyle = { look: "frame" };
    ({ drawn } = await files());
    expect(drawn).toContain('<w:left w:val="single" w:sz="16" w:space="0" w:color="000000"/>');
    expect(drawn).toContain('<w:insideH w:val="single" w:sz="4" w:space="0" w:color="a1a3a5"/>');
    // A table drawn its own way keeps it whatever the document's: three lines among framed tables.
    (document.content.content.find(node => node.attrs?.id === "drawn") as any).attrs.style = { look: "threeLine", header: "row" };
    ({ drawn } = await files());
    expect(drawn).toContain('<w:top w:val="single" w:sz="12" w:space="0" w:color="000000"/>');
    expect(drawn).not.toContain('w:sz="16"');
  });

  it("sets a formula on a line of its own across the page as the paper does", async () => {
    const document = createEmptyChalkLeeDocument("公式");
    const steps = String.raw`\begin{align*}x+1&=2\\x&=1\end{align*}`;
    document.content.content = [
      { type: "blockMath", attrs: { id: "steps", latex: steps, textAlign: "center" } },
      { type: "blockMath", attrs: { id: "one", latex: "x=1" } },
      { type: "blockMath", attrs: { id: "right", latex: steps, textAlign: "right" } }
    ];
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const body = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("text");
    expect((body.match(/<w:p>.*?<\/w:p>/gs) ?? []).filter(line => line.includes("<m:oMath>")).map(line => /<w:jc w:val="(\w+)"/.exec(line)?.[1] ?? "left"))
      .toEqual(["left", "center", "right"]);
  });

  it("keeps vectors, stretchy cases, accents and Unicode symbols in editable Word equations", async () => {
    const document = createEmptyChalkLeeDocument("公式");
    const formulas = [
      String.raw`\overrightarrow{AB}\cdot\vec{v}+\overline{x}+\theta\not\parallel\alpha`,
      String.raw`\begin{cases}x^2,&x\geqslant0\\-x,&x<0\end{cases}`,
      String.raw`\begin{array}{l}中文\\\mathrm{C}_4^2\end{array}`,
      String.raw`\ce{N2 + 3H2 <=>[高温高压][催化剂] 2NH3}`,
      String.raw`\unknown{z}`
    ];
    document.content.content.push({
      type: "paragraph", attrs: { id: "equations" },
      content: formulas.map(latex => ({ type: "mathInline", attrs: { latex } }))
    });
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const body = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("text");
    expect(XMLValidator.validate(body)).toBe(true);
    expect(body.match(/<m:oMath>/g)).toHaveLength(formulas.length);
    expect(body).toContain('<m:endChr m:val=""/>');
    expect(body).toContain('<m:mcJc m:val="left"/>');
    expect(body).toContain('<m:nor/></m:rPr><m:t xml:space="preserve">中文</m:t>');
    // Chemistry goes in as a Word equation too, written the plain way, not as its \ce source.
    expect(body).not.toContain("\\ce{");
    expect(body).toContain('<m:t xml:space="preserve">催化剂</m:t>');
    expect(body).toContain(formulas.at(-1));
    expect(body).not.toMatch(/&amp;#|[\u2061-\u2064]/);

    const result = text(await parseDocx(bytes, { includeEquations: true }));
    expect(result).toContain(String.raw`\overrightarrow{AB}`);
    expect(result).toContain(String.raw`\overline{x}`);
    expect(result).toMatch(/θ|\\theta/);
    expect(result).toContain("∦");
    expect(result).toContain(String.raw`\left\{ \begin{matrix}`);
    expect(result).toContain(String.raw`\end{matrix}\right.`);
  });

  it("spans each arc over its entire editable base and preserves a standalone frown", async () => {
    const document = createEmptyChalkLeeDocument("圆弧");
    const formulas = [
      String.raw`\overset{\frown}{AB}=\overarc{ABC}`, String.raw`\wideparen{CD}`, String.raw`\overparen{EFG}`, String.raw`a\frown b`
    ];
    document.content.content.push({
      type: "paragraph", attrs: { id: "arcs" },
      content: formulas.map(latex => ({ type: "mathInline", attrs: { latex } }))
    });
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const body = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("text");
    const arcs = body.match(/<m:groupChr>.*?<\/m:groupChr>/g) ?? [];
    expect(arcs.map(arc => arc.replace(/<[^>]+>/g, ""))).toEqual(["AB", "ABC", "CD", "EFG"]);
    for (const arc of arcs) {
      expect(arc).toContain('<m:chr m:val="⌢"/>');
      expect(arc).toContain('<m:pos m:val="top"/>');
      expect(arc).toContain('<w:sz w:val="25"/>');
    }
    const model = await parseDocx(bytes, { includeEquations: true });
    const math = model.sections[0].blocks.flatMap(block => block.kind === "table" ? [] : block.inlines)
      .filter(inline => inline.kind === "math");
    expect(math.map(inline => inline.latex)).toEqual([
      "\\overset{\\frown}{AB}=\\overset{\\frown}{ABC}", "\\overset{\\frown}{CD}", "\\overset{\\frown}{EFG}", "a⌢b"
    ]);
    expect(math[0].mathml.match(/<mover\b/g)).toHaveLength(2);
    expect(math[0].mathml).toContain('stretchy="true">⏜');
  });

  it("sizes the curve with the paragraph without enlarging its letters or adjacent arrows", async () => {
    const document = createEmptyChalkLeeDocument("弧与向量");
    document.appearance.body.fontSizePt = 12;
    const formula = { type: "mathInline" as const, attrs: { latex: "\\overarc{ABC}+\\overrightarrow{DE}" } };
    document.content.content = [
      { type: "heading", attrs: { id: "title", level: 1 }, content: [formula] },
      { type: "paragraph", attrs: { id: "body" }, content: [formula] }
    ];
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const body = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("text");
    const equations = body.match(/<m:oMath>.*?<\/m:oMath>/g) ?? [];
    expect(equations.map(eq => [...eq.matchAll(/<w:sz w:val="(\d+)"/g)].map(match => match[1]))).toEqual([["38"], ["29"]]);
    for (const eq of equations) expect(eq).toMatch(/<m:chr m:val="⌢"\/>.*<m:ctrlPr>.*<w:sz .*<\/m:ctrlPr>.*<m:chr m:val="→"\/>/);
  });

  it("keeps upright math functions as native Word function elements with spacing intact", async () => {
    const document = createEmptyChalkLeeDocument("三角函数");
    const formulas = [
      String.raw`\sin x + \cos(2x)`,
      String.raw`\sin^2 x + \log_2 x`,
      String.raw`\operatorname{sgn} x`
    ];
    document.content.content.push({
      type: "paragraph", attrs: { id: "funcs" },
      content: formulas.map(latex => ({ type: "mathInline", attrs: { latex } }))
    });
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const body = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("text");
    expect(XMLValidator.validate(body)).toBe(true);
    expect(body.match(/<m:func>/g)).toHaveLength(5);
    expect(body).not.toMatch(/[\u2061-\u2064]/);

    const result = text(await parseDocx(bytes, { includeEquations: true }));
    expect(result).toContain(String.raw`\sin x+\cos(2x)`);
    expect(result).toContain(String.raw`\sin^{2} x+\log_{2} x`);
    expect(result).toContain(String.raw`\operatorname{sgn} x`);
  });

  it("loses nothing of a formula whose function name or letters are grouped: {\\log}_{a}, arrows over letters, conditions over an arrow", async () => {
    const document = createEmptyChalkLeeDocument("对数与向量");
    const formulas = [
      String.raw`f(x)={\log }_{a}x`, String.raw`{\sin }^{2}\theta`, String.raw`\frac{\ln}{2}`, String.raw`\mathop{\log}_{3}9`,
      String.raw`\overset{⃗}{AD}`, String.raw`2AgBr\overset{光}{\mathrm{\to }}2Ag`, String.raw`b(\bmod n)`
    ];
    document.content.content.push({
      type: "paragraph", attrs: { id: "grouped" },
      content: formulas.map(latex => ({ type: "mathInline", attrs: { latex } }))
    });
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const body = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("text");
    expect(XMLValidator.validate(body)).toBe(true);
    const written = body.match(/<m:oMath>.*?<\/m:oMath>/g)!.map(equation => equation.replace(/<m:chr m:val="([^"]*)"\/>/g, "$1").replace(/<[^>]+>|\s/g, ""));
    expect(written).toEqual(["f(x)=logax", "sin2θ", "ln2", "log39", "⃗AD", "2AgBr→光2Ag", "b(modn)"]);
    // No place of the equation is left empty, which Word shows as a dotted box.
    expect(body).not.toMatch(/<m:(e|sub|sup|lim|num|den)><\/m:\1>/);

    const result = text(await parseDocx(bytes, { includeEquations: true }));
    for (const formula of [String.raw`\log_{a} x`, String.raw`\sin^{2} θ`, String.raw`\log_{3} 9`, String.raw`\overrightarrow{AD}`]) expect(result.replace(/\\theta\s*/g, "θ")).toContain(formula);
  });

  it("writes boxes numbered by their titles as their class's frames, each question numbered before its stem: 例1, 例2", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.appearance.boxStyles = {
      numbered: { border: { color: "#1d4e89", style: "solid", widthPt: .8 }, frame: { label: "例", accentColor: "#1d4e89", numbered: true } },
      titled: { border: { color: "#1d4e89", style: "solid", widthPt: .8 }, frame: { label: "典例精讲" } }
    };
    const boxed = (id: string, styleRef: string) => ({ type: "box", attrs: { id: `box_${id}`, styleRef }, content: [question(id)] });
    document.content.content.push(boxed("a", "numbered") as never, question("b"), boxed("c", "numbered") as never, boxed("d", "titled") as never);
    const model = await parseDocx(await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader));
    const lines = text(model).split("\n").filter(line => /选择正确的结果|^例\d|典例精讲/.test(line));
    expect(lines).toEqual(["例1\t选择正确的结果", "1.\t选择正确的结果", "例2\t选择正确的结果", "典例精讲", "2.\t选择正确的结果"]);
    // A title set to the left, as a converted example's, stands as the number of the stem it names, with no frame.
    const left = createEmptyChalkLeeDocument("讲义");
    left.appearance.boxStyles = { example: { paddingPt: { top: 0, right: 0, bottom: 0, left: 0 }, frame: { label: "例", labelPosition: "left", numbered: true } }, note: { frame: { label: "方法", labelPosition: "left" } } };
    left.content.content.push({ type: "box", attrs: { id: "box_a", styleRef: "example" }, content: [question("a")] } as never,
      { type: "box", attrs: { id: "box_p", styleRef: "note" }, content: [{ type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text: "先找等量关系" }] }] } as never);
    const exported = await createChalkLeeDocx(await archive(left), { answers: false, analysis: false }, reader);
    expect(text(await parseDocx(exported)).split("\n").filter(line => /选择正确的结果|等量关系/.test(line))).toEqual(["例1\t选择正确的结果", "方法 先找等量关系"]);
    // A box with neither frame nor tint adds no table around its content.
    expect(await (await JSZip.loadAsync(exported)).file("word/document.xml")!.async("string")).not.toContain("<w:tbl>");
  });

  it("writes a block in a look whose title the paper leaves out as plain paragraphs, without the title", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.appearance.boxStyles = { "box.words": CHALKLEE_FRAMELESS_STYLE };
    document.content.content.push({ type: "box", attrs: { id: "box_k", styleRef: "box.words", label: "知识" }, content: [paragraph("p", "同旁内角互补，两直线平行。")] } as never);
    const exported = await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader);
    expect(text(await parseDocx(exported)).split("\n").filter(Boolean)).toContain("同旁内角互补，两直线平行。");
    const xml = await (await JSZip.loadAsync(exported)).file("word/document.xml")!.async("string");
    expect(xml).not.toContain("<w:tbl>");
    expect(xml).not.toMatch(/>知识</);
  });

  it("writes a kind's name on its frame, its words in the font and size the kind has", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.appearance.boxStyles = { "box.method": { backgroundColor: "#f3f4f6", frame: { label: "方法", design: "line" }, text: { fontSizePt: 13, fontWeight: "bold" } } };
    document.content.content.push({ type: "box", attrs: { id: "box_m", kind: "方法", styleRef: "box.method" }, content: [paragraph("p", "遇中点，倍长中线。")] } as never);
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader));
    const xml = await zip.file("word/document.xml")!.async("string");
    expect(xml).toMatch(/>方法</);
    // As a style of its own, so a teacher changes every such block in Word at once.
    const ref = /<w:pStyle w:val="(ChalkLeeBlock-[^"]+)"\/>(?:(?!<\/w:p>).)*遇中点/u.exec(xml)![1];
    const look = new RegExp(`<w:style [^>]*w:styleId="${ref}"(?:(?!</w:style>).)*`, "u").exec(await zip.file("word/styles.xml")!.async("string"))![0];
    expect(look).toContain('<w:sz w:val="26"/>');
    expect(look).toContain("<w:b/>");
  });

  it("sets a frame out into the margins by its own room where its words line up with the body text", async () => {
    const written = async (textFlush: boolean) => {
      const document = createEmptyChalkLeeDocument("讲义");
      document.appearance.boxStyles = { "box.points": { backgroundColor: "#ffe4f1", paddingPt: { top: 2, right: 5, bottom: 2, left: 6 }, frame: { label: "", design: "line" }, ...textFlush ? { textFlush: true as const } : {} } };
      document.content.content.push({ type: "box", attrs: { id: "box_m", kind: "知识", styleRef: "box.points" }, content: [paragraph("p", "二次根式")] } as never);
      const xml = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader))).file("word/document.xml")!.async("string");
      return { width: Number(/<w:tblW w:w="(\d+)"/.exec(xml)![1]), indent: Number(/<w:tblInd w:w="(-?\d+)"/.exec(xml)?.[1] ?? 0) };
    };
    const plain = await written(false), flush = await written(true);
    expect(plain.indent).toBe(0);
    expect(flush).toEqual({ width: plain.width + 220, indent: -120 });
  });

  it("frames one question its own way, the others as their kind is", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.appearance.boxStyles = { "box.own": { backgroundColor: "#fde68a", frame: { label: "", design: "line" } } };
    const own = question("a") as { attrs: Record<string, unknown> };
    own.attrs = { ...own.attrs, category: 2, ownLook: { boxStyleRef: "box.own" } };
    const plain = question("b") as { attrs: Record<string, unknown> };
    plain.attrs = { ...plain.attrs, category: 2 };
    document.content.content.push(own as never, plain as never);
    const xml = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader))).file("word/document.xml")!.async("string");
    expect(xml.match(/w:fill="fde68a"/g)).toHaveLength(1);
  });

  it("writes one question's words its own way in a style of their own", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    const own = question("a"), plain = question("b");
    own.attrs.ownLook = { text: { fontSizePt: 15, color: "#aa0000" } };
    document.content.content.push(own, plain);
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader));
    const styles = await zip.file("word/styles.xml")!.async("string"), body = await zip.file("word/document.xml")!.async("string");
    const style = new RegExp('<w:style [^>]*w:styleId="ChalkLeeStemOne1".*?</w:style>').exec(styles)?.[0];
    expect(style).toContain('<w:sz w:val="30"/>');
    expect(style).toContain('<w:color w:val="AA0000"/>');
    expect(body.match(/<w:pStyle w:val="ChalkLeeStemOne1"\/>/g)).toHaveLength(1);
  });

  it("writes a question's note under it after 【备注】 unless it is left out", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    const noted = question("q1");
    noted.attrs.note = "3 班错得多\n讲评时多讲符号";
    document.content.content.push(noted);
    const archived = await archive(document);
    const body = async (options: Parameters<typeof createChalkLeeDocx>[1]) => (await JSZip.loadAsync(await createChalkLeeDocx(archived, options, reader))).file("word/document.xml")!.async("string");
    const withNote = await body({});
    expect(XMLValidator.validate(withNote)).toBe(true);
    expect(withNote).toMatch(/推理过程乙.*【备注】.*3 班错得多.*讲评时多讲符号/s);
    expect(withNote).not.toContain("<w:tbl>");
    expect(await body({ notes: false })).not.toContain("备注");
  });

  it("prints a question's citation after its number, but not a subquestion's, unless citations are hidden", async () => {
    const document = createEmptyChalkLeeDocument("组卷");
    const cited = question("q1");
    cited.attrs.citation = "2018 蛟川二模";
    document.content.content.push(cited);
    const text = async () => {
      const xml = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
      return [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>|<w:tab\/>/g)].map(match => match[1] ?? "\t").join("");
    };
    expect(await text()).toContain("1.\t（2018 蛟川二模）选择正确的结果");
    // In its look: square brackets; a label on a pale shade of its colour; an outline in a paler one.
    document.appearance.citationStyle = { look: "bracket" };
    expect(await text()).toContain("1.\t【2018 蛟川二模】选择正确的结果");
    document.appearance.citationStyle = { look: "tag", color: "#B91C1C" };
    const xml = async () => (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(await text()).toContain("1.\t\u00a02018 蛟川二模\u00a0 选择正确的结果");
    expect(await xml()).toMatch(/<w:color w:val="B91C1C"\/>.*<w:shd w:val="clear" w:color="auto" w:fill="f7e4e4"\/>/);
    document.appearance.citationStyle = { look: "outline", color: "#B91C1C" };
    expect(await xml()).toContain('<w:bdr w:val="single" w:sz="4" w:space="0" w:color="e09999"/>');
    document.appearance.hideCitations = true;
    expect(await text()).not.toContain("蛟川");
  });

  it("prints the bracket to answer in at the right end or before the number, from wherever the stem has it", async () => {
    const document = createEmptyChalkLeeDocument("单元卷");
    const asked = (id: string, text: string) => {
      const node = question(id);
      node.content.length = 2;
      (node.content[0] as { content: unknown[] }).content = [paragraph(`${id}-p`, text)];
      return node;
    };
    const long = "字".repeat(42);
    document.content.content.push(asked("q1", "下列正确的是（　　）。"), asked("q2", "与（　　）相等的是"), asked("q3", "下列正确的是"), asked("q4", `${long}（　　）`));
    const lines = async (place?: "right" | "beforeNumber") => {
      if (place) document.appearance.answerBracket = place;
      const xml = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
      expect(XMLValidator.validate(xml)).toBe(true);
      return [...xml.matchAll(/<w:p>.*?<\/w:p>/g)].map(([line]) => ({ xml: line,
        text: [...line.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>/g)].map(match => match[1] ?? (match[0] === "<w:br/>" ? "\n" : "\t")).join("") })).filter(line => /^（?.*\d\./.test(line.text));
    };
    expect((await lines()).map(line => line.text)).toEqual(["1.\t下列正确的是（　　）。", "2.\t与（　　）相等的是", "3.\t下列正确的是", `4.\t${long}（　　）`]);
    const right = await lines("right");
    // A line the words fill leaves no room for it: it stands at the right end of the next.
    expect(right.map(line => line.text)).toEqual(["1.\t下列正确的是。\t（　　）", "2.\t与（　　）相等的是", "3.\t下列正确的是", `4.\t${long}\n\t（　　）`]);
    expect(right[0].xml).toContain(`<w:tab w:val="right" w:pos="${Math.round((595.28 - 108) * 20)}"/>`);
    const before = await lines("beforeNumber");
    expect(before.map(line => line.text)).toEqual(["（　　）1.\t下列正确的是。", "2.\t与（　　）相等的是", "（　　）3.\t下列正确的是", `（　　）4.\t${long}`]);
    const indent = (line: { xml: string }) => Number(/w:left="(\d+)"/.exec(line.xml)?.[1] ?? 0);
    expect(indent(before[0]) - indent(before[1])).toBe(4 * 10.5 * 20);
    document.appearance.answerBracketWidth = 1;
    expect((await lines("right")).slice(0, 2).map(line => line.text)).toEqual(["1.\t下列正确的是。\t（　）", "2.\t与（　）相等的是"]);
    delete document.appearance.answerBracket;
    expect((await lines()).slice(0, 2).map(line => line.text)).toEqual(["1.\t下列正确的是（　）。", "2.\t与（　）相等的是"]);
  });

  it("prints a question's difficulty as stars before its citation only when the document shows difficulty", async () => {
    const document = createEmptyChalkLeeDocument("组卷");
    const rated = question("q1");
    rated.attrs.citation = "2018 蛟川二模";
    rated.attrs.difficulty = "hard";
    document.content.content.push(rated);
    const text = async () => {
      const xml = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
      return [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>|<w:tab\/>/g)].map(match => match[1] ?? "\t").join("");
    };
    expect(await text()).not.toContain("★");
    document.appearance.showDifficulty = true;
    expect(await text()).toContain("1.\t★★★★（2018 蛟川二模）");
    document.appearance.hideCitations = true;
    expect(await text()).toContain("1.\t★★★★ 选择正确的结果");
    // In another look, and a label white on its colour.
    document.appearance.difficultyStyle = { look: "words" };
    expect(await text()).toContain("1.\t〔较难〕 选择正确的结果");
    document.appearance.difficultyStyle = { look: "tag", color: "#B91C1C" };
    expect(await text()).toContain("1.\t\u00a0较难\u00a0 选择正确的结果");
    const xml = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(xml).toMatch(/<w:color w:val="FFFFFF"\/>.*<w:shd w:val="clear" w:color="auto" w:fill="B91C1C"\/>/);
    // Coloured by difficulty: 较难 in dark orange on pale; the bar four orange squares and one pale.
    document.appearance.difficultyStyle = { look: "tag", colorBy: "level" };
    expect(await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string"))
      .toMatch(/<w:color w:val="CC4E00"\/>.*<w:shd w:val="clear" w:color="auto" w:fill="fee4d5"\/>/);
    document.appearance.difficultyStyle = { look: "meter", colorBy: "level" };
    expect(await text()).toContain("1.\t■■■■■ 选择正确的结果");
    const bar = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(bar).toMatch(/<w:color w:val="f76b15"\/>.*<w:t[^>]*>■■■■<\/w:t>/);
    expect(bar).toMatch(/<w:color w:val="fde1d0"\/>.*<w:t[^>]*>■<\/w:t>/);
  });

  it("keeps a heading made normal not bold in Word", async () => {
    const document = createEmptyChalkLeeDocument("标题");
    document.content.content = [{ type: "heading", attrs: { id: "title", level: 1 }, content: [
      { type: "text", text: "2025-2026", marks: [{ type: "textStyle", attrs: { fontWeight: "normal" } }] }, { type: "text", text: "寒假" }] }];
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const xmlText = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("text");
    expect(XMLValidator.validate(xmlText)).toBe(true);
    expect(xmlText).toContain('<w:b w:val="0"/>');
    const runs = (await parseDocx(bytes)).sections[0].blocks.flatMap(block => block.kind === "table" ? [] : block.inlines)
      .filter(inline => inline.kind === "text" && /2025|寒假/.test(inline.text));
    const year = runs.find(inline => inline.kind === "text" && inline.text.includes("2025"));
    expect(year?.kind === "text" && year.style.bold).toBe(false);
  });
  it("writes a heading's number and the answers' labels as the panel sets them", async () => {
    const document = createEmptyChalkLeeDocument("标题");
    document.appearance.styles = { version: 1, paragraphs: { h1: { id: "h1", name: "大标题", look: { number: { fontSizePt: 11, color: "#ff7242" } } } } };
    document.appearance.solutionLabels = { analysis: "解：" };
    document.content.content = [{ type: "heading", attrs: { id: "title", level: 1 }, content: [{ type: "text", text: "第一讲 向量" }] }, question("q")];
    const xmlText = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("text");
    expect(XMLValidator.validate(xmlText)).toBe(true);
    const runs = [...xmlText.matchAll(/<w:r>(?:(?!<\/w:r>).)*<\/w:r>/gs)].map(match => match[0]);
    const number = runs.find(run => run.includes("第一讲"))!, words = runs.find(run => run.includes("向量"))!;
    expect(number).toMatch(/<w:color w:val="ff7242"\/>/i);
    expect(number).toContain('<w:sz w:val="22"/>');
    expect(number).not.toContain("向量");
    expect(words).not.toMatch(/ff7242/i);
    expect(xmlText).toContain("解：");
    expect(xmlText).not.toContain("【解析】");
    expect(xmlText).toContain("答案");
  });
  it("round-trips text, formatting, questions, equations, pictures, tables and page settings", async () => {
    const document = createEmptyChalkLeeDocument("数学 <期中> & 练习");
    document.appearance.page.orientation = "landscape";
    document.appearance.page.columnCount = 2;
    document.content.content.push({ ...paragraph("formatted", "保留格式"), content: [
      { type: "text", text: "保留格式", marks: [{ type: "bold" }, { type: "textStyle", attrs: { fontSizePt: 14, color: "#FF0000" } }] },
      { type: "mathInline", attrs: { latex: "\\frac{x^2}{2}" } },
      { type: "blank", attrs: { id: "blank", label: "1", answer: "线上的答案", widthPt: 48 } }
    ] }, question("q1"),
    { type: "image", attrs: { id: "image", assetId: "picture", widthPt: 80, alt: "示意图" } },
    { type: "table", attrs: { id: "table", columnWidthsPt: [90, 90] }, content: [
      { type: "tableRow", attrs: { id: "r1", repeatAsHeader: true }, content: [{ type: "tableCell", attrs: { id: "c1", colspan: 2 }, content: [paragraph("cell1", "合并表头")] }] },
      { type: "tableRow", attrs: { id: "r2" }, content: ["左", "右"].map((value, i) => ({ type: "tableCell", attrs: { id: `c${i + 2}` }, content: [paragraph(`cell${i + 2}`, value)] })) }
    ] },
    { type: "answerLines", attrs: { id: "ruled", spacingPt: 28 }, content: [{ type: "answerLine", content: [{ type: "text", text: "Dear Chris," }] }, { type: "answerLine" }] },
    { type: "divider", attrs: { id: "rule" } },
    { type: "pageBreak", attrs: { id: "break" } }, paragraph("after", "分页之后"));
    const original = structuredClone(document);
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const zip = await JSZip.loadAsync(bytes);
    for (const name of Object.keys(zip.files).filter(name => /\.xml$|\.rels$/.test(name))) {
      expect(XMLValidator.validate(await zip.file(name)!.async("text")), name).toBe(true);
    }
    const result = await parseDocx(bytes, { includeEquations: true });
    expect(text(result)).toContain("数学 <期中> & 练习");
    // The number hangs before the stem; the choices share a row at a tab; the answer and analysis are paragraphs
    // that open with their labels, as Word papers write them.
    expect(text(result)).toContain("1.\t选择正确的结果");
    expect(text(result)).toContain("A. 甲\tB. 乙");
    expect(text(result)).toContain("【答案】正确答案甲");
    expect(text(result)).toContain("【解析】推理过程乙");
    expect(result.sections[0].blocks.filter(block => block.kind === "table")).toHaveLength(1);
    expect(text(result)).toContain("\\frac{{x}^{2}}{2}");
    expect(text(result)).toContain("Dear Chris,");
    // A line in the text keeps the words it was made from, and the teacher's paper prints them on it.
    expect(text(result)).toContain("线上的答案");
    expect(result.assets).toHaveLength(1);
    const p = result.sections[0].blocks.find(block => block.kind === "paragraph" && block.inlines.some(i => i.kind === "text" && i.text === "保留格式"));
    expect(p?.kind === "paragraph" && p.inlines[0]).toMatchObject({ kind: "text", style: { bold: true, size: 14 * 4 / 3, color: "#FF0000" } });
    expect(result.sections[0].page.width).toBeCloseTo(841.89 * 4 / 3, 1);
    const source = await zip.file("word/document.xml")!.async("text");
    expect(source).toContain('w:num="2"');
    expect(source).toContain('w:type="page"');
    expect(result.sections[0].blocks.filter(block => block.kind === "paragraph" && block.style.borders?.bottom)).toHaveLength(3);
    expect(document).toEqual(original);
  });

  it.each([[false, false], [true, false], [false, true]])("honors answer=%s and analysis=%s throughout a group", async (answers, analysis) => {
    const document = createEmptyChalkLeeDocument("阅读练习");
    document.content.content.push({ type: "questionGroup", attrs: { id: "group", number: { mode: "none" } }, content: [
      { type: "questionMaterial", attrs: { id: "material" }, content: [paragraph("passage", "公共阅读材料")] },
      { type: "subQuestionList", attrs: { id: "children" }, content: [question("child1"), question("child2")] }
    ] });
    const bytes = await createChalkLeeDocx(await archive(document), { answers, analysis }, reader);
    const result = text(await parseDocx(bytes));
    expect(result).toContain("公共阅读材料");
    expect(result.includes("正确答案甲")).toBe(answers);
    expect(result.includes("推理过程乙")).toBe(analysis);
    expect((result.match(/【答案】/g) ?? []).length).toBe(answers ? 1 : 0);
    expect((result.match(/【解析】/g) ?? []).length).toBe(analysis ? 1 : 0);
    // Each subquestion's short answer follows its number on the label's line.
    if (answers) expect(result).toContain("【答案】(1) 正确答案甲\u3000(2) 正确答案甲");
  });

  it("writes each subquestion's answer and analysis under it where the paper prints them there", async () => {
    const document = createEmptyChalkLeeDocument("解方程");
    const children = ["child1", "child2"].map(id => question(id));
    document.content.content.push({ type: "questionGroup", attrs: { id: "group", number: { mode: "auto" } }, content: [
      { type: "questionMaterial", attrs: { id: "material" }, content: [paragraph("passage", "解下列方程")] },
      { type: "subQuestionList", attrs: { id: "children" }, content: children }
    ] });
    const labels = async () => (text(await parseDocx(await createChalkLeeDocx(await archive(document), { answers: true, analysis: true }, reader))).match(/【答案】|【解析】|\(\d\)/g) ?? []).join("");
    expect(await labels()).toBe("(1)(2)【答案】(1)(2)【解析】(1)(2)");
    document.appearance.subquestionSolutions = "each";
    expect(await labels()).toBe("(1)【答案】【解析】(2)【答案】【解析】");
  });

  it("starts a group's answers and its note in line with those of the questions around it", async () => {
    const document = createEmptyChalkLeeDocument("组卷");
    const single = question("single");
    single.attrs.note = "单题备注";
    document.content.content.push(single, { type: "questionGroup", attrs: { id: "group", number: { mode: "auto" }, note: "题组备注" }, content: [
      { type: "questionMaterial", attrs: { id: "material" }, content: [paragraph("passage", "公共材料")] },
      { type: "subQuestionList", attrs: { id: "children" }, content: [question("child1"), question("child2")] }
    ] });
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), { answers: true, analysis: true }, reader))).file("word/document.xml")!.async("string");
    const lefts = (words: string) => (body.match(/<w:p>.*?<\/w:p>/gs) ?? []).filter(each => each.includes(words)).map(each => /<w:ind [^>]*w:left="(\d+)"/.exec(each)?.[1]);
    for (const words of ["【答案】", "【解析】", "【备注】"]) {
      const [own, group] = lefts(words);
      expect(Number(own)).toBeGreaterThan(0);
      expect(group).toBe(own);
    }
  });

  it("numbers a group's answers as its subquestions, and not where those print no number or the answer opens with its own", async () => {
    const written = async (numbers: ChalkLeeQuestionNode["attrs"]["number"][], answers: string[] = []) => {
      const document = createEmptyChalkLeeDocument("综合题");
      const children = numbers.map((number, index) => {
        const child = question(`child${index}`);
        child.attrs.number = number;
        const answer = child.content.find(part => part.type === "questionAnswer")!;
        if (answers[index]) answer.content = [paragraph(`answer${index}`, answers[index])];
        return child;
      });
      document.content.content.push({ type: "questionGroup", attrs: { id: "group", number: { mode: "auto" } }, content: [
        { type: "questionMaterial", attrs: { id: "material" }, content: [paragraph("passage", "公共材料")] }, { type: "subQuestionList", attrs: { id: "children" }, content: children }] });
      return text(await parseDocx(await createChalkLeeDocx(await archive(document), { answers: true, analysis: false }, reader))).match(/【答案】.*/)?.[0];
    };
    expect(await written([{ mode: "none" }, { mode: "none" }])).toBe("【答案】正确答案甲\u3000正确答案甲");
    expect(await written([{ mode: "auto" }, { mode: "auto" }], ["（1）3 米"])).toBe("【答案】（1）3 米\u3000(2) 正确答案甲");
    expect(await written([{ mode: "fixed", label: "(ⅰ)" }, { mode: "fixed", label: "(ⅱ)" }])).toBe("【答案】(ⅰ) 正确答案甲\u3000(ⅱ) 正确答案甲");
  });

  it("fails on missing pictures rather than silently dropping them", async () => {
    const document = createEmptyChalkLeeDocument("缺图文档");
    document.content.content.push({ type: "image", attrs: { id: "missing", assetId: "absent" } });
    await expect(createChalkLeeDocx(await archive(document), {}, reader)).rejects.toThrow("缺失");
  });

  it.each([[true, true], [false, false], [true, false], [false, true]])("aggregates answer=%s and analysis=%s after the whole paper", async (answers, analysis) => {
    const document = createEmptyChalkLeeDocument("期中试卷");
    const first = question("q1");
    first.content.find(part => part.type === "questionAnswer")!.content.push({ type: "image", attrs: { id: "answer-image", assetId: "picture" } });
    document.content.content.push({ type: "heading", attrs: { id: "section", level: 2 }, content: [{ type: "text", text: "一、选择题" }] }, first,
      { ...question("q2"), attrs: { ...question("q2").attrs, number: { mode: "fixed", label: "13" } } }, paragraph("last", "试卷正文结束"));
    const original = structuredClone(document);
    const bytes = await createChalkLeeDocx(await archive(document), { answers, analysis, solutionPlacement: "end" }, reader);
    const result = await parseDocx(bytes), content = text(result);
    expect(result.assets).toHaveLength(answers ? 1 : 0);
    expect(content.includes("参考答案")).toBe(answers);
    expect(content.includes("参考解析")).toBe(!answers && analysis);
    expect(content.includes("正确答案甲")).toBe(answers);
    expect(content.includes("推理过程乙")).toBe(analysis);
    if (answers || analysis) {
      expect(content.indexOf("试卷正文结束")).toBeLessThan(content.indexOf("参考"));
      expect(content.slice(0, content.indexOf("参考"))).not.toContain("【答案】");
      // Each question's solutions open with its number, as the paper prints it.
      expect(content).toMatch(answers ? /\n1\.\t【答案】正确答案甲/ : /\n1\.\t【解析】推理过程乙/);
      expect(content).toMatch(/\n13\.\t【/);
      const title = result.sections[0].blocks.find(block => block.kind === "paragraph" && block.inlines.some(i => i.kind === "text" && i.text.startsWith("参考")));
      expect(title).toMatchObject({ pageBreakBefore: true });
    } else expect(content).not.toContain("参考");
    expect(document).toEqual(original);
  });

  it("keeps a handout's boxes, heading numbers and header and footer editable in Word", async () => {
    const document = createEmptyChalkLeeDocument("一元二次方程");
    document.appearance.boxStyles = { "box.note": { backgroundColor: "#FFF5E9", border: { style: "dashed", widthPt: .75, color: "#D9822B" }, frame: { label: "注意", accentColor: "#D9822B" } } };
    document.appearance.headerFooter = { header: { left: "{title}", right: "第 {page} 页／共 {pages} 页", rule: true }, differentFirstPage: true };
    document.appearance.headingNumbering = { style: "decimal" };
    document.content.content.push(
      { type: "heading", attrs: { id: "h2", level: 2 }, content: [{ type: "text", text: "知识梳理" }] },
      { type: "box", attrs: { id: "box", styleRef: "box.note" }, content: [paragraph("inside", "a 不等于 0 是必要条件")] },
      { type: "heading", attrs: { id: "h3", level: 3 }, content: [{ type: "text", text: "概念" }] });
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const body = await zip.file("word/document.xml")!.async("string");
    const header = await zip.file("word/header1.xml")!.async("string");
    for (const part of [body, header]) expect(XMLValidator.validate(part)).toBe(true);
    expect(body).toContain("1 </w:t>");
    expect(body).toContain("1.1 </w:t>");
    // The box is a framed, tinted cell with its title first.
    expect(body).toMatch(/<w:tbl>.*w:val="dashed".*w:fill="FFF5E9".*注意.*a 不等于 0 是必要条件.*<\/w:tbl>/s);
    expect(header).toContain("一元二次方程");
    expect(header).toContain('w:instr="PAGE"');
    expect(header).toContain('w:instr="NUMPAGES"');
    expect(body).toContain("<w:titlePg/>");
    expect(zip.file("word/footer1.xml")).toBeNull();
    expect(text(await parseDocx(await zip.generateAsync({ type: "uint8array" })))).toContain("a 不等于 0 是必要条件");
  });

  it("keeps a book's mirrored margins, the spine's side as Word's inside margin", async () => {
    const document = createEmptyChalkLeeDocument("一轮复习");
    document.appearance.page = { ...document.appearance.page, differentOddEven: true, marginsPt: { ...document.appearance.page.marginsPt, left: 90, right: 54 } };
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const [body, settings] = await Promise.all(["document", "settings"].map(name => zip.file(`word/${name}.xml`)!.async("string")));
    expect(XMLValidator.validate(settings)).toBe(true);
    expect(settings).toMatch(/<w:settings [^>]*><w:mirrorMargins\/><w:defaultTabStop/);
    expect(body).toMatch(/<w:pgMar [^>]*w:right="1080"[^>]*w:left="1800"/);
  });

  it("gives a book's even pages their own header and names each page's chapter", async () => {
    const document = createEmptyChalkLeeDocument("一轮复习");
    document.appearance.page = { ...document.appearance.page, differentOddEven: true };
    document.appearance.headerFooter = { header: { left: "{title}", right: "{chapter}" }, footer: { right: "{page}" }, evenHeader: { left: "{section}" } };
    document.content.content.push({ type: "heading", attrs: { id: "h1", level: 1 }, content: [{ type: "text", text: "第一章 集合" }] });
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const body = await zip.file("word/document.xml")!.async("string");
    const [odd, even, oddFooter, evenFooter, settings] = await Promise.all(["header1", "header2", "footer1", "footer2", "settings"]
      .map(name => zip.file(`word/${name}.xml`)!.async("string")));
    for (const part of [body, odd, even, oddFooter, evenFooter, settings]) expect(XMLValidator.validate(part)).toBe(true);
    expect(body).toMatch(/<w:headerReference w:type="default"[^>]*\/><w:headerReference w:type="even"/);
    expect(settings).toContain("<w:evenAndOddHeaders/>");
    expect(settings).not.toContain("<w:mirrorMargins/>");
    expect(odd).toContain('w:instr="STYLEREF &quot;heading 1&quot;"');
    expect(even).toContain('w:instr="STYLEREF &quot;heading 2&quot;"');
    expect(even).not.toContain("一轮复习");
    // Without text of its own, the even footer is the odd one mirrored: the page number on the outside.
    expect(evenFooter.indexOf('w:instr="PAGE"')).toBeLessThan(evenFooter.indexOf("<w:tab/>"));
    expect(oddFooter.indexOf('w:instr="PAGE"')).toBeGreaterThan(oddFooter.lastIndexOf("<w:tab/>"));
  });

  it("prints the teacher's answers in the brackets and on the lines, in red, and leaves them out under the questions", async () => {
    const document = createEmptyChalkLeeDocument("教师版");
    document.appearance.answersInStem = {};
    const choice = question("choice");
    (choice.content[0] as any).content = [paragraph("choice-p", "下列各数中为无理数的是（　　）")];
    (choice.content[2] as any).content = [paragraph("choice-a", "B")];
    const fill: ChalkLeeQuestionNode = { type: "question", attrs: { id: "fill", number: { mode: "auto" } }, content: [
      { type: "questionStem", attrs: { id: "fill-stem" }, content: [{ type: "paragraph", attrs: { id: "fill-p" }, content: [{ type: "text", text: "因式分解：a²+3a=" }, { type: "blank", attrs: { id: "line", widthPt: 72 } }, { type: "text", text: "．" }] }] },
      { type: "questionAnswer", attrs: { id: "fill-answer" }, content: [paragraph("fill-a", "a(a+3)")] }
    ] };
    document.content.content = [choice, fill];
    const body = async (options: DocxExportOptions) => (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), options, reader))).file("word/document.xml")!.async("string");
    const teacher = await body({});
    expect(XMLValidator.validate(teacher)).toBe(true);
    expect(teacher).toMatch(/（[\u2002\u3000]*<\/w:t><\/w:r><w:r><w:rPr>(?:(?!<\/w:rPr>).)*<w:b\/>(?:(?!<\/w:rPr>).)*<w:color w:val="E5484D"\/>(?:(?!<\/w:rPr>).)*<\/w:rPr><w:t[^>]*>B<\/w:t>/);
    expect(teacher).toMatch(/<w:u w:val="single"\/>[^]*?<w:color w:val="E5484D"\/>[^]*?a\(a\+3\)/);
    // The analysis stays under its question; the answers do not show twice.
    expect(teacher).toContain("推理过程乙");
    expect(teacher).not.toContain("正确答案甲");
    expect(teacher).not.toContain("【答案】");
    // The student's paper has none of them, and the answers at the end are listed there.
    const student = await body({ answers: false, analysis: false });
    expect(student).not.toContain("E5484D");
    expect(student).toContain("（　　）");
    expect(await body({ solutionPlacement: "end" })).not.toContain("E5484D");
  });

  it("floats a drawing set beside the text in the paragraph after it", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    const svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 20'><path d='M0 20L40 0' stroke='black'/></svg>";
    document.content.content = [
      { type: "graphic", attrs: { id: "graph", svg, widthPercent: 30, layout: "wrap-right" } },
      { type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text: "最小值的定义" }] }
    ];
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    expect(body).toMatch(/<w:p>(?:(?!<\/w:p>).)*<wp:anchor (?:(?!<\/w:p>).)*<wp:wrapSquare wrapText="left"\/>(?:(?!<\/w:p>).)*最小值的定义/);
  });

  it("floats a drawing beside the steps in a box as well", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    const svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 20'><path d='M0 20L40 0' stroke='black'/></svg>";
    document.content.content = [{ type: "box", attrs: { id: "method", kind: "方法", label: "方法" }, content: [
      { type: "graphic", attrs: { id: "graph", svg, widthPercent: 40, layout: "wrap-right" } },
      { type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text: "确定函数的定义域" }] }
    ] }];
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    expect(body).toMatch(/<w:p>(?:(?!<\/w:p>).)*<wp:anchor (?:(?!<\/w:p>).)*<wp:wrapSquare wrapText="left"\/>(?:(?!<\/w:p>).)*确定函数的定义域/);
  });

  it("prints a line's own answer in the explanation on the teacher's paper, and leaves the line empty on the students'", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.content.content = [{ type: "paragraph", attrs: { id: "p" }, content: [
      { type: "text", text: "输入值组成的集合叫作函数的" }, { type: "blank", attrs: { id: "line", widthPt: 60, answer: "定义域" } }, { type: "text", text: "。" }
    ] }];
    const body = async (options: DocxExportOptions) => (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), options, reader))).file("word/document.xml")!.async("string");
    const teacher = await body({});
    expect(XMLValidator.validate(teacher)).toBe(true);
    expect(teacher).toMatch(/<w:u w:val="single"\/>[^]*?<w:color w:val="E5484D"\/>[^]*?定义域/);
    const student = await body({ answers: false, analysis: false });
    expect(student).not.toContain("定义域");
    expect(student).toContain("____");
  });

  it("sets a run of the body in columns as a section of its own, going on from the same page", async () => {
    const document = createEmptyChalkLeeDocument("练习");
    document.appearance.boxStyles = { ...document.appearance.boxStyles, "box.mine-columns": { name: "分栏", appliesTo: ["分栏"] } };
    document.content.content = [
      { type: "heading", attrs: { id: "h", level: 1 }, content: [{ type: "text", text: "一、选择题" }] },
      { type: "box", attrs: { id: "run", styleRef: "box.mine-columns", kind: "分栏", label: "", columns: { count: 2, rule: { style: "dashed" } } }, content: [question("q1"), question("q2")] },
      paragraph("after", "二、解答题")
    ];
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const body = await zip.file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    const sections = [...body.matchAll(/<w:sectPr>(.*?)<\/w:sectPr>/g)].map(match => match[1]);
    expect(sections.map(section => /<w:cols w:num="(\d)"/.exec(section)?.[1])).toEqual(["1", "2", "1"]);
    expect(sections.map(section => section.includes('<w:type w:val="continuous"/>'))).toEqual([false, true, true]);
    expect(sections[1]).toContain('w:sep="1"');
    // The heading before, the questions in their section, the words after in a section across the page again.
    expect(body.indexOf("一、选择题")).toBeLessThan(body.indexOf("<w:sectPr>"));
    expect(body.indexOf("选择正确的结果")).toBeLessThan(body.indexOf("<w:sectPr>", body.indexOf("<w:sectPr>") + 1));
    expect(body.lastIndexOf("<w:sectPr>")).toBeGreaterThan(body.indexOf("二、解答题"));
    expect(text(await parseDocx(await zip.generateAsync({ type: "uint8array" })))).toContain("二、解答题");

    // A paper in columns itself draws the line between them, and sets no runs of its own.
    document.appearance.page = { ...document.appearance.page, columnCount: 2, columnRule: { style: "solid" } };
    const paper = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect([...paper.matchAll(/<w:sectPr>/g)]).toHaveLength(1);
    expect(paper).toMatch(/<w:cols w:num="2" w:space="\d+" w:sep="1"\/>/);
  });

  it("goes on to the column text was made to start in, as far as the paper laid out says", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    const start = (id: string, column: number) => ({ type: "pageBreak", attrs: { id, column } });
    document.appearance.page.columnCount = 3;
    document.content.content = [paragraph("a", "第一栏"), start("s1", 3), paragraph("b", "第三栏"), start("s2", 3), paragraph("c", "接着排"), start("s3", 2), paragraph("d", "默认")] as never;
    const written = async (laidOut?: Record<string, number>) => (await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader, laidOut))).file("word/document.xml")!.async("string"))
      .match(/<w:br w:type="\w+"\/>|第一栏|第三栏|接着排|默认/g)!.map(part => part.startsWith("<") ? part.slice(14, -3) : part).join(" ");
    expect(await written({ s1: 2, s2: 0, s3: 1 })).toBe("第一栏 column column 第三栏 接着排 column 默认");
    expect(await written()).toBe("第一栏 column 第三栏 column 接着排 column 默认");
    // A paper in one column goes straight on, on the same page.
    document.appearance.page.columnCount = 1;
    expect(await written({ s1: 0 })).toBe("第一栏 第三栏 接着排 默认");
  });

  it("sets a title across the columns in a section of its own, and leaves one in its column otherwise", async () => {
    const document = createEmptyChalkLeeDocument("期中测试");
    const words = (type: string, attrs: Record<string, unknown>, value: string) => ({ type, attrs, content: [{ type: "text", text: value }] });
    document.appearance.page = { ...document.appearance.page, columnCount: 2, titleAcrossColumns: true };
    document.content.content = [
      words("heading", { id: "t1", level: 1 }, "第一套"), words("paragraph", { id: "n1" }, "班级：____ 姓名：____"), words("paragraph", { id: "a" }, "第一套的内容"),
      { type: "pageBreak", attrs: { id: "b" } }, words("heading", { id: "t2", level: 1 }, "第二套"), words("paragraph", { id: "c" }, "第二套的内容")
    ] as never;
    const written = async () => (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    const body = await written();
    expect(XMLValidator.validate(body)).toBe(true);
    const parts = body.split(/<w:sectPr>/);
    expect([...body.matchAll(/<w:cols w:num="(\d)"/g)].map(match => match[1])).toEqual(["1", "2", "1", "2"]);
    // The second starts its page as a section of its own, with no break left in the columns before it.
    expect([...body.matchAll(/<w:type w:val="(\w+)"\/>/g)].map(match => match[1])).toEqual(["continuous", "nextPage", "continuous"]);
    expect(body).not.toContain('<w:br w:type="page"/>');
    expect(parts[0]).toContain("姓名");
    expect(parts[0]).not.toContain("第一套的内容");
    expect(parts[1]).toContain("第一套的内容");
    expect(parts[2]).toContain("第二套");
    expect(parts[2]).not.toContain("第二套的内容");

    delete document.appearance.page.titleAcrossColumns;
    expect([...(await written()).matchAll(/<w:sectPr>/g)]).toHaveLength(1);
  });

  it("preserves class and individual frame titles inside a run of columns without nesting boxes in the file", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.appearance.boxStyles = { "box.cols": { name: "分栏" }, "box.line": { border: { style: "solid", widthPt: .75, color: "#111111" } } };
    document.appearance.styles = { version: 1, paragraphs: {}, categories: { "1": { boxStyleRef: "box.line" } } };
    const first = question("a"), second = question("b");
    Object.assign(first.attrs, { title: "已知面积为 16" });
    Object.assign(second.attrs, { category: 2, title: "已知边长为 5", ownLook: { boxStyleRef: "box.line" } });
    document.content.content = [{ type: "box", attrs: { id: "run", styleRef: "box.cols", kind: "分栏", label: "", columns: { count: 2 } }, content: [first, second] }];
    const original = structuredClone(document);
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const body = await zip.file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    expect(body).toContain('<w:cols w:num="2"');
    expect(body.match(/<w:tbl>/g)).toHaveLength(2);
    expect(body.match(/已知面积为 16|已知边长为 5|选择正确的结果/g)).toEqual(["已知面积为 16", "选择正确的结果", "已知边长为 5", "选择正确的结果"]);
    expect(document).toEqual(original);
  });

  it("draws the lines a style has above and below its words", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.appearance.boxStyles = { "box.method": { paddingPt: { top: 24, right: 2, bottom: 10, left: 2 }, frame: { label: "方法", accentColor: "#218358" }, css: "[data-chalklee-box] { border-top: 1.5pt solid #218358; border-bottom: .75pt solid #218358; }" } };
    document.content.content = [{ type: "box", attrs: { id: "box", styleRef: "box.method", kind: "方法" }, content: [paragraph("inside", "先化简再合并")] }];
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    expect(/<w:tblBorders>.*?<\/w:tblBorders>/.exec(body)![0]).toBe('<w:tblBorders><w:top w:val="single" w:sz="12" w:space="0" w:color="218358"/><w:left w:val="nil"/>'
      + '<w:bottom w:val="single" w:sz="6" w:space="0" w:color="218358"/><w:right w:val="nil"/></w:tblBorders>');
    expect(body).toMatch(/<w:tbl>.*方法.*先化简再合并.*<\/w:tbl>/s);
  });

  it("writes the faces of a header and of the contents, each script on its own, and tells Chinese faces by one rule", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    document.appearance.body.fontFamilies = ["Times New Roman", "LXGW WenKai", "serif"];
    document.appearance.headerFooter = { header: { left: "{title}" }, fontFamilies: ["Kaiti SC", "KaiTi", "serif"] };
    document.content.content = [{ type: "heading", attrs: { id: "t", level: 1 }, content: [{ type: "text", text: "讲义" }] }, { type: "heading", attrs: { id: "a", level: 2 }, content: [{ type: "text", text: "概念" }] }];
    document.appearance.tableOfContents = { style: { fontFamilies: ["EB Garamond", "serif"] } };
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const header = await zip.file("word/header1.xml")!.async("string");
    const styles = await zip.file("word/styles.xml")!.async("string");
    // A body face named in Latin letters is still the Chinese one.
    expect(styles).toContain('<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="LXGW WenKai"/>');
    // 楷体 for the header sets its Chinese; page numbers keep the body's Latin face.
    expect(header).toContain('<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="楷体"/>');
    // A Latin face for the contents sets its letters; its Chinese keeps the body's.
    expect(styles).toContain('<w:rFonts w:ascii="EB Garamond" w:hAnsi="EB Garamond" w:eastAsia="LXGW WenKai"/>');
  });

  it("gives Word's heading styles the look set for every heading of a level on the paper", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.content.content = [{ type: "heading", attrs: { id: "h", level: 2 }, content: [{ type: "text", text: "一、概念" }] }];
    let css = chalkLeeDesignWithHeadingLevelLook(undefined, 2, { fontFamily: "Heiti SC, SimHei, Noto Sans CJK SC, sans-serif", fontSizePt: 14, color: "#1F4E78", textAlign: "center" });
    css = chalkLeeDesignWithHeadingLevelLook(css, 3, { fontFamily: "Arial, Liberation Sans, sans-serif", fontWeight: "normal", italic: true });
    document.appearance.design = { css };
    const styles = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/styles.xml")!.async("string");
    const style = (level: number) => new RegExp(`<w:style [^>]*w:styleId="Heading${level}">[\\s\\S]*?</w:style>`).exec(styles)![0];
    // 黑体 sets the heading's Chinese; its letters keep the body's Latin face, as on the paper.
    expect(style(2)).toContain('<w:jc w:val="center"/>');
    expect(style(2)).toContain('<w:rFonts w:eastAsia="黑体"/>');
    expect(style(2)).toContain('<w:color w:val="1F4E78"/><w:sz w:val="28"/>');
    expect(style(3)).toContain('<w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b w:val="0"/><w:bCs w:val="0"/><w:i/>');
    expect(style(1)).toContain("<w:rPr><w:b/><w:sz");
    expect(XMLValidator.validate(styles)).toBe(true);
  });

  it.each([false, true])("starts a class on a new page only once per question (framed: %s)", async framed => {
    const document = createEmptyChalkLeeDocument("讲义");
    const example = question("example");
    Object.assign(example.attrs, { category: 2 });
    document.content.content = [paragraph("a", "引言"), example, question("other")];
    if (framed) document.appearance.boxStyles = { line: { border: { style: "solid", widthPt: 1, color: "#000000" } } };
    document.appearance.styles = {
      version: 1, paragraphs: { "q.2": { id: "q.2", name: "二类题", look: { pageBreakBefore: true, italic: true } } },
      categories: { "2": { label: "例", ...(framed ? { boxStyleRef: "line" } : {}) } }
    };
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), { answers: true, analysis: true }, reader));
    const body = await zip.file("word/document.xml")!.async("string");
    const styles = await zip.file("word/styles.xml")!.async("string");
    expect(body.match(/<w:pageBreakBefore\/>/g)).toHaveLength(1);
    expect(body.indexOf("<w:pageBreakBefore/>")).toBeGreaterThan(body.indexOf("引言"));
    expect(body.indexOf("<w:pageBreakBefore/>")).toBeLessThan(body.indexOf("选择正确的结果"));
    expect(body).toContain("正确答案甲");
    expect(body).toContain("推理过程乙");
    expect(styles).not.toContain("<w:pageBreakBefore/>");
  });

  it("shades what a question asks alone, where its ground stops there", async () => {
    const shaded = async (groundScope?: "asked") => {
      const document = createEmptyChalkLeeDocument("讲义"), example = question("example");
      Object.assign(example.attrs, { category: 2 });
      document.content.content = [example];
      document.appearance.styles = { version: 1, paragraphs: { "q.2": { id: "q.2", name: "例题", look: { background: "#e5e5e5" } } }, categories: { "2": { label: "例", ...(groundScope ? { groundScope } : {}) } } };
      const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), { answers: true, analysis: true }, reader));
      const body = await zip.file("word/document.xml")!.async("string"), styles = await zip.file("word/styles.xml")!.async("string");
      return (words: string) => {
        const own = body.split("<w:p>").find(item => item.includes(words))!, style = own.match(/<w:pStyle w:val="([^"]+)"/)?.[1];
        return `${own}${styles.split("<w:style ").find(item => item.includes(`w:styleId="${style}"`)) ?? ""}`.toLowerCase().includes('w:fill="e5e5e5"');
      };
    };
    const whole = await shaded(), asked = await shaded("asked");
    expect(["选择正确的结果", "正确答案甲", "推理过程乙"].map(whole)).toEqual([true, true, true]);
    expect(["选择正确的结果", "正确答案甲", "推理过程乙"].map(asked)).toEqual([true, false, false]);
  });

  it("makes a template's look and 排版's kinds Word styles of their own, and a class's badge two tags", async () => {
    let document = createEmptyChalkLeeDocument("讲义");
    const example = question("q1");
    (example.attrs as { category?: number }).category = 2;
    document.content.content = [{ type: "heading", attrs: { id: "h", level: 2 }, content: [{ type: "text", text: "知识梳理" }] }, paragraph("p1", "两条直线相交"),
      { ...paragraph("p2", "选自课本"), attrs: { id: "p2", role: "note" } }, example, question("q2")];
    document = applyChalkLeeLayout(document, CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === "斜标")!);
    const table = document.appearance.styles;
    document.appearance.styles = { version: 1, ...table, paragraphs: { ...table?.paragraphs, body: { id: "body", name: "正文", look: { firstLineIndentPt: 22 } }, "q.2.stem": { id: "q.2.stem", name: "题干", look: { fontWeight: "bold" } } },
      categories: { "2": { label: "典例", numberLook: "slash" } } };
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const styles = await zip.file("word/styles.xml")!.async("string"), body = await zip.file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(styles)).toBe(true);
    expect(XMLValidator.validate(body)).toBe(true);
    const style = (id: string) => new RegExp(`<w:style [^>]*w:styleId="${id}">[\\s\\S]*?</w:style>`).exec(styles)?.[0] ?? "";
    // White words on a dark tag, over a rule in the template's colour, in the template's own face and size.
    expect(style("Heading2")).toContain('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="0" w:color="1D3557"/></w:pBdr>');
    expect(style("Heading2")).toContain('w:eastAsia="微软雅黑"');
    expect(style("Heading2")).toContain('<w:color w:val="FFFFFF"/><w:sz w:val="23"/><w:szCs w:val="23"/>');
    expect(style("Heading2")).toContain('w:fill="1D3557"');
    expect(style("ChalkLeeBody")).toContain('w:firstLine="440"');
    expect(style("ChalkLeeRole-note")).toContain('<w:name w:val="说明"/>');
    expect(style("ChalkLeeStem2")).toContain('<w:name w:val="典例题干"/><w:basedOn w:val="ChalkLeeQuestion"/>');
    expect(body.match(/<w:pStyle w:val="ChalkLeeStem2"\/>/g)).toHaveLength(1);
    // Colours are never written on the words themselves: an editor changes one style and every badge follows.
    const styleOf = (words: string) => style(new RegExp(`<w:rStyle w:val="(\\w+)"/>(?:<w:b/>)?</w:rPr><w:t xml:space="preserve">\u00a0${words}\u00a0</w:t>`).exec(body)![1]);
    // 斜标's words on the template's main colour and its number on the second.
    expect(styleOf("典例")).toContain('<w:name w:val="题号前缀"/>');
    expect(styleOf("典例")).toContain('w:fill="1D3557"');
    expect(styleOf("1")).toContain('w:fill="C46522"');
    expect(body.replace(/<w:pPr>.*?<\/w:pPr>/gs, "")).not.toMatch(/<w:(color|shd) /);
    expect(body).not.toContain("【典例1】");
    // The badge opens the stem's own first line, as on the paper.
    expect(body).toMatch(/<w:t xml:space="preserve">\u00a01\u00a0<\/w:t><\/w:r><w:r><w:tab\/><\/w:r>(?:(?!<\/w:p>).)*选择正确的结果/);
  });

  it("writes each framed 普通题 in its frame, numbered with the paper and titled only by its own title", async () => {
    const document = createEmptyChalkLeeDocument("学案");
    const titled = question("q1");
    (titled.attrs as { title?: string }).title = "整体代入";
    document.content.content = [titled, question("q2")];
    document.appearance.boxStyles = { "box.line": { border: { style: "solid", widthPt: .75, color: "#111111" }, frame: { label: "注意", design: "line", labelPosition: "top-left", labelStyle: "plain" } } };
    document.appearance.styles = { version: 1, paragraphs: {}, categories: { "1": { boxStyleRef: "box.line" } } };
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const body = await zip.file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    expect(body.match(/<w:tbl>/g)).toHaveLength(2);
    expect(body).not.toContain("注意");
    const written = text(await parseDocx(await zip.generateAsync({ type: "uint8array" })));
    expect(written).toMatch(/整体代入\n1\.\s*选择正确的结果/);
    expect(written).toMatch(/2\.\s*选择正确的结果/);
  });

  it("draws 普通题's numbers its own way, with the words and space that are its alone", async () => {
    const document = createEmptyChalkLeeDocument("学案"), example = question("q2");
    (example.attrs as { category?: number }).category = 2;
    document.content.content = [question("q1"), example, question("q3")];
    document.appearance.styles = { version: 1, paragraphs: { "q.1.stem": { id: "q.1.stem", name: "题干", look: { italic: true } } },
      categories: { "1": { numberLook: "filled", color: "#3B5B92", apart: { spaceBeforePt: 18 } } } };
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const body = await zip.file("word/document.xml")!.async("string"), styles = await zip.file("word/styles.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    const badge = new RegExp(`<w:rStyle w:val="(\\w+)"/>(?:<w:b/>)?</w:rPr><w:t xml:space="preserve">\u00a01\u00a0</w:t>`).exec(body)![1];
    expect(new RegExp(`<w:style [^>]*w:styleId="${badge}">[\\s\\S]*?</w:style>`).exec(styles)?.[0]).toContain('w:fill="3B5B92"');
    // 1 and 2, with 例1 between them in words: the paper's count goes on, and 例题 takes none of it.
    const written = text(await parseDocx(await zip.generateAsync({ type: "uint8array" })));
    expect(written.replace(/\s+/g, " ")).toMatch(/1 选择正确的结果.*例1 ?选择正确的结果.*2 选择正确的结果/);
    const italic = [...styles.matchAll(/<w:style [^>]*w:styleId="(ChalkLeeStem\w*)">[\s\S]*?<\/w:style>/g)].filter(([style]) => style.includes("<w:i/>")).map(([, id]) => id);
    expect(italic).toHaveLength(1);
    expect(body.match(new RegExp(`<w:pStyle w:val="${italic[0]}"/>`, "g"))).toHaveLength(2);
  });

  it("writes the number, the label under it, the ground of the answers and the words that matter as they are set", async () => {
    const document = createEmptyChalkLeeDocument("学案"), example = question("q1");
    (example.attrs as { category?: number }).category = 2;
    const bold = { ...paragraph("p", ""), content: [{ type: "text" as const, text: "有向线段", marks: [{ type: "bold" as const }] }] };
    document.content.content = [bold as ReturnType<typeof paragraph>, example,
      { type: "table", attrs: { id: "t" }, content: [{ type: "tableRow", attrs: { id: "r" }, content: ["甲", "乙"].map((value, index) => ({ type: "tableCell" as const, attrs: { id: `c${index}` }, content: [paragraph(`t${index}`, value)] })) }] }];
    document.appearance.questionNumbering = { slotPt: 40 };
    document.appearance.solutionLabels = { place: "number", words: { color: "#FF0000", fontSizePt: 9, fontWeight: "normal" } };
    document.appearance.tableStyle = { outline: false, cellPaddingPt: 2 };
    document.appearance.styles = { version: 1, paragraphs: {}, strong: { color: "#FF0080", fontWeight: "normal" }, categories: { "2": { words: { fontSizePt: 14 }, solutionFill: "#FDE9D9" } } };
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), { answers: true, analysis: true }, reader));
    const body = await zip.file("word/document.xml")!.async("string"), styles = await zip.file("word/styles.xml")!.async("string");
    expect([XMLValidator.validate(body), XMLValidator.validate(styles)]).toEqual([true, true]);
    const run = (words: string) => new RegExp(`<w:r>(?:(?!</w:r>).)*${words}(?:(?!</w:r>).)*</w:r>`).exec(body)?.[0] ?? "";
    const looks = (words: string) => run(words) + (/<w:rStyle w:val="([^"]+)"/.exec(run(words)) ? new RegExp(`w:styleId="${/<w:rStyle w:val="([^"]+)"/.exec(run(words))![1]}">[\\s\\S]*?</w:style>`).exec(styles)?.[0] ?? "" : "");
    expect(looks("有向线段")).toContain('w:val="FF0080"');
    expect(looks("有向线段")).not.toContain("<w:b/>");
    expect(`${body}${styles}`).toContain('<w:sz w:val="28"/>');
    expect(looks("【解析】")).toContain('w:val="FF0000"');
    expect(looks("【解析】")).toContain('<w:sz w:val="18"/>');
    expect(looks("【解析】")).not.toContain("<w:b/>");
    // The stem and the answers start 40 pt in, the label hanging before them.
    const paragraphOf = (words: string) => body.split("</w:p>").find(part => part.includes(words))!.split("<w:p>").at(-1)!;
    expect(paragraphOf("推理过程乙")).toMatch(/w:left="800"[^>]*w:hanging="800"/);
    expect(`${body}${styles}`).toMatch(/w:fill="FDE9D9"/);
    const drawn = /<w:tbl>.*<\/w:tbl>/s.exec(body)![0];
    expect(drawn).toContain('<w:top w:val="nil"/>');
    expect(drawn).toMatch(/<w:insideV w:val="single"/);
  });

  it("draws a paragraph's border on the sides it is set to, and starts each 普通题 on a page", async () => {
    const document = createEmptyChalkLeeDocument("学案"), example = question("q2");
    (example.attrs as { category?: number }).category = 2;
    document.content.content = [{ ...paragraph("n", "说明文字"), attrs: { id: "n", role: "note" } } as ReturnType<typeof paragraph>, question("q1"), example, question("q3")];
    const border = { style: "solid" as const, widthPt: 1, color: "#3B5B92" };
    document.appearance.styles = { version: 1, paragraphs: {
      "role.note": { id: "role.note", name: "说明", look: { border, borderSides: ["top", "bottom"] } }, "q.1": { id: "q.1", name: "普通题", look: { pageBreakBefore: true } }
    } };
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const body = await zip.file("word/document.xml")!.async("string"), styles = await zip.file("word/styles.xml")!.async("string");
    const sides = [...`${body}${styles}`.matchAll(/<w:pBdr>(.*?)<\/w:pBdr>/gs)].map(([, inner]) => inner).find(inner => inner.includes("3B5B92"))!;
    expect([...sides.matchAll(/<w:(top|left|bottom|right) /g)].map(([, side]) => side)).toEqual(["top", "bottom"]);
    expect(body.match(/<w:pageBreakBefore\/>/g)).toHaveLength(2);
  });

  it("sets running text in by characters, and leaves cells, lists and centred lines where they stand", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    const set = (id: string, attrs: Record<string, unknown>) => ({ ...paragraph(id, id), attrs: { id, ...attrs } }) as ReturnType<typeof paragraph>;
    document.content.content = [
      paragraph("running", "running"), set("centred", { textAlign: "center" }), set("listed", { listType: "bullet" }), set("own", { firstLineIndentPt: 12 }),
      set("characters", { firstLineIndentPt: 63, firstLineIndentChars: 6 }),
      { type: "table", attrs: { id: "t" }, content: [{ type: "tableRow", attrs: { id: "r" }, content: [{ type: "tableCell", attrs: { id: "c" }, content: [paragraph("cell", "cell")] }] }] },
      { type: "box", attrs: { id: "b", styleRef: "box.method" }, content: [paragraph("knowledge", "knowledge")] }
    ];
    document.appearance.styles = { version: 1, paragraphs: { body: { id: "body", name: "正文", look: { firstLineIndentChars: 2, firstLineIndentPt: 21 } } } };
    document.appearance.boxStyles = { "box.method": { frame: { label: "方法", design: "line" }, text: { firstLineIndentChars: 0, firstLineIndentPt: 0, indentLeftChars: 1, indentLeftPt: 10 } } };
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const body = await zip.file("word/document.xml")!.async("string"), styles = await zip.file("word/styles.xml")!.async("string");
    expect(XMLValidator.validate(body) === true && XMLValidator.validate(styles) === true).toBe(true);
    const written = (words: string) => [...body.matchAll(/<w:p>.*?<\/w:p>|<w:p [^>]*>.*?<\/w:p>/gs)].map(([p]) => p).find(p => p.includes(`>${words}</w:t>`))!;
    const indents = (words: string) => {
      const style = /<w:pStyle w:val="([^"]+)"/.exec(written(words))?.[1];
      const look = style ? new RegExp(`<w:style [^>]*w:styleId="${style}">[\\s\\S]*?</w:style>`).exec(styles)![0] : "";
      return { own: /<w:ind [^>]*>/.exec(written(words))?.[0], style: /<w:ind [^>]*>/.exec(look)?.[0] };
    };
    expect(indents("running")).toEqual({ own: undefined, style: expect.stringContaining('w:firstLineChars="200"') });
    expect(indents("centred").own).toContain('w:firstLineChars="0"');
    expect(indents("listed").own).toContain('w:firstLineChars="0"');
    expect(indents("own").own).toContain('w:firstLineChars="0" w:firstLine="240"');
    expect(indents("characters").own).toContain('w:firstLineChars="600" w:firstLine="1260"');
    expect(indents("cell")).toEqual({ own: undefined, style: undefined });
    expect(indents("knowledge").style).toContain('w:leftChars="100"');
    expect(indents("knowledge").style).not.toContain("firstLineChars=\"200\"");
  });

  it("never prints words in the colour behind them, whatever the template", async () => {
    for (const layout of CHALKLEE_BUILTIN_LAYOUTS) {
      const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(chalkLeeLayoutSampleDocument(layout)), {}, reader));
      for (const file of ["word/document.xml", "word/styles.xml"]) {
        const written = await zip.file(file)!.async("string");
        expect(XMLValidator.validate(written)).toBe(true);
        // A filled table header is white by its table style, over the ground its first row's cells have of their own.
        for (const [drawn] of written.matchAll(/<w:tbl>(?:(?!<w:tbl>).)*?<\/w:tr>/gs)) if (drawn.includes('"ChalkLeeTableFilledHeader"'))
          for (const [cell] of drawn.matchAll(/<w:tc>.*?<\/w:tc>/gs)) expect(cell).toMatch(/<w:shd [^>]*w:fill="[\dA-F]{6}"/i);
        for (const [properties] of written.replace(/<w:style w:type="table" w:styleId="ChalkLeeTableFilledHeader">.*?<\/w:style>/s, "").matchAll(/<w:rPr>.*?<\/w:rPr>/gs)) {
          const ink = /<w:color w:val="(\w+)"/.exec(properties)?.[1], fill = /<w:shd [^>]*w:fill="(\w+)"/.exec(properties)?.[1];
          if (fill) expect(`${layout.name} ${ink} on ${fill}`).not.toBe(`${layout.name} ${fill} on ${fill}`);
          // White words need something dark behind them.
          if (ink === "FFFFFF") expect(`${layout.name} ${fill}`).toMatch(/ [\dA-F]{6}$/);
        }
      }
    }
  });

  it("carries a header's own look into Word: bold text between two lines", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    document.appearance.headerFooter = { header: { left: "{title}", style: { fontWeight: "bold", color: "#111111", rule: { style: "solid", widthPt: .75, color: "#111111", bothSides: true } } } };
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const header = await zip.file("word/header1.xml")!.async("string");
    expect(XMLValidator.validate(header)).toBe(true);
    expect(header).toContain('<w:pBdr><w:top w:val="single" w:sz="6" w:space="3" w:color="111111"/><w:bottom w:val="single" w:sz="6"');
    expect(header).toContain("<w:b/>");
  });

  it("writes question numbers as the paper does: the document's style, weight and colour, black until it chose one, a teacher's own label as written", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    document.appearance.questionNumbering = { style: "paren", color: "#0d74ce" };
    const own = question("q2");
    own.attrs.number = { mode: "fixed", label: "例1" };
    document.content.content.push(question("q1"), own);
    const written = async () => (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(await written()).toContain('<w:r><w:rPr><w:rStyle w:val="ChalkLeeLabel1"/><w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">(1)</w:t></w:r><w:r><w:tab/></w:r>');
    document.appearance.questionNumbering = { style: "paren" };
    const body = await written();
    expect(body).toContain('<w:r><w:rPr><w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">(1)</w:t></w:r><w:r><w:tab/></w:r>');
    expect(body).toContain('<w:t xml:space="preserve">例1</w:t>');
    expect(body).not.toContain("例1.");
  });

  it("starts a list where a stem's text starts, so only question numbers stand in the leftmost column", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    document.content.content.push({ ...paragraph("note", "答题前写好姓名"), attrs: { id: "note", listType: "ordered" } }, question("q1"));
    const body = async () => (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    const marker = 10.5 * 1.75;
    expect(await body()).toContain(`<w:ind w:left="${Math.round((18 + marker) * 20)}" w:hanging="${Math.round(marker * 20)}"/>`);
    expect(await body()).toContain('<w:t xml:space="preserve">1.</w:t><w:tab/>');
    // Wider numbers push the lists along with the stems.
    document.appearance.questionNumbering = { style: "paren" };
    expect(await body()).toContain(`<w:ind w:left="${Math.round((22 + marker) * 20)}"`);
  });

  it("keeps monetary amounts and unfinished equations intact next to editable titles in Word", async () => {
    const document = createEmptyChalkLeeDocument("分式");
    const subtitle = "金额 $5和$10，未写完 $$x^2$、$\\frac{1}$、$\\frac{1}{}$ 和 $\\sqrt{}$";
    document.appearance.cover = { subtitle };
    document.appearance.tableOfContents = { title: "分式化简$\\frac{x+1}{x-1}$" };
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("text");
    const [cover, contents] = body.split("<w:sectPr>");
    expect(cover).toContain(subtitle);
    expect(cover).not.toContain("<m:oMath>");
    expect(contents).toContain("<m:f>");
    expect(contents).not.toContain("\\frac");
  });

  it("exports only the complete equations next to prices and stray dollars in titles", async () => {
    const document = createEmptyChalkLeeDocument("练习");
    document.appearance.cover = { subtitle: "用$5买$x$支笔" };
    document.appearance.tableOfContents = { title: "未完 $x^2$$，再算$y^2$" };
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const [cover, contents] = (await zip.file("word/document.xml")!.async("text")).split("<w:sectPr>");
    expect(cover).toMatch(/用\$5买.*<m:oMath>.*>x<.*<\/m:oMath>.*支笔/s);
    expect(contents).toMatch(/未完 \$x\^2\$\$，再算.*<m:oMath>.*<m:sSup>.*>y<.*>2<.*<\/m:oMath>/s);
  });

  it("exports editable title equations on the cover, contents page and frames without changing the source", async () => {
    const document = createEmptyChalkLeeDocument("分数");
    const fraction = "\\frac{1}{2}";
    const q = question("q");
    q.attrs.title = "例 $" + fraction + "$";
    document.appearance.cover = { subtitle: "复习 \\(x^2\\)" };
    document.appearance.tableOfContents = { title: "目录 $y^2$" };
    document.appearance.boxStyles = { frame: { border: { style: "solid", widthPt: 1, color: "#111111" } } };
    document.appearance.styles = { version: 1, paragraphs: {}, categories: { "1": { boxStyleRef: "frame" } } };
    document.content.content = [
      { type: "heading", attrs: { id: "title", level: 1 }, content: [{ type: "mathInline", attrs: { latex: fraction } }] },
      { type: "box", attrs: { id: "note", styleRef: "frame", label: "认识 $" + fraction + "$" }, content: [paragraph("inside", "知识")] }, q
    ];
    const input = await archive(document);
    const original = structuredClone(input.document);
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(input, {}, reader));
    const body = await zip.file("word/document.xml")!.async("text");
    expect(XMLValidator.validate(body)).toBe(true);
    const [cover, contents, paper] = body.split("<w:sectPr>");
    expect(cover).toContain("<m:f>");
    expect(cover).toContain("<m:sSup>");
    expect(contents).toContain("<m:sSup>");
    expect(paper.match(/<m:f>/g)).toHaveLength(3);
    expect(body).not.toContain("\\frac");
    expect(input.document).toEqual(original);
  });

  it("puts a cover in a section of its own before the body, whose pages count from 1", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    document.content.content.push(paragraph("body", "正文第一段"));
    document.appearance.cover = { subtitle: "第一章 函数", author: "实验中学", style: { titleColor: "#ffffff", svg: '<svg><rect width="100%" height="100%" fill="#113264"/></svg>' } };
    const pictures: string[] = [];
    const bytes = await createChalkLeeDocx(await archive(document), {}, async (data, mediaType) => { pictures.push(mediaType); return reader(data); });
    const zip = await JSZip.loadAsync(bytes);
    const source = await zip.file("word/document.xml")!.async("text");
    expect(XMLValidator.validate(source)).toBe(true);
    const sections = source.split("<w:sectPr>");
    expect(sections).toHaveLength(3);
    // The cover's words and drawing come before its section ends; the body's section has the footer.
    expect(sections[0]).toContain("期中");
    expect(sections[0]).toContain("第一章 函数");
    expect(sections[0]).toContain("实验中学");
    expect(sections[0]).toContain('<w:color w:val="ffffff"/>');
    expect(sections[0]).not.toContain("正文第一段");
    expect(sections[1]).toContain('behindDoc="1"');
    expect(sections[1]).not.toContain("footerReference");
    expect(sections[2]).toContain("footerReference");
    expect(sections[2]).toContain('<w:pgNumType w:start="1"/>');
    expect(pictures).toEqual(["image/svg+xml"]);
    expect(await zip.file("word/footer1.xml")!.async("text")).toContain("SECTIONPAGES");
    const result = await parseDocx(bytes);
    expect(text(result)).toContain("正文第一段");
  });

  it("puts the contents in a section of its own as a Word contents field over the section headings", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    const heading = (id: string, level: 1 | 2 | 3, words: string) => ({ type: "heading" as const, attrs: { id, level }, content: [{ type: "text" as const, text: words }] });
    document.content.content = [heading("t", 1, "函数讲义"), heading("a", 2, "函数的概念"), heading("a1", 3, "定义域"), paragraph("body", "正文第一段")];
    document.appearance.headingNumbering = { style: "chinese" };
    document.appearance.tableOfContents = { style: { leader: "line" } };
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const zip = await JSZip.loadAsync(bytes);
    const source = await zip.file("word/document.xml")!.async("text");
    expect(XMLValidator.validate(source)).toBe(true);
    const sections = source.split("<w:sectPr>");
    expect(sections).toHaveLength(3);
    // Sections and subsections, not the document title; Word fills in its own page numbers.
    expect(sections[0]).toContain('TOC \\o "2-3" \\h \\z ');
    expect(sections[0]).toContain("一、函数的概念");
    expect(sections[0]).toContain("（一）定义域");
    expect(sections[0]).not.toContain("正文第一段");
    expect(sections[1]).not.toContain("footerReference");
    expect(sections[2]).toContain('<w:pgNumType w:start="1"/>');
    expect(await zip.file("word/footer1.xml")!.async("text")).toContain("SECTIONPAGES");
    expect(await zip.file("word/settings.xml")!.async("text")).toContain('<w:updateFields w:val="true"/>');
    const styles = await zip.file("word/styles.xml")!.async("text");
    expect(XMLValidator.validate(styles)).toBe(true);
    expect(styles).toContain('w:styleId="TOC2"');
    expect(styles).toContain('w:leader="underscore"');
    expect(text(await parseDocx(bytes))).toContain("正文第一段");
  });

  it("draws the contents' picture on the pages of the contents alone, its entries in their own sizes and rows", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    const heading = (id: string, level: 1 | 2 | 3, words: string) => ({ type: "heading" as const, attrs: { id, level }, content: [{ type: "text" as const, text: words }] });
    document.content.content = [heading("a", 1, "专题1 函数"), heading("a1", 2, "定义域"), heading("b", 1, "专题2 方程"), paragraph("body", "正文第一段")];
    document.appearance.headerFooter = {};
    document.appearance.tableOfContents = { style: { svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#e0f7fe"/></svg>', sideMarginPt: 99, rowHeightPt: 15.75, groupSpacePt: 16, indent: false, fontSizePt: 10.5, firstLevelColor: "#111111", accentColor: "#ed9043" } };
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
    const read = (path: string) => zip.file(path)!.async("text");
    const source = await read("word/document.xml"), relationships = await read("word/_rels/document.xml.rels"), styles = await read("word/styles.xml");
    const [contents, body] = source.split("<w:sectPr>").slice(1);
    const header = (section: string) => new RegExp(`Id="${/headerReference w:type="default" r:id="(\w+)"/.exec(section)![1]}"[^>]*Target="([^"]+)"`).exec(relationships)![1];
    const picture = await read(`word/${header(contents)}`);
    expect(XMLValidator.validate(picture)).toBe(true);
    expect(picture).toContain('r:embed="rId1"');
    expect(zip.file(`word/${/Target="([^"]+)"/.exec(await read(`word/_rels/${header(contents)}.rels`))![1]}`)).not.toBeNull();
    // Without a header of its own the body would go on with the contents'.
    expect(await read(`word/${header(body)}`)).not.toContain("<w:drawing>");
    expect(contents).toContain('w:left="1980"');
    const first = /<w:style [^>]*w:styleId="TOC1">.*?<\/w:style>/.exec(styles)![0], second = /<w:style [^>]*w:styleId="TOC2">.*?<\/w:style>/.exec(styles)![0];
    expect(first).toContain('w:before="320" w:after="0" w:line="315"');
    expect(first).toContain('<w:color w:val="111111"/><w:sz w:val="21"/>');
    expect(second).toContain('<w:ind w:left="0"');
  });

  it("lists formulas and pages in the contents, leaves out headings taken off it, and ends with the collected solutions", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    const heading = (id: string, level: 1 | 2 | 3, words: string, omitFromContents?: true) => ({ type: "heading" as const, attrs: { id, level, ...(omitFromContents ? { omitFromContents } : {}) }, content: [{ type: "text" as const, text: words }] });
    const formula = heading("a", 2, "函数 ");
    document.content.content = [heading("t", 1, "函数讲义"), { ...formula, content: [...formula.content, { type: "mathInline", attrs: { latex: "y=\\frac{k}{x}" } }] },
      question("q"), heading("b", 2, "课后作业", true), heading("b1", 3, "基础巩固")];
    document.appearance.tableOfContents = {};
    const bytes = await createChalkLeeDocx(await archive(document), { solutionPlacement: "end" }, reader, { a: 1, [DOCX_SOLUTIONS_ID]: 7 });
    const zip = await JSZip.loadAsync(bytes), source = await zip.file("word/document.xml")!.async("text"), styles = await zip.file("word/styles.xml")!.async("text");
    expect(XMLValidator.validate(source)).toBe(true);
    expect(XMLValidator.validate(styles)).toBe(true);
    const [contents, body] = source.split("<w:sectPr>");
    const rows = contents.split("</w:p>").filter(row => row.includes("<w:hyperlink"));
    // Each in the style Word sets its level in, leading to its heading, with the page it is on.
    expect(rows.map(row => [/w:pStyle w:val="(\w+)"/.exec(row)![1], /PAGEREF (\w+) .*?"separate"\/><\/w:r><w:r>.*?>(\d+)<\/w:t>/.exec(row)![2]])).toEqual([["TOC2", "1"], ["TOC2", "7"]]);
    expect(rows[0]).toContain("<m:f>");
    expect(rows[1]).toContain("参考答案");
    for (const row of rows) expect(body).toContain(`w:name="${/w:anchor="(\w+)"/.exec(row)![1]}"`);
    // Word lists what is in its heading styles, so those left out are in styles of their own.
    for (const name of ["Heading2Unlisted", "Heading3Unlisted"]) { expect(body).toContain(`w:val="${name}"`); expect(styles).toContain(`w:styleId="${name}"`); }
    expect(contents).not.toContain("课后作业");
    expect(contents).not.toContain("基础巩固");
  });

  it("writes letters set in the Chinese face by the name of the face they stand in", async () => {
    const same = "ChalkLee Same As Chinese", face = (letters: string, chinese: string) => `<w:rFonts w:ascii="${letters}" w:hAnsi="${letters}" w:eastAsia="${chinese}"/>`;
    const span = (text: string, fontFamily: string) => ({ type: "text" as const, text, marks: [{ type: "textStyle" as const, attrs: { fontFamily } }] });
    const exported = async (fontFamilies: string[], css?: string) => {
      const document = createEmptyChalkLeeDocument("语文");
      document.appearance.body.fontFamilies = fontFamilies;
      if (css) document.appearance.design = { name: "标题", css };
      document.content.content = [
        { type: "paragraph", attrs: { id: "p" }, content: [span("2024", `${same}, Heiti SC, SimHei, sans-serif`), span("2025", same), span("第3课", "STFangsong, FangSong, serif")] },
        { type: "heading", attrs: { id: "h", level: 2 }, content: [span("2026", same)] }
      ];
      const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader));
      const [body, styles] = await Promise.all(["word/document.xml", "word/styles.xml"].map(name => zip.file(name)!.async("text")));
      expect(body + styles).not.toContain(same);
      return { styles, run: (text: string) => /<w:rFonts[^>]*>/.exec(body.split("<w:r>").find(run => run.includes(`>${text}<`))!)?.[0] };
    };
    const times = await exported(["Times New Roman", "Kaiti SC", "KaiTi", "serif"], 'h2 { font-family: "Heiti SC", sans-serif; }');
    expect(times.styles).toContain(face("Times New Roman", "楷体"));
    expect(times.run("2024")).toBe(face("黑体", "黑体"));
    // Alone, it is the Chinese face of the paragraph: the body's, or the heading's own.
    expect(times.run("2025")).toBe('<w:rFonts w:ascii="楷体" w:hAnsi="楷体"/>');
    expect(times.run("2026")).toBe('<w:rFonts w:ascii="黑体" w:hAnsi="黑体"/>');
    expect(times.run("第3课")).toBe('<w:rFonts w:eastAsia="仿宋"/>');
    // For the whole document, letters go with every Chinese face named after.
    const whole = await exported([same, "Kaiti SC", "KaiTi", "serif"], 'h2 { font-family: "Heiti SC", sans-serif; }');
    expect(whole.styles).toContain(face("楷体", "楷体"));
    expect(whole.styles).toContain(face("黑体", "黑体"));
    expect(whole.run("第3课")).toBe(face("仿宋", "仿宋"));
  });

  it("writes separate Latin and Chinese default and inline fonts into Word XML", async () => {
    const document = createEmptyChalkLeeDocument("语文");
    document.appearance.body.fontFamilies = ["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", "serif"];
    document.content.content = [
      {
        type: "paragraph",
        attrs: { id: "p-fonts" },
        content: [
          { type: "text", text: "CM", marks: [{ type: "textStyle", attrs: { fontFamily: "KaTeX_Main, serif" } }] },
          { type: "text", text: "楷体123", marks: [{ type: "textStyle", attrs: { fontFamily: "KaTeX_Main, Kaiti SC, KaiTi, STKaiti, serif" } }] },
          { type: "text", text: "纯宋体", marks: [{ type: "textStyle", attrs: { fontFamily: "Songti SC, SimSun, Noto Serif CJK SC, serif" } }] },
          { type: "text", text: "Arial", marks: [{ type: "textStyle", attrs: { fontFamily: "Arial, Liberation Sans, sans-serif" } }] },
          { type: "text", text: "文楷", marks: [{ type: "textStyle", attrs: { fontFamily: "LXGW WenKai" } }] },
          { type: "text", text: "中宋", marks: [{ type: "textStyle", attrs: { fontFamily: "stzhongsong" } }] }
        ]
      }
    ];
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const zip = await JSZip.loadAsync(bytes);
    const styles = await zip.file("word/styles.xml")!.async("text");
    const body = await zip.file("word/document.xml")!.async("text");
    expect(XMLValidator.validate(styles)).toBe(true);
    expect(XMLValidator.validate(body)).toBe(true);
    expect(styles).toContain('<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="楷体"/>');
    expect(body).toContain('<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>');
    expect(body).toContain('<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="楷体"/>');
    // 宋体 alone sets the Chinese text; the letters keep Times New Roman, as on the paper.
    expect(body).toContain('<w:rFonts w:eastAsia="宋体"/>');
    expect(body).toContain('<w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>');
    // Named as Word names it, however the CSS spells it.
    expect(body).toContain('<w:rFonts w:eastAsia="华文中宋"/>');
    // 霞鹜文楷, named in Latin letters, is a Chinese face too and sets the Chinese text alone, as in Word.
    expect(body).toContain('<w:rFonts w:eastAsia="LXGW WenKai"/>');
    expect(body).not.toContain("KaTeX_Main");
    expect(body).not.toContain("Songti SC");
    expect(body).not.toContain("Liberation Sans");
  });

  it("exports borderless layout tables without grid rules and checkbox options with trailing squares", async () => {
    const document = createEmptyChalkLeeDocument("小学一年级数学");
    const row = (id: string, cells: string[]) => ({
      type: "tableRow" as const,
      attrs: { id },
      content: cells.map((value, index) => ({ type: "tableCell" as const, attrs: { id: `${id}-${index}` }, content: [paragraph(`${id}-${index}-p`, value)] }))
    });
    document.content.content.push(
      { type: "table", attrs: { id: "calc-grid", borderless: true }, content: [row("r1", ["10-4=", "2+5=", "6-1="])] },
      {
        type: "question",
        attrs: { id: "q-check", number: { mode: "fixed", label: "1" } },
        content: [
          { type: "questionStem", attrs: { id: "q-check-stem" }, content: [paragraph("q-check-p", "估一估，大盒最多能装多少个球？")] },
          {
            type: "optionGroup",
            attrs: { id: "q-check-opts", layout: "auto", styleRef: "option.checkbox" },
            content: ["5个", "7个", "10个"].map((labelText, index) => ({
              type: "option" as const,
              attrs: { id: `opt-${index}`, label: String.fromCharCode(65 + index) },
              content: [paragraph(`opt-${index}-p`, labelText)]
            }))
          }
        ]
      }
    );
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const body = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("text");
    expect(XMLValidator.validate(body)).toBe(true);
    expect(body).toContain('<w:top w:val="nil"/>');
    const plain = text(await parseDocx(bytes));
    expect(plain).toContain("5个 □");
    expect(plain).toContain("7个 □");
    expect(plain).toContain("10个 □");
    expect(plain).not.toContain("A. 5个");
  });

  it("exports answer boxes as bordered cells and an empty answer circle as ○", async () => {
    const document = createEmptyChalkLeeDocument("比较大小");
    document.content.content.push({ type: "paragraph", attrs: { id: "row" }, content: [
      { type: "blank", attrs: { id: "box", shape: "box" } }, { type: "text", text: "+3=7　10+0" },
      { type: "blank", attrs: { id: "circle", shape: "circle" } }, { type: "text", text: "10−0" }] });
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const body = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("text");
    expect(XMLValidator.validate(body)).toBe(true);
    expect(body).toContain('<w:bdr w:val="single"');
    expect(text(await parseDocx(bytes))).toContain("○10−0");
  });

  it("sets choices in rows at tab stops, as many to a row as fit in Word, never in a table", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    const choices = (id: string, values: string[]): ChalkLeeQuestionNode => ({ ...question(id), content: [question(id).content[0],
      { type: "optionGroup", attrs: { id: `${id}-options` }, content: values.map((value, index) => ({ type: "option" as const, attrs: { id: `${id}-${index}`, label: "ABCD"[index] }, content: [paragraph(`${id}-${index}-p`, value)] })) }] } as ChalkLeeQuestionNode);
    document.content.content.push(choices("short", ["甲", "乙", "丙", "丁"]), choices("long", ["函数值随自变量的增大而减小", "图象经过第二、四象限", "比例系数是 2", "图象不经过原点"]),
      choices("longer", ["当自变量增大时函数值随之减小并且图象经过第二四象限", "乙", "丙", "丁"]));
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const body = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string");
    expect(body).not.toContain("<w:tbl>");
    const lines = text(await parseDocx(bytes)).split("\n");
    expect(lines).toContain("A. 甲\tB. 乙\tC. 丙\tD. 丁");
    expect(lines).toContain("A. 函数值随自变量的增大而减小\tB. 图象经过第二、四象限");
    expect(lines).toContain("A. 当自变量增大时函数值随之减小并且图象经过第二四象限");
    // Each row is a paragraph of the choices' own style, its tab stops at the columns' starts.
    expect(body.match(/<w:pStyle w:val="ChalkLeeOption"\/>/g)).toHaveLength(1 + 2 + 4);
    expect(await (await JSZip.loadAsync(bytes)).file("word/styles.xml")!.async("string")).toContain('<w:name w:val="选项"/>');
  });

  it("fits choices beside a stem picture, then clears the picture before the answer", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    const wrapped = question("q1");
    wrapped.content[0] = { type: "questionStem", attrs: { id: "q1-stem" }, content: [paragraph("q1-p", "如图，正比例函数的图象经过点 A"),
      { type: "image", attrs: { id: "float", assetId: "picture", widthPt: 100, layout: "wrap-right" } }, paragraph("q1-p2", "下列说法正确的是")] };
    const last = question("q2");
    last.content[0] = { type: "questionStem", attrs: { id: "q2-stem" }, content: [paragraph("q2-p", "观察下图"), { type: "image", attrs: { id: "alone", assetId: "picture", widthPt: 100, layout: "wrap-left" } }] };
    document.content.content.push(wrapped, last);
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    // Anchored in the words after it, at the column's right, with square wrapping.
    expect(body).toMatch(/<wp:anchor [^>]*>.*<wp:align>right<\/wp:align>.*<wp:wrapSquare wrapText="left"\/>.*<\/wp:anchor><\/w:drawing><\/w:r><w:r><w:t xml:space="preserve">下列说法正确的是/s);
    // Reserve the picture and 12pt of breathing room, keeping both choices in the remaining width.
    expect(body).toContain('下列说法正确的是</w:t></w:r></w:p>');
    expect(body).toContain('<w:ind w:left="360" w:right="2240"/>');
    expect(body).toContain('乙</w:t></w:r><w:r><w:br w:type="textWrapping" w:clear="all"/></w:r></w:p>');
    // With no words after it, the picture stands at its side in a line of its own.
    expect(body.match(/<wp:anchor /g)).toHaveLength(1);
    expect(body).toContain('<w:ind w:left="360"/></w:pPr><w:r><w:drawing><wp:inline');
  });

  it("lets a picture placed free of its question reach the choices and the next question without clearing it", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    const free = question("q1");
    free.content[0] = { type: "questionStem", attrs: { id: "q1-stem" }, content: [paragraph("q1-p", "如图，正比例函数的图象经过点 A"),
      { type: "image", attrs: { id: "float", assetId: "picture", widthPt: 100, layout: "wrap-right", offsetYPt: 20, freeFloat: true } }] };
    document.content.content.push(free, question("q2"));
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    // Held by the first row of choices, 20pt down, at the column's right; nothing after it waits for its end.
    expect(body).toMatch(/<w:pStyle w:val="ChalkLeeOption"\/>.*?<wp:anchor [^>]*>.*<wp:posOffset>254000<\/wp:posOffset>.*<wp:wrapSquare wrapText="left"\/>/s);
    expect(body).not.toContain('w:clear="all"');
  });

  it("exports a stem picture once at its analysis, its student placement or the end of the visible question", async () => {
    const document = createEmptyChalkLeeDocument("试卷");
    const q = question("q1");
    const attrs = { id: "fig", assetId: "picture", widthPt: 100, layout: "wrap-right", freeFloat: true,
      pictureAnchor: { blockId: "q1-analysis-p", offsetPt: 4, side: "right", insetPt: 0 } } as const;
    q.content[0] = { type: "questionStem", attrs: { id: "q1-stem" }, content: [paragraph("q1-p", "如图所示"), { type: "image", attrs }] };
    document.content.content.push(q, question("q2"));
    const output = async (options: DocxExportOptions) => {
      const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), options, reader))).file("word/document.xml")!.async("string");
      expect(XMLValidator.validate(body)).toBe(true);
      expect(body.match(/<wp:anchor /g)).toHaveLength(1);
      return body;
    };
    const teacher = await output({});
    expect(teacher.indexOf("<wp:anchor ")).toBeGreaterThan(teacher.indexOf("正确答案甲"));
    expect(teacher).toMatch(/<wp:posOffset>50800<.*推理过程乙/s);
    const student = { answers: false, analysis: false };
    const fallback = await output(student);
    expect(fallback.indexOf("<wp:anchor ")).toBeGreaterThan(fallback.indexOf("乙"));
    expect(fallback.indexOf("<wp:anchor ")).toBeLessThan(fallback.indexOf("选择正确的结果"));
    Object.assign(attrs, { studentAnchor: { blockId: "q1-p", offsetPt: 3, side: "left", insetPt: 0 } });
    const moved = await output(student);
    expect(moved.indexOf("<wp:anchor ")).toBeLessThan(moved.indexOf("如图所示"));
    expect(moved).toMatch(/<wp:posOffset>38100<.*wrapText="right"/s);
  });

  it("starts a picture placed beside the question before its own at that question's first line", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    const lifted = question("q2");
    lifted.content[0] = { type: "questionStem", attrs: { id: "q2-stem" }, content: [paragraph("q2-p", "如图，下列说法正确的是"),
      { type: "image", attrs: { id: "float", assetId: "picture", widthPt: 100, layout: "wrap-right", offsetYPt: 12, freeFloat: true, besideQuestionId: "q1" } }] };
    document.content.content.push(question("q1"), lifted);
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    // One picture, held by the first question's first paragraph, 12pt below its top.
    expect(body.match(/<wp:anchor /g)).toHaveLength(1);
    const first = body.slice(0, body.indexOf("下列说法"));
    expect(first).toMatch(/<wp:anchor [^>]*>.*<wp:posOffset>152400<\/wp:posOffset>.*<wp:wrapSquare wrapText="left"\/>/s);
    expect(body).not.toContain('w:clear="all"');
    // Once another block comes between, it is drawn in its own question again.
    document.content.content.splice(1, 0, { type: "paragraph", attrs: { id: "between" }, content: [{ type: "text", text: "隔开" }] } as any);
    const apart = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(apart.indexOf("<wp:anchor ")).toBeGreaterThan(apart.indexOf("隔开"));
  });

  it("lets a group's material picture placed free reach its subquestions without clearing it", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    document.content.content.push({ type: "questionGroup", attrs: { id: "g", number: { mode: "auto" } }, content: [
      { type: "questionMaterial", attrs: { id: "m" }, content: [paragraph("m-p", "如图，在正方形网格中"),
        { type: "image", attrs: { id: "float", assetId: "picture", widthPt: 100, layout: "wrap-right", offsetYPt: 10, freeFloat: true } }] },
      { type: "subQuestionList", attrs: { id: "list" }, content: [question("s1"), question("s2")] }] } as any);
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    expect(body).toMatch(/<wp:anchor [^>]*>.*<wp:posOffset>127000<\/wp:posOffset>.*<wp:wrapSquare wrapText="left"\/>/s);
    expect(body).not.toContain('w:clear="all"');
  });

  it("keeps the stem with its number, adjusts the option tabs for a left picture and clears a wide picture first", async () => {
    const document = createEmptyChalkLeeDocument("配图选择题");
    for (const [id, widthPt] of [["small", 84], ["large", 250]] as const) {
      const node = question(id);
      node.content[0] = { type: "questionStem", attrs: { id: id + "-stem" }, content: [
        { type: "image", attrs: { id: id + "-pic", assetId: "picture", widthPt, insetPt: 12, layout: "wrap-left" } },
        paragraph(id + "-p", id === "small" ? "如图所示" : "观察大图")
      ] };
      document.content.content.push(node);
    }
    const bytes = await createChalkLeeDocx(await archive(document), {}, reader);
    const body = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    expect(text(await parseDocx(bytes))).toContain("1.\t如图所示");
    expect(body).toContain('观察大图</w:t></w:r><w:r><w:br w:type="textWrapping" w:clear="all"/>');
    const rows = body.split("<w:p>").filter(row => row.includes('<w:pStyle w:val="ChalkLeeOption"/>'));
    expect(rows[0]).toContain('<w:ind w:left="2520"/>');
    expect(rows[1]).toContain('<w:ind w:left="360"/>');
    const tab = (row: string) => Number(row.match(/<w:tab w:val="left" w:pos="(\d+)"/)?.[1]);
    expect(tab(rows[0]) - tab(rows[1])).toBe(1080);
  });

  it("carries picture offsets into a Word anchor and an editable standalone paragraph", async () => {
    const document = createEmptyChalkLeeDocument("配图");
    document.content.content.push(
      { type: "image", attrs: { id: "float", assetId: "picture", widthPt: 100, layout: "wrap-left", insetPt: 32, offsetYPt: 14 } },
      paragraph("words", "读图并回答。"),
      { type: "image", attrs: { id: "block", assetId: "picture", widthPt: 90, layout: "block", textAlign: "right", insetPt: 26, offsetYPt: 18 } }
    );
    const body = await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), {}, reader))).file("word/document.xml")!.async("string");
    expect(XMLValidator.validate(body)).toBe(true);
    expect(body).toContain('<wp:positionH relativeFrom="column"><wp:posOffset>406400</wp:posOffset>');
    expect(body).toContain('<wp:positionV relativeFrom="paragraph"><wp:posOffset>177800</wp:posOffset>');
    expect(body).toContain('<w:spacing w:before="360"/><w:ind w:right="520"/><w:jc w:val="right"/>');
  });

  it("puts two questions' paired pictures in one row after the second's choices, each captioned with its question", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    const paired = (id: string) => {
      const node = question(id);
      node.content[0] = { type: "questionStem", attrs: { id: `${id}-stem` }, content: [paragraph(`${id}-p`, "选择正确的结果"), { type: "image", attrs: { id: `${id}-image`, assetId: "picture", widthPt: 80, imagePairId: "pair" } }] };
      return node;
    };
    const plain = question("q3");
    plain.content[0] = { type: "questionStem", attrs: { id: "q3-stem" }, content: [paragraph("q3-p", "观察下面两幅图"),
      { type: "image", attrs: { id: "row-a", assetId: "picture", widthPt: 80 } }, { type: "image", attrs: { id: "row-b", assetId: "picture", widthPt: 80 } }] };
    document.content.content.push(paired("q1"), paired("q2"), plain);
    const bytes = await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader);
    const lines = text(await parseDocx(bytes)).split("\n");
    // The second question's choices, then the row, then the captions, as Word papers name a question's picture.
    expect(lines.slice(lines.indexOf("2.\t选择正确的结果"))).toEqual(["2.\t选择正确的结果", "A. 甲\tB. 乙", "\t\t", "\t第1题图\t第2题图", "3.\t观察下面两幅图", " ", "A. 甲\tB. 乙"]);
    const body = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string");
    expect(body).toContain('<w:tab w:val="center"');
    // Plain pictures that fit side by side share one centred line, as on the paper.
    expect(body).toMatch(/<w:jc w:val="center"\/><\/w:pPr><w:r><w:drawing>(?:(?!<\/w:p>).)*<\/w:drawing><\/w:r><w:r><w:rPr><w:spacing [^>]*\/><\/w:rPr><w:t xml:space="preserve"> <\/w:t><\/w:r><w:r><w:drawing>/s);
  });

  it("lines up the pictures of three questions in one row after the last's choices, each in its third of the line", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    const paired = (id: string) => {
      const node = question(id);
      node.content[0] = { type: "questionStem", attrs: { id: `${id}-stem` }, content: [paragraph(`${id}-p`, "选择正确的结果"), { type: "image", attrs: { id: `${id}-image`, assetId: "picture", widthPt: 240, imagePairId: "row" } }] };
      return node;
    };
    document.content.content.push(paired("q1"), paired("q2"), paired("q3"));
    const bytes = await createChalkLeeDocx(await archive(document), { answers: false, analysis: false }, reader);
    const lines = text(await parseDocx(bytes)).split("\n");
    expect(lines.slice(lines.indexOf("3.\t选择正确的结果"))).toEqual(["3.\t选择正确的结果", "A. 甲\tB. 乙", "\t\t\t", "\t第1题图\t第2题图\t第3题图"]);
    const body = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string");
    expect(body.match(/<w:tab w:val="center" w:pos="\d+"\/>/g)).toHaveLength(6);
    // Each picture shrinks to fit its third of the line.
    const widths = [...body.matchAll(/<wp:inline [^>]*><wp:extent cx="(\d+)"/g)].map(match => Number(match[1]) / 12700);
    expect(widths).toHaveLength(3);
    for (const width of widths) expect(width).toBeLessThan(150);
  });

  it("puts a cloze question's number before its choices and labels ChalkLee AI's answers as it wrote them", async () => {
    const document = createEmptyChalkLeeDocument("完形");
    const cloze = question("c1");
    cloze.attrs.sourceBlankId = "gap";
    cloze.content[0] = { type: "questionStem", attrs: { id: "c1-stem" }, content: [{ type: "paragraph", attrs: { id: "c1-empty" }, content: [] }] };
    (cloze.content[2] as any).attrs = { id: "c1-answer", origin: "ai" };
    document.content.content.push({ type: "questionGroup", attrs: { id: "passage", number: { mode: "none" } }, content: [
      { type: "questionMaterial", attrs: { id: "m" }, content: [{ type: "paragraph", attrs: { id: "m-p" }, content: [{ type: "text", text: "It's " }, { type: "blank", attrs: { id: "gap", label: "1", widthPt: 60 } }, { type: "text", text: " to blind boxes." }] }] },
      { type: "subQuestionList", attrs: { id: "list" }, content: [cloze] }] });
    const lines = text(await parseDocx(await createChalkLeeDocx(await archive(document), { analysis: false }, reader))).split("\n");
    // A fill-in line in underscores, its number in it, as Word papers write one.
    expect(lines).toContain("It's _____1_____ to blind boxes.");
    expect(lines).toContain("(1)\tA. 甲\tB. 乙");
    expect(lines).toContain("【答案（AI）】(1) 正确答案甲");
    // The teacher's paper put out without the marks, for others to read.
    const unmarked = text(await parseDocx(await createChalkLeeDocx(await archive(document), { analysis: false, aiMarks: false }, reader)));
    expect(unmarked).toContain("【答案】(1) 正确答案甲");
    expect(unmarked).not.toContain("（AI）");
  });

  it("lists a question a numbered box names by the box's title among the solutions at the end", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.appearance.boxStyles = { numbered: { border: { color: "#1d4e89", style: "solid", widthPt: .8 }, frame: { label: "例", numbered: true } } };
    document.content.content.push({ type: "box", attrs: { id: "box_a", styleRef: "numbered" }, content: [question("a")] } as never, question("b"));
    const lines = text(await parseDocx(await createChalkLeeDocx(await archive(document), { solutionPlacement: "end" }, reader))).split("\n");
    expect(lines).toContain("例1\t【答案】正确答案甲");
    expect(lines).toContain("1.\t【答案】正确答案甲");
    expect(lines.join("\n")).not.toContain("0.");
  });

  it("writes a current Word document: settings, languages and the document's title", async () => {
    const zip = await JSZip.loadAsync(await createChalkLeeDocx(await archive(createEmptyChalkLeeDocument("数学 <期中>")), {}, reader));
    const settings = await zip.file("word/settings.xml")!.async("string"), styles = await zip.file("word/styles.xml")!.async("string");
    for (const part of [settings, styles, await zip.file("docProps/core.xml")!.async("string")]) expect(XMLValidator.validate(part)).toBe(true);
    expect(settings).toContain('w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"');
    expect(styles).toContain('<w:lang w:val="en-US" w:eastAsia="zh-CN"');
    expect(await zip.file("docProps/core.xml")!.async("string")).toContain("<dc:title>数学 &lt;期中&gt;</dc:title>");
    expect(await zip.file("[Content_Types].xml")!.async("string")).toContain('PartName="/word/settings.xml"');
  });

  it("leaves a student version's worked questions room to write in where the document holds none", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    document.content.content.push({ type: "heading", attrs: { id: "h", level: 2 }, content: [{ type: "text", text: "三、解答题" }] }, {
      type: "question", attrs: { id: "worked", number: { mode: "auto" } }, content: [
        { type: "questionStem", attrs: { id: "worked-stem" }, content: [paragraph("worked-p", "解方程：2x+1=5。")] },
        { type: "questionAnswer", attrs: { id: "worked-answer" }, content: [paragraph("worked-a", "x=2")] }
      ]
    });
    const rows = async (options: DocxExportOptions) => (await (await JSZip.loadAsync(await createChalkLeeDocx(await archive(document), options, reader)))
      .file("word/document.xml")!.async("string")).match(/<w:p[ >]/g)!.length;
    const teacher = await rows({}), student = await rows({ answers: false, analysis: false, answerSpace: true });
    expect(student - teacher).toBeGreaterThanOrEqual(6 - 2);
    expect(await rows({ answers: false, analysis: false, answerSpace: false })).toBeLessThan(teacher);
  });
});
