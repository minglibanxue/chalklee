import { describe, expect, it, vi } from "vitest";
import type { ImportUnit } from "../../shared/conversion/types";
import type { ImportTranscript } from "./transcript";
vi.mock("./cropImage", () => ({ cropImportImage: (image: string) => image }));
vi.mock("./model", () => ({ runImportAgent: vi.fn() }));
vi.mock("./pdfUnderlineCrops", () => ({ pdfUnderlineBoxes: vi.fn(() => []), pdfTextUnderlineBoxes: vi.fn(() => []) }));
import { pdfTextUnderlineBoxes, pdfUnderlineBoxes } from "./pdfUnderlineCrops";
import { runImportAgent } from "./model";
import { applyPdfTextChecks, applyScannedTextEdits, checkPdfTranscriptText, closestPrintedLine, pdfChangedDigits, pdfMissingBlankLines, pdfMissingPrintedLines, pdfMissingWords, restorePrintedCharacters, pdfMissingTextLines, pdfTextConflicts } from "./pdfTextFidelity";
const unit = (text: string): ImportUnit => ({ id: "page_1", page: 1, label: "第1页", blocks: [], images: [{ id: "page_1", dataUrl: "source", widthPt: 600, heightPt: 800 }],
  pdfText: { candidate: true, reason: "", blocks: [], omittedMargins: [], lines: [{ ref: "line_1", text, box: [80, 200, 800, 20] }] } });
const transcript = (markdown: string): ImportTranscript => ({ markdown, figures: [], uncertainties: [], warnings: [] });
const decisions = (source: string) => JSON.stringify({ checks: [{ id: "text_1", source }] });

