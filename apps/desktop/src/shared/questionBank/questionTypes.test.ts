import { describe, expect, it } from "vitest";
import { compareQuestionTypes, isWritingQuestionType, kindForQuestionType, questionTypeChoices, questionTypeFromHeading, questionTypeOf } from "./questionTypes";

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

  it("takes the type set on the question, then the nearest heading that names one, then how it is answered", () => {
    const question = { kind: "single-choice", group: false, options: true, blanks: false };
    expect(questionTypeOf({ ...question, typeName: "听力" }, ["一、单项选择"], "初中英语")).toBe("听力");
    // A reading passage's label "A" names nothing; its section does.
    expect(questionTypeOf({ kind: "reading", group: true, options: false, blanks: false }, ["A", "二、阅读理解"], "初中英语")).toBe("阅读理解");
    expect(questionTypeOf(question, ["例题精讲"], "初中数学")).toBe("选择题");
    expect(questionTypeOf({ kind: "free-response", group: false, options: false, blanks: false }, [], "小学数学")).toBe("解答题");
  });

  it("offers each subject's own list and orders types as papers print them", () => {
    expect(questionTypeChoices("初中物理")).toEqual(["选择题", "多选题", "填空题", "判断题", "作图题", "实验探究题", "计算题", "简答题", "综合能力题", "科普阅读题"]);
    expect(questionTypeChoices(null)).toContain("解答题");
    expect(["实验探究题", "自编题型", "填空题", "选择题"].sort(compareQuestionTypes)).toEqual(["选择题", "填空题", "实验探究题", "自编题型"]);
  });

  it("keeps an essay type a writing task and other types not", () => {
    expect(isWritingQuestionType("书面表达")).toBe(true);
    expect(isWritingQuestionType("读后续写")).toBe(true);
    expect(kindForQuestionType("作文", "free-response", false)).toBe("writing");
    expect(kindForQuestionType("简答题", "writing", false)).toBe("free-response");
    expect(kindForQuestionType("实验探究题", "free-response", false)).toBeUndefined();
    expect(kindForQuestionType("作文", "composite", true)).toBeUndefined();
    expect(kindForQuestionType(null, "writing", false)).toBeUndefined();
  });
});
