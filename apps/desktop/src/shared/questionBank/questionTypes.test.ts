import { describe, expect, it } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, setChalkLeeDocumentUpgrade, type ChalkLeeDocument } from "@chalklee/format";
import {
  compareQuestionTypes, questionRoleOf, questionShapeOf, questionTypeChoices, questionTypeFromHeading, questionTypeOf, questionTypeRole
} from "./questionTypes";
import { applyQuestionTypes, installQuestionKindUpgrade, settleQuestionKinds, standaloneQuestion } from "./settleTypes";

describe("question types", () => {
  it("reads the type a section heading names, without its numbering and notes", () => {
    const cases: Array<[string, string | null, string | null]> = [
      ["三、实验探究题（共 3 小题，共 20 分）", "初中物理", "实验探究题"],
      ["一、单项选择题：本题共 8 小题，每小题 5 分，共 40 分。", "高中数学", "单选题"],
      ["一、单项选择题：本题共 8 小题，每小题 5 分，共 40 分。", "初中数学", "选择题"],
      ["第二部分 阅读理解（共两节，满分 50 分）", "高中英语", "阅读理解"],
      ["Ⅲ. 完型填空（共 10 小题）", "初中英语", "完形填空"],
      ["（一）文言文阅读（本题共 5 小题，20 分）", "高中语文", "文言文阅读"],
      ["现代文阅读Ⅱ（本题共 4 小题，16 分）", "高中语文", "现代文阅读"],
      ["（二）阅读Ⅱ（本题共 4 小题，18 分）", "高中语文", "现代文阅读"],
      ["（三）阅读 III（本题共 5 小题，22 分）", "高中语文", "文言文阅读"],
      ["（四）阅读IV（本题共2小题，9分）", "高中语文", "古代诗歌阅读"],
      ["五、按要求完成句子", "初中英语", "完成句子"],
      ["四、实验题", "初中物理", "实验探究题"],
      ["四、实验题", "高中物理", "实验题"],
      ["六、解决问题", "小学数学", "解答题"],
      ["五、作文（50 分）", "初中英语", "书面表达"],
      // Without a subject, a name some subject shows stays as printed.
      ["四、实验题", null, "实验题"],
      ["二、完型填空", null, "完形填空"],
      // 阅读 means different types by subject, so without one it names none.
      ["三、阅读", null, null],
      ["三、阅读", "小学英语", "阅读理解"]
    ];
    for (const [heading, course, type] of cases) expect([heading, course, questionTypeFromHeading(heading, course)]).toEqual([heading, course, type]);
  });

  it("leaves headings that name no type", () => {
    for (const heading of ["第Ⅱ卷（非选择题 共 90 分）", "二、非选择题", "随堂练习", "第 3 课时 平行线的判定", "判断三角形全等的方法", "A", "2024 年中考数学试卷"]) {
      expect([heading, questionTypeFromHeading(heading, "初中数学")]).toEqual([heading, null]);
    }
  });

  it("takes the type set on the question, then the nearest heading that names one, then its shape", () => {
    const question = { group: false, options: true, blanks: false };
    expect(questionTypeOf({ ...question, typeName: "听力" }, ["一、单项选择"], "初中英语")).toBe("听力");
    // A reading passage's label "A" names nothing; its section does.
    expect(questionTypeOf({ group: true, options: false, blanks: false, subOptions: true }, ["A", "二、阅读理解"], "初中数学")).toBe("阅读理解");
    expect(questionTypeOf(question, ["例题精讲"], "初中数学")).toBe("选择题");
    expect(questionTypeOf({ group: false, options: false, blanks: false }, [], "小学数学")).toBe("解答题");
  });

  it("offers each subject's own list and orders types as papers print them", () => {
    expect(questionTypeChoices("初中物理")).toEqual(["选择题", "多选题", "填空题", "判断题", "作图题", "实验探究题", "计算题", "简答题", "综合能力题", "科普阅读题"]);
    expect(questionTypeChoices(null)).toContain("解答题");
    // A subject whose stage is unclear offers its types of every stage, 初中 first.
    expect(questionTypeChoices("物理").slice(0, 10)).toEqual(questionTypeChoices("初中物理"));
    expect(questionTypeChoices("物理")).toEqual(expect.arrayContaining(questionTypeChoices("高中物理")));
    expect(questionTypeChoices("数学")).not.toContain("作文");
    expect(["实验探究题", "自编题型", "填空题", "选择题"].sort(compareQuestionTypes)).toEqual(["选择题", "填空题", "实验探究题", "自编题型"]);
  });

  it("gives types their meaning for answering: essays, several letters, matching", () => {
    expect(questionTypeRole("书面表达")).toBe("writing");
    expect(questionTypeRole("读后续写")).toBe("writing");
    expect(questionTypeRole("多选题")).toBe("multiple-answer");
    expect(questionTypeRole("信息匹配")).toBe("matching");
    expect(questionTypeRole("单选题")).toBeNull();
    expect(questionTypeRole("实验探究题")).toBeNull();
    const choice = { group: false, options: true, blanks: false };
    // A type set on the question decides, then its heading's.
    expect(questionRoleOf({ ...choice, typeName: "多选题" }, ["一、选择题"], "初中物理")).toBe("multiple-answer");
    expect(questionRoleOf(choice, ["一、选择题"], "初中物理")).toBeNull();
    expect(questionRoleOf({ group: false, options: false, blanks: false }, ["四、书面表达"], "初中英语")).toBe("writing");
  });

  it("tells an English passage's type from its shape, and other subjects' groups as 综合题", () => {
    const group = (shape: { options?: boolean; blanks?: boolean; subOptions?: boolean }) => ({ group: true, options: false, blanks: false, ...shape });
    expect(questionTypeOf(group({ blanks: true, subOptions: true }), [], "初中英语")).toBe("完形填空");
    expect(questionTypeOf(group({ blanks: true, options: true }), [], "高中英语")).toBe("七选五");
    expect(questionTypeOf(group({ blanks: true }), [], "高中英语")).toBe("语法填空");
    expect(questionTypeOf(group({ options: true }), [], "初中英语")).toBe("信息匹配");
    expect(questionTypeOf(group({ subOptions: true }), [], "初中英语")).toBe("阅读理解");
    expect(questionTypeOf(group({ subOptions: true }), [], "初中数学")).toBe("综合题");
  });

  it("reads a saved question's shape: a group's blanks are in its passage", () => {
    const blank = { type: "blank", attrs: { id: "b" } };
    expect(questionShapeOf({ type: "question", content: [{ type: "questionStem", content: [{ type: "paragraph", content: [blank] }] }] })).toEqual({ group: false, options: false, blanks: true });
    expect(questionShapeOf({ type: "questionGroup", content: [
      { type: "questionMaterial", content: [{ type: "paragraph", content: [blank] }] },
      { type: "subQuestionList", content: [{ type: "question", content: [{ type: "questionStem", content: [] }, { type: "optionGroup", content: [{ type: "option" }] }] }] }
    ] })).toEqual({ group: true, options: false, blanks: true, subOptions: true });
  });

});