describe("source image verification of native/OCR differences", () => {
  it("sends a reading that skipped a whole question back to the page, naming the lines", async () => {
    const texts = ["23. What bad effects may AI bring to children?", "A. They may find it hard to use AI tools.", "24. What does the underlined phrase mean?",
      "A. To exchange true feelings.", "25. Which is the best title of the passage?", "A. Ways for Teenagers to Use AI Wisely",
      "B. Teenagers' Increasing Dependence on AI", "第二节 阅读下面短文，并从方框里的句子中选择"];
    const page = unit("");
    page.pdfText!.lines = texts.map((text, index) => ({ ref: `line_${index + 1}`, text, box: [80, 200 + index * 30, 800, 20] }));
    const skipped = transcript([...texts.slice(0, 4), texts[7]].join("\n"));
    expect(pdfMissingTextLines(page, skipped)).toEqual([texts.slice(4, 7).join(" / ")]);
    await expect(checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, skipped, page, new AbortController().signal)).rejects.toThrow(/漏掉了原稿文字层中的整行内容.*25\. Which is the best title/);
    // A text layer kept off the page for its drawn lines still shows what the reading skipped; a garbled one does not.
    const rejected = { ...page, pdfText: { ...page.pdfText!, candidate: false } };
    await expect(checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, skipped, rejected, new AbortController().signal)).rejects.toThrow(/25\. Which is the best title/);
    const garbled = { ...rejected, pdfText: { ...rejected.pdfText, lines: rejected.pdfText.lines.map(line => ({ ...line, text: line.text.replace(/[A-Za-z]/g, "Ꮖ").replace(/\p{Script=Han}/gu, "□") })) } };
    expect(pdfMissingTextLines(garbled, skipped)).toEqual([]);
    // Labels inside a figure stay in the picture, and a formula's scattered pieces read differently.
    const figured = { ...skipped, figures: [{ id: "figure_1", crop: [60, 310, 900, 100] }] } as unknown as ImportTranscript;
    expect(pdfMissingTextLines(page, figured)).toEqual([]);
    page.pdfText!.lines = [...page.pdfText!.lines.slice(0, 4), { ref: "f1", text: "𝑃 = 𝑊 / 𝑡 = 20×3600 kW", box: [80, 320, 800, 20] }, { ref: "f2", text: "𝐼 = 𝑃 / 𝑈 = 1.2×10 6 𝑊 / 2400𝐴", box: [80, 350, 800, 20] }];
    expect(pdfMissingTextLines(page, skipped)).toEqual([]);
    // A table's rows read straight across its cells by the text layer, and cell by cell by the reading, are all there.
    const cells = [["Can clean rooms, wake you up in", "the morning, and remind you of", "your plans for the day."], ["Teaches maths, science, and", "languages through fun games;", "answers questions any time."],
      ["Designed for the elderly; can call", "for help and remind them to", "take medicine on time."]];
    const table = `| Robot A | Robot B | Robot C |\n| --- | --- | --- |\n| ${cells.map(cell => cell.join(" ")).join(" | ")} |`;
    page.pdfText!.lines = [...texts.slice(0, 4).map((text, index) => ({ ref: `before_${index}`, text, box: [80, 100 + index * 30, 800, 20] as [number, number, number, number] })),
      ...cells[0].map((_, row) => ({ ref: `row_${row}`, text: cells.map(cell => cell[row]).join(" "), box: [80, 250 + row * 30, 800, 20] as [number, number, number, number] })),
      ...texts.slice(4, 7).map((text, index) => ({ ref: `after_${index}`, text, box: [80, 350 + index * 30, 800, 20] as [number, number, number, number] }))];
    expect(pdfMissingTextLines(page, transcript([...texts.slice(0, 4), table, ...texts.slice(4, 7)].join("\n")))).toEqual([]);
    // Lines skipped after it are still found.
    expect(pdfMissingTextLines(page, transcript([...texts.slice(0, 4), table].join("\n")))).toEqual([texts.slice(4, 7).join(" / ")]);
    // Prices in its cells are words, not one formula from the first "$" to the next.
    const priced = "| Robot A | Robot B | Robot C |\n| --- | --- | --- |\n| " + cells.map((cell, index) => "Price:$" + (index + 2) + ",999<br>" + cell.join("<br>")).join(" | ") + " |";
    expect(pdfMissingTextLines(page, transcript([...texts.slice(0, 4), priced, ...texts.slice(4, 7)].join("\n")))).toEqual([]);
  });

  it("uses a source line to correct a repeated formula without changing its other occurrence", () => {
    const original = transcript("$O=90$\n\n$O=90$\nA. one");
    expect(applyScannedTextEdits(original, JSON.stringify({ edits: [{ line: 3, before: "$O=90$", after: "$\\angle O=90$" }] })).markdown)
      .toBe("$O=90$\n\n$\\angle O=90$\nA. one");
    for (const edit of [
      { line: 2, before: "$O=90$", after: "$X=90$" },
      { line: 9, before: "$O=90$", after: "$X=90$" },
      { line: 4, before: "A. one", after: "B. one" },
      { before: "$O=90$", after: "$X=90$" }
    ]) expect(() => applyScannedTextEdits(original, JSON.stringify({ edits: [edit] }))).toThrow();
    expect(original.markdown).toBe("$O=90$\n\n$O=90$\nA. one");
  });
  it("ignores unchanged suggestions even when the quoted source repeats", () => {
    const original = transcript("same\n\nsame");
    expect(applyScannedTextEdits(original, JSON.stringify({ edits: [{ before: "same", after: "same" }] }))).toEqual(original);
  });
  it("rejects HTML emphasis inside a formula even when a patch only quotes its numerator", () => {
    const original = transcript("1. $\\frac{ER}{PQ}=\\frac{FR}{DO}$，保留说明。");
    expect(() => applyScannedTextEdits(original, JSON.stringify({ edits: [{ before: "ER", after: "<u>ER</u>" }] }))).toThrow(/公式内部/);
    expect(applyScannedTextEdits(original, JSON.stringify({ edits: [{ before: "保留说明", after: "<u>保留说明</u>" }] })).markdown)
      .toBe("1. $\\frac{ER}{PQ}=\\frac{FR}{DO}$，<u>保留说明</u>。");
    expect(applyScannedTextEdits(original, JSON.stringify({ edits: [{ before: "ER", after: "\\underline{ER}" }] })).markdown)
      .toContain("\\frac{\\underline{ER}}{PQ}");
  });
  it("checks printed credit names independently without changing body text", async () => {
    const page = { ...unit(""), pdfText: undefined };
    const original = transcript("命题人：陈青\n审题人：林明\n1. 保留原题。");
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce('{"edits":[]}')
      .mockResolvedValueOnce('{"tiles":["detail_tile_1"]}')
      .mockResolvedValueOnce(JSON.stringify({ edits: [{ before: "命题人：陈青", after: "命题人：陈菁" }] }))
      .mockResolvedValueOnce('{"checks":[{"id":"edit_1","supported":true}]}');
    expect((await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, original, page, new AbortController().signal)).markdown)
      .toBe("命题人：陈菁\n审题人：林明\n1. 保留原题。");
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce('{"edits":[]}')
      .mockResolvedValueOnce('{"tiles":["detail_tile_1"]}')
      .mockResolvedValueOnce(JSON.stringify({ edits: [{ before: "保留原题", after: "修改原题" }] }));
    // Any other change is not made, not even offered to be confirmed, and its line is pointed out.
    const lines: string[] = [];
    expect(await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, original, page, new AbortController().signal, undefined, undefined, line => lines.push(line))).toEqual(original);
    expect(lines).toEqual(["1. 保留原题。"]);
    expect(runImportAgent).toHaveBeenCalledTimes(3);
  });
  it("restores only independently confirmed separators in circled-number choices", async () => {
    const page = { ...unit(""), pdfText: undefined };
    const original = transcript("9. Choose the structure.\nA. ①②③④\nB. ①②③④");
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce('{"edits":[]}')
      .mockResolvedValueOnce('{"tiles":["detail_tile_1"]}')
      .mockResolvedValueOnce(JSON.stringify({ edits: [{ before: "A. ①②③④", after: "A. ①\\②③\\④" }] }))
      .mockResolvedValueOnce('{"checks":[{"id":"edit_1","supported":true}]}');
    const result = await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, original, page, new AbortController().signal);
    expect(result.markdown).toBe("9. Choose the structure.\nA. ①\\②③\\④\nB. ①②③④");
    expect(original.markdown).not.toContain("\\");
    expect(vi.mocked(runImportAgent).mock.calls[1][2]).toHaveLength(10);
    expect(vi.mocked(runImportAgent).mock.calls[2][2].map(image => image.id)).toEqual(["source_text_detail_1"]);
    expect(vi.mocked(runImportAgent).mock.calls[3][2]).toEqual(vi.mocked(runImportAgent).mock.calls[2][2]);
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce('{"edits":[]}')
      .mockResolvedValueOnce('{"tiles":["detail_tile_1"]}')
      .mockResolvedValueOnce(JSON.stringify({ edits: [{ before: "A. ①②③④", after: "A. ①\\③②④" }] }));
    const lines: string[] = [];
    expect(await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, original, page, new AbortController().signal, undefined, undefined, line => lines.push(line))).toEqual(original);
    expect(lines).toEqual(["A. ①②③④"]);
    expect(runImportAgent).toHaveBeenCalledTimes(3);
  });
  it("looks for no separators between two circled numbers, as in choices of statements", async () => {
    const page = { ...unit(""), pdfText: undefined }, credentials = { apiKey: "test", baseUrl: "", model: "" };
    for (const text of ["A. ①②  B. ①③  C. ②④  D. ③④", "① 第一步\n② 第二步\n"]) {
      vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce('{"edits":[]}');
      expect((await checkPdfTranscriptText(credentials, transcript(text), page, new AbortController().signal)).markdown).toBe(text);
      expect(runImportAgent).toHaveBeenCalledTimes(1);
    }
  });
  it("asks for no text correction from invalid detail crops, and points the line out", async () => {
    const original = transcript("命题人：陈青");
    for (const tiles of [["unknown"], ["detail_tile_1", "detail_tile_1"], [1], null]) {
      vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce('{"edits":[]}')
        .mockResolvedValueOnce(JSON.stringify({ tiles }));
      const lines: string[] = [];
      expect(await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, original, { ...unit(""), pdfText: undefined }, new AbortController().signal, undefined, undefined, line => lines.push(line))).toEqual(original);
      expect(lines).toEqual(["命题人：陈青"]);
      expect(vi.mocked(runImportAgent)).toHaveBeenCalledTimes(2);
    }
  });
  it("restores an underline missed by the page proofread while retaining existing bold text", async () => {
    const page = { ...unit(""), pdfText: undefined };
    const source = transcript("A reading passage " + "printed words ".repeat(20) + '\n21. What does "**achievement**" mean?');
    vi.mocked(pdfUnderlineBoxes).mockReturnValueOnce([[100, 100, 200, 40]]);
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce('{"edits":[]}')
      .mockResolvedValueOnce(JSON.stringify({ edits: [{ before: "**achievement**", after: "**<u>achievement</u>**" }] }))
      .mockResolvedValueOnce('{"checks":[{"id":"edit_1","supported":true}]}');
    const result = await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, source, page, new AbortController().signal);
    expect(result.markdown).toContain("**<u>achievement</u>**");
    expect(result.markdown.replace(/<\/?u>/g, "")).toBe(source.markdown);
    expect(vi.mocked(runImportAgent).mock.calls[1][2].map(image => image.id)).toEqual(["source_underline_1"]);
  });
  it("keeps a checked page, and points out the line, when a small check's reply cannot be used", async () => {
    const page = { ...unit(""), pdfText: undefined }, credentials = { apiKey: "test", baseUrl: "", model: "" }, signal = new AbortController().signal;
    const source = transcript("A reading passage " + "printed words ".repeat(20) + '\n21. What does the underlined word "achievement" mean?');
    const check = (...replies: (string | Error)[]) => {
      vi.mocked(pdfUnderlineBoxes).mockReturnValueOnce([[100, 100, 200, 40]]);
      vi.mocked(runImportAgent).mockReset();
      for (const reply of replies) {
        if (reply instanceof Error) vi.mocked(runImportAgent).mockRejectedValueOnce(reply);
        else vi.mocked(runImportAgent).mockResolvedValueOnce(reply);
      }
      const lines: string[] = [];
      return checkPdfTranscriptText(credentials, source, page, signal, undefined, undefined, line => lines.push(line)).then(result => ({ result, lines }));
    };
    const none = '{"edits":[]}', bad = JSON.stringify({ edits: [{ before: "not on the page", after: "<u>not on the page</u>" }] });
    // Never a place on the page, no reply at all, and one that is no JSON.
    expect((await check(none, bad, bad, bad)).result).toEqual(source);
    expect(await check(none, new Error("模型返回了空结果，请重试。"))).toEqual({ result: source, lines: [source.markdown.split("\n")[1]] });
    expect((await check(none, "没有", "没有", "没有")).lines).toEqual([source.markdown.split("\n")[1]]);
    // An underline that comes with other words is left out; the one beside it is made.
    const both = JSON.stringify({ edits: [{ before: "A reading", after: "<u>A written</u>" }, { before: '"achievement"', after: '"<u>achievement</u>"' }] });
    const mixed = await check(none, both, '{"checks":[{"id":"edit_1","supported":true}]}');
    expect(mixed.result.markdown).toBe(source.markdown.replace("achievement", "<u>achievement</u>"));
    expect(mixed.lines).toEqual([source.markdown.split("\n")[0]]);
    // A service that fails is not a reply.
    await expect(check(none, new Error("503: Service Unavailable"))).rejects.toThrow("503");
  });
  it("joins underlines of one line seen in two pictures, and lets the sign after a number be", async () => {
    const page = { ...unit(""), pdfText: undefined }, credentials = { apiKey: "test", baseUrl: "", model: "" }, signal = new AbortController().signal;
    const passage = "10. 阅读下文。\n王曰：“我收成不好两年了，如今又走几千里去帮忙，怎么办？”又曰：“我去。”我收成不好。", lines: string[] = [];
    const source = transcript(passage + "室女者，鲁漆室邑之女也。".repeat(30));
    vi.mocked(pdfTextUnderlineBoxes).mockReturnValueOnce([[100, 100, 300, 40]]);
    const underline = (text: string) => ({ before: text, after: `<u>${text}</u>` });
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce('{"edits":[]}')
      .mockResolvedValueOnce(JSON.stringify({ edits: [underline("如今又走几千里去帮忙，怎么办？"), underline("我收成不好两年了，如今又走几千里"), underline("我去。")] }))
      .mockResolvedValueOnce('{"checks":[{"id":"edit_1","supported":true},{"id":"edit_2","supported":true}]}');
    const result = await checkPdfTranscriptText(credentials, source, page, signal, undefined, undefined, line => lines.push(line));
    expect(result.markdown).toBe(source.markdown.replace("我收成不好两年了，如今又走几千里去帮忙，怎么办？", "<u>我收成不好两年了，如今又走几千里去帮忙，怎么办？</u>").replace("我去。", "<u>我去。</u>"));
    expect(vi.mocked(runImportAgent).mock.calls.map(call => call[6])).toEqual(["source-scan-text-check", "source-underline-check", "source-scan-text-confirm"]);

    // "15，" for "15.": no second question, and no line to look at. A changed number is another thing.
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce(JSON.stringify({ edits: [{ before: "15，下列理解正确的是", after: "15. 下列理解正确的是" }] }));
    expect((await checkPdfTranscriptText(credentials, transcript("15，下列理解正确的是"), page, signal, undefined, undefined, line => lines.push(line))).markdown).toBe("15，下列理解正确的是");
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    expect(lines).toEqual([]);
    vi.mocked(runImportAgent).mockReset().mockResolvedValue(JSON.stringify({ edits: [{ before: "15，下列", after: "16. 下列" }] }));
    expect((await checkPdfTranscriptText(credentials, transcript("15，下列理解正确的是"), page, signal, undefined, undefined, line => lines.push(line))).markdown).toBe("15，下列理解正确的是");
    expect(lines).toEqual(["15，下列"]);
  });
  it("asks for the proofread again when there is no usable reply, and not when the service fails", async () => {
    const page = { ...unit(""), pdfText: undefined }, credentials = { apiKey: "test", baseUrl: "", model: "" }, signal = new AbortController().signal;
    vi.mocked(runImportAgent).mockReset().mockRejectedValueOnce(new Error("模型返回了空结果，请重试。")).mockResolvedValueOnce('{"edits":[]}');
    expect(await checkPdfTranscriptText(credentials, transcript("原题"), page, signal)).toEqual(transcript("原题"));
    expect(runImportAgent).toHaveBeenCalledTimes(2);
    // A reply in words instead of corrections is asked for again too, not taken for a page to read again.
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce("根据提供的图片内容，原文无误。").mockResolvedValueOnce('{"edits":[]}');
    expect(await checkPdfTranscriptText(credentials, transcript("原题"), page, signal)).toEqual(transcript("原题"));
    expect(runImportAgent).toHaveBeenCalledTimes(2);
    vi.mocked(runImportAgent).mockReset().mockRejectedValue(new Error("503: Service Unavailable"));
    await expect(checkPdfTranscriptText(credentials, transcript("原题"), page, signal)).rejects.toThrow("503");
    expect(runImportAgent).toHaveBeenCalledTimes(1);
  });
  it("restores an underlined sentence on a scanned Chinese prose page, not on a page of formulas", async () => {
    const page = { ...unit(""), pdfText: undefined };
    const passage = "室女者，鲁漆室邑之女也。".repeat(30) + "今鲁君老悖，太子少愚，愚伪日起。";
    vi.mocked(pdfTextUnderlineBoxes).mockReturnValue([[120, 480, 620, 40]]);
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce('{"edits":[]}')
      .mockResolvedValueOnce(JSON.stringify({ edits: [{ before: "今鲁君老悖，太子少愚，愚伪日起。", after: "<u>今鲁君老悖，太子少愚，愚伪日起。</u>" }] }))
      .mockResolvedValueOnce('{"checks":[{"id":"edit_1","supported":true}]}');
    const result = await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, transcript(passage), page, new AbortController().signal);
    expect(result.markdown).toContain("<u>今鲁君老悖，太子少愚，愚伪日起。</u>");
    expect(vi.mocked(runImportAgent).mock.calls[1][6]).toBe("source-underline-check");
    // Long strokes on a page of formulas are drawings and arrows: no underline check there.
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce('{"edits":[]}');
    await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, transcript("反应 $2H_2+O_2$ 生成水。".repeat(40)), page, new AbortController().signal);
    expect(vi.mocked(runImportAgent)).toHaveBeenCalledTimes(1);
    vi.mocked(pdfTextUnderlineBoxes).mockReturnValue([]);
  });
  it("verifies formula positions against pixels even when a native text layer is usable", async () => {
    const original = transcript("1. 元素 $^{A}_{Z}X$ 的同位素。\nA. $^{A+1}_{Z}X$");
    vi.mocked(runImportAgent).mockReset()
      .mockResolvedValueOnce(JSON.stringify({ edits: [
        { before: "$^{A}_{Z}X$", after: "$^{Z}_{A}X$" },
        { before: "$^{A+1}_{Z}X$", after: "$^{Z}_{A+1}X$" }
      ] }))
      .mockResolvedValueOnce(JSON.stringify({ checks: [{ id: "edit_1", supported: true }, { id: "edit_2", supported: true }] }));
    const page = unit("1. 元素 ZX 的同位素。");
    page.pdfText!.scriptRegions = [{ box: [100, 200, 80, 40], base: "X", aboveLeft: "Z", belowLeft: "A" }];
    const result = await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, original, page, new AbortController().signal);
    expect(result.markdown).toBe("1. 元素 $^{Z}_{A}X$ 的同位素。\nA. $^{Z}_{A+1}X$");
    expect(vi.mocked(runImportAgent).mock.calls[0][2]).toHaveLength(7);
    expect(JSON.parse(vi.mocked(runImportAgent).mock.calls[0][1]).scriptRegions[0]).toMatchObject({ aboveLeft: "Z", belowLeft: "A" });
    expect(original.markdown).toContain("$^{A}_{Z}X$");
  });
  it("asks for a confirmation again in more time and a bounded length, and keeps the page as read when none can be used", async () => {
    const page = { ...unit(""), pdfText: undefined }, credentials = { apiKey: "test", baseUrl: "", model: "" }, signal = new AbortController().signal;
    const original = transcript("1. 原式 $x-1$，选项氦核。\n2. 其余原文");
    const proposal = JSON.stringify({ edits: [{ before: "$x-1$", after: "$x+1$" }, { line: 1, before: "氦核", after: "He核" }] });
    const run = async (...confirmations: (string | Error)[]) => {
      const lines: string[] = [];
      vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce(proposal);
      for (const reply of confirmations) reply instanceof Error ? vi.mocked(runImportAgent).mockRejectedValueOnce(reply) : vi.mocked(runImportAgent).mockResolvedValueOnce(reply);
      const result = await checkPdfTranscriptText(credentials, original, page, signal, undefined, undefined, line => lines.push(line));
      const asked = vi.mocked(runImportAgent).mock.calls.filter(call => call[6] === "source-scan-text-confirm").map(call => call[0]);
      return { markdown: result.markdown, lines, times: asked.map(limits => limits.answerTimeoutMs), lengths: asked.map(limits => limits.maxOutputTokens) };
    };
    // A confirmation that took too long, then one that came back: the corrections it confirms are made.
    const late = await run(new Error("Request timed out."), JSON.stringify({ checks: [{ id: "edit_1", supported: false }, { id: "edit_2", supported: true }] }));
    expect(late).toMatchObject({ markdown: "1. 原式 $x-1$，选项He核。\n2. 其余原文", lines: [], times: [15000, 25000], lengths: [360, 360] });
    // None that can be used: nothing is corrected, the page is not read again, and the lines are pointed out.
    const none = await run(new Error("这一部分的内容超过模型输出长度，请缩小文档分段后重试。"), '{"checks":[]}', new Error("Request timed out."));
    expect(none).toMatchObject({ markdown: original.markdown, lines: ["1. 原式 $x-1$，选项氦核。", "1. 原式 $x-1$，选项氦核。"], times: [15000, 25000, 40000] });
    // A service that fails is not asked again.
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce(proposal).mockRejectedValueOnce(new Error("503: Service Unavailable"));
    await expect(checkPdfTranscriptText(credentials, original, page, signal, undefined, undefined, () => {})).rejects.toThrow("503");
  });

  it("checks scan-only text and applies only independently confirmed source corrections", async () => {
    const page = { ...unit(""), pdfText: undefined };
    const original = transcript("1. 原式 $x-1$，选项氦核。\n[[figure_1]]");
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce(JSON.stringify({ edits: [{ before: "$x-1$", after: "$x+1$" }, { before: "氦核", after: "He核" }] }))
      .mockResolvedValueOnce(JSON.stringify({ checks: [{ id: "edit_1", supported: false }, { id: "edit_2", supported: true }] }));
    const result = await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, original, page, new AbortController().signal);
    expect(result.markdown).toBe("1. 原式 $x-1$，选项He核。\n[[figure_1]]");
    expect(original.markdown).toContain("氦核");
    expect(vi.mocked(runImportAgent).mock.calls[0][2]).toHaveLength(6);
  });
  it("changes characters where the page read in halves has them so, and otherwise says what they may be", async () => {
    const page = { ...unit(""), pdfText: undefined };
    const original = transcript("1. 同时拉开窗帘扩大视野。\n2. 向南塑去，是一片平原。\n3. 阅读<u>下面</u>文字。");
    const edits = [{ line: 1, before: "拉开窗帘扩大", after: "拉开窗帏扩大" }, { line: 2, before: "向南塑去", after: "向南望去" }, { line: 3, before: "<u>下面</u>", after: "下面" }];
    const answer = async (_credentials: unknown, _prompt: unknown, _images: unknown, _signal: unknown, _system: unknown, _observe: unknown, stage: unknown) => stage === "source-scan-text-confirm"
      ? JSON.stringify({ checks: edits.map((_, at) => ({ id: `edit_${at + 1}`, supported: true })) }) : JSON.stringify({ edits });
    vi.mocked(runImportAgent).mockReset().mockImplementation(answer as any);
    const notes: [string, string | undefined][] = [], halves = vi.fn(async () => ["1. 同时拉开窗帏扩大视野。\n2. 向南塑去，是一片平原。", "3. 阅读下面文字。"]);
    const result = await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, original, page, new AbortController().signal, undefined, undefined, (line, note) => notes.push([line, note]), halves);
    // The halves have 帏 and not 帘; they have 塑 and not 望; the underline is no change to characters.
    expect(result.markdown).toBe("1. 同时拉开窗帏扩大视野。\n2. 向南塑去，是一片平原。\n3. 阅读下面文字。");
    expect(notes).toEqual([["2. 向南塑去，是一片平原。", "“向南塑去”也可能是“向南望去”，请对照原稿核对"]]);
    // Without the halves, as for a page OCR read, the check's changes are made as before.
    vi.mocked(runImportAgent).mockReset().mockImplementation(answer as any);
    expect((await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, original, page, new AbortController().signal)).markdown).toContain("向南望去");
  });
  it("repairs ambiguous local references without retranscribing or applying an unverified edit", async () => {
    const page = { ...unit(""), pdfText: undefined };
    const original = transcript("First word is repeated. Second word is printed.");
    vi.mocked(runImportAgent).mockReset()
      .mockResolvedValueOnce(JSON.stringify({ edits: [{ before: "word", after: "<u>word</u>" }] }))
      .mockResolvedValueOnce(JSON.stringify({ edits: [{ before: "Second word", after: "Second <u>word</u>" }] }))
      .mockResolvedValueOnce('{"checks":[{"id":"edit_1","supported":true}]}');
    const result = await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, original, page, new AbortController().signal);
    expect(result.markdown).toBe("First word is repeated. Second <u>word</u> is printed.");
    expect(original.markdown).not.toContain("<u>");
    expect(vi.mocked(runImportAgent).mock.calls.map(call => call[6])).toEqual(["source-scan-text-check", "source-scan-patch-repair", "source-scan-text-confirm"]);
  });
  it("makes the corrections it can when one can't be made, and names that line", async () => {
    const page = { ...unit(""), pdfText: undefined }, credentials = { apiKey: "test", baseUrl: "", model: "" };
    const original = transcript("移动一根火柴，(1) [[figure_1]]\n求边常。");
    const proposal = JSON.stringify({ edits: [{ line: 1, before: "[[figure_1]]", after: "$13+5=11$" }, { line: 2, before: "边常", after: "边长" }] });
    const answer = async (_credentials: unknown, _prompt: unknown, _images: unknown, _signal: unknown, _system: unknown, _observe: unknown, stage: unknown) =>
      stage === "source-scan-text-confirm" ? '{"checks":[{"id":"edit_1","supported":true}]}' : proposal;
    vi.mocked(runImportAgent).mockReset().mockImplementation(answer as any);
    const lines: string[] = [];
    const result = await checkPdfTranscriptText(credentials, original, page, new AbortController().signal, undefined, undefined, line => lines.push(line));
    expect(result.markdown).toBe("移动一根火柴，(1) [[figure_1]]\n求边长。");
    expect(lines).toEqual(["移动一根火柴，(1) [[figure_1]]"]);
    expect(vi.mocked(runImportAgent).mock.calls.filter(call => call[6] === "source-scan-patch-repair")).toHaveLength(2);
    // Whoever can't point the line out still gets the error.
    await expect(checkPdfTranscriptText(credentials, original, page, new AbortController().signal)).rejects.toThrow("不能改变配图");
  });
  it("rejects ambiguous, overlapping and structural scan corrections", () => {
    const original = transcript("1. x+x\nA. one\n[[figure_1]]");
    for (const edits of [[{ before: "x", after: "y" }], [{ before: "x+x", after: "y" }, { before: "+x", after: "+y" }],
      [{ before: "[[figure_1]]", after: "图" }], [{ before: "1. x+x", after: "2. x+x" }], [{ before: "A. one", after: "B. one" }]]) {
      expect(() => applyScannedTextEdits(original, JSON.stringify({ edits }))).toThrow();
    }
  });
  it("restores visible local emphasis without changing the printed words or their question", () => {
    const source = transcript("16. What does this traditional technique refer to?");
    const result = applyScannedTextEdits(source, JSON.stringify({ edits: [{ before: "this traditional technique", after: "<u>this traditional technique</u>" }] }));
    expect(result.markdown).toBe("16. What does <u>this traditional technique</u> refer to?");
  });
  it("compares whole-line labels without treating spacing or a title year as a question number", () => {
    const original = transcript("2025 年考试\n2、本卷共 6 个人题。\nA. $x-1$");
    const result = applyScannedTextEdits(original, JSON.stringify({ edits: [
      { before: "2025 年考试", after: "2025年考试" },
      { before: "2、本卷共 6 个人题。", after: "2、 本卷共 6 个大题。" },
      { before: "$x-1$", after: "$x+1$" }
    ] }));
    expect(result.markdown).toBe("2025年考试\n2、 本卷共 6 个大题。\nA. $x+1$");
    expect(() => applyScannedTextEdits(original, JSON.stringify({ edits: [{ before: "2、本卷", after: "3、本卷" }] }))).toThrow(/题号/);
  });
  it("locates an omitted printed digit beside a numbered blank without altering the blank", () => {
    const page = unit("At first.she felt ____1____ 7about herself.");
    const original = transcript("At first. she felt **____1____** about herself.");
    // Formatting at the patch boundary is deliberately excluded from automatic edits.
    expect(pdfTextConflicts(page, original.markdown)).toEqual([]);
    const plain = transcript("At first. she felt ____1____ about herself.");
    const found = pdfTextConflicts(page, plain.markdown);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ native: " 7", transcript: " " });
    expect(applyPdfTextChecks(plain, found, decisions("native")).markdown).toBe("At first. she felt ____1____ 7about herself.");
    expect(plain.markdown).toBe("At first. she felt ____1____ about herself.");
  });
  it("checks short negation, signs and decimals and applies edits in offset order", () => {
    const original = transcript("It is safe. Value 1 and 15 here.");
    const found = pdfTextConflicts(unit("It is not safe. Value -1 and 1.5 here."), original.markdown);
    expect(found).toHaveLength(3);
    const raw = JSON.stringify({ checks: found.map(({ id }) => ({ id, source: "native" })) });
    expect(applyPdfTextChecks(original, found, raw).markdown).toBe("It is not safe. Value -1 and 1.5 here.");
  });
  it("does not edit formulas or silently prefer the native layer", async () => {
    expect(pdfTextConflicts(unit("Use $x+1$ now."), "Use $x+2$ now.")).toEqual([]);
    const original = transcript("The value is 7 today.");
    const page = unit("The value is 1 today.");
    vi.mocked(runImportAgent).mockResolvedValueOnce(decisions("transcript"));
    expect(await checkPdfTranscriptText({ apiKey: "test", baseUrl: "", model: "" }, original, page, new AbortController().signal)).toEqual(original);
    expect(vi.mocked(runImportAgent).mock.lastCall?.[6]).toBe("source-text-check");
  });
  it("retains a visible marker, crop location and warning when the image is unclear", () => {
    const original = transcript("The value is 7 today.");
    const found = pdfTextConflicts(unit("The value is 1 today."), original.markdown);
    const result = applyPdfTextChecks(original, found, decisions("unclear"));
    expect(result.markdown).toContain("7 [待核对]");
    expect(result.uncertainties).toHaveLength(1);
    expect(result.warnings[0]).toContain("待核对");
  });
  it("rejects missing, repeated or invented decisions", () => {
    const original = transcript("The value is 7 today.");
    const found = pdfTextConflicts(unit("The value is 1 today."), original.markdown);
    for (const raw of ['{}', '{"checks":[]}', '{"checks":[{"id":"unknown","source":"native"}]}', decisions("guess"), 'null']) {
      expect(() => applyPdfTextChecks(original, found, raw)).toThrow();
    }
  });
  it("does not check unreliable text, formatting-only changes or unanchored page edges", () => {
    const page = unit("Keep the original text.");
    expect(pdfTextConflicts(page, "**Keep** the  original text.")).toEqual([]);
    expect(pdfTextConflicts({ ...page, pdfText: { ...page.pdfText!, candidate: false } }, "Keep corrected text.")).toEqual([]);
    expect(pdfTextConflicts(page, "the original text.")).toEqual([]);
  });
});

