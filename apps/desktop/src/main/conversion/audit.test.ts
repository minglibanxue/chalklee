import { describe, expect, it, vi } from "vitest";
import { auditImportContent, importFormulaAuditBatches, parseImportAudit, parseOptionPrefixAudit, parseCropTextAudit, parseFigureLabelAudit, parseFigureLabelOptions } from "./audit";
import * as agent from "./model";

const reply = (observations: Record<string, unknown> = {}) => JSON.stringify({ checkedIds: ["figure_1"], containsFigure: true, sourceOptionLabel: "", combinedOptionLabels: [], outsideBodyText: [], issues: [], cropFigureLabels: [], sourceFigureLabels: [], outsideOptionPrefixes: [], oldQuestionCaptions: [], optionPrefixes: [], ...observations });

describe("independent pixel audit coverage", () => {
  it("detects a separate caption repeated beside pixels that already contain it", async () => {
    const call = vi.spyOn(agent, "runImportAgent").mockResolvedValue(reply({ cropFigureLabels: ["图1"], sourceFigureLabels: ["图1"] }));
    try {
      const issues = await auditImportContent({ model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" }, "figures", {
        ids: ["figure_1"], context: { markdown: "如图1回答。\n[[figure_1]]\n\n图 1\n1. 问题" }, images: []
      }, new AbortController().signal);
      expect(issues).toEqual([{ id: "figure_1", reason: expect.stringContaining("图注重复转录"), duplicateCaptions: ["图1"] }]);
      expect(call).toHaveBeenCalledTimes(1);
    } finally { call.mockRestore(); }
  });
  describe("with DeepSeek", () => {
    const deepSeek = { provider: "deepseek", model: "vision", baseUrl: "https://api.deepseek.com/v1", apiKey: "test-only" };
    /** The stages asked, with how they were to be thought over, and what came of it. */
    const audited = async (replies: string[], options: { clear?: boolean; cut?: boolean; credentials?: object; optionLabel?: string } = {}) => {
      const call = vi.spyOn(agent, "runImportAgent");
      replies.forEach(text => call.mockResolvedValueOnce(text));
      try {
        const issues = await auditImportContent({ ...deepSeek, ...options.credentials } as never, "figures", {
          ids: ["figure_1"], context: { markdown: "[[figure_1]]", figures: [{ id: "figure_1", ...(options.optionLabel ? { optionLabel: options.optionLabel } : {}) }] }, images: [],
          ...(options.clear === undefined ? {} : { clear: () => options.clear! }), ...(options.cut ? { cut: () => true } : {})
        }, new AbortController().signal);
        return { issues: issues.map(issue => issue.reason), asked: call.mock.calls.map(([credentials, , , , , , stage]) => [stage, credentials.reasoningEffort]) };
      } finally { call.mockRestore(); }
    };
    const words = reply({ outsideBodyText: ["A. 甲是细胞核"] });

    it("passes a crop the program finds nothing wrong with when a quick look finds nothing either", async () => {
      expect(await audited([reply()], { clear: true })).toEqual({ issues: [], asked: [["audit-figures-quick", undefined]] });
    });

    it("thinks over whatever a quick look finds, or does not answer plainly, and goes by that", async () => {
      const both = [["audit-figures-quick", undefined], ["audit-figures", "low"]];
      expect(await audited([words, reply()], { clear: true })).toEqual({ issues: [], asked: both });
      expect(await audited([words, words], { clear: true })).toEqual({ issues: [expect.stringContaining("A. 甲是细胞核")], asked: both });
      for (const unusable of ["not JSON", reply({ sourceOptionLabel: "unknown" }), reply({ containsFigure: "yes" })])
        expect(await audited([unusable, reply()], { clear: true })).toEqual({ issues: [], asked: both });
    });

    it("checks a DeepSeek model reached through a command-line tool the same way, and no other model there", async () => {
      const tool = { provider: "codebuddy", baseUrl: "cli:codebuddy", cli: { provider: "codebuddy" } };
      expect(await audited([reply()], { clear: true, credentials: { ...tool, model: "deepseek-v4.1-flash" } })).toEqual({ issues: [], asked: [["audit-figures-quick", undefined]] });
      expect(await audited([words, reply()], { clear: true, credentials: { ...tool, model: "deepseek-v4.1-flash" } }))
        .toEqual({ issues: [], asked: [["audit-figures-quick", undefined], ["audit-figures", "low"]] });
      expect(await audited([reply()], { clear: true, credentials: { ...tool, model: "hy4flash" } })).toEqual({ issues: [], asked: [["audit-figures", undefined]] });
    });

    it("only looks quickly at a crop the program has found cut, which is repaired whatever the look says", async () => {
      const quick = [["audit-figures-quick", undefined]];
      expect(await audited([reply()], { cut: true })).toEqual({ issues: [], asked: quick });
      expect(await audited([words], { cut: true })).toEqual({ issues: [expect.stringContaining("A. 甲是细胞核")], asked: quick });
      // Whose choice it is takes a thorough check once the crop is whole; a look with no usable answer takes one now.
      expect(await audited([reply({ sourceOptionLabel: "unknown" })], { cut: true, optionLabel: "A" })).toEqual({ issues: [], asked: quick });
      expect((await audited(["not JSON", "not JSON", reply()], { cut: true })).asked.at(-1)).toEqual(["audit-figures", "low"]);
      expect((await audited([reply()], { cut: true, credentials: { provider: "other", baseUrl: "https://example.invalid" } })).asked).toEqual([["audit-figures", undefined]]);
    });

    it("thinks over a crop the program is not sure of at once, as it does where it is not told", async () => {
      for (const clear of [false, undefined]) expect(await audited([reply()], { clear })).toEqual({ issues: [], asked: [["audit-figures", "low"]] });
    });

    it("looks quickly where a thorough check takes too long, and lets no crop pass by that", async () => {
      /** A thorough check that fails after so many seconds, and the quick look at the crop after it. */
      const late = async (seconds: number, quick: string | Error, unchecked?: (id: string) => void) => {
        let now = 1_000_000;
        const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
        const call = vi.spyOn(agent, "runImportAgent").mockImplementationOnce(async () => { now += seconds * 1000; throw new Error("模型请求超时，请重试。"); });
        if (quick instanceof Error) call.mockRejectedValueOnce(quick); else call.mockResolvedValueOnce(quick);
        try {
          const issues = await auditImportContent(deepSeek, "figures", { ids: ["figure_1"], context: { markdown: "[[figure_1]]", figures: [{ id: "figure_1" }] }, images: [], ...(unchecked ? { unchecked } : {}) }, new AbortController().signal);
          return { issues: issues.map(issue => issue.reason), asked: call.mock.calls.map(([, , , , , , stage]) => stage) };
        } finally { call.mockRestore(); clock.mockRestore(); }
      };
      const both = ["audit-figures", "audit-figures-quick"], unchecked = vi.fn();
      expect(await late(45, words, unchecked)).toEqual({ issues: [expect.stringContaining("A. 甲是细胞核")], asked: both });
      expect(unchecked).not.toHaveBeenCalled();
      // Nothing found, no certain owner, no usable answer and none at all: the crop is one that could not be checked.
      for (const quick of [reply(), reply({ sourceOptionLabel: "unknown" }), "not JSON", new Error("模型请求超时，请重试。")]) {
        unchecked.mockClear();
        expect(await late(45, quick, unchecked)).toEqual({ issues: [], asked: both });
        expect(unchecked).toHaveBeenCalledExactlyOnceWith("figure_1");
      }
      await expect(late(45, reply())).rejects.toThrow("裁图核对未完成");
      // A connection that is lost fails at once, and is no slow answer.
      await expect(late(3, reply(), unchecked)).rejects.toThrow("模型请求超时");
    });

    it("does not look quickly where thinking is the teacher's choice or the service is another", async () => {
      expect((await audited([reply()], { clear: true, credentials: { reasoningEffort: "high" } })).asked).toEqual([["audit-figures", "high"]]);
      expect((await audited([reply()], { clear: true, credentials: { provider: "other", baseUrl: "https://example.invalid" } })).asked).toEqual([["audit-figures", undefined]]);
    });
  });
  it("detects a figure's number read after the questions it floats beside, when the page has only that one line of it", async () => {
    const call = vi.spyOn(agent, "runImportAgent").mockResolvedValue(reply({ cropFigureLabels: ["图 2"], sourceFigureLabels: ["图 2"] }));
    try {
      const audit = (markdown: string) => auditImportContent({ model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" }, "figures", {
        ids: ["figure_1"], context: { markdown }, images: [] }, new AbortController().signal);
      expect(await audit("3. 天气过程是\n[[figure_1]]\nA.\n4. 变化是\nA.\n图 2\n图 3 示意天津。")).toEqual([expect.objectContaining({ id: "figure_1", duplicateCaptions: ["图2"] })]);
      // Two lines of the number cannot tell which one is this figure's.
      expect(await audit("3. 天气过程是\n[[figure_1]]\nA.\n图 2\n4. 变化是\n图 2")).toEqual([]);
    } finally { call.mockRestore(); }
  });
  it("does not ask a crop for the part number printed as text beside it, only for what it really lacks", async () => {
    const call = vi.spyOn(agent, "runImportAgent").mockResolvedValue(reply({ sourceFigureLabels: ["(1)", "图2"],
      issues: [{ id: "figure_1", reason: "左侧边缘截断：题号“（1）”的左括号在裁片中缺失；右侧的火柴棒被截断" }] }));
    try {
      const audit = (markdown: string) => auditImportContent({ model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" }, "figures", { ids: ["figure_1"], context: { markdown }, images: [] }, new AbortController().signal);
      for (const markdown of ["（1） [[figure_1]]\n(2) [[figure_2]]", "(1)\n[[figure_1]]"]) {
        const reasons = (await audit(markdown)).map(issue => issue.reason).join("；");
        expect(reasons).not.toContain("左括号");
        expect(reasons).not.toMatch(/标注[^，]*\(1\)/);
        expect(reasons).toContain("右侧的火柴棒被截断");
        expect(reasons).toContain("图2");
      }
      // A number that is nowhere in the text is still asked for.
      expect((await audit("如图。\n[[figure_1]]")).map(issue => issue.reason).join("；")).toMatch(/标注 \(1\)/);
    } finally { call.mockRestore(); }
  });
  it("names a figure whose check gives no usable reply, and still returns what was found in the others", async () => {
    const call = vi.spyOn(agent, "runImportAgent").mockImplementation(async (_credentials, prompt) => JSON.parse(prompt.split("\n上次回复")[0]).id === "figure_1"
      ? reply({ checkedIds: [] }) : reply({ checkedIds: ["figure_2"], issues: [{ id: "figure_2", reason: "右侧被截断" }] }));
    try {
      const unchecked: string[] = [];
      const input = { ids: ["figure_1", "figure_2"], context: { markdown: "" }, images: [] }, credentials = { model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" };
      expect(await auditImportContent(credentials, "figures", { ...input, unchecked: id => unchecked.push(id) }, new AbortController().signal)).toEqual([{ id: "figure_2", reason: "右侧被截断" }]);
      expect(unchecked).toEqual(["figure_1"]);
      expect(call).toHaveBeenCalledTimes(3);
      await expect(auditImportContent(credentials, "figures", input, new AbortController().signal)).rejects.toThrow("没有完整覆盖");
    } finally { call.mockRestore(); }
  });
  it("keeps what was found in a page's other figures when one figure's check gets no reply, unless the service failed", async () => {
    const run = async (failure: string) => {
      const call = vi.spyOn(agent, "runImportAgent").mockImplementation(async (_credentials, prompt) => {
        if (JSON.parse(prompt).id === "figure_1") throw new Error(failure);
        return reply({ checkedIds: ["figure_2"], outsideBodyText: ["2. 下一题"] });
      });
      const unchecked: string[] = [];
      try {
        const issues = await auditImportContent({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" } as never, "figures", { ids: ["figure_1", "figure_2"], images: [],
          context: { markdown: "[[figure_1]]\n[[figure_2]]", figures: [{ id: "figure_1" }, { id: "figure_2" }] }, unchecked: id => unchecked.push(id) }, new AbortController().signal);
        return { found: issues.map(issue => issue.id), unchecked, calls: call.mock.calls.length };
      } finally { call.mockRestore(); }
    };
    expect(await run("模型返回了空结果，请重试。")).toEqual({ found: ["figure_2"], unchecked: ["figure_1"], calls: 2 });
    await expect(run("503: Service Unavailable")).rejects.toThrow("503");
  });
  it("drops a caption or text the check says the crop holds when the page prints it only away from the crop", async () => {
    const call = vi.spyOn(agent, "runImportAgent").mockResolvedValue(reply({ oldQuestionCaptions: ["第6题图"], outsideBodyText: ["则∠BGF="] }));
    try {
      const audit = (printedAway?: (id: string, text: string) => boolean) => auditImportContent({ model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" }, "figures", {
        ids: ["figure_1"], context: {}, images: [], printedAway }, new AbortController().signal);
      expect(await audit(() => true)).toEqual([]);
      expect(await audit(() => false)).toEqual([expect.objectContaining({ reason: expect.stringContaining("则∠BGF=") }), expect.objectContaining({ reason: expect.stringContaining("第6题图") })]);
    } finally { call.mockRestore(); }
  });
  it.each([["A", ""], ["", "B"], ["A", "B"]])("rejects a crop assigned to a different source region (%s/%s)", async (expected, actual) => {
    const call = vi.spyOn(agent, "runImportAgent").mockResolvedValue(reply({ sourceOptionLabel: actual }));
    try {
      const issues = await auditImportContent({ model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" }, "figures", {
        ids: ["figure_1"], context: { figures: [{ id: "figure_1", ...(expected ? { optionLabel: expected } : {}) }] }, images: []
      }, new AbortController().signal);
      expect(issues).toEqual([{ id: "figure_1", reason: expect.stringContaining("题图归属不符") }]);
      expect(call).toHaveBeenCalledTimes(1);
    } finally { call.mockRestore(); }
  });
  it("does not ask whose a drawing is that was found in its line on the page, and still checks its crop", async () => {
    const call = vi.spyOn(agent, "runImportAgent");
    const check = (figure: object) => auditImportContent({ model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" }, "figures", {
      ids: ["figure_1"], context: { figures: [{ id: "figure_1", optionLabel: "D", ...figure }] }, images: [] }, new AbortController().signal);
    try {
      for (const sourceOptionLabel of ["", "B", "unknown"]) {
        call.mockClear().mockResolvedValue(reply({ sourceOptionLabel }));
        expect(await check({ placed: true })).toEqual([]);
        expect(call).toHaveBeenCalledTimes(1);
      }
      call.mockResolvedValue(reply({ sourceOptionLabel: "B", containsFigure: false }));
      expect(await check({ placed: true })).toEqual([expect.objectContaining({ reason: expect.stringContaining("图文类型不符") })]);
    } finally { call.mockRestore(); }
  });
  it.each([{ containsFigure: false }, { combinedOptionLabels: ["A", "B", "C", "D"] }, { outsideBodyText: ["由图读出电阻为____Ω"] }])("rejects unusable, combined or text-contaminated crops in the same pixel check: %j", async observation => {
    const call = vi.spyOn(agent, "runImportAgent").mockResolvedValue(reply(observation));
    try {
      const issues = await auditImportContent({ model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" }, "figures", { ids: ["figure_1"], context: {}, images: [] }, new AbortController().signal);
      expect(issues).toHaveLength(1);
      expect(issues[0].reason).toContain(observation.containsFigure === false ? "没有题图" : observation.outsideBodyText ? "混入图外正文" : "图形选项未拆分");
      expect(call).toHaveBeenCalledTimes(1);
    } finally { call.mockRestore(); }
  });
  it("does not count stray punctuation as body text mixed into a crop", async () => {
    const call = vi.spyOn(agent, "runImportAgent").mockResolvedValue(reply({ outsideBodyText: ["。", "。"] }));
    try {
      expect(await auditImportContent({ model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" }, "figures", { ids: ["figure_1"], context: {}, images: [] }, new AbortController().signal)).toEqual([]);
    } finally { call.mockRestore(); }
  });
  it("keeps an image embedded in the original judged to be a printed equation while still checking its other defects", async () => {
    const call = vi.spyOn(agent, "runImportAgent").mockResolvedValueOnce(reply({ containsFigure: false })).mockResolvedValueOnce(reply({ containsFigure: false, outsideBodyText: ["HY代表H2O"] }));
    try {
      const input = { ids: ["figure_1"], context: { figures: [{ id: "figure_1", embedded: true }] }, images: [] };
      const credentials = { model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" };
      expect(await auditImportContent(credentials, "figures", input, new AbortController().signal)).toEqual([]);
      const issues = await auditImportContent(credentials, "figures", input, new AbortController().signal);
      expect(issues.map(issue => issue.reason)).toEqual([expect.stringContaining("混入图外正文")]);
    } finally { call.mockRestore(); }
  });
  it("recovers an incomplete label response and still reports a missing source label", async () => {
    const call = vi.spyOn(agent, "runImportAgent").mockResolvedValueOnce('{"labels":[]}')
      .mockResolvedValueOnce(reply({ sourceFigureLabels: ["图2"] }));
    try {
      const images = ["figure_1", "source_figure_1"].map(id => ({ id, dataUrl: "data:image/png;base64,AA==", widthPt: 100, heightPt: 100 }));
      const issues = await auditImportContent({ model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" }, "figures", { ids: ["figure_1"], context: {}, images }, new AbortController().signal);
      expect(issues).toEqual([{ id: "figure_1", reason: expect.stringContaining("图2 未出现在实际裁片") }]);
      expect(call).toHaveBeenCalledTimes(2);
    } finally { call.mockRestore(); }
  });
  it("excludes confirmed adjacent choice prefixes while retaining actual missing subplot labels", async () => {
    const call = vi.spyOn(agent, "runImportAgent").mockResolvedValue(reply({ sourceFigureLabels: ["(A)", "(B)", "图2"], optionPrefixes: [{ label: "(B)", text: "点 B" }] }));
    try {
      const issues = await auditImportContent({ model: "vision", baseUrl: "https://example.invalid/v1", apiKey: "test-only" }, "figures", { ids: ["figure_1"], context: { figures: [{ id: "figure_1" }] }, images: [{ id: "source_figure_1", dataUrl: "data:image/png;base64,AA==", widthPt: 100, heightPt: 100 }] }, new AbortController().signal);
      expect(issues).toEqual([{ id: "figure_1", reason: expect.stringContaining("子图标注 (A)、图2 未出现在实际裁片") }]);
    } finally { call.mockRestore(); }
  });
  it("requires actual option text and restricts exclusions to the ambiguous labels", () => {
    expect(parseFigureLabelOptions('{"optionPrefixes":[]}', ["(A)"])).toEqual([]);
    expect(() => parseFigureLabelOptions('{"optionPrefixes":[{"label":"(A)","text":""}]}', ["(A)"])).toThrow("原文依据");
    expect(() => parseFigureLabelOptions('{"optionPrefixes":[{"label":"图2","text":"内容"}]}', ["(A)"])).toThrow("原文依据");
  });
  it("focuses ambiguous division operators separately and covers every remaining formula in small batches", () => {
    const ids = Array.from({ length: 24 }, (_, i) => `math_${i + 1}`);
    const formulas = Object.fromEntries(ids.map(id => [id, "x+1"]));
    formulas.math_13 = "(x+1)\\div x";
    const batches = importFormulaAuditBatches(ids, formulas);
    expect(batches[0]).toEqual(["math_13"]);
    expect(batches.every(batch => batch.length <= 10)).toBe(true);
    expect(batches.flat().sort()).toEqual([...ids].sort());
  });
  it("converts explicit corner coordinates inside the original formula band", () => {
    const data = { coordinateFormat: "xyxy", checkedIds: ["math_1"], issues: [{ id: "math_1", reason: "原稿是加号", observedLatex: "x+1", imageId: "band_3", box: [600, 700, 900, 750] }] };
    expect(parseImportAudit(JSON.stringify(data), ["math_1"], "formulas")[0].box).toEqual([600, 892, 300, 18]);
    expect(() => parseImportAudit(JSON.stringify({ ...data, coordinateFormat: "unknown" }), ["math_1"], "formulas")).toThrow("坐标格式");
  });
  it("does not accept omitted, duplicated or invented checks as a clean audit", () => {
    for (const checkedIds of [["figure_1"], ["figure_1", "figure_1"], ["figure_1", "figure_3"]]) {
      expect(() => parseImportAudit(JSON.stringify({ checkedIds, issues: [] }), ["figure_1", "figure_2"], "figures")).toThrow("完整覆盖");
    }
    expect(parseImportAudit('{"checkedIds":["figure_2","figure_1"],"issues":[]}', ["figure_1", "figure_2"], "figures")).toEqual([]);
  });
  it("requires a valid source region for each formula discrepancy", () => {
    const issue = { id: "math_1", reason: "运算符不符", observedLatex: "x+1", imageId: "band_3", box: [100, 200, 150, 30] };
    const reply = (entry: unknown) => JSON.stringify({ checkedIds: ["math_1"], issues: [entry] });
    expect(parseImportAudit(reply(issue), ["math_1"], "formulas")).toEqual([{ id: "math_1", reason: "运算符不符", observedLatex: "x+1", box: [100, 712, 150, 10.8] }]);
    expect(parseImportAudit(reply(issue), ["math_1"], "formulas", { math_1: "x + 1" })).toEqual([]);
    expect(() => parseImportAudit(reply({ ...issue, observedLatex: undefined }), ["math_1"], "formulas")).toThrow("原稿公式");
    expect(() => parseImportAudit(reply({ ...issue, imageId: "page_1" }), ["math_1"], "formulas")).toThrow("条带编号");
    expect(() => parseImportAudit(reply({ ...issue, box: undefined }), ["math_1"], "formulas")).toThrow("局部图像范围");
    expect(() => parseImportAudit(reply({ ...issue, box: [990, 0, 100, 20] }), ["math_1"], "formulas")).toThrow("局部图像范围");
    expect(() => parseImportAudit(reply({ ...issue, id: "math_2" }), ["math_1"], "formulas")).toThrow("问题归属");
  });
});

it("requires explicit pixel-derived option-prefix text, retaining a clean empty inventory", () => {
  expect(parseOptionPrefixAudit('{"outsideOptionPrefixes":["A.","B"]}')).toEqual(["A.", "B"]);
  expect(parseOptionPrefixAudit('{"outsideOptionPrefixes":[]}')).toEqual([]);
  expect(() => parseOptionPrefixAudit('{"outsideOptionPrefixes":["probably A"]}')).toThrow("实际文字");
  expect(() => parseOptionPrefixAudit('{"issues":[]}')).toThrow("实际文字");
});

it("distinguishes obsolete question captions from meaningful figure labels", () => {
  expect(parseCropTextAudit('{"outsideOptionPrefixes":[],"oldQuestionCaptions":["第 6 题图","（第12题）","图1","从正面看"]}')).toEqual({ outsideOptionPrefixes: [], oldQuestionCaptions: ["第 6 题图", "（第12题）"] });
});

it("rejects obsolete caption restoration while retaining a separate actual crop defect", async () => {
  const call = vi.spyOn(agent, "runImportAgent").mockResolvedValue(reply({ issues: [{ id: "figure_1", reason: "顶部混入邻题文字残笔；底部截断第8题图，导致图题标签不完整。" }] }));
  try {
    const issues = await auditImportContent({ model: "vision", baseUrl: "https://example.invalid/v1", apiKey: "test-only" }, "figures", { ids: ["figure_1"], context: { figures: [{ id: "figure_1" }] }, images: [] }, new AbortController().signal);
    expect(issues).toEqual([{ id: "figure_1", reason: "顶部混入邻题文字残笔；" }]);
  } finally { call.mockRestore(); }
});

it.each([
  ["原稿红框下方可见‘第12题图’，实际裁片未包含该图号文字；图内 A、B、C 标签及三角形线条完整；", false],
  ["原稿下方的（第十二题）未纳入裁片，须补回。", false],
  ["未包含第12题图，且点C字母缺失。", true],
  ["未包含第12题图，且缺少顶点C。", true],
  ["未包含第12题图，也未包含图2。", true],
  ["底部未包含第12题图；右侧单位被截断。", true],
  ["底部未包含正文引用的图2。", true]
])("distinguishes omitted question numbering from necessary marks: %s", async (reason, expectedIssue) => {
  const call = vi.spyOn(agent, "runImportAgent").mockResolvedValue(reply({ issues: [{ id: "figure_1", reason }] }));
  try {
    const issues = await auditImportContent({ model: "vision", baseUrl: "https://example.invalid/v1", apiKey: "test-only" }, "figures", { ids: ["figure_1"], context: { figures: [{ id: "figure_1" }] }, images: [] }, new AbortController().signal);
    expect(issues.length > 0).toBe(expectedIssue);
  } finally { call.mockRestore(); }
});

it("still rejects old question captions actually present in the saved crop", async () => {
  const call = vi.spyOn(agent, "runImportAgent").mockResolvedValue(reply({ oldQuestionCaptions: ["第12题图"] }));
  try {
    const issues = await auditImportContent({ model: "vision", baseUrl: "https://example.invalid/v1", apiKey: "test-only" }, "figures", { ids: ["figure_1"], context: { figures: [{ id: "figure_1" }] }, images: [] }, new AbortController().signal);
    expect(issues).toEqual([{ id: "figure_1", reason: expect.stringContaining("实际裁片仍有纯原题号图注") }]);
  } finally { call.mockRestore(); }
});

it("compares actual subfigure label inventories even when the general figure check passes", async () => {
  const call = vi.spyOn(agent, "runImportAgent").mockResolvedValue(reply({ cropFigureLabels: ["图1"], sourceFigureLabels: ["图1", "图2", "第12题图"] }));
  try {
    const images = ["figure_1", "source_figure_1"].map(id => ({ id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 100, heightPt: 100 }));
    const issues = await auditImportContent({ model: "vision", baseUrl: "https://example.invalid/v1", apiKey: "test-only" }, "figures", { ids: ["figure_1"], context: {}, images }, new AbortController().signal);
    expect(issues).toEqual([{ id: "figure_1", reason: expect.stringContaining("子图标注 图2 未出现在实际裁片") }]);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls.find(args => args[6] === "audit-figures")?.[2].map(image => image.id)).toEqual(["figure_1", "source_figure_1"]);
    expect(() => parseFigureLabelAudit('{"cropFigureLabels":[]}')).toThrow("子图标注");
    expect(parseFigureLabelAudit('{"cropFigureLabels":["图 1","（a）"],"sourceFigureLabels":["图1","(a)"]}')).toMatchObject({ cropFigureLabels: ["图1", "(a)"], sourceFigureLabels: ["图1", "(a)"] });
  } finally { call.mockRestore(); }
});

it("does not accept incomplete observations or silently keep an option prefix", async () => {
  const call = vi.spyOn(agent, "runImportAgent").mockResolvedValue(reply({ sourceOptionLabel: "C", outsideOptionPrefixes: ["C"] }));
  const input = { ids: ["figure_1"], context: { figures: [{ id: "figure_1", optionLabel: "C" }] }, images: [] };
  const credentials = { model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" };
  try {
    expect(await auditImportContent(credentials, "figures", input, new AbortController().signal)).toEqual([{ id: "figure_1", reason: expect.stringContaining("独立选项前缀 C") }]);
    expect(call).toHaveBeenCalledTimes(1);
    call.mockReset().mockResolvedValue('{"checkedIds":["figure_1"],"issues":[]}');
    await expect(auditImportContent(credentials, "figures", input, new AbortController().signal)).rejects.toThrow("子图标注");
    expect(call).toHaveBeenCalledTimes(2);
  } finally { call.mockRestore(); }
});
