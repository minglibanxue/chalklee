import { describe, expect, it } from "vitest";
import type { ChalkLeeBlockNode } from "@chalklee/format";
import { splitWordSourceBlocks, wordSourceEntries, wordSourceText } from "../../shared/conversion/wordSource";
import { importQuestionAnchors } from "../../shared/conversion/questionAnchors";
import { prepareReply } from "./documentImport";
import { assessAutonomousDraft, compileAutonomousDraft } from "./autonomous/state";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import type { ImportUnit, PreparedImport } from "../../shared/conversion/types";

describe("primary-school checkbox options and borderless grids", () => {
  it("splits side-by-side checkbox options while keeping arithmetic box equations intact", () => {
    const blocks: ChalkLeeBlockNode[] = [
      { type: "paragraph", attrs: { id: "p1" }, content: [{ type: "text", text: "长方体□  正方体□  圆柱□" }] },
      {
        type: "paragraph",
        attrs: { id: "p2" },
        content: [
          { type: "mathInline", attrs: { latex: "10" } }, { type: "text", text: " " }, { type: "mathInline", attrs: { latex: "\\square" } },
          { type: "text", text: " " }, { type: "mathInline", attrs: { latex: "8" } }, { type: "text", text: " " }, { type: "mathInline", attrs: { latex: "\\square" } },
          { type: "text", text: " " }, { type: "mathInline", attrs: { latex: "6" } }, { type: "text", text: " " }, { type: "mathInline", attrs: { latex: "\\square" } }
        ]
      },
      { type: "paragraph", attrs: { id: "p3" }, content: [{ type: "text", text: "10 > □   8 < □   3 + □ < 10" }] },
      { type: "paragraph", attrs: { id: "p4" }, content: [{ type: "text", text: "□ + □ = □" }] },
      { type: "paragraph", attrs: { id: "p5" }, content: [{ type: "text", text: "12-6 □  16-4 □  14-6 □" }] },
      {
        type: "paragraph",
        attrs: { id: "p6" },
        content: [
          { type: "text", text: "7颗□  6颗□  5颗□  " },
          { type: "imageInline", attrs: { id: "img1", assetId: "fig_counter" } }
        ]
      }
    ];
    const split = splitWordSourceBlocks(blocks).map(wordSourceText);
    expect(split).toEqual([
      "长方体□",
      "正方体□",
      "圆柱□",
      "$10$ $\\square$",
      "$8$ $\\square$",
      "$6$ $\\square$",
      "10 > □   8 < □   3 + □ < 10",
      "□ + □ = □",
      "12-6 □",
      "16-4 □",
      "14-6 □",
      "7颗□",
      "6颗□",
      "5颗□",
      "[图片 fig_counter]"
    ]);
  });

  it("never reads a range carried over to the start of a line as a question number", () => {
    expect(importQuestionAnchors("9 ~ 14 组数据未列出）。")).toEqual([]);
    expect(importQuestionAnchors("3 至 5 题为一组")).toEqual([]);
    expect(importQuestionAnchors("9 如图，求面积")).toHaveLength(1);
    expect(importQuestionAnchors("360 米/分的速度沿测试路匀速跑向 B 地")).toEqual([]);
    expect(importQuestionAnchors("12 元，乙种每件 8 元")).toEqual([]);
    expect(importQuestionAnchors("1 分析下列数据")).toHaveLength(1);
    expect(importQuestionAnchors("19. 甲以 360 米/分的速度")).toHaveLength(1);
  });

  it("never misreads numeric checkbox choices like '16 □' as question numbers", () => {
    expect(importQuestionAnchors("16 □")).toEqual([]);
    expect(importQuestionAnchors("16 [□]")).toEqual([]);
    expect(importQuestionAnchors("3 [○] 5")).toEqual([]);
    expect(importQuestionAnchors("14 $\\square$")).toEqual([]);
    expect(importQuestionAnchors("16. 求下面图形的周长")).toHaveLength(1);
    expect(importQuestionAnchors("10 □    8 □    6 □")).toEqual([]);
    expect(importQuestionAnchors("9 □　10 □　11 □")).toEqual([]);
    expect(importQuestionAnchors("3 求下面图形的周长")).toHaveLength(1);
    const p = (text: string): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id: "n" }, content: [{ type: "text", text }] });
    expect(splitWordSourceBlocks([p("10 □    8 □    6 □")]).map(wordSourceText)).toEqual(["10 □", "8 □", "6 □"]);
    const entries = wordSourceEntries([
      { type: "paragraph", attrs: { id: "q1" }, content: [{ type: "text", text: "1. 15后面一个数是多少？" }] },
      { type: "paragraph", attrs: { id: "o1" }, content: [{ type: "text", text: "16 □" }] },
      { type: "paragraph", attrs: { id: "o2" }, content: [{ type: "text", text: "10 □" }] },
      { type: "paragraph", attrs: { id: "o3" }, content: [{ type: "text", text: "20 □" }] }
    ]);
    expect(entries.map(entry => entry.questionNumber)).toEqual(["1", "1", "1", "1"]);
  });

  it("applies option.checkbox and strips trailing boxes during reply hydration, and preserves borderless tables", () => {
    const unit: ImportUnit = {
      id: "page_1_left",
      label: "第 1 页（左）",
      page: 1,
      nativeReferences: true,
      blocks: [
        { type: "paragraph", attrs: { id: "s1" }, content: [{ type: "text", text: "1. 下面哪个形状可以滚动？" }] },
        { type: "paragraph", attrs: { id: "s2" }, content: [{ type: "text", text: "长方体□" }] },
        { type: "paragraph", attrs: { id: "s3" }, content: [{ type: "text", text: "正方体□" }] },
        { type: "paragraph", attrs: { id: "s4" }, content: [{ type: "text", text: "圆柱□" }] },
        { type: "paragraph", attrs: { id: "s5" }, content: [{ type: "text", text: "2. 直接写出得数。" }] },
        { type: "paragraph", attrs: { id: "s6" }, content: [{ type: "text", text: "10-4=" }] },
        { type: "paragraph", attrs: { id: "s7" }, content: [{ type: "text", text: "2+5=" }] }
      ],
      images: []
    };
    const reply = {
      continuesPrevious: false,
      warnings: [],
      blocks: [
        {
          type: "question",
          number: "1",
          kind: "choice",
          stem: [{ ref: "s1", stripPrefix: "1." }],
          options: [
            { label: "A", content: [{ ref: "s2" }] },
            { label: "B", content: [{ ref: "s3" }] },
            { label: "C", content: [{ ref: "s4" }] }
          ]
        },
        {
          type: "question",
          number: "2",
          kind: "fill-blank",
          stem: [
            { ref: "s5", stripPrefix: "2." },
            { type: "table", borderless: true, rows: [[[{ ref: "s6" }], [{ ref: "s7" }]]] }
          ]
        }
      ]
    };
    const prepared = prepareReply(reply, unit, undefined, 0);
    const q1 = prepared.blocks[0];
    expect(q1.type).toBe("question");
    if (q1.type === "question") {
      const optionGroup = q1.content.find(part => part.type === "optionGroup");
      expect(optionGroup?.type).toBe("optionGroup");
      if (optionGroup?.type === "optionGroup") {
        expect(optionGroup.attrs.styleRef).toBe("option.checkbox");
        expect(optionGroup.content.map(opt => wordSourceText(opt.content[0]))).toEqual(["长方体", "正方体", "圆柱"]);
      }
    }
    const q2 = prepared.blocks[1];
    expect(q2.type).toBe("question");
    if (q2.type === "question") {
      const stem = q2.content[0];
      expect(stem.type).toBe("questionStem");
      const table = stem.content.find(block => block.type === "table");
      expect(table?.type === "table" && table.attrs.borderless).toBe(true);
    }
  });

  it("shows the box once when each choice was read with a box to tick", () => {
    const box = () => ({ type: "blank" as const, attrs: { id: "b", shape: "box" as const } });
    const unit: ImportUnit = { id: "page_1", label: "第 1 页", page: 1, nativeReferences: true, images: [], blocks: [
      { type: "paragraph", attrs: { id: "s1" }, content: [{ type: "text", text: "1. 哪个最重？" }] },
      { type: "paragraph", attrs: { id: "s2" }, content: [{ type: "text", text: "西瓜 " }, box()] },
      { type: "paragraph", attrs: { id: "s3" }, content: [{ type: "text", text: "苹果 " }, box()] }
    ] };
    const reply = { continuesPrevious: false, warnings: [], blocks: [{ type: "question", number: "1", kind: "choice", stem: [{ ref: "s1", stripPrefix: "1." }],
      options: [{ label: "A", content: [{ ref: "s2" }] }, { label: "B", content: [{ ref: "s3" }] }] }] };
    const [question] = prepareReply(reply, unit, undefined, 0).blocks as any[];
    const group = question.content.find((part: any) => part.type === "optionGroup");
    expect(group.attrs.styleRef).toBe("option.checkbox");
    expect(group.content.map((option: any) => option.content[0].content)).toEqual([[{ type: "text", text: "西瓜" }], [{ type: "text", text: "苹果" }]]);
  });

  it("puts a drawing printed after the boxed choices back in the question, not in another choice", () => {
    const unit: ImportUnit = {
      id: "page_2_right", label: "第 2 页（右）", page: 2, nativeReferences: true,
      blocks: [
        { type: "paragraph", attrs: { id: "s1" }, content: [{ type: "text", text: "3. 拨这个数要用多少颗珠子？" }] },
        { type: "paragraph", attrs: { id: "s2" }, content: [{ type: "text", text: "7颗□" }] },
        { type: "paragraph", attrs: { id: "s3" }, content: [{ type: "text", text: "6颗□" }] },
        { type: "paragraph", attrs: { id: "s4" }, content: [{ type: "text", text: "5颗□" }] },
        { type: "paragraph", attrs: { id: "s5" }, content: [{ type: "imageInline", attrs: { id: "i1", assetId: "page_2_right_figure_1" } }] }
      ],
      images: [{ id: "page_2_right_figure_1", dataUrl: "data:image/png;base64,AA==", widthPt: 40, heightPt: 40 }]
    };
    const reply = { continuesPrevious: false, warnings: [], blocks: [{
      type: "question", number: "3", kind: "choice", optionMarker: "square-after", stem: [{ ref: "s1", stripPrefix: "3." }],
      options: [{ label: "A", content: [{ ref: "s2" }] }, { label: "B", content: [{ ref: "s3" }] }, { label: "C", content: [{ ref: "s4" }] }, { label: "D", content: [{ ref: "s5" }] }]
    }] };
    const question = prepareReply(reply, unit, undefined, 0).blocks[0];
    expect(question.type).toBe("question");
    if (question.type !== "question") return;
    const group = question.content.find(part => part.type === "optionGroup");
    expect(group?.type === "optionGroup" && group.content.map(option => wordSourceText(option.content[0]))).toEqual(["7颗", "6颗", "5颗"]);
    const stem = question.content.find(part => part.type === "questionStem");
    expect(stem?.type === "questionStem" && stem.content.map(block => wordSourceText(block).trim())).toEqual(["拨这个数要用多少颗珠子？", "[图片 page_2_right_figure_1]"]);
  });

  it("keeps problems to work out in the question when they were grouped as choices", () => {
    const sums = ["1+4=", "5-2=", "5-5=", "0+2="];
    const unit: ImportUnit = {
      id: "page_3_left", label: "第 3 页（左）", page: 3, nativeReferences: true,
      blocks: [
        { type: "paragraph", attrs: { id: "s1" }, content: [{ type: "text", text: "2. 直接算出得数。" }] },
        ...sums.map((latex, index): ChalkLeeBlockNode => ({ type: "blockMath", attrs: { id: `m${index}`, latex } }))
      ],
      images: []
    };
    const reply = { continuesPrevious: false, warnings: [], blocks: [{
      type: "question", number: "2", kind: "choice", stem: [{ ref: "s1", stripPrefix: "2." }],
      options: sums.map((_, index) => ({ label: String.fromCharCode(65 + index), content: [{ ref: `m${index}` }] }))
    }] };
    const question = prepareReply(reply, unit, undefined, 0).blocks[0];
    expect(question.type).toBe("question");
    if (question.type !== "question") return;
    expect(question.attrs.kind).toBe("fill-blank");
    expect(question.content.some(part => part.type === "optionGroup")).toBe(false);
    const stem = question.content.find(part => part.type === "questionStem");
    expect(stem?.type === "questionStem" && stem.content.filter(block => block.type === "blockMath").length).toBe(4);
  });

  it("puts back in the question the lines a model lettered as choices of a question that is no choice", () => {
    const compare = ["0.56 \\bigcirc 0.65", "0.8 \\bigcirc 0.79", "43700 \\bigcirc 45700"];
    const unit: ImportUnit = {
      id: "page_1", label: "第 1 页", page: 1, nativeReferences: true, images: [],
      blocks: [
        { type: "paragraph", attrs: { id: "s1" }, content: [{ type: "text", text: "7. 在○里填上“>”“<”或“=”。" }] },
        ...compare.map((latex, index): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id: `c${index}` }, content: [{ type: "mathInline", attrs: { latex } }] })),
        { type: "paragraph", attrs: { id: "s2" }, content: [{ type: "text", text: "12. 下面各数中的“9”表示的意义与8.09中的“9”相同的是( )。" }] },
        { type: "paragraph", attrs: { id: "a" }, content: [{ type: "text", text: "A. 0.309" }] },
        { type: "paragraph", attrs: { id: "b" }, content: [{ type: "text", text: "B. 0.92" }] },
        { type: "paragraph", attrs: { id: "s3" }, content: [{ type: "text", text: "13. 与0.5相等的数是( )。" }] },
        { type: "paragraph", attrs: { id: "a2" }, content: [{ type: "text", text: "A. 0.50" }] },
        { type: "paragraph", attrs: { id: "b2" }, content: [{ type: "text", text: "B. 0.05" }] }
      ]
    };
    const lettered = (refs: string[]) => refs.map((ref, index) => ({ label: String.fromCharCode(65 + index), content: [{ ref }] }));
    const reply = { continuesPrevious: false, warnings: [], blocks: [
      { type: "question", number: "7", kind: "fill-blank", stem: [{ ref: "s1", stripPrefix: "7." }], options: lettered(["c0", "c1", "c2"]) },
      // A choice keeps its printed choices; so would one the model called a fill-in, with "A." printed.
      { type: "question", number: "12", kind: "single-choice", stem: [{ ref: "s2", stripPrefix: "12." }], options: lettered(["a", "b"]) },
      { type: "question", number: "13", kind: "fill-blank", stem: [{ ref: "s3", stripPrefix: "13." }], options: lettered(["a2", "b2"]) }
    ] };
    const [compared, choice, printed] = prepareReply(reply, unit, undefined, 0).blocks as any[];
    expect(compared.content.map((part: any) => part.type)).toEqual(["questionStem"]);
    expect(compared.content[0].content.map((block: any) => wordSourceText(block))).toEqual(["在○里填上“>”“<”或“=”。", ...compare.map(latex => `$${latex}$`)]);
    expect(choice.content.some((part: any) => part.type === "optionGroup")).toBe(true);
    expect(printed.content.some((part: any) => part.type === "optionGroup")).toBe(true);
  });

  it("accounts for stripped mathInline checkbox markers so autonomous finish passes formula conservation", () => {
    const unit: ImportUnit = {
      id: "page_1_left",
      label: "第 1 页（左）",
      page: 1,
      nativeReferences: true,
      blocks: [
        { type: "paragraph", attrs: { id: "s1" }, content: [{ type: "text", text: "1. 跳到几？" }] },
        { type: "paragraph", attrs: { id: "s2" }, content: [{ type: "mathInline", attrs: { latex: "10" } }, { type: "mathInline", attrs: { latex: "\\square" } }] },
        { type: "paragraph", attrs: { id: "s3" }, content: [{ type: "mathInline", attrs: { latex: "8" } }, { type: "mathInline", attrs: { latex: "\\square" } }] }
      ],
      images: []
    };
    const input: PreparedImport = {
      sourcePath: "test.pdf",
      sourceHash: "abc",
      page: createEmptyChalkLeeDocument("test").appearance.page,
      units: [unit],
      warnings: []
    };
    const draft = {
      version: "chalklee-autonomous-5",
      revision: 1,
      plan: "",
      fragments: [{
        key: "q1",
        order: 0,
        unitIds: [unit.id],
        continuesPrevious: false,
        warnings: [],
        blocks: [{
          type: "question",
          number: "1",
          kind: "choice",
          optionMarker: "square-after",
          stem: [{ ref: "s1", stripPrefix: "1." }],
          options: [
            { label: "A", content: [{ ref: "s2" }] },
            { label: "B", content: [{ ref: "s3" }] }
          ]
        }]
      }],
      figures: [],
      sourceChecks: [{ unitId: unit.id, fragmentKeys: ["q1"], questionNumbers: ["1"], note: "ok" }],
      seenUnits: [unit.id]
    };
    const compiled = compileAutonomousDraft(input, createEmptyChalkLeeDocument("test"), draft);
    const issues = assessAutonomousDraft(input, draft, compiled);
    expect(issues.filter(issue => issue.includes("原稿原生公式被改写或遗漏"))).toEqual([]);
  });
});