describe("blanks of the text layer", () => {
  const page = (texts: string[]): ImportUnit => ({ ...unit(""), pdfText: { candidate: false, reason: "", blocks: [], omittedMargins: [],
    lines: texts.map((text, index) => ({ ref: `line_${index + 1}`, text, box: [80, 200 + index * 30, 400, 20] as [number, number, number, number] })) } });
  const reading = (markdown: string): ImportTranscript => ({ markdown, figures: [], uncertainties: [], warnings: [] });
  const proof = ["证明：∵AB∥CD（已知）", "∴∠B=∠C（______________________________）", "∴∠C=__________（等式的基本事实）", "∵∠AGH+__________=180°（邻补角互补）"];
  it("finds the lines a reading left a blank out of or wrote the answer into, matching formulas to printed symbols", () => {
    const read = ["证明：∵ $AB // CD$ (已知)", "$\\therefore \\angle B = \\angle C$ (已知)", "$\\therefore \\angle C =$________ (等式的基本事实)", "$\\because \\angle AGH + \\angle AGF = 180^{\\circ}$ (邻补角互补)"];
    expect(pdfMissingBlankLines(page(proof), reading(read.join("\n\n")))).toEqual([proof[1], proof[3]]);
    expect(closestPrintedLine(proof[3], read)).toBe(3);
  });
  it("passes a reading that keeps every blank, however it writes them", () => {
    const read = ["证明：∵ $AB // CD$ (已知)", "$\\therefore \\angle B = \\angle C$ (\\_\\_\\_\\_)", "$\\therefore \\angle C = \\underline{\\qquad}$ (等式的基本事实)", "$\\because \\angle AGH +$______$= 180^{\\circ}$ (邻补角互补)"];
    expect(pdfMissingBlankLines(page(proof), reading(read.join("\n\n")))).toEqual([]);
    // A line the reading cannot be told for, and lines in the margins, are not judged.
    expect(pdfMissingBlankLines(page(["__________"]), reading("没有横线"))).toEqual([]);
    const margin = page(["姓名：__________ 班级：__________"]);
    margin.pdfText!.lines[0].box = [80, 20, 400, 15];
    expect(pdfMissingBlankLines(margin, reading("七年级期中测试"))).toEqual([]);
  });
});

