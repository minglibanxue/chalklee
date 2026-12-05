import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChalkLeePageAppearance } from "@chalklee/format";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import { Inspector, questionSteps } from "./Inspector";
import { ChalkLeePaperProperties } from "../editor/ChalkLeePaperProperties";
import { parseHTML } from "linkedom";
import type { OutlineItem } from "../viewers/types";
import type { ChalkLeeInspectorBox, ChalkLeeInspectorSubject, ChalkLeeInspectorTab } from "../editor/inspectorContext";

describe("stepping through questions", () => {
  const outline: OutlineItem[] = [
    { id: "q1", label: "第 1 题", level: 1, kind: "question", target: "q1" },
    { id: "g2", label: "题组 2", level: 1, kind: "question", questionGroup: true, childQuestionIds: ["g2a", "g2b"], target: "g2" },
    { id: "p3", label: "第 3 题", level: 1, kind: "question", target: "p3", groupId: "passage" },
    { id: "p4", label: "第 4 题", level: 1, kind: "question", target: "p4", groupId: "passage" },
    { id: "q5", label: "第 5 题", level: 1, kind: "question", target: "q5" }
  ];
  it("steps from a subquestion by its numbered group and from a passage by its first and last question", () => {
    expect(questionSteps(outline, "q1")).toEqual({ previous: null, next: outline[1] });
    expect(questionSteps(outline, "g2b")).toEqual({ previous: outline[0], next: outline[2] });
    expect(questionSteps(outline, "p3")).toEqual({ previous: outline[1], next: outline[3] });
    expect(questionSteps(outline, "passage")).toEqual({ previous: outline[1], next: outline[4] });
    expect(questionSteps(outline, "q5")).toEqual({ previous: outline[3], next: null });
    expect(questionSteps(outline, "missing")).toBeNull();
  });
});

