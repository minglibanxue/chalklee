import { describe, expect, it } from "vitest";
import { answeredChoiceCount, markedChoiceCount, sectionChoiceCount, sectionChoiceCounts, sectionLine } from "./choiceCount";

describe("one or several correct choices", () => {
  it("reads what a section says of all its questions", () => {
    const one = [
      "一、选择题：本题共8小题，每小题5分，共40分．在每小题给出的四个选项中，只有一项是符合题目要求的．",
      "一、选择题(本大题共25小题，每小题2分，共50分。每小题列出的四个备选项中只有一个是符合题目要求的，不选、多选、错选均不得分)",
      "一、选择题共10小题，每小题4分，共40分。在每小题列出的四个选项中，选出符合题目要求的一项。",
      "选择题（本大题共13小题，每题3分，共39分，每小只有一个选项符合要求）",
      "一、选择题（每小题只有一个正确答案，多选不得分）",
      "一、单项选择题", "一、单选题（每小题3分，共24分）",
      // Marks given by numbers say nothing of how many are correct.
      "一、选择题：本大题共16小题，共44分。第1~10小题，每小题2分；第11~16小题，每小题4分。在每小题列出的四个选项中，只有一项符合题目要求。"
    ];
    const many = [
      "二、选择题：本题共3小题，每小题6分，共18分．在每小题给出的选项中，有多项符合题目要求．全部选对的得6分，部分选对的得部分分，有选错的得0分．",
      "选择题（每小题列出的四个备选项中至 少有一个是符合题目要求的，全部选对的得4分，选对但不选全的得2 分，有选错的 得 0 分）",
      "二、不定项选择题", "二、选择题（每小题有一个或多个选项符合题意）", "三、选择题（每小题有两个选项符合题意，每选对一个得2分）", "二、多选题"
    ];
    for (const text of one) expect([text, sectionChoiceCount(text)]).toEqual([text, "one"]);
    for (const text of many) expect([text, sectionChoiceCount(text)]).toEqual([text, "many"]);
    for (const text of ["一、选择题（每题3分，共30分）", "二、选一选。（正确的画“√”）", "第3讲 一元一次不等式", "单选、多选混合练习", "两条直线只有一个公共点"]) {
      expect([text, sectionChoiceCount(text, "3")]).toEqual([text, null]);
    }
  });

  it("tells questions of one section apart by their numbers", () => {
    const sections = [
      "一、选择题：本题共10小题，共46分。在每小题给出的四个选项中，第1～7题只有一项符合题目要求，每小题4分，共28分；第8～10题有多项符合题目要求，每小题6分，共18分。全部选对的得6分，选对但不全的得3分，有选错的得0分。",
      "一、选择题（1-7题为单选题，8-10题为多选题）",
      "一、选择题（其中单选题1~7题，多选题8~10题）",
      "一、选择题（第1、2、3、4、5、6、7题只有一个选项正确，第8、9、10题有多个选项正确）"
    ];
    for (const text of sections) {
      expect(sectionChoiceCounts(text)).toContain("8,9,10:many");
      expect([text, ["1", "7", "8", "10", "11", ""].map(number => sectionChoiceCount(text, number))]).toEqual([text, ["one", "one", "many", "many", null, null]]);
    }
    expect(sectionChoiceCount(sections[0], () => "第 9 题")).toBe("many");
    // Either, without saying which: each question's answer tells.
    expect(sectionChoiceCount("二、选择题（有的小题只有一个选项正确，有的小题有多个选项正确）", "9")).toBeNull();
  });

  it("takes a section's title or instructions left as ordinary text, and no other text", () => {
    expect(sectionLine("一、单选题")).toBe("一、单选题");
    expect(sectionLine("在每小题给出的四个选项中，只有一项是符合题目要求的。")).not.toBeNull();
    expect(sectionLine("三、填空题")).toBe("");
    expect(sectionLine("在同一平面内，如果两条直线只有一个公共点，那么这两条直线叫做相交线。")).toBeNull();
    expect(sectionLine("评价：等比数列性质的多选综合。A用基本量方程。")).toBeNull();
  });

  it("reads a question's own mark", () => {
    expect(markedChoiceCount("(多选)有关平面向量的说法，下列错误的是（　　）")).toBe("many");
    expect(markedChoiceCount("关于布朗运动，下列说法正确的是____（填正确答案标号。选对1个得2分，选对2个得4分，选对3个得5分）")).toBe("many");
    expect(markedChoiceCount("下列说法正确的是（单选）")).toBe("one");
    expect(markedChoiceCount("下列选项正确的是（　　）（多选、错选不得分）")).toBeNull();
    expect(markedChoiceCount("某班投票评选班长（每人选一票）")).toBeNull();
  });

  it("counts the letters an answer opens with", () => {
    const labels = ["A", "B", "C", "D"];
    expect(["BD", "A、C、D", "ACD【详解】略", "【答案】AB", "（BC）"].map(answer => answeredChoiceCount(answer, labels, 1))).toEqual(["many", "many", "many", "many", "many"]);
    expect(["B", "B．因为两直线平行", "故选：C"].map(answer => answeredChoiceCount(answer, labels, 1))).toEqual(["one", "one", "one"]);
    // Out of order, beyond the choices offered, a word, or the answers of two questions.
    expect(["BA", "AE", "Both", "C\nB", "AB=2", "", "略"].map(answer => answeredChoiceCount(answer, labels, 1))).toEqual([null, null, null, null, null, null, null]);
    expect(answeredChoiceCount("AC", labels, 2)).toBeNull();
  });
});