describe("digits of a question that the text layer has otherwise", () => {
  // As a text layer gives them: a formula's lines apart, so that its numbers begin lines as a question's does.
  const layer = ["1. 36 的平方根是（ ） .", "A .6 B.±6 C. − 6 D. − 1 ", "6 ", "2. 点 ( 6 , − 8 ) 位于（ ） .", "3. 可列方程组为（ ） .", "A. { 5 𝑥 + 2 𝑦 = 10 ", "2 𝑥 + 2 𝑦 = 8 B. { 5 𝑥 + 2 𝑦 = 10 ", "2 𝑥 + 5 𝑦 = 8", "4. 估计 √ 26 的值"].join("\n");
  const page = (text: string | undefined, more: Partial<ImportUnit> = {}) => ({ ...unit(""), text, ...more }) as ImportUnit;
  const read = (d: string, first = "36") => `1. ${first} 的平方根是 ( )\n\nA. 6 B. $\\pm 6$ C. $-6$ D. $-\\frac{1}{6}$\n\n2. 点 $(6,-8)$ 位于 ( )\n\n3. 可列方程组为 ( )\n\n`
    + `A. $\\begin{cases} 5x+2y=10 \\\\ 2x+2y=8 \\end{cases}$ B. $\\begin{cases} 5x+2y=10 \\\\[4pt] ${d}x+5y=8 \\end{cases}$\n\n4. 估计 $\\sqrt{26}$ 的值`;
  it("are found where one is read for another, in whatever order the layer has them", () => {
    expect(pdfChangedDigits(page(layer), read("2"))).toEqual([]);
    expect(pdfChangedDigits(page(layer), read("5"))).toEqual([{ number: "3", place: "第 3 题", printed: "2", read: "5" }]);
  });
  it("are not a figure's own numbers, a formula drawn as a picture, or a number there twice", () => {
    expect(pdfChangedDigits(page(`${layer}\n30 45 60`), read("2"))).toEqual([]);
    // A page's own number is not in the reading, where a "2" drawn in a formula is, and not in the layer.
    for (const footer of ["第   3 页 / 共   14 页 ", "化学试题 第3页（共14页）", "第 14 页"]) {
      expect(pdfChangedDigits(page(`${footer}\n用 22 个方格 \n${layer}`), `用 22 个方格 2\n${read("2")}`)).toEqual([]);
      expect(pdfChangedDigits(page(`${footer}\n用 57 个方格 \n${layer}`), `用 52 个方格\n${read("2")}`)).toEqual([{ place: "页首", printed: "7", read: "2" }]);
    }
    expect(pdfChangedDigits(page(layer.replace("− 8", "")), read("2"))).toEqual([]);
    expect(pdfChangedDigits(page(layer), `${read("2")}\n\n[[figure_1]]`)).toEqual([]);
  });
  it("are one or two read for others, not more, fewer in the layer, or a figure's numbers beside a formula's", () => {
    const long = "某校有学生若干人，其中男生 12 人，女生 34 人，老师 56 人，共分成 78 组，每组再分成 90 个小队";
    const compare = (printed: string, other: string) => pdfChangedDigits(page(`1. ${printed}`), `1. ${other}`);
    expect(compare(long, long.replace("12", "15"))).toEqual([{ number: "1", place: "第 1 题", printed: "2", read: "5" }]);
    // A figure's digits are only in the layer: three beside the one read wrong are few enough to tell, four too many.
    expect(compare(`${long} 1367`, long.replace("12", "15"))).toEqual([]);
    expect(compare(`${long} 136`, long.replace("12", "15"))).toHaveLength(1);
    const many = `${long}，${long}，${long}`;
    expect(compare(many, many.replace("12", "77").replace("34", "74"))).toEqual([]);
    expect(compare(long, long.replace("12", "155"))).toEqual([]);
  });
  it("go by the questions' own numbers where answers below begin from one again", () => {
    expect(pdfChangedDigits(page(`${layer}\n1. B 2. D`), `${read("2", "35")}\n\n1. B 2. D`)).toEqual([{ number: "1", place: "第 1 题", printed: "6", read: "5" }]);
  });
  it("are found in what goes on from the page before, and among questions whose numbers the layer has not at a line's start", () => {
    const go = "所以小明一共走了 120 米，平均每分钟走 60 米", exact = (text: string) => page(`${text}\n${layer}`);
    expect(pdfChangedDigits(exact(go), `${go.replace("120", "170")}\n\n${read("2")}`)).toEqual([{ place: "页首", printed: "2", read: "7" }]);
    const inside = layer.replace("\n2. 点", " 2. 点").replace("\n3. 可", " 3. 可").replace("\n4. 估", " 4. 估");
    expect(pdfChangedDigits(page(inside), read("5"))).toEqual([{ number: "1", place: "第 1～4 题", printed: "2", read: "5" }]);
  });
  it("are not compared between questions that only have the same number, as a notice's first item", () => {
    const notice = page(layer.replace("1. 36 的平方根是（ ） .", "1. 考试时间共 35 分钟请勿提前交卷离开考场"));
    expect(pdfChangedDigits(notice, read("2"))).toEqual([]);
  });
  it("are not looked for without a layer that can be gone by", () => {
    expect(pdfChangedDigits(page(undefined), read("5"))).toEqual([]);
    expect(pdfChangedDigits(page(layer, { scanned: true }), read("5"))).toEqual([]);
    // Only where a glyph that could not be read may be a digit; a symbol font's sign is none.
    expect(pdfChangedDigits(page(layer.replace("方程组", "方程组\uFFFD")), read("5"))).toEqual([]);
    expect(pdfChangedDigits(page(layer.replace("方程组", "方程组\uF035")), read("5"))).toEqual([]);
    expect(pdfChangedDigits(page(layer.replace("方程组", "方程组\uE123")), read("5"))).toEqual([]);
    expect(pdfChangedDigits(page(layer.replace("方程组", "方程组\uF02B").replace("估计", "估计\uFFFD")), read("5"))).toHaveLength(1);
    // One whose digits are others than those printed.
    expect(pdfChangedDigits(page(layer.replace("36", "47").replace("( 6", "( 9").replace("±6", "±9").replace("− 6", "− 4")), read("5"))).toEqual([]);
  });
});