const paper = (title: string, content: unknown[]) => ({
  schemaVersion: "chalklee/0.3", id: "doc", metadata: { title, createdAt: "", updatedAt: "" }, content: { type: "doc", content }, appearance: {}
}) as unknown as ChalkLeeDocument;
const heading = (text: string) => ({ type: "heading", attrs: { id: `h-${text}`, level: 2 }, content: [{ type: "text", text }] });
const stem = (text = "题干") => ({ type: "questionStem", attrs: { id: "s" }, content: [{ type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text }] }] });
const options = { type: "optionGroup", attrs: { id: "o" }, content: ["A", "B"].map(label => ({ type: "option", attrs: { id: `o-${label}`, label }, content: [] })) };
const question = (id: string, attrs: Record<string, unknown>, content: unknown[] = [stem()]) => ({ type: "question", attrs: { id, number: { mode: "auto" }, ...attrs }, content });
const attrsOf = (document: ChalkLeeDocument, index: number) => (document.content.content[index] as { attrs: Record<string, unknown> }).attrs;

describe("types ChalkLee AI chose while converting", () => {
  it("writes a type the subject shows where the paper tells none, even one the shape suggests", () => {
    const document = paper("2024 年中考数学试卷", [
      question("plain", {}), question("odd", {}), question("own", { typeName: "作图题" }),
      heading("二、填空题"), question("headed", {})
    ]);
    const written = applyQuestionTypes(document, "", new Map([["plain", "解答题"], ["odd", "实验题"], ["own", "解答题"], ["headed", "解答题"]]));
    expect(written).toBe(1);
    expect(["plain", "odd", "own", "headed"].map((_, index) => attrsOf(document, index < 3 ? index : 4).typeName ?? null)).toEqual(["解答题", null, "作图题", null]);
  });
});

