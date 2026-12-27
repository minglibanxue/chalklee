import { describe, expect, it } from "vitest";
import type { ChalkLeeBlockNode } from "@chalklee/format";
import { assertImportDocument, importAppearance, importText } from "../../shared/conversion/importDocument";
import type { PreparedImport } from "../../shared/conversion/types";
import { compileOptionalSplitRules, type SplitRules } from "../../shared/conversion/splitRules";
import { compileMarkerRules, markerRuleFromExample, normalizeMarkerRules } from "../../shared/conversion/markerRules";
import { separateGluedQuestionNumbers, wordSourceEntries, wordSourceText } from "../../shared/conversion/wordSource";
import { assessAutonomousDraft, compileAutonomousDraft, newAutonomousDraft } from "./autonomous/state";
import { makeDocument } from "./replyBlocks";
import { compileUnfinishedReferenceDraft, withOriginalParagraphs } from "./referenceDraft";
import { recognitionDoubtConcerns, organizeRemainingReferences, referenceFollowUp, settleCaptionedFigures, settleLeftLines, settleNumberedChoices, settleStrandedParts } from "./referenceFallback";

const paragraphs = (texts: string[]) => texts.map((text, index) => ({ type: "paragraph", attrs: { id: `source_${index + 1}` }, content: [{ type: "text", text }] })) as ChalkLeeBlockNode[];
const prepared = (texts: string[], splitRules?: SplitRules): PreparedImport => {
  const blocks = paragraphs(texts), entries = wordSourceEntries(blocks, undefined, undefined, new Set(), compileOptionalSplitRules(splitRules));
  return {
    ...(splitRules ? { splitRules } : {}),
    sourcePath: "/w/卷.docx", sourceHash: "a".repeat(64), warnings: [],
    page: importAppearance().page,
    units: [{ id: "part_1", label: "第 1 部分", blocks, images: [], nativeReferences: true,
      sourceRoles: Object.fromEntries(entries.map(entry => [entry.ref, entry.role])),
      sourceQuestionNumbers: Object.fromEntries(entries.flatMap(entry => entry.questionNumber ? [[entry.ref, entry.questionNumber]] : [])) }]
  } as PreparedImport;
};
const template = (input: PreparedImport) => makeDocument("卷", input, "卷.docx");
// A question with printed (1)(2) parts compiles to a group of them.
const questions = (document: { content: { content: any[] } }) => document.content.content.filter(block => ["question", "questionGroup"].includes(block.type));