describe("lines of the text layer the reading left out", () => {
  const layer = (lines: [string, number][]): ImportUnit => ({ ...unit(""), pdfText: { candidate: false, reason: "", blocks: [], omittedMargins: [],
    lines: lines.map(([text, y], index) => ({ ref: `line_${index + 1}`, text, box: [80, y, 600, 20] as [number, number, number, number] })) } });
  const reading = (markdown: string): ImportTranscript => ({ markdown, figures: [], uncertainties: [], warnings: [] });
  const page = layer([["七年级数学期中试卷", 50], ["哈尔滨市第六十九中学校2025--2026学年度（下）学期", 80], ["七年级期中测试数学学科试题", 120],
    ["1. 36 的平方根是（ ）", 300], ["第5题图", 400], ["3𝑥 − 2𝑦 = 7", 500], ["2. 在平面直角坐标系中，点位于第几象限", 600]]);
  it("finds a single line printed once that the reading left out", () => {
    const read = "## 七年级期中测试数学学科试题\n\n1. 36 的平方根是（ ）\n\n2. 在平面直角坐标系中，点位于第几象限";
    // The header repeats on the other pages; the caption and the formula line are not judged.
    expect(pdfMissingPrintedLines(page, reading(read), ["七年级数学期中试卷", "3. 计算"])).toEqual(["哈尔滨市第六十九中学校2025--2026学年度（下）学期"]);
    expect(pdfMissingPrintedLines(page, reading(`## 哈尔滨市第六十九中学校2025-2026学年度(下)学期\n\n${read}`), ["七年级数学期中试卷"])).toEqual([]);
  });
  it("judges nothing when the reading matches little of the text layer", () => {
    expect(pdfMissingPrintedLines(page, reading("ⅠⅡⅢ"), [])).toEqual([]);
  });
});