describe("question kinds from converters and older documents", () => {
  it("keeps what a converter's kind tells beyond the heading and shape as the type, and drops the kind", () => {
    const settled = settleQuestionKinds(paper("2024 年中考物理试卷", [
      heading("一、选择题"),
      question("single", { kind: "single-choice" }, [stem(), options]),
      question("multiple", { kind: "multiple-choice" }, [stem(), options]),
      heading("说明"),
      question("essay", { kind: "writing" }),
      question("plain", { kind: "free-response" }),
      question("own", { kind: "writing", typeName: "简答题" }),
      heading("四、句子翻译"),
      question("translate", { kind: "writing" })
    ]));
    expect(attrsOf(settled, 1)).not.toHaveProperty("typeName");
    expect(attrsOf(settled, 2).typeName).toBe("多选题");
    expect(attrsOf(settled, 4).typeName).toBe("作文");
    expect(attrsOf(settled, 5)).not.toHaveProperty("typeName");
    expect(attrsOf(settled, 6).typeName).toBe("简答题");
    // Room to write a translation in makes it no essay: its heading names its type.
    expect(attrsOf(settled, 8)).not.toHaveProperty("typeName");
    for (const index of [1, 2, 4, 5, 6, 8]) expect(attrsOf(settled, index)).not.toHaveProperty("kind");
  });

  it("keeps an English passage's kind where a heading or an unrecognized subject would lose it", () => {
    const passage = (id: string, kind: string, shared = false) => ({ type: "questionGroup", attrs: { id, kind, number: { mode: "auto" } }, content: [
      { type: "questionMaterial", attrs: { id: `${id}-m` }, content: [{ type: "paragraph", attrs: { id: `${id}-p` }, content: [{ type: "text", text: "Passage" }] }] },
      ...(shared ? [options] : []),
      { type: "subQuestionList", attrs: { id: `${id}-l` }, content: [
        question(`${id}-1`, { kind: "single-choice" }, [stem(), options]),
        question(`${id}-2`, { kind: "multiple-choice" }, [stem(), options])
      ] }
    ] });
    const settled = settleQuestionKinds(paper("英语试卷", [passage("reading", "reading"), heading("第二部分 阅读理解"), passage("matching", "matching", true)]));
    expect(attrsOf(settled, 0).typeName).toBe("阅读理解");
    expect(attrsOf(settled, 2).typeName).toBe("信息匹配");
    const subs = (settled.content.content[0] as any).content[1].content;
    expect(subs[0].attrs).toEqual({ id: "reading-1", number: { mode: "auto" } });
    expect(subs[1].attrs.typeName).toBe("多选题");
  });

  it("names what a kind adds in the paper's subject, for the spellings converters and older documents use", () => {
    const settled = settleQuestionKinds(paper("初中英语期中试卷", [
      question("judge", { kind: "true-false" }),
      question("essay", { kind: "general.writing" }),
      question("solution", { kind: "solution" })
    ]));
    expect(attrsOf(settled, 0).typeName).toBe("判断题");
    expect(attrsOf(settled, 1).typeName).toBe("书面表达");
    // Its shape already makes it a 解答题; the converter's short "solution" adds nothing.
    expect(attrsOf(settled, 2)).toEqual({ id: "solution", number: { mode: "auto" } });
  });

  it("turns an older file's kinds into types as it is read", async () => {
    const bytes = await createChalkLeeArchive(paper("2024 年中考物理试卷", [heading("一、选择题"), question("multiple", { kind: "multiple-choice" }, [stem(), options])]));
    installQuestionKindUpgrade();
    try {
      expect(attrsOf((await readChalkLeeArchive(bytes)).document, 1)).toEqual({ id: "multiple", number: { mode: "auto" }, typeName: "多选题" });
    } finally {
      setChalkLeeDocumentUpgrade(null);
    }
  });

  it("carries the type a heading gave a question into another document, and not one its shape tells", () => {
    const source = paper("2024 年中考物理试卷", [
      heading("一、选择题"), question("choice", {}, [stem(), options]),
      heading("三、实验探究题（共 20 分）"), question("lab", {})
    ]);
    expect(standaloneQuestion(source, "", "choice")?.attrs).toEqual({ id: "choice", number: { mode: "auto" } });
    expect(standaloneQuestion(source, "", "lab")?.attrs?.typeName).toBe("实验探究题");
    expect(attrsOf(source, 3)).not.toHaveProperty("typeName");
    expect(standaloneQuestion(source, "", "missing")).toBeNull();
  });
});