describe("contextual properties presentation", () => {
  const file = { path: "/lesson.chalklee", extension: "chalklee", status: "editable", size: 2048, modifiedAt: 0 } as WorkspaceFileNode;
  const page: ChalkLeePageAppearance = { size: "A4", orientation: "portrait", marginsPt: { top: 36, right: 42, bottom: 48, left: 54 }, background: { type: "solid", color: "#ffffff" }, printBackground: false };
  function render(questionId: string | null, currentFile: WorkspaceFileNode | null = file, currentPage = page, paper = { year: null as number | null, grade: null as number | null, note: null as string | null }, relativePath = "lesson.chalklee",
    options: { page?: ChalkLeeInspectorTab; subject?: ChalkLeeInspectorSubject | null; questions?: number; box?: ChalkLeeInspectorBox | null; boxes?: ChalkLeeInspectorBox[] } = {}) {
    const subject = options.subject !== undefined ? options.subject : questionId ? { kind: "question" as const, id: questionId, label: "第 2 题" } : null;
    const total = options.questions ?? 0;
    return renderToStaticMarkup(createElement(Inspector, {
      inspectorTarget: { owner: {} as HTMLElement, filePath: file.path, questionId, questionLabel: questionId ? "第 2 题" : null, subject, page: currentPage, changePage: () => undefined,
        question: questionId ? { id: questionId, label: "第 2 题" } : null, box: options.box ?? null, boxes: options.boxes ?? [],
        questionStats: total ? { total, withAnswer: total, withAnalysis: total, withoutAnswer: 0, withoutAnalysis: 0, ids: [], withoutAnswerIds: [], withoutAnalysisIds: [] } : undefined,
        paper, paperLead: "期中考试", changePaper: () => undefined },
      file: currentFile, relativePath, onOutline: () => undefined, page: options.page,
      outline: [{ id: "q1", label: "第 1 题 · 函数", level: 1, kind: "question", target: "q1" }, { id: "q2", label: "第 2 题", level: 1, kind: "question", target: "q2" }]
    }));
  }
  const tabs = (html: string) => Array.from(parseHTML(html).document.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
    .map(tab => [tab.textContent, tab.getAttribute("aria-selected"), tab.disabled]);

  it("keeps the document's page while a question is selected, until the teacher opens the question's", () => {
    const html = render("q2");
    expect(tabs(html)).toEqual([["文档", "true", false], ["题目", "false", false]]);
    // The document's properties show; the question's number and steps belong to its own page.
    expect(html).toContain('aria-label="版面"');
    expect(html).not.toContain('aria-label="上一题"');
    expect(html).not.toContain("data-outline-id");
  });

  it("titles the selected question's page with its number and steps to the questions around it", () => {
    const html = render("q2", file, page, undefined, undefined, { page: "question" });
    expect(tabs(html)).toEqual([["文档", "false", false], ["题目", "true", false]]);
    const { document } = parseHTML(html);
    const step = (label: string) => document.querySelector<HTMLButtonElement>(`.inspector-section-heading [aria-label="${label}"]`)!;
    expect([step("上一题").disabled, step("下一题").disabled]).toEqual([false, true]);
    expect(html).toContain("第 2 题");
    expect(html).not.toContain("第 2 题 · 属性");
    expect(html).not.toContain('role="dialog"');
    // The document's page stays mounted behind it, keeping its place.
    expect(document.querySelector('[role="tabpanel"][hidden] [aria-label="版面"]')).not.toBeNull();
  });

  it("offers the question page on a paper with questions and the box page on one with boxes, each stepping through its own", () => {
    // A paper without either has the document's properties alone.
    expect(tabs(render(null))).toEqual([]);
    expect(render(null)).toContain("文档属性");
    expect(tabs(render(null, file, page, undefined, undefined, { questions: 3 }))).toEqual([["文档", "true", false], ["题目", "false", false]]);
    const boxes = [{ id: "b1", label: "知识梳理" }, { id: "b2", label: "例题" }, { id: "b3", label: "第 3 个盒子" }];
    expect(tabs(render(null, file, page, undefined, undefined, { questions: 3, boxes }))).toEqual([["文档", "true", false], ["题目", "false", false], ["盒子", "false", false]]);
    expect(tabs(render(null, file, page, undefined, undefined, { boxes }))).toEqual([["文档", "true", false], ["盒子", "false", false]]);
    // A cover, contents, header or footer opens over the document's page, not on a page of the switch.
    expect(tabs(render(null, file, page, undefined, undefined, { subject: { kind: "paperElement", element: "header" } }))).toEqual([]);
    // The box page names the box and steps to those around it; the question selected stays for its own page.
    const boxPage = render("q2", file, page, undefined, undefined, { questions: 3, boxes, box: boxes[1], page: "box" });
    expect(tabs(boxPage).map(tab => tab[1])).toEqual(["false", "false", "true"]);
    const { document } = parseHTML(boxPage);
    const step = (label: string) => document.querySelector<HTMLButtonElement>(`.inspector-section-heading [aria-label="${label}"]`)!;
    expect([step("上一个盒子").disabled, step("下一个盒子").disabled]).toEqual([false, false]);
    expect(document.querySelector(".inspector-section-detail")?.textContent).toBe("例题");
    // Left on a page whose question or box is gone, it says what to do.
    expect(render(null, file, page, undefined, undefined, { questions: 3, page: "question" })).toContain("在纸上选中题目");
    expect(render(null, file, page, undefined, undefined, { boxes, page: "box" })).toContain("在纸上选中盒子");
  });

  it("keeps paper inside document properties without subject or document tag controls", () => {
    const html = render(null);
    // A row of 版面 naming the paper, its settings on a page of their own.
    expect(html).toContain("<span>纸张</span><small>A4 纵向</small>");
    expect(html).not.toContain("210 × 297 mm");
    const settings = renderToStaticMarkup(createElement(ChalkLeePaperProperties, { page, onChange: () => undefined }));
    for (const value of ["纸张属性", "A4", "纵向", "210 × 297 mm", "页边距", 'aria-label="上页边距（毫米）"', 'value="12.7"', 'value="16.9"']) expect(settings).toContain(value);
    expect(settings).toContain('role="combobox" aria-label="纸张方向"');
    expect(settings).not.toContain('aria-label="纸张底色"');
    expect(html).not.toContain("题目边框");
    expect(html).not.toContain('role="switch"');
    expect(html).not.toContain('aria-label="文档学科"');
    expect(html).not.toContain('aria-label="文档标签"');
    expect(html).not.toContain('aria-label="添加题目标签"');
  });

  it("shows the paper's year and grade as read from its folders until the teacher picks one", () => {
    expect(render(null)).toContain("<span>未识别</span>");
    const detected = render(null, file, page, { year: null, grade: null, note: null }, "2024 初三/期中.chalklee");
    for (const value of ["<span>2024（自动）</span>", "<span>九年级（自动）</span>"]) expect(detected).toContain(value);
    const chosen = render(null, file, page, { year: 2023, grade: 8, note: null }, "2024 初三/期中.chalklee");
    for (const value of ["<span>2023</span>", "<span>八年级</span>"]) expect(chosen).toContain(value);
    expect(chosen).not.toContain("（自动）");
  });

  it("shows the teacher's note on the document in its own group", () => {
    const empty = render(null);
    // Named like the rows above it; without a note, it offers to add one.
    expect(empty).toContain("<span>备注</span>");
    expect(empty).toContain('title="添加备注"');
    expect(empty).not.toContain('aria-label="备注"');
    const noted = render(null, file, page, { year: null, grade: null, note: "实验中学 2024 期中，均分 78" });
    expect(noted).toContain(">实验中学 2024 期中，均分 78</textarea>");
  });

  it("keeps saved landscape dimensions and background appearance without background controls", () => {
    const custom: ChalkLeePageAppearance = { ...page, size: "custom", widthPt: 360, heightPt: 720, orientation: "landscape", background: { type: "image", assetId: "paper", fit: "cover", opacity: 1, fallbackColor: "#fffaf0" }, printBackground: true };
    expect(render(null, file, custom)).toContain("<small>自定义 横向</small>");
    const html = renderToStaticMarkup(createElement(ChalkLeePaperProperties, { page: custom, onChange: () => undefined }));
    for (const value of ["自定义", "横向", "254 × 127 mm", "background:#fffaf0"]) expect(html).toContain(value);
    for (const value of ["图片背景", "打印底色", 'type="color"', 'role="switch"']) expect(html).not.toContain(value);
  });

  it("does not reuse the old question or paper before another ChalkLee has loaded", () => {
    const html = render("q2", { ...file, path: "/another.chalklee" });
    expect(html).toContain("正在读取文档属性");
    expect(html).not.toContain('aria-label="文档标签"');
    expect(html).not.toContain("七年级");
    expect(html).not.toContain("第 2 题 · 属性");
    expect(html).not.toContain("210 × 297 mm");
  });

  it.each<WorkspaceFileNode["extension"]>(["docx", "pdf", "md", "markdown"])("keeps essential %s file information without redundant tags", extension => {
    const html = render(null, { ...file, extension });
    expect(html).toContain(extension === "md" || extension === "markdown" ? "Markdown 文档" : extension.toUpperCase());
    expect(html).toContain("2.0 KB");
    expect(html).toContain("文档属性");
    expect(html).not.toContain('role="tab"');
    expect(html).toContain(extension === "md" || extension === "markdown" ? "可编辑" : "只读预览");
    expect(html).not.toContain("文件位置");
    expect(html).not.toContain(file.path);
    expect(html).not.toContain("来源");
    expect(html).not.toContain("#本地");
    expect(html).not.toContain('aria-label="文档标签"');
    expect(html).not.toContain('class="tag-chip-list"');
  });

  it("does not invent document tags when no file is open", () => {
    const html = render(null, null);
    expect(html).toContain("尚未打开文件");
    expect(html).not.toContain('aria-label="文档标签"');
  });
});