describe("a character read as another", () => {
  const print = "小河从山脚流过，河上有一坐旧桥。每天清晨，孩子们走过桥去学校，老人坐在桥头晒太阳。\n夏天下过大雨，河水涨得很高，大家就绕远路走；秋天水退了，桥边又热闹起来。\n选出写错的字，说明它应该怎样改。";
  const unit = (text: string, extra: object = {}) => ({ id: "page_1", label: "第1页", blocks: [], images: [], text, ...extra }) as unknown as ImportUnit;
  const right = print.replace("一坐旧桥", "一座旧桥");

  it("is put back as the text layer prints it, in a misprint or a question about wrong characters, and nothing else", () => {
    expect(restorePrintedCharacters(unit(print), right)).toBe(print);
    expect(restorePrintedCharacters(unit(print.replace(/，/g, " ， ")), `**${right}**\n\n$x=\\text{一座旧桥}$`)).toBe(`**${print}**\n\n$x=\\text{一座旧桥}$`);
    expect(restorePrintedCharacters(unit(print), print)).toBe(print);
    // A word left out or put in is not a character read as another.
    for (const reading of [print.replace("孩子们", "孩子"), print.replace("孩子们", "小孩子们"), print.replace("旧桥", "新桥吗")]) expect(restorePrintedCharacters(unit(print), reading)).toBe(reading);
  });

  it("is put back two in a row, where both are others and nothing is between them", () => {
    expect(restorePrintedCharacters(unit(print), print.replace("天下过", "季下过").replace("旧桥", "石桥"))).toBe(print);
    // Three in a row, or two with one between them, are other words.
    for (const reading of [print.replace("山脚流过", "山坡经行"), print.replace("下过大雨", "起过暴雨")]) expect(restorePrintedCharacters(unit(print), reading)).toBe(reading);
    expect(restorePrintedCharacters(unit(print), print.replace("老人坐在", "大家坐在"))).toBe(print);
    for (const reading of [print.replace("老人坐在", "大\n家坐在"), print.replace("老人坐在", "大$x$家坐在")]) expect(restorePrintedCharacters(unit(print), reading)).toBe(reading);
  });

  it("is put back on a scan where OCR read it the same both times", () => {
    const scan = unit("扫描仪写的文字层", { scanned: true });
    expect(restorePrintedCharacters(scan, right, [print, print])).toBe(print);
    // The second reading has it as the model does, or does not have the place at all.
    for (const second of [right, print.replace("河上有一坐旧桥", ""), ""]) expect(restorePrintedCharacters(scan, right, [print, second])).toBe(right);
    // The scan is poor: another character differs, or much of the page is read only once. What both have there is no proof.
    for (const second of [print.replace("清晨", "清早"), print.slice(0, -12)]) expect(restorePrintedCharacters(scan, right, [print, second])).toBe(right);
    // A page number that only one of them has is nothing.
    const long = `${print}\n${Array.from({ length: 400 }, (_, at) => String.fromCodePoint(0x4e00 + at * 11)).join("")}`;
    expect(restorePrintedCharacters(scan, long.replace("一坐旧桥", "一座旧桥"), [`${long}第页`, long])).toBe(long);
    expect(restorePrintedCharacters(scan, right, [right, print])).toBe(right);
    expect(restorePrintedCharacters(scan, print.replace("老人坐在", "大家坐在"), [print, print])).toBe(print);
  });

  it("stays in a formula, or where the layer is a scanner's, is another page's, or has an old form of it", () => {
    expect(restorePrintedCharacters(unit(print, { scanned: true }), right)).toBe(right);
    expect(restorePrintedCharacters(unit(""), right)).toBe(right);
    const other = right.replace(/[河桥水天大]/g, "某");
    expect(restorePrintedCharacters(unit(print), other)).toBe(other);
    const formula = right.replace("一座旧桥", "一$座$旧桥");
    expect(restorePrintedCharacters(unit(print), formula)).toBe(formula);
    const old = print.replace("一坐旧桥", "一座舊桥").replace("孩子们", "孩子們");
    expect(restorePrintedCharacters(unit(old), right)).toBe(right);
  });

  it("stays where what is read is printed too, or the same words are printed more than once", () => {
    const twins = "这是甲同学的答案，请看后面。";
    // Only one of two lines alike was read: it is the other one that is missing.
    const both = `${print}\n${twins}\n${twins.replace("甲", "乙")}`;
    for (const name of ["甲", "乙"]) expect(restorePrintedCharacters(unit(both), `${print}\n${twins.replace("甲", name)}`)).toBe(`${print}\n${twins.replace("甲", name)}`);
    const twice = `${print}\n${print}`, reading = `${right}\n${right}`;
    expect(restorePrintedCharacters(unit(twice), reading)).toBe(reading);
  });

  it("stays where more differ than a few, as with a layer that names its characters wrongly", () => {
    const reading = print.replace("山脚", "山角").replace("清晨", "清早").replace("太阳", "大阳").replace("热闹", "热闲");
    expect(restorePrintedCharacters(unit(print), reading)).toBe(reading);
    const two = print.replace("山脚", "山角").replace("热闹", "热闲");
    expect(restorePrintedCharacters(unit(print), two)).toBe(print);
  });
});