describe("organizing what the agent left", () => {
  const paper = ["1. 下列正确的是（ ）", "A. 甲", "B. 乙", "【答案】A", "【解析】选甲。", "2. 求边长____。", "【答案】", "5", "【解析】", "解：略。", "3. 计算：", "（1）一；", "（2）二。", "【答案】略"];

  it("turns printed questions into questions without changing a word", () => {
    const input = prepared(paper), base = template(input);
    const filled = organizeRemainingReferences(input, base, newAutonomousDraft());
    expect(filled.organized).toEqual(["1", "2", "3"]);
    const { document } = compileUnfinishedReferenceDraft(input, base, filled.draft);
    const [first, second, third] = questions(document);
    expect(first.attrs.number.label).toBe("1");
    expect(first.content.find((region: any) => region.type === "optionGroup").content).toHaveLength(2);
    expect(importText(first.content.find((region: any) => region.type === "questionAnswer"))).toContain("A");
    expect(importText(second.content.find((region: any) => region.type === "questionAnswer"))).toContain("5");
    expect(importText(second.content.find((region: any) => region.type === "questionAnalysis"))).toContain("略。");
    expect(importText(third)).toContain("二。");
  });

  it("reads a number over a key's solution as the answer of the question printed before, not as that question again", () => {
    // Each answer printed under its question, then again with its analysis in a key at the end.
    const input = prepared(["一、选择题", "1. 下列正确的是（ ）", "A. 甲", "B. 乙", "【参考答案】A", "2. 下列错误的是（ ）", "A. 丙", "B. 丁", "【参考答案】B",
      "一、选择题", "1.", "【参考答案】A", "解析：选甲。", "2.", "【参考答案】B", "解析：选丁。"]), base = template(input);
    const filled = organizeRemainingReferences(input, base, newAutonomousDraft());
    expect(filled.organized).toEqual(["1", "2"]);
    const { document } = compileAutonomousDraft(input, base, withOriginalParagraphs(input, filled.draft), false);
    const [first, second] = questions(document);
    expect(questions(document).map(question => question.attrs.number.label)).toEqual(["1", "2"]);
    expect(importText(first.content.find((region: any) => region.type === "questionAnalysis"))).toContain("选甲。");
    expect(importText(second.content.find((region: any) => region.type === "questionAnswer"))).toContain("B");
  });

  it("keeps what the agent wrote and organizes only the rest", () => {
    const input = prepared(paper), base = template(input);
    const written = { ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [{ key: "q1", order: 0, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [
      { type: "question", number: "1", kind: "choice", stem: [{ ref: "source_1", stripPrefix: "1." }], options: [{ label: "A", content: [{ ref: "source_2", stripPrefix: "A." }] }, { label: "B", content: [{ ref: "source_3", stripPrefix: "B." }] }], answer: [{ ref: "source_4" }], analysis: [{ ref: "source_5" }] }
    ] }] };
    const filled = organizeRemainingReferences(input, base, written as any);
    expect(filled.organized).toEqual(["2", "3"]);
    expect(filled.draft.fragments[0].key).toBe("q1");
    expect(written.fragments).toHaveLength(1);
    expect(questions(compileUnfinishedReferenceDraft(input, base, filled.draft).document)).toHaveLength(3);
  });

  it("makes a line printing only a question's number, left out before its options, the start of that question", () => {
    // A cloze's option rows, each a number and then its options, as a Word table splits them.
    const cloze = ["The boxes ____1____ toys, and people ____2____ them.", "1.", "A. hold", "B. take", "2.", "A. love", "B. hate"];
    const input = prepared(cloze), base = template(input);
    const item = (number: string, first: number) => ({ type: "question", number, kind: "choice", stem: [],
      options: [{ label: "A", content: [{ ref: `source_${first}`, stripPrefix: "A." }] }, { label: "B", content: [{ ref: `source_${first + 1}`, stripPrefix: "B." }] }] });
    const written = { ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [{ key: "cloze", order: 0, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [
      { type: "questionGroup", number: "", kind: "composite", material: [{ ref: "source_1" }], questions: [item("1", 3), item("2", 6)] }] }] };
    const group = settleLeftLines(input, base, written as any).fragments[0].blocks[0] as any;
    expect(group.questions.map((question: any) => question.stem)).toEqual([[{ ref: "source_2", stripPrefix: "1." }], [{ ref: "source_5", stripPrefix: "2." }]]);
    // With nothing left, the rules make no question of their own of these numbers.
    const settled = settleLeftLines(input, base, written as any);
    expect(organizeRemainingReferences({ ...input, splitRules: compileMarkerRules({ version: 1, rules: [] }) }, base, settled).organized).toEqual([]);
    expect(questions(compileUnfinishedReferenceDraft(input, base, settled).document)).toHaveLength(1);
  });

  it("opens an answer with the line printing only its number above it in the key", () => {
    const paper = ["1. Where does Tom live?", "A. In a town.", "B. In a city.", "参考答案与解析", "1.", "【参考答案】A", "解析：第一段说他住在小镇。"];
    const input = prepared(paper), base = template(input);
    const fragment = (key: string, order: number, blocks: unknown[]) => ({ key, order, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks });
    const written = { ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [
      fragment("q1", 0, [{ type: "question", number: "1", kind: "choice", stem: [{ ref: "source_1", stripPrefix: "1." }],
        options: [{ label: "A", content: [{ ref: "source_2", stripPrefix: "A." }] }, { label: "B", content: [{ ref: "source_3", stripPrefix: "B." }] }] }]),
      fragment("key", 1, [{ ref: "source_4", as: "heading", level: 2 }, { type: "answerEntry", number: "1", answer: [{ ref: "source_6", stripPrefix: "【参考答案】" }], analysis: [{ ref: "source_7", stripPrefix: "解析：" }] }])] };
    const settled = settleLeftLines(input, base, written as any);
    expect((settled.fragments[1].blocks[1] as any).answer).toEqual([{ ref: "source_5", stripPrefix: "1." }, { ref: "source_6", stripPrefix: "【参考答案】" }]);
    // With nothing left, the rules make no question of the number.
    expect(organizeRemainingReferences({ ...input, splitRules: compileMarkerRules({ version: 1, rules: [] }) }, base, settled).organized).toEqual([]);
    expect(questions(compileUnfinishedReferenceDraft(input, base, settled).document)).toHaveLength(1);
  });

  it("puts a passage's introduction left outside into the analysis of its group", () => {
    const passage = ["Tom likes apples. He eats one every day.", "21. What does Tom like?", "A. Apples.", "B. Pears.", "22. How often does Tom eat one?", "A. Every day.", "B. Never.",
      "【答案】A", "【导语】本文介绍了汤姆的爱好。", "【21题详解】细节理解题。"];
    const input = prepared(passage), base = template(input);
    const part = (number: string, stem: number) => ({ type: "question", number, kind: "choice", stem: [{ ref: `source_${stem}`, stripPrefix: `${number}.` }],
      options: [{ label: "A", content: [{ ref: `source_${stem + 1}`, stripPrefix: "A." }] }, { label: "B", content: [{ ref: `source_${stem + 2}`, stripPrefix: "B." }] }] });
    const written = { ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [{ key: "reading", order: 0, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [
      { type: "questionGroup", number: "", kind: "composite", material: [{ ref: "source_1" }], questions: [{ ...part("21", 2), answer: [{ ref: "source_8" }] }, part("22", 5)] }] }] };
    const group = settleLeftLines(input, base, written as any).fragments[0].blocks[0] as any;
    expect(group.analysis.map((item: any) => item.ref)).toEqual(["source_9"]);
    // "【21题详解】" names its question: it goes there as an answer entry, as the answers do.
    expect(group.questions[0]).not.toHaveProperty("analysis");
    expect(written.fragments[0].blocks[0]).not.toHaveProperty("analysis");
  });

  describe("by the teacher's rules", () => {
    const handout = ["例1．计算 3+5。", "点拨：先算个位。", "例2．计算 7+8。", "点拨：凑十。", "注意：例题后面还有练习。"];
    const rules = compileMarkerRules({ version: 1, rules: [markerRuleFromExample("question", "例1．")!, markerRuleFromExample("analysis", "点拨：")!] });

    it("leaves markers the built-in reading does not know as text", () => {
      const input = prepared(handout), base = template(input);
      expect(organizeRemainingReferences(input, base, newAutonomousDraft()).organized).toEqual([]);
    });

    it("turns the teacher's markers into questions and their solutions", () => {
      const input = prepared(handout, rules), base = template(input);
      const filled = organizeRemainingReferences(input, base, newAutonomousDraft());
      expect(filled.organized).toEqual(["例1", "例2"]);
      const document = compileUnfinishedReferenceDraft(input, base, filled.draft).document;
      const [first, second] = questions(document);
      // A worked example is of the first 题类, 例题, which numbers it 例1 and 例2 as printed.
      expect([first.attrs, second.attrs].map(attrs => [attrs.category, attrs.number])).toEqual([[2, { mode: "auto" }], [2, { mode: "auto" }]]);
      expect(importText(first.content.find((region: any) => region.type === "questionStem"))).toBe("计算 3+5。");
      expect(importText(first.content.find((region: any) => region.type === "questionAnalysis"))).toContain("先算个位");
      expect(importText(second.content.find((region: any) => region.type === "questionAnalysis"))).toContain("凑十");
    });

    it("opens a question at the teacher's marker even where the lines after a solution were read as that solution", () => {
      const input = { ...prepared(["例1．用不等式表示 x 大于 3。", "【解答】x>3。", "例2．用不等式表示 y 不大于 5。", "【解答】y≤5。"]), splitRules: rules }, base = template(input);
      // Read without the markers, as a Markdown handout is: "例2．" carries on the solution above it.
      expect(input.units[0].sourceRoles!.source_3).toBe("analysis");
      const filled = organizeRemainingReferences(input, base, newAutonomousDraft());
      expect(filled.organized).toEqual(["例1", "例2"]);
      const [, second] = questions(compileUnfinishedReferenceDraft(input, base, filled.draft).document);
      expect(importText(second.content.find((region: any) => region.type === "questionStem"))).toBe("用不等式表示 y 不大于 5。");
    });

    it("takes a question 1 with nothing but its stem when the model wrote question 2 and no question 1", () => {
      const input = prepared(["1.一次函数综合", "1.（期中）求直线的方程。", "2.（期末）如图，求面积。", "（1）求方程；", "（2）求面积。"], { version: 1, questionPrefixes: [], answerMarkers: [], analysisMarkers: [], nonQuestionPatterns: [] }), base = template(input);
      const written = { ...newAutonomousDraft(), fragments: [
        { key: "title", order: 0, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [{ ref: "source_1", as: "heading", level: 1 }] },
        { key: "q2", order: 2, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [{ type: "questionGroup", number: "2", kind: "composite", material: [{ ref: "source_3", stripPrefix: "2." }],
          questions: [{ type: "question", number: "(1)", stem: [{ ref: "source_4" }] }, { type: "question", number: "(2)", stem: [{ ref: "source_5" }] }] }] }] };
      expect(organizeRemainingReferences(input, base, written).organized).toEqual(["1"]);
    });

    it("takes a run numbered from 1 as questions even without options or answers", () => {
      const input = prepared(["1. 写出 5 的相邻数。", "2. 写出 9 的相邻数。"], { version: 1, questionPrefixes: [], answerMarkers: [], analysisMarkers: [], nonQuestionPatterns: [] }), base = template(input);
      expect(organizeRemainingReferences(input, base, newAutonomousDraft()).organized).toEqual(["1", "2"]);
    });
  });

  describe("parts whose question began on a page that isn't here", () => {
    const lines = ["(2) 移动一根，使等式成立。", "(3) 再移动一根。", "4. 求周长。"];
    const part = (number: string, stem: unknown[]) => ({ type: "question", number, kind: "free-response", stem });
    const grouped = (questions: unknown[], group: object = {}) => ({ ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [{ key: "practice_a", order: 0, unitIds: ["part_1"], continuesPrevious: false, warnings: [],
      blocks: [{ type: "questionGroup", number: "", kind: "composite", material: [], questions, ...group }] }] });

    it("are questions of their own when the group holds nothing in common", () => {
      const input = prepared(lines), base = template(input);
      const draft = grouped([part("(2)", [{ ref: "source_1", stripPrefix: "(2)" }]), part("(3)", [{ ref: "source_2", stripPrefix: "(3)" }]), part("4", [{ ref: "source_3", stripPrefix: "4." }])]);
      const compiled = compileAutonomousDraft(input, base, draft as any);
      expect(questions(compiled.document).map(block => [block.type, block.attrs.number.label])).toEqual([["question", "(2)"], ["question", "(3)"], ["question", "4"]]);
      expect(assessAutonomousDraft(input, draft as any, compiled).filter(issue => issue.includes("格式校验"))).toEqual([]);
    });

    it("say where the draft isn't valid, and take only that question apart when it stays so", () => {
      const input = prepared([lines[0], lines[1], "【解析】两问都先看运算符号。", "5. 求面积。"]), base = template(input);
      // Their shared analysis needs the group, and a group without material can't be saved.
      const draft = grouped([part("(2)", [{ ref: "source_1", stripPrefix: "(2)" }]), part("(3)", [{ ref: "source_2", stripPrefix: "(3)" }])], { analysis: [{ ref: "source_3", stripPrefix: "【解析】" }] });
      draft.fragments.push({ key: "q5", order: 3, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [part("5", [{ ref: "source_4", stripPrefix: "5." }])] } as any);
      const issue = assessAutonomousDraft(input, draft as any, compileAutonomousDraft(input, base, draft as any)).find(issue => issue.includes("格式校验"));
      expect(issue).toContain("片段 practice_a");
      expect(issue).toContain("材料 material");
      const { document } = compileUnfinishedReferenceDraft(input, base, draft as any);
      expect(questions(document).map(block => block.attrs.number.label)).toEqual(["5"]);
      for (const text of ["移动一根，使等式成立。", "再移动一根。", "两问都先看运算符号。", "求面积。"]) expect(importText(document.content)).toContain(text);
    });
  });

  it("keeps the other questions where one on a page of the original isn't valid", () => {
    const input = prepared(["（2）移动一根。", "（3）再移动一根。", "【解析】两问都先看运算符号。", "5. 求面积。", "6. 求周长。"]);
    Object.assign(input.units[0], { page: 4 });
    const base = template(input), question = (number: string, ref: string, stripPrefix: string) => ({ type: "question", number, kind: "free-response", stem: [{ ref, stripPrefix }] });
    const fragment = (key: string, order: number, block: object) => ({ key, order, unitIds: [input.units[0].id], continuesPrevious: false, warnings: [], blocks: [block] });
    const draft = { ...newAutonomousDraft(), fragments: [
      fragment("practice", 0, { type: "questionGroup", number: "", kind: "composite", material: [], questions: [question("(2)", "source_1", "（2）"), question("(3)", "source_2", "（3）")], analysis: [{ ref: "source_3", stripPrefix: "【解析】" }] }),
      fragment("q5", 3, question("5", "source_4", "5.")), fragment("q6", 4, question("6", "source_5", "6."))] };
    const { document } = compileUnfinishedReferenceDraft(input, base, draft as any);
    expect(questions(document).map(block => block.attrs.number.label)).toEqual(["5", "6"]);
    expect(importText(document.content)).toContain("两问都先看运算符号");
    expect(() => assertImportDocument(document)).not.toThrow();
  });

  it("leaves a numbered note and anything unclear as ordinary text", () => {
    const input = prepared(["注意事项：", "1. 答题前填写姓名。", "2. 用黑色笔作答。", "这是一段说明。"]), base = template(input);
    const filled = organizeRemainingReferences(input, base, newAutonomousDraft());
    expect(filled.organized).toEqual([]);
    const { document } = compileUnfinishedReferenceDraft(input, base, filled.draft);
    expect(questions(document)).toHaveLength(0);
    expect(importText(document.content)).toContain("用黑色笔作答");
  });

  it("keeps a list begun inside a question's line as that question's, numbered on after it", () => {
    const input = prepared(["1. 下列正确的是（ ）", "A. 甲", "B. 乙", "【答案】A", "2. 书面表达。请以“Shenzhen is calling”为题写一篇短文。要求：1．简单介绍它的地理位置；",
      "2．景点或者物产；", "3．你对深圳的评价。", "Shenzhen is calling", "3. 计算 1+1。", "【答案】2"]), base = template(input);
    const filled = organizeRemainingReferences(input, base, newAutonomousDraft());
    const { document } = compileUnfinishedReferenceDraft(input, base, filled.draft);
    expect(questions(document).map(block => block.attrs.number.label)).toEqual(["1", "2", "3"]);
    expect(importText(questions(document)[1])).toContain("你对深圳的评价");
  });

  it("starts the question the reading gives a line whose number is oddly punctuated, rather than run on into the one before", () => {
    const input = prepared(["1. He ____ (be) at home.", "2. She ____ (go) to school.", "3 。It ____ (rain) now.", "4. They ____ (play) football."]), base = template(input);
    expect(input.units[0].sourceQuestionNumbers).toMatchObject({ source_3: "3" });
    const filled = organizeRemainingReferences({ ...input, splitRules: compileMarkerRules({ version: 1, rules: [] }) }, base, newAutonomousDraft());
    const { document } = compileUnfinishedReferenceDraft(input, base, filled.draft);
    expect(questions(document).map(block => block.attrs.number.label)).toEqual(["1", "2", "3", "4"]);
    expect(importText(questions(document)[2])).not.toMatch(/^\s*3/);
  });

  it("keeps the exercises a question shows in it, as the reading does, rather than start a question at their labels", () => {
    const input = prepared(["14. 计算：1+1．", "【答案】2", "15. 在数学课上，老师展示两道习题的解答过程：", "习题1：计算：1+2．解：原式=4", "习题2：解方程：x+1=2．解：x=3",
      "（1）习题 1 从第 ________ 步开始出现错误；", "（2）任选其中一个习题写出正确的解答过程．", "【答案】（1）一", "【解析】习题1中第二步去括号出错；", "习题2 中第三步应为 x-2=±3；",
      "16. 计算：2+2．", "【答案】4"]), base = template(input);
    expect(input.units[0].sourceQuestionNumbers).toMatchObject({ source_4: "15", source_5: "15" });
    const filled = organizeRemainingReferences({ ...input, splitRules: compileMarkerRules(normalizeMarkerRules(undefined)) }, base, newAutonomousDraft());
    const { document } = compileUnfinishedReferenceDraft(input, base, filled.draft);
    expect(questions(document).map(block => block.attrs.number.label)).toEqual(["14", "15", "16"]);
    expect(importText(questions(document)[1])).toContain("习题2：解方程");
    expect(importText(questions(document)[1])).toContain("第三步应为");
  });

  it("starts a question at a label printed in brackets with a dot before its number, whatever is above it", () => {
    const input = prepared(["1．已知 a=1，求 b。", "【答案】b=2", "解析：代入得 b=2。", "【变式▪17】（2022•江苏苏州高一校考）已知 abc=1，求证：a>0。", "【答案】证明见解析", "解析：因为 a>0", "三式相加得证。",
      "【变式▪18】已知 a+b=1，求证：b>0。", "【答案】证明见解析", "解析：因为 a,b 都为正实数", "【练习▪19】（1）已知 a>0；", "（2）求证 b>0。", "【答案】（1）略；（2）略。", "解析：（1）略"]), base = template(input);
    const filled = organizeRemainingReferences({ ...input, splitRules: compileMarkerRules(normalizeMarkerRules(undefined)) }, base, newAutonomousDraft());
    const found = questions(compileUnfinishedReferenceDraft(input, base, filled.draft).document);
    expect(found.map(block => importText(block).replace(/\s+/g, "").slice(0, 8))).toEqual(["已知a=1，求b", "已知abc=1，", "已知a+b=1，", "【练习▪19】（"]);
  });

  it("reads the points under a paper's instructions as its instructions, over a line the page wrapped", () => {
    const input = prepared(["说明：", "1. 答题前填写姓名。", "2. 选择题用2B铅笔涂黑，如需改动，用橡皮", "擦干净后再涂。", "3. 考试结束后交回答题卡。",
      "一、选择题", "1. 下列正确的是（ ）", "A. 甲", "B. 乙", "2. 下列错误的是（ ）", "A. 丙", "B. 丁"]), base = template(input);
    const filled = organizeRemainingReferences({ ...input, splitRules: compileMarkerRules(normalizeMarkerRules(undefined)) }, base, newAutonomousDraft());
    expect(filled.organized).toEqual(["1", "2"]);
    expect(filled.doubts).toEqual([]);
    expect(importText(questions(compileUnfinishedReferenceDraft(input, base, filled.draft).document)[0])).not.toContain("答题前");
  });

  it("keeps letters listed in a stem's parenthesis in the stem, and numbers on past a question it cannot divide", () => {
    const input = prepared(["14. 选择（ ）", "A. 甲", "一段不属于选项的文字", "B. 乙", "15. (8分) 对评分进行整理(评分用x表示, 共分为2组:", "A. 90≤x≤100,", "B. x<90), 下面给出了部分信息:",
      "电影甲的评分是 65, 70;", "(1) 求平均数；", "16. (8分) 计算 1+1。", "(1) 写出结果；"]), base = template(input);
    const filled = organizeRemainingReferences({ ...input, splitRules: compileMarkerRules(normalizeMarkerRules(undefined)) }, base, newAutonomousDraft());
    expect(filled.organized).toEqual(["15", "16"]);
    const fifteen = questions(compileUnfinishedReferenceDraft(input, base, filled.draft).document)[0];
    expect(fifteen.content.some((region: any) => region.type === "optionGroup")).toBe(false);
    expect(importText(fifteen)).toContain("B. x<90), 下面给出了部分信息");
  });

  it("ends a question where the paper's opening is printed again, as over a copy with its answers", () => {
    const input = prepared(["九年级英语期中调研试题", "注意事项：", "1. 答题前填写姓名。", "一、选择题", "1. 下列正确的是（ ）", "A. 甲", "B. 乙", "2. 书面表达。", "Dear John,",
      "九年级英语期中调研试题", "注意事项：", "1. 答题前填写姓名。"]), base = template(input);
    const filled = organizeRemainingReferences({ ...input, splitRules: compileMarkerRules(normalizeMarkerRules(undefined)) }, base, newAutonomousDraft());
    expect(filled.organized).toEqual(["1", "2"]);
    const second = importText(questions(compileUnfinishedReferenceDraft(input, base, filled.draft).document)[1]);
    expect(second).toContain("Dear John");
    expect(second).not.toContain("期中调研试题");
  });

  it("does not take a question whose options are interrupted", () => {
    const input = prepared(["1. 选择（ ）", "A. 甲", "一段不属于选项的文字", "B. 乙", "【答案】A"]), base = template(input);
    const filled = organizeRemainingReferences(input, base, newAutonomousDraft());
    expect(filled.organized).toEqual([]);
    expect(importText(compileUnfinishedReferenceDraft(input, base, filled.draft).document.content)).toContain("一段不属于选项的文字");
  });

  it("does not take the points of a paper's instructions for questions left outside", () => {
    const input = prepared(["说明：", "1. 答题前填写姓名。", "2. 用黑色笔作答。", "一、选择题", "1. 下列正确的是（ ）", "3. 下列错误的是（ ）"]), base = template(input);
    const fragment = (key: string, order: number, block: unknown) => ({ key, order, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [block] });
    const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [
      ...["source_1", "source_2", "source_3"].map((ref, order) => fragment(`p${order}`, order, { ref })), fragment("h", 3, { ref: "source_4", as: "heading", level: 2 }),
      fragment("q1", 4, { type: "question", number: "1", kind: "free-response", stem: [{ ref: "source_5", stripPrefix: "1." }] }),
      fragment("q3", 5, { type: "question", number: "3", kind: "free-response", stem: [{ ref: "source_6", stripPrefix: "3." }] })] };
    expect(assessAutonomousDraft(input, draft as any, compileAutonomousDraft(input, base, draft as any)).join("\n")).not.toContain("留在了题外");
  });

  it("takes the letter after two options for the next one when recognition lost its point", () => {
    const input = prepared(["1. 下列图形中是轴对称图形的是（ ）", "A. 甲", "B. 乙", "C. 丙", "D  丁"]), base = template(input);
    const filled = organizeRemainingReferences({ ...input, splitRules: compileMarkerRules(normalizeMarkerRules(undefined)) }, base, newAutonomousDraft());
    expect(filled.organized).toEqual(["1"]);
    const [first] = questions(compileUnfinishedReferenceDraft(input, base, filled.draft).document);
    expect(first.content.find((region: any) => region.type === "optionGroup").content.map(importText)).toEqual(["甲", "乙", "丙", "丁"]);
  });

  it("notices a printed question left outside when its bold line was read as a title", () => {
    const input = prepared(["1. 第一题。", "2. 结合漫画，完成下列要求。"]), base = template(input);
    const unit = input.units[0];
    unit.blocks[1] = { ...unit.blocks[1], type: "heading", attrs: { ...unit.blocks[1].attrs, level: 2 } } as ChalkLeeBlockNode;
    unit.sourceRoles = { ...unit.sourceRoles, source_2: "heading" };
    const fragment = (key: string, order: number, block: unknown) => ({ key, order, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [block] });
    const question = fragment("q1", 0, { type: "question", number: "1", kind: "free-response", stem: [{ ref: "source_1", stripPrefix: "1." }] });
    const loose = { ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [question, fragment("q2", 1, { ref: "source_2", as: "paragraph" })] };
    expect(assessAutonomousDraft(input, loose as any, compileAutonomousDraft(input, base, loose as any)).join("\n")).toContain("第2题留在了题外");
    const title = { ...loose, fragments: [question, fragment("q2", 1, { ref: "source_2", as: "heading", level: 2 })] };
    expect(assessAutonomousDraft(input, title as any, compileAutonomousDraft(input, base, title as any)).join("\n")).not.toContain("留在了题外");
  });

  it("notices a question left outside in a book that numbers each section afresh, by the questions printed around it", () => {
    const input = prepared(["考向1 列代数式", "1.(2025 湖南)第一节第一题（ ）", "2. 第一节第二题", "3. 第一节第三题", "考向2 倍分问题", "1.(2026 湖南)某品牌三角尺的售价是每副 3 元（ ）", "2. 第二节第二题", "3. 第二节第三题", "4. 第二节第四题", "说明", "1. 变化一"]), base = template(input);
    const fragment = (key: string, order: number, block: unknown) => ({ key, order, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [block] });
    const question = (at: number, number: string) => fragment(`q${at}`, at, { type: "question", number, kind: "free-response", stem: [{ ref: `source_${at}`, stripPrefix: `${number}.` }] });
    const loose = (at: number, as: string) => fragment(`p${at}`, at, { ref: `source_${at}`, as, ...(as === "heading" ? { level: 2 } : {}) });
    const draft = (six: string, eight: string) => ({ ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [loose(1, "heading"), question(2, "1"), question(3, "2"), question(4, "3"), loose(5, "heading"),
      six === "question" ? question(6, "1") : loose(6, six), question(7, "2"), eight === "question" ? question(8, "3") : loose(8, eight), question(9, "4"), loose(10, "paragraph"), loose(11, "paragraph")] });
    const found = (six: string, eight: string) => assessAutonomousDraft(input, draft(six, eight) as any, compileAutonomousDraft(input, base, draft(six, eight) as any)).filter(issue => issue.includes("留在了题外"));
    // Every number is in the first section, yet the first and third of the second are left out; the commentary is not.
    expect(found("heading", "paragraph")).toEqual([expect.stringContaining("第1题留在了题外：source_6"), expect.stringContaining("第3题留在了题外：source_8")]);
    expect(found("question", "question")).toEqual([]);
  });

  it("builds a cloze question whose number is printed on its first option", () => {
    const input = prepared(["阅读短文，选择最佳选项。", "41. A. fantasy", "B. prejudice", "C. realization", "D. expectation", "42. A. only", "B. even", "C. still", "D. just"]), base = template(input);
    const filled = organizeRemainingReferences(input, base, newAutonomousDraft());
    expect(filled.organized).toEqual(["41", "42"]);
    const [first] = questions(compileUnfinishedReferenceDraft(input, base, filled.draft).document);
    const options = first.content.find((region: any) => region.type === "optionGroup").content;
    expect(options).toHaveLength(4);
    expect(importText(options[0]).trim()).toBe("fantasy");
  });

  it("does not let numbered options pass as loose text", () => {
    const input = prepared(["阅读短文，选择最佳选项。", "41. A. fantasy", "B. prejudice", "C. realization", "D. expectation"]), base = template(input);
    const loose = { ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [{ key: "text", order: 0, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: ["source_1", "source_2", "source_3", "source_4", "source_5"].map(ref => ({ ref })) }] };
    expect(assessAutonomousDraft(input, loose as any, compileAutonomousDraft(input, base, loose as any)).join("\n")).toContain("第41题留在了题外");
  });

  describe("loose lines that can only be questions", () => {
    const passage = "阅读下面短文，从每题所给的四个选项中选出最佳选项。 " + "When I was two years old, my family moved to a little town in northeast Ohio. ".repeat(2);
    const lines = [passage, "41. A. fantasy", "B. prejudice", "C. realization", "D. expectation", "42. A. only", "B. even", "C. still", "D. just"];
    const refs = lines.map((_, index) => ({ ref: `source_${index + 1}` }));
    const written = (blocks: unknown[]) => ({ ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [{ key: "cloze", order: 0, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks }] });

    it("become a group under their passage, every word kept", () => {
      const input = prepared(lines), base = template(input);
      const settled = settleNumberedChoices(input, base, written(refs) as any);
      const { document } = compileAutonomousDraft(input, base, settled);
      const [group] = questions(document);
      expect(group.type).toBe("questionGroup");
      expect(importText(group.content.find((region: any) => region.type === "questionMaterial"))).toContain("northeast Ohio");
      const items = group.content.find((region: any) => region.type === "subQuestionList").content;
      expect(items.map((item: any) => item.attrs.number.label)).toEqual(["41", "42"]);
      expect(items[1].content.find((region: any) => region.type === "optionGroup").content).toHaveLength(4);
      expect(assessAutonomousDraft(input, settled, compileAutonomousDraft(input, base, settled)).join("\n")).not.toContain("留在了题外");
    });

    it("are read the same when laid out in a table", () => {
      const input = prepared(lines), base = template(input);
      const table = { type: "table", rows: [refs.slice(1, 5).map(ref => [ref]), refs.slice(5).map(ref => [ref])] };
      const settled = settleNumberedChoices(input, base, written([refs[0], table]) as any);
      expect(questions(compileAutonomousDraft(input, base, settled).document)[0].type).toBe("questionGroup");
    });

    it("leave ordinary numbered text and a question already built alone", () => {
      const notes = prepared(["1. A. 这是说明", "这一行不是选项"]);
      const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [{ key: "notes", order: 0, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [{ ref: "source_1" }, { ref: "source_2" }] }] };
      expect(settleNumberedChoices(notes, template(notes), draft as any)).toBe(draft);
    });
  });

  describe("figures whose captions name their questions", () => {
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    // Questions 5, 6 and 8, then a row of their figures printed after question 8, then question 9 with a figure of its own.
    const paper = () => {
      const input = prepared(["5. 甲图中求距离。", "6. 乙图中求角。", "8. 丙图中求面积。", "", "", "", "9. 求坐标。", ""]), unit = input.units[0];
      const figure = (index: number, id: string) => { unit.blocks[index] = { type: "paragraph", attrs: { id: `source_${index + 1}` }, content: [{ type: "imageInline", attrs: { id: `node_${id}`, assetId: id, widthPt: 60, heightPt: 40 } }] } as ChalkLeeBlockNode; };
      [["page_1_figure_1", 3], ["page_1_figure_2", 4], ["page_1_figure_3", 5], ["page_1_figure_4", 7]].forEach(([id, index]) => figure(index as number, id as string));
      unit.images = [["page_1_figure_1", "5"], ["page_1_figure_2", "6"], ["page_1_figure_3", "8"], ["page_1_figure_4", undefined]].map(([id, questionNumber]) => ({ id: id!, dataUrl: png, widthPt: 60, heightPt: 40, ...(questionNumber ? { questionNumber } : {}) }));
      return input;
    };
    const question = (number: string, stem: unknown[]) => ({ type: "question", number, kind: "free-response", stem });
    const fragment = (key: string, order: number, blocks: unknown[]) => ({ key, order, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks });

    it("go to those questions when the draft left them outside or put them in another question", () => {
      const input = paper(), base = template(input);
      const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], sourceChecks: [{ unitId: "part_1", fragmentKeys: ["q5", "q6", "q8", "figures", "q9"], questionNumbers: [], note: "按片段来源自动统计" }], fragments: [
        fragment("q5", 0, [question("5", [{ ref: "source_1", stripPrefix: "5." }])]), fragment("q6", 1, [question("6", [{ ref: "source_2", stripPrefix: "6." }])]),
        fragment("q8", 2, [question("8", [{ ref: "source_3", stripPrefix: "8." }, { ref: "source_5" }])]),
        fragment("figures", 3, [{ ref: "source_4" }, { ref: "source_6" }]),
        fragment("q9", 4, [question("9", [{ ref: "source_7", stripPrefix: "9." }, { ref: "source_8" }])])
      ] };
      const settled = settleCaptionedFigures(input, base, draft as any);
      expect(settled.fragments.map(item => item.key)).toEqual(["q5", "q6", "q8", "q9"]);
      const stems = Object.fromEntries(settled.fragments.map(item => [item.key, (item.blocks[0] as any).stem.map((part: any) => part.ref)]));
      expect(stems).toEqual({ q5: ["source_1", "source_4"], q6: ["source_2", "source_5"], q8: ["source_3", "source_6"], q9: ["source_7", "source_8"] });
      expect(settled.sourceChecks[0].fragmentKeys).toEqual(["q5", "q6", "q8", "q9"]);
      // A figure with no caption stays where the draft put it, as does a draft whose captions already match.
      expect(settleCaptionedFigures(input, base, settled)).toBe(settled);
    });

    it("go to their questions from a question made of nothing but them, which then goes", () => {
      const input = paper(), base = template(input);
      const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], sourceChecks: [], fragments: [
        fragment("q5", 0, [question("5", [{ ref: "source_1", stripPrefix: "5." }])]), fragment("q6", 1, [question("6", [{ ref: "source_2", stripPrefix: "6." }])]),
        fragment("q8", 2, [question("8", [{ ref: "source_3", stripPrefix: "8." }]), question("5", [{ ref: "source_4" }]), question("6", [{ ref: "source_5" }]), { ref: "source_6" }]),
        fragment("q9", 4, [question("9", [{ ref: "source_7", stripPrefix: "9." }, { ref: "source_8" }])])
      ] };
      const settled = settleCaptionedFigures(input, base, draft as any);
      const numbers = settled.fragments.flatMap(item => item.blocks.flatMap((block: any) => block.type === "question" ? [block.number] : []));
      expect(numbers).toEqual(["5", "6", "8", "9"]);
      const stems = Object.fromEntries(settled.fragments.map(item => [item.key, (item.blocks[0] as any).stem.map((part: any) => part.ref)]));
      expect(stems).toEqual({ q5: ["source_1", "source_4"], q6: ["source_2", "source_5"], q8: ["source_3", "source_6"], q9: ["source_7", "source_8"] });
    });
  });

  describe("an example numbered like a question", () => {
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    // Example 6 with its figure, read as figure number 6, then exercise 6.
    const handout = (label: string, caption?: string) => {
      const input = prepared([`${label} 求三个正方体对面的图案。`, "", ...caption ? [caption] : [], "练习题", "6. 按规律填图。"]), unit = input.units[0];
      unit.blocks[1] = { type: "paragraph", attrs: { id: "source_2" }, content: [{ type: "imageInline", attrs: { id: "node_figure", assetId: "page_1_figure_1", widthPt: 60, heightPt: 40 } }] } as ChalkLeeBlockNode;
      unit.images = [{ id: "page_1_figure_1", dataUrl: png, widthPt: 60, heightPt: 40, questionNumber: "6" }];
      return input;
    };
    const draftOf = (input: PreparedImport) => {
      const last = `source_${input.units[0].blocks.length}`;
      return { ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [
        { key: "example", order: 0, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [{ type: "question", number: "例6", kind: "free-response", stem: [{ ref: "source_1" }, { ref: "source_2" }] }] },
        { key: "exercise", order: 4, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [{ type: "question", number: "6", kind: "free-response", stem: [{ ref: last, stripPrefix: "6." }] }] }
      ] };
    };

    it.each(["例6", "例 6", "【典例6】", "变式6"])("keeps the figure of %s", label => {
      const input = handout(label), draft = draftOf(input);
      expect(settleCaptionedFigures(input, template(input), draft as any)).toBe(draft);
    });

    it("still gives the question a figure whose own caption names it", () => {
      const input = handout("例6", "第6题图"), settled = settleCaptionedFigures(input, template(input), draftOf(input) as any);
      expect((settled.fragments[1].blocks[0] as any).stem.map((part: any) => part.ref)).toContain("source_2");
    });
  });

  describe("the opening of a paper included in its first stem", () => {
    const compile = (lines: string[]) => {
      const input = prepared(lines);
      input.sourcePath = "/w/练习.pdf";
      input.units[0].page = 1;
      const stem = lines.map((_, index) => ({ ref: `source_${index + 1}` }));
      const blocks = [{ type: "question", number: "1", kind: "fill-blank", stem }];
      return compileAutonomousDraft(input, makeDocument("练习", input, "练习.pdf"), {
        ...newAutonomousDraft(), fragments: [{ key: "q1", order: 1, unitIds: ["part_1"], blocks, continuesPrevious: false, warnings: [] }]
      });
    };
    const fields = "班级 ____ 姓名 ____ 学号 ____", title = "一、填空。（每空 2 分，共 4 分）";

    it("keeps the name line and section on the page and counts only the question's blanks", () => {
      const body = "1 小时是（ ）分钟，1 分钟是（ ）秒。";
      const { document, sourceNodes } = compile([fields, title, body]);
      const blocks = document.content.content;
      expect(blocks.map(block => block.type)).toEqual(["paragraph", "heading", "question"]);
      expect(blocks.map(importText)).toEqual([fields, title, body]);
      expect(blocks[1].attrs).toMatchObject({ level: 2 });
      expect(blocks[2].attrs).toMatchObject({ number: { label: "1" }, score: 4 });
      for (const [index, block] of blocks.slice(0, 2).entries()) {
        expect(block.attrs.id).toBe(sourceNodes.get(`source_${index + 1}`));
        expect(document.provenance?.anchors).toContainEqual({ nodeId: block.attrs.id, sourceId: "original", locator: { kind: "pdf", page: 1 } });
      }
      assertImportDocument(document);
    });

    it("leaves a form in a question alone without a separate section title and stem", () => {
      for (const lines of [[fields, "请按上面的格式填写信息。", "每项填一处。"], [fields, title], [fields, "一、填空。我的姓名是（ ）。", "再填写学号。"]]) {
        expect(compile(lines).document.content.content.map(block => block.type)).toEqual(["question"]);
      }
    });
  });

  describe("titles printed over the stages of a question", () => {
    const paper = (lines: string[]) => {
      const input = prepared(lines, compileMarkerRules(normalizeMarkerRules(undefined))), unit = input.units[0];
      unit.sourceRoles = { ...unit.sourceRoles, ...Object.fromEntries(lines.flatMap((line, index) => /^【[^】]+】$/.test(line) ? [[`source_${index + 1}`, "heading"]] : [])) };
      return input;
    };
    const organized = (input: PreparedImport) => {
      const base = template(input);
      return compileUnfinishedReferenceDraft(input, base, organizeRemainingReferences(input, base, newAutonomousDraft()).draft).document;
    };

    it("keep the question open, each going with the part printed under it", () => {
      const document = organized(paper(["1. 探究矩形内互相垂直的线段。", "【问题提出】", "对两条互相垂直的线段进行探究。", "【图特殊化】", "(1) 正方形中求比值；",
        "【探究证明】", "(2) 矩形中求证；", "2. 下一题。"]));
      expect(document.content.content.filter((block: any) => block.type === "heading")).toHaveLength(0);
      const [group, next] = questions(document);
      expect(importText(group.content.find((region: any) => region.type === "questionMaterial"))).toMatch(/问题提出[\s\S]*两条互相垂直/);
      const parts = group.content.find((region: any) => region.type === "subQuestionList").content;
      expect(parts.map((part: any) => importText(part))).toEqual([expect.stringMatching(/^\s*【图特殊化】[\s\S]*正方形/), expect.stringMatching(/^\s*【探究证明】[\s\S]*矩形中求证/)]);
      expect(next.attrs.number.label).toBe("2");
    });

    it("end it where no part of it follows, or where they are numbered", () => {
      expect(importText(questions(organized(paper(["1. 求抛物线的顶点。", "【方法】", "配方即可。", "2. 下一题。"])))[0])).not.toContain("配方");
      // A numbered title is a section of the paper, whatever follows it.
      expect(importText(questions(organized(paper(["1. 求抛物线的顶点。", "【知识点二】", "二次函数的图象是抛物线。", "(1) 开口方向由 a 决定。", "2. 下一题。"])))[0])).not.toContain("知识点");
    });
  });

  describe("a part placed after its question", () => {
    const lines = ["20. 探究矩形内互相垂直的线段。", "(1) 正方形中求比值；", "(2) 矩形中求证；", "(3) 折叠后求折痕长；", "【拓展运用】", "(4) 四边形中求比值。", "21. 下一题。", "【答案】(1) 1 (4) 4/5"];
    const paper = () => {
      const input = prepared(lines), unit = input.units[0];
      unit.blocks[4] = { ...unit.blocks[4], type: "heading", attrs: { ...unit.blocks[4].attrs, level: 3 } } as ChalkLeeBlockNode;
      unit.sourceRoles = { ...unit.sourceRoles, source_5: "heading" };
      return input;
    };
    const fragment = (key: string, order: number, blocks: unknown[]) => ({ key, order, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks });
    const question20 = fragment("q20", 0, [{ type: "question", number: "20", kind: "composite", stem: [{ ref: "source_1", stripPrefix: "20." }],
      questions: [2, 3, 4].map(at => ({ number: `(${at - 1})`, kind: "free-response", stem: [{ ref: `source_${at}`, stripPrefix: `(${at - 1})` }] })) }]);
    const draft = (stranded: unknown[]) => ({ ...newAutonomousDraft(), seenUnits: ["part_1"], sourceChecks: [{ unitId: "part_1", fragmentKeys: ["q20", "q20-2", "q21"], questionNumbers: [], note: "按片段来源自动统计" }], fragments: [
      question20, fragment("q20-2", 4, stranded), fragment("q21", 6, [{ type: "question", number: "21", kind: "free-response", stem: [{ ref: "source_7", stripPrefix: "21." }] }])
    ] });
    const title = { ref: "source_5", as: "heading", level: 3 }, part4 = { type: "question", number: "(4)", kind: "free-response", stem: [{ ref: "source_6", stripPrefix: "(4)" }] };

    it("becomes its next part, with the title printed before it", () => {
      const input = paper(), base = template(input);
      const settled = settleStrandedParts(input, base, draft([title, part4]) as any);
      expect(settled.fragments.map(fragment => fragment.key)).toEqual(["q20", "q21"]);
      expect(settled.sourceChecks[0].fragmentKeys).toEqual(["q20", "q21"]);
      const [group, next] = questions(compileAutonomousDraft(input, base, settled).document);
      const parts = group.content.find((region: any) => region.type === "subQuestionList").content;
      expect(parts.map((part: any) => part.attrs.number.label)).toEqual(["(1)", "(2)", "(3)", "(4)"]);
      expect(importText(parts[3])).toMatch(/拓展运用[\s\S]*四边形中求比值/);
      expect(next.attrs.number.label).toBe("21");
      // What else its fragment holds stays there: the answer still finds question 20.
      const withAnswer = settleStrandedParts(input, base, draft([title, part4, { type: "answerEntry", number: "20", answer: [{ ref: "source_8", stripPrefix: "【答案】" }] }]) as any);
      expect(withAnswer.fragments.map(fragment => fragment.key)).toEqual(["q20", "q20-2", "q21"]);
      const [answered] = questions(compileAutonomousDraft(input, base, withAnswer).document);
      expect(answered.content.find((region: any) => region.type === "subQuestionList").content).toHaveLength(4);
      expect(importText(answered.content.find((region: any) => region.type === "questionAnswer"))).toContain("4/5");
    });

    it("stays where it is when its number does not follow on or something else stands between", () => {
      const input = paper(), base = template(input);
      const skipped = draft([title, { ...part4, number: "(5)" }]);
      expect(settleStrandedParts(input, base, skipped as any)).toBe(skipped);
      const between = draft([{ ref: "source_5", as: "paragraph" }, part4]);
      expect(settleStrandedParts(input, base, between as any)).toBe(between);
    });
  });

  it("says why each place needs a look", () => {
    const input = prepared(["1. 一", "2. 二", "36. cleaner 37. her 38. the 39. herself 40. cheerful", "37. to make 42. so 43. are 44. on 45. wrote"]);
    const followUp = referenceFollowUp(input, ["2"], ["第1题留在了题外：source_1"], [3])!;
    expect(followUp.items!.map(({ question, page, reason }) => ({ question, page, reason }))).toEqual([
      { question: "41", page: undefined, reason: "原稿答案的题号印成了 37，请核对这题和第 37 题的答案" },
      { question: "1", page: undefined, reason: "没有整理成题目" },
      { question: "2", page: undefined, reason: "由程序整理，请核对" },
      { question: undefined, page: 3, reason: "保留为原图" }
    ]);
    expect(followUp.rerun).toBe(true);
    expect(referenceFollowUp(input, [], [], [])?.rerun).toBeUndefined();
  });

  it("reads a question number glued to the stem's first number in any source, by the paper's numbering", () => {
    const blocks = separateGluedQuestionNumbers(paragraphs(["一、选择题", "1.36 的平方根是（ ）", "A. 6", "2.计算：", "2.5×4 的值是", "3.求值。"]));
    expect(blocks.map(wordSourceText)).toEqual(["一、选择题", "1. 36 的平方根是（ ）", "A. 6", "2.计算：", "2.5×4 的值是", "3.求值。"]);
    expect(wordSourceEntries(blocks).map(entry => entry.questionNumber)).toEqual([undefined, "1", "1", "2", "2", "3"]);
  });
  it("keeps a proof the student completes in the question, and a worked proof in its analysis", () => {
    const roles = (texts: string[]) => wordSourceEntries(paragraphs(texts)).map(entry => [entry.role, entry.questionNumber]);
    expect(roles(["24. 如图，求证：∠AGF=∠D。在下列括号内填写推理过程或依据：", "证明：∵AB∥CD（已知）", "∴∠B=∠C（__________）", "∵∠AGH+________=180°（邻补角互补）", "25. 计算。"]))
      .toEqual([["body", "24"], ["body", "24"], ["body", "24"], ["body", "24"], ["body", "25"]]);
    expect(roles(["24. 求证：∠AGF=∠D。", "证明：∵AB∥CD（已知）", "∴∠B=∠C（两直线平行，内错角相等）", "25. 计算。"]))
      .toEqual([["body", "24"], ["analysis", "24"], ["analysis", "24"], ["body", "25"]]);
  });

  it("points to the question holding each figure kept as cropped, by what its check found", () => {
    const input = prepared(["17. 如图，求∠BGF。", "[图片 page_3_figure_1]", "18. 如图，求阴影面积。", "[图片 page_3_figure_2]"]);
    input.units[0].figureDoubts = [
      { assetId: "page_3_figure_1", issue: "右边缘缺少原稿中的 G 点标注；右下边缘混入邻题第18题的 B' 标注及残线；裁框 right 边穿过原稿的深色笔画，可能切断数字/标签或带入相邻文字残笔；请对照原图将边界移到空白处，保留完整图形和刻度。" },
      { assetId: "page_3_figure_2", issue: "左边缘混入第17题图的“G”“E”字母；主图完整，其余边缘未见截断" }
    ];
    expect(referenceFollowUp(input, [], recognitionDoubtConcerns(input), [])!.items?.map(({ question, reason }) => ({ question, reason }))).toEqual([
      { question: "17", reason: "题图可能缺了一部分，也带进了旁边的内容，请核对" },
      { question: "18", reason: "题图可能带进了旁边的内容，请核对" }
    ]);
    // A line read with fewer blanks than printed is told at its paragraph, whatever numbers its words name.
    const proof = prepared(["24. 如图，在括号内填写依据。", "∴∠C=∠B（等式的基本事实）", "25. 计算第3题的结果。"]);
    proof.units[0].textDoubts = [{ ref: "source_2", issue: "∴∠C=__________（等式的基本事实）" }];
    expect(referenceFollowUp(proof, [], recognitionDoubtConcerns(proof), [])!.items?.map(({ question, reason }) => ({ question, reason }))).toEqual([
      { question: "24", reason: "“∴∠C=____（等式的基本事实）”的填空横线可能漏掉了，或被填上了内容，请核对" }
    ]);
    proof.units[0].textDoubts = [{ ref: "source_2", issue: "由已知可得两直线平行", missing: true }];
    expect(referenceFollowUp(proof, [], recognitionDoubtConcerns(proof), [])!.items?.map(({ question, reason }) => ({ question, reason }))).toEqual([
      { question: "24", reason: "原稿这附近的“由已知可得两直线平行”可能没有识别出来，请核对" }
    ]);
  });

  it("tells every figure a book's check kept, whatever number it has or shares", () => {
    const input = prepared(["例 5 看图 2-3，按规律画图", "[图片 page_5_figure_1]", "练习题", "1. 在(d)中填上图形", "[图片 page_5_figure_2] [图片 page_5_figure_3]", "2. 计算", "测试题", "1. 观察下面的图形", "[图片 page_5_figure_4]", "2. 再观察"]);
    const unit = input.units[0];
    unit.page = 5;
    // Titles keep the two questions numbered 1 apart, as they do on the page.
    unit.sourceRoles = Object.fromEntries(unit.blocks.map((block, index) => [block.attrs.id, [2, 6].includes(index) ? "heading" : "body"]));
    unit.sourceQuestionNumbers = { source_4: "1", source_5: "1", source_6: "2", source_8: "1", source_9: "1", source_10: "2" };
    const doubt = (assetId: string, issue = "右边缘混入旁边的图") => ({ assetId, issue });
    unit.figureDoubts = [doubt("page_5_figure_1", "底部缺少 (a)(b)(c)"), doubt("page_5_figure_2"), doubt("page_5_figure_3"), doubt("page_5_figure_4")];
    const structure = "结构存疑（核对原稿后，确属这样可以保留）：原稿片段 source_5 属于第 1 题，不能移入第 (2) 题。这一段没有印刷题号。";
    const followUp = referenceFollowUp(input, [], [structure, ...recognitionDoubtConcerns(input)], [])!;
    expect(followUp.questions).toEqual(["1"]);
    expect(followUp.items).toEqual([
      { question: "1", page: 5, nodeId: "source_5", reason: "一张图放在了第 (2) 小问；2 张题图可能带进了旁边的内容，请核对" },
      { page: 5, sourceText: "例 5 看图 2-3，按规律画图", nodeId: "source_2", assetId: "page_5_figure_1", reason: "题图可能缺了一部分，请核对" },
      { question: "1", page: 5, nodeId: "source_9", assetId: "page_5_figure_4", reason: "题图可能带进了旁边的内容，请核对" }
    ]);
  });

  it("names the paragraph of every place when only some pages are converted, as other parts use the same numbers", () => {
    const input = prepared(["1. 如图，求周长。", "[图片 page_3_figure_1]"]);
    input.units[0].figureDoubts = [{ assetId: "page_3_figure_1", issue: "左边缘混入残笔" }];
    expect(referenceFollowUp(input, [], recognitionDoubtConcerns(input), [])!.items![0]).not.toHaveProperty("nodeId");
    input.part = { from: 1, to: 10, context: [] };
    expect(referenceFollowUp(input, [], recognitionDoubtConcerns(input), [])!.items![0]).toMatchObject({ question: "1", nodeId: "source_2", assetId: "page_3_figure_1" });
    expect(referenceFollowUp(input, [{ number: "1", ref: "source_1" }], [], [])!.items).toEqual([expect.objectContaining({ question: "1", nodeId: "source_1", reason: "由程序整理，请核对" })]);
  });

  it("says what is wrong in the teacher's words and where the line is printed", () => {
    const input = prepared(["18. 第一段题干内容", "[图片 source_image_1] 图 3 和图 4 的说明文字", "19. 第二段题干内容"]);
    const followUp = referenceFollowUp(input, [], [
      "结构存疑（核对原稿后，确属这样可以保留）：原稿片段 source_2 属于第 18 题，不能移入第 (6) 题。这一段没有印刷题号。",
      "结构存疑（核对原稿后，确属这样可以保留）：第19题引用配图，但题干或共享材料中没有图。"
    ], [])!;
    expect(followUp.items).toEqual([
      { question: "18", sourceText: "图 3 和图 4 的说明文字", reason: "“图 3 和图 4 的说明文字”放在了第 (6) 小问，请核对" },
      { question: "19", sourceText: "第二段题干内容", reason: "题目提到图，这里没有图" }
    ]);
  });

  it("drops a part's own number after the answer label, as it would with no label before it", () => {
    const input = prepared(["26. 已知点 A、B。", "（1）求 a，b 的值；", "（2）证明 CD=AD。", "【答案】（1）-3；3", "（2）见解析"]);
    const answerOf = (stripPrefix?: string, part = "(1)") => {
      const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [{ key: "q26", order: 0, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [
        { type: "questionGroup", number: "26", material: [{ ref: "source_1", stripPrefix: "26." }], questions: [
          { type: "question", number: "(1)", kind: "solution", stem: [{ ref: "source_2", stripPrefix: "（1）" }], ...(part === "(1)" ? { answer: [{ ref: "source_4", ...(stripPrefix ? { stripPrefix } : {}) }] } : {}) },
          { type: "question", number: "(2)", kind: "solution", stem: [{ ref: "source_3", stripPrefix: "（2）" }], answer: [...(part === "(2)" ? [{ ref: "source_4", ...(stripPrefix ? { stripPrefix } : {}) }] : []), { ref: "source_5", stripPrefix: "（2）" }] }] }] }] };
      const group = questions(compileAutonomousDraft(input, template(input), draft as any).document)[0];
      const parts = group.content.find((region: any) => region.type === "subQuestionList").content;
      return importText(parts[part === "(1)" ? 0 : 1].content.find((region: any) => region.type === "questionAnswer")).trim();
    };
    expect(answerOf()).toBe("-3；3");
    expect(answerOf("【答案】")).toBe("-3；3");
    // Another part's number is what the paper prints there, not a label.
    expect(answerOf("【答案】", "(2)")).toContain("（1）-3；3");
  });

  it("drops the number an answer key misprinted once the answer is in the question the count expects", () => {
    const input = prepared(["40. She is so ____ (cheer).", "41. She decided ____ (make) a change.", "参考答案", "36. cleaner", "37. her", "38. the", "39. herself", "40. cheerful", "37. to make", "42. so"]);
    const roles = input.units[0].sourceRoles!;
    expect(roles.source_9).toBe("answer");
    const question = (number: string, stem: string, answer: string) => ({ type: "question", number, kind: "blank", stem: [{ ref: stem, stripPrefix: `${number}.` }], answer: [{ ref: answer }] });
    const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [{ key: "key", order: 0, unitIds: ["part_1"], continuesPrevious: false, warnings: [],
      blocks: [question("40", "source_1", "source_8"), question("41", "source_2", "source_9")] }] };
    const compiled = compileAutonomousDraft(input, template(input), draft as any);
    const answerOf = (number: string) => importText(questions(compiled.document).find(block => block.attrs.number.label === number)!.content.find((region: any) => region.type === "questionAnswer")).trim();
    expect(answerOf("40")).toBe("cheerful");
    expect(answerOf("41")).toBe("to make");
    expect(compiled.doubts.join("\n")).not.toContain("不能移入第 41 题");
  });

  it("takes a question the reading ran into the solution above it, once it is put under the number printed on it", () => {
    const input = prepared(["4．求边 AB 的长。", "【解析】作高。", "6．求边 BC 的长。", "【解析】连接 AC。", "4．如图，求四边形的周长。", "【详解】四边相加。"]);
    // Numbered as a question before it, it is read as a point of question 6's solution.
    expect(wordSourceEntries(input.units[0].blocks).slice(4).map(entry => [entry.role, entry.questionNumber])).toEqual([["analysis", "6"], ["analysis", "6"]]);
    const question = (number: string, stem: string, analysis: string) => ({ type: "question", number, kind: "response", stem: [{ ref: stem, stripPrefix: `${number}．` }], analysis: [{ ref: analysis }] });
    const base = template(input), written = (last: string) => ({ ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [{ key: "q", order: 0, unitIds: ["part_1"], continuesPrevious: false, warnings: [],
      blocks: [question("4", "source_1", "source_2"), question("6", "source_3", "source_4"), { ...question("4", "source_5", "source_6"), number: last }] }] });
    const draft = written("4"), compiled = compileAutonomousDraft(input, base, draft as any);
    expect(questions(compiled.document).map(block => block.attrs.number.label)).toEqual(["4", "6", "4"]);
    expect(assessAutonomousDraft(input, draft as any, compiled).filter(issue => issue.includes("答案结构校验未通过"))).toEqual([]);
    // Under another number it would renumber the paper.
    expect(() => compileAutonomousDraft(input, base, written("7") as any)).toThrow("不能移入第 7 题");
  });

  it("tells a passage put in another question once, at the question it went into", () => {
    const input = prepared(["40. 第四十题", "41. 第四十一题", "36. cleaner 37. her 38. the 39. herself 40. cheerful", "37. to make 42. so 43. are 44. on 45. wrote"]);
    const doubt = "结构存疑（核对原稿后，确属这样可以保留）：原稿片段 source_4 属于第 37 题，不能移入第 41 题。请保留实际印刷题号，不按顺序或答案表改号。";
    expect(referenceFollowUp(input, [], [doubt], [])!.items?.map(({ question, reason }) => ({ question, reason }))).toEqual([
      { question: "41", reason: "原稿答案的题号印成了 37，请核对这题和第 37 题的答案" }
    ]);
    const plain = prepared(["5. 第五题", "这一段说明", "6. 第六题"]);
    expect(referenceFollowUp(plain, [], ["原稿片段 source_2 属于第 5 题，不能移入第 6 题。这一段没有印刷题号。"], [])!.items).toEqual([
      { question: "6", sourceText: "这一段说明", reason: "“这一段说明”可能属于第 5 题，请核对" }
    ]);
  });

  it("names a line opening with a formula as a formula, not by the punctuation after it", () => {
    const input = prepared(["26. 已知点 A、B。", "$CN=\\frac{1}{2}CD$；", "27. 新定义。"]);
    const followUp = referenceFollowUp(input, [], ["结构存疑（核对原稿后，确属这样可以保留）：原稿片段 source_2 属于第 26 题，不能移入第 (3) 题。这一段没有印刷题号。"], [])!;
    expect(followUp.items?.[0].reason).toBe("一段公式放在了第 (3) 小问，请核对");
  });

  it("finds a place by words printed only there, not by a label every question repeats", () => {
    const input = prepared(["1. 第一题题干", "【小问1详解】", "解：由题意得 x=1。", "2. 第二题题干", "【小问1详解】", "解：连接 CD，则 CD=AD。"]);
    const followUp = referenceFollowUp(input, [], ["结构存疑（核对原稿后，确属这样可以保留）：原稿片段 source_5 属于第 2 题，不能移入第 (1) 题。这一段没有印刷题号。"], [])!;
    expect(followUp.items?.map(({ question, sourceText }) => ({ question, sourceText }))).toEqual([{ question: "2", sourceText: "解：连接 CD，则 CD=AD。" }]);
  });

  it("does not send the teacher to a doubt the original answers the same way in question after question", () => {
    const input = prepared(["21. 计算", "【小问1详解】", "24. 如图", "【小问1详解】", "26. 已知", "【小问1详解】", "27. 新定义", "【小问1详解】", "18. 如图", "图 3 图 4", "6. 下列", "7. 下列"]);
    const moved = (ref: string, number: string, part: string) => `结构存疑（核对原稿后，确属这样可以保留）：原稿片段 ${ref} 属于第 ${number} 题，不能移入第 ${part} 题。这一段没有印刷题号：确属第 ${part} 题时可以保留，否则放回第 ${number} 题；是另一道无题号题时用 number:"" 保留，不猜补题号。`;
    const misread = [moved("source_2", "21", "(1)"), moved("source_4", "24", "(1)"), moved("source_6", "26", "(1)"), moved("source_8", "27", "(1)")];
    // Another kind of doubt still points to its question; one of the same kind goes with the rest, misread as they are.
    const lone = "结构存疑（核对原稿后，确属这样可以保留）：原稿片段 source_10 是标题，不能放入解析；阅读标题应保留在下一篇材料之前。";
    const outside = ["第6–7题前有 3 段正文不在任何题目中，像是这几题共用的阅读材料：整理为一个题组。", "第21题前有 3 段正文不在任何题目中，像是这几题共用的阅读材料：整理为一个题组。",
      "第24题前有 3 段正文不在任何题目中，像是这几题共用的阅读材料：整理为一个题组。", "第26题前有 3 段正文不在任何题目中，像是这几题共用的阅读材料：整理为一个题组。"];
    const questions = (concerns: string[]) => referenceFollowUp(input, [], concerns, [])?.items?.map(item => item.question) ?? [];
    expect(questions(misread)).toEqual([]);
    expect(questions([...misread, lone])).toEqual(["18"]);
    // Two questions are not yet a pattern; content left outside questions is a finding of its own, however often.
    expect(questions(misread.slice(0, 2))).toEqual(["21", "24"]);
    expect(questions(outside)).toEqual(["6", "21", "24", "26"]);
  });

  it("points to the first question when a passage was left outside a run of questions", () => {
    const input = prepared(["1. 一", "6. 二", "7. 三"]);
    const followUp = referenceFollowUp(input, [], ["第6–7题前有 45 段正文不在任何题目中，像是这几题共用的阅读材料：整理为一个题组。"], [])!;
    expect(followUp.items?.map(({ question, reason }) => ({ question, reason }))).toEqual([{ question: "6", reason: "前面的材料没有和题目放在一起" }]);
  });

  it("names the questions behind a doubt, by number or by paragraph", () => {
    const input = prepared(paper);
    expect(referenceFollowUp(input, ["2"], ["第3题引用配图，但题干中没有图。", "答案结构校验未通过：source_4 是答案，须归入对应题目。"], [])?.questions.sort()).toEqual(["1", "2", "3"]);
    expect(referenceFollowUp(input, [], [], [])).toBeUndefined();
    expect(referenceFollowUp(input, [], ["版式有问题"], [])).toBeUndefined();
    expect(referenceFollowUp(input, [], ["版式有问题"], [], undefined, true)).toEqual({ questions: [], pages: [], items: [], rerun: true });
  });

  it("shows the whole question for a doubt about the question, and the line for one about the line", () => {
    const input = prepared(paper);
    const items = (whole?: boolean) => referenceFollowUp(input, [], [], [], undefined, false, [{ number: "1", ref: "source_1", reason: "选项写在了题干里，没有分开，请核对", ...(whole ? { whole } : {}) }])!.items;
    expect(items(true)).toEqual([expect.objectContaining({ question: "1", nodeId: "source_1", whole: true })]);
    expect(items()![0]).not.toHaveProperty("whole");
  });
});