describe("words left out of a visual reading", () => {
  type Run = [text: string, x: number, y: number];
  const runs: Run[] = [["在无氧条件下，铁和硫酸根离子发生反应：", 100, 100], ["细菌", 420, 190], ["滴加混合溶液后，铁片表面将出现颜色", 100, 220],
    ["出现蓝色和红色区域，较长时间后变黄。", 100, 250], ["说明", 100, 280]];
  const page = (id: string, words: Run[], extra: object = {}) => ({ id, label: id, blocks: [], images: [], text: "", ...extra,
    pdfText: { candidate: false, reason: "", blocks: [], lines: [], omittedMargins: [], words: words.map(([text, x, y]) => ({ text, box: [x, y, text.length * 14, 12] })) } }) as unknown as ImportUnit;
  const reading = (markdown: string, crops: number[][] = []) => ({ markdown, warnings: [], uncertainties: [], figures: crops.map((crop, index) => ({ id: `figure_${index + 1}`, crop })) }) as unknown as ImportTranscript;
  const whole = "在无氧条件下，铁和硫酸根离子发生反应：$4Fe \\xlongequal{\\text{细菌}} FeS$\n滴加混合溶液后，铁片表面将出现颜色，出现蓝色和红色区域，较长时间后变黄。说明";
  const without = whole.replace("\\text{细菌}", "");

  it("are found by their characters on a page that has no lines to compare, with what is printed before them", () => {
    expect(pdfMissingWords(page("p", runs), reading(whole), [])).toEqual([]);
    expect(pdfMissingWords(page("p", runs), reading(without), [])).toEqual([{ word: "细菌", before: "在无氧条件下，铁和硫酸根离子发生反应：" }]);
    // A longer line with a few characters read otherwise is there.
    expect(pdfMissingWords(page("p", runs), reading(whole.replace("较长时间", "较长时问")), [])).toEqual([]);
  });

  it("are not those of a figure, its name, the margins, an advert, or what other pages have in the same place", () => {
    const none = (extra: Run[], others: ImportUnit[] = [], crops: number[][] = []) => expect(pdfMissingWords(page("p", [...runs, ...extra]), reading(whole, crops), others)).toEqual([]);
    none([["电极", 600, 500]], [], [[550, 450, 200, 200]]);
    none([["第5题图", 600, 500]]);
    none([["绝密", 100, 20], ["试卷", 100, 955]]);
    none([["来源：某某资料公众号", 600, 250]]);
    none([["化学试题第3页", 400, 940]], [page("q", [["化学试题第4页", 402, 941]])]);
    expect(pdfMissingWords(page("p", [...runs, ["电极", 600, 500]]), reading(whole), [page("q", [["电极", 100, 500]])])).toHaveLength(1);
  });

  it("are not looked for in a scanner's layer, or where the layer is not what is seen", () => {
    expect(pdfMissingWords(page("p", runs, { scanned: true }), reading(without), [])).toEqual([]);
    const other: Run[] = ["甲乙", "丙丁", "戊己", "庚辛", "壬癸"].map((word, index) => [word, 100, 400 + index * 20]);
    expect(pdfMissingWords(page("p", [...runs, ...other]), reading(whole), [])).toEqual([]);
  });
});
