import { describe, expect, it } from "vitest";
import { compactImportAnswers, expandImportAnswerRanges, expandWordAnswerSources, isImportSpacingFormula, normalizeImportAnswerText } from "./answerText";
import { wordSourceEntries, wordSourceText } from "./wordSource";
import { lockTranscript, restoreTranscript } from "../../main/conversion/transcript";
import { answerEntryPlan } from "../../main/conversion/answers";
import { isImportAnswerHeading } from "./answerSource";
import type { ChalkLeeBlockNode } from "@chalklee/format";

const unit = { id: "page_9", page: 9, label: "第9页", blocks: [], images: [] };
const raw = (markdown: string, hasAnswers = true) => ({ markdown, hasAnswers, figures: [], uncertainties: [], warnings: [] });
const answer = (number: string, text: string) => ({ type: "answerEntry", number, answer: [text] });

describe("source-only compact answers", () => {
  it("keeps ordinary numbers and score leaders inside single solution answers", () => {
    const texts = ["17. ⑴ 常数项 2 未乘公分母，…………2分", "18. ⑴ 70， 90， 25 …………3分", "19. 说明中提到 20 个数据"];
    const paragraph = (id: string, text: string): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    const blocks = [paragraph("answers", "参考答案"), ...texts.map((text, i) => paragraph(`solution_${i}`, text))];
    const before = structuredClone(blocks);
    const result = expandWordAnswerSources(blocks);
    expect(result).toEqual(before);
    expect(blocks).toEqual(before);
    expect(wordSourceEntries(result).slice(1).map(entry => entry.questionNumber)).toEqual(["17", "18", "19"]);
    for (const text of texts) expect(compactImportAnswers(text, true)).toBeUndefined();
    expect(compactImportAnswers("21. first 23. next", true)?.map(entry => entry.number)).toEqual(["21", "23"]);
  });
  it("reads a row of answers some of which are numbers, by the numbers with a point going up one by one", () => {
    expect(compactImportAnswers("9. 2024 10. - 2 11. \uFFFC 12. 9 13. \uFFFC")?.map(entry => [entry.number, entry.text])).toEqual([["9", "2024"], ["10", "- 2"], ["11", "\uFFFC"], ["12", "9"], ["13", "\uFFFC"]]);
    const paragraph = (id: string, content: any[]): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id }, content });
    const blocks = [paragraph("key", [{ type: "text", text: "数学答案" }]), paragraph("fill", [{ type: "text", text: "9. 2024 10. - 2 11. " }, { type: "mathInline", attrs: { latex: "\\dfrac{1}{a}" } }, { type: "text", text: " 12. 9" }])];
    expect(expandWordAnswerSources(blocks).map(block => block.attrs.id)).toEqual(["key", "fill_answer_9", "fill_answer_10", "fill_answer_11", "fill_answer_12"]);
  });
  describe("a book's answers under a part title", () => {
    const paragraph = (id: string, ...content: any[]): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id }, content: content.map(item => typeof item === "string" ? { type: "text", text: item } : item) });
    const picture = (assetId: string) => ({ type: "imageInline", attrs: { assetId, alt: "" } });
    const formula = (latex: string) => ({ type: "mathInline", attrs: { latex } });
    const read = (blocks: ChalkLeeBlockNode[]) => expandWordAnswerSources(blocks).map(block => ((block as any).content ?? [])
      .map((node: any) => node.type === "text" ? node.text : node.type === "mathInline" ? `$${node.attrs.latex}$` : `[${node.attrs.assetId}]`).join("").trim());

    it("separates them with their explanations, formulas and pictures, and goes on over the page", () => {
      const blocks = [paragraph("title", "习题解答"),
        paragraph("practice", "练习题 1. ", picture("a"), " 2. (1) ●,● (2) ○,○ 3. (1) ", picture("b"), " 4. 红色 5. 每走四步棋子回到起点，因为 ", formula("10=4\\times2+2"), "，所以走完第十步后，棋子停在第 2 格。6. 因为 3.5 比 2.5 大，所以(d)处画成：", picture("c")),
        paragraph("test", "测 试 题 1. (1) ", picture("d"), " (2) 分别填入○与△"),
        paragraph("next", "2. 分别填入 ", picture("e"), " 与 ", picture("f"), "。3. A 不与 B 相对，所以 A 与 F 相对。")];
      expect(read(blocks)).toEqual(["习题解答", "练习题", "1. [a]", "2. (1) ●,● (2) ○,○", "3. (1) [b]", "4. 红色",
        "5. 每走四步棋子回到起点，因为 $10=4\\times2+2$，所以走完第十步后，棋子停在第 2 格。", "6. 因为 3.5 比 2.5 大，所以(d)处画成：[c]",
        "测 试 题", "1. (1) [d] (2) 分别填入○与△", "2. 分别填入 [e] 与 [f]。", "3. A 不与 B 相对，所以 A 与 F 相对。"]);
    });

    it("reads answers on across lines broken anywhere, with numbers in the middle of a line", () => {
      const numbers: Record<string, string | undefined> = {};
      const blocks = [paragraph("title", "习题解答"),
        paragraph("l1", "练习题 1. ", picture("a"), " 2. (1) 甲, 乙 (2) ", formula("P, H"), " 3."),
        paragraph("l2", "(1) ", picture("b")),
        paragraph("l3", "(2) ", picture("c"), " 4. 蓝色 5. 小猫开始时在2号格"),
        paragraph("l4", "子里，每三步回到原处。因为 ", formula("10=3\\times3+1"), "，所以小猫到了第1号格子6。前两幅图依次旋转，所以图形如下："),
        paragraph("l5", picture("d"), " 7. 因为看得到8和9，所以这几个数可能是：7，"),
        paragraph("l6", "8, 9, 10. 所以它们的和是 34 8. 黑、白相对 9. 多 3 个"),
        paragraph("test", "测试题 1. 一共 12 个")];
      const result = expandWordAnswerSources(blocks, (ref, number) => { numbers[ref] = number; });
      expect(read(blocks)).toEqual(["习题解答", "练习题", "1. [a]", "2. (1) 甲, 乙 (2) $P, H$", "3.", "(1) [b]", "(2) [c]", "4. 蓝色", "5. 小猫开始时在2号格子里，每三步回到原处。因为 $10=3\\times3+1$，所以小猫到了第1号格子", "6. 前两幅图依次旋转，所以图形如下：", "[d]", "7. 因为看得到8和9，所以这几个数可能是：7，8, 9, 10. 所以它们的和是 34", "8. 黑、白相对", "9. 多 3 个", "测试题", "1. 一共 12 个"]);
      expect(result.slice(2, -2).map(block => numbers[block.attrs.id])).toEqual(["1", "2", "3", "3", "3", "4", "5", "6", "6", "7", "8", "9"]);
    });

    it("follows the numbers that run on furthest, and finds one that was run into the words beside it", () => {
      const numbers: Record<string, string | undefined> = {};
      const blocks = [paragraph("title", "习题解答"),
        paragraph("a", "练习题 1.5 2.10 3.1 4. 末位只能是 4 或者是"), { type: "blockMath", attrs: { id: "formula", latex: "4\\times6" } } as ChalkLeeBlockNode,
        paragraph("c", "6. 又因为末位是 8，所以是 6 5. 长 3.5 米 6. 黑色")];
      const result = expandWordAnswerSources(blocks, (ref, number) => { numbers[ref] = number; });
      expect(read(blocks)).toEqual(["习题解答", "练习题", "1. 5", "2. 10", "3. 1", "4. 末位只能是 4 或者是", "",
        "6. 又因为末位是 8，所以是 6", "5. 长 3.5 米", "6. 黑色"]);
      expect(result.slice(2).map(block => numbers[block.attrs.id])).toEqual(["1", "2", "3", "4", "4", "4", "5", "6"]);
    });

    it("splits a row of short answers printed against their numbers, and leaves a number without an answer open", () => {
      const numbers: Record<string, string | undefined> = {};
      const blocks = [paragraph("title", "习题解答"), paragraph("a", "测试题 1.21条 2.10个 3.19701条 4.24个"), paragraph("b", "练习题 1. 红色 2. 3. 绿色")];
      const result = expandWordAnswerSources(blocks, (ref, number) => { numbers[ref] = number; });
      expect(read(blocks)).toEqual(["习题解答", "测试题", "1. 21条", "2. 10个", "3. 19701条", "4. 24个", "练习题", "1. 红色", "2.", "3. 绿色"]);
      expect(result.slice(2).map(block => numbers[block.attrs.id])).toEqual(["1", "2", "3", "4", undefined, "1", undefined, "3"]);
    });

    it("uses how many questions the part has: the last one's number, a gap before it, and nothing past it", () => {
      const head = (id: string, text: string) => ({ type: "heading", attrs: { id, level: 1 }, content: [{ type: "text", text }] }) as ChalkLeeBlockNode;
      const asked = (count: number) => [head("c", "第一讲 数数"), head("p", "测试题"), ...Array.from({ length: count }, (_, at) => paragraph(`q${at + 1}`, `${at + 1}. 第几个？`))];
      const key = (text: string) => [head("key", "习题解答"), head("kc", "第一讲"), paragraph("a", `测试题 ${text}`)];
      const numbers = (blocks: ChalkLeeBlockNode[]) => {
        const found: Record<string, string | undefined> = {};
        return expandWordAnswerSources(blocks, (ref, number) => { found[ref] = number; }).filter(block => block.attrs.id.startsWith("a_")).map(block => found[block.attrs.id]);
      };
      expect(numbers([...asked(3), ...key("1. 红色 2. 分别填入甲与3. A与B相对")])).toEqual(["1", "2", "3"]);
      expect(numbers([...asked(4), ...key("1. 红色 2. 分别填入甲与3. A与B相对")])).toEqual(["1", "2"]);
      expect(numbers([...asked(4), ...key("1. 红色 2. 蓝色 5; 165 4. 黑色")])).toEqual(["1", undefined, "4"]);
      expect(numbers([...asked(2), ...key("1. 红色 2. 它们是 3. 和 4. 的倍数")])).toEqual(["1", "2"]);
    });

    it("takes a decimal for a number only between its neighbours, and one number with another mark", () => {
      const head = (id: string, text: string) => ({ type: "heading", attrs: { id, level: 1 }, content: [{ type: "text", text }] }) as ChalkLeeBlockNode;
      const numbers = (count: number, text: string) => {
        const found: Record<string, string | undefined> = {};
        const blocks = [head("c", "第一讲 数数"), head("p", "测试题"), ...Array.from({ length: count }, (_, at) => paragraph(`q${at + 1}`, `${at + 1}. 第几个？`)), head("key", "习题解答"), head("kc", "第一讲"), paragraph("a", `测试题 ${text}`)];
        return expandWordAnswerSources(blocks, (ref, number) => { found[ref] = number; }).filter(block => block.attrs.id.startsWith("a_")).map(block => found[block.attrs.id]);
      };
      expect(numbers(5, "1. 红色 2. 蓝色 3. 乙要 35 天 4.6 千克梨的钱 5. 黑色")).toEqual(["1", "2", "3", "4", "5"]);
      expect(numbers(3, "1. 红色 2. 199 3.96 分")).toEqual(["1", "2", "3"]);
      expect(numbers(4, "1. 红色 2. 共 3.5 米 4. 黑色")).toEqual(["1", undefined, "4"]);
      expect(numbers(3, "1、红色 2. 蓝色 3. 黑色")).toEqual(["1", "2", "3"]);
    });

    it("reads on from the second answer when the title and the first number are lost beside a picture", () => {
      const head = (id: string, text: string) => ({ type: "heading", attrs: { id, level: 1 }, content: [{ type: "text", text }] }) as ChalkLeeBlockNode;
      const found: Record<string, string | undefined> = {};
      const blocks = [head("c", "第一讲 拼图"), head("p", "练习题"), ...[1, 2, 3].map(at => paragraph(`q${at}`, `${at}. 怎么拼？`)),
        head("key", "习题解答"), head("kc", "第一讲"), paragraph("a", picture("x")), paragraph("b", "2. 10 平方米 3. 8 平方米")];
      const result = expandWordAnswerSources(blocks, (ref, number) => { found[ref] = number; });
      expect(result.slice(-3).map(block => found[block.attrs.id])).toEqual([undefined, "2", "3"]);
    });

    it("gives no question an answer that may hold a lost number's answer as well", () => {
      // A length in an answer is not the number that was lost, though it would fit.
      for (const second of ["黄色，蓝色", "长 3.5 米"]) {
        const numbers: Record<string, string | undefined> = {}, kinds: Record<string, string | undefined> = {};
        const blocks = [paragraph("title", "习题解答"), paragraph("a", `练习题 1. 红色 2. ${second} 4. 绿色 5. 白色`)];
        const result = expandWordAnswerSources(blocks, (ref, number, kind) => { numbers[ref] = number; kinds[ref] = kind; });
        expect(read(blocks)).toEqual(["习题解答", "练习题", "1. 红色", `2. ${second}`, "4. 绿色", "5. 白色"]);
        expect(result.slice(2).map(block => numbers[block.attrs.id])).toEqual(["1", undefined, "4", "5"]);
        expect(result.slice(2).map(block => kinds[block.attrs.id])).toEqual(["answer", "unsure", "answer", "answer"]);
      }
    });

    it("leaves questions, other text and numbers that don't follow on as they are", () => {
      const question = paragraph("q", "练习题 1. 求下列各数。2. 比较大小。3. 计算。");
      expect(expandWordAnswerSources([question])).toEqual([question]);
      for (const [text, ...pieces] of [
        ["练习题 2. 从第二题开始。3. 下一题。", "练习题 2. 从第二题开始。3. 下一题。"],
        ["练习题 1. 分三步：2、先合并；3、再计算。", "练习题", "1. 分三步：2、先合并；3、再计算。"],
        ["练习题 1. 一共 12 个，其中 2.5 千克的有 3 个。", "练习题", "1. 一共 12 个，其中 2.5 千克的有 3 个。"]
      ]) expect(read([paragraph("title", "参考答案"), paragraph("a", text)]).slice(1)).toEqual(pieces);
    });
  });
  it("recognizes complete exam titles ending in answer labels without treating instructions as answer sections", () => {
    for (const heading of ["七年级期末考试参考答案", "2025年初三质量检测参考答案", "八年级英语试卷 答案", "生物学参考答案", "思想政治标准答案", "道德与法治答案及解析"]) {
      expect(isImportAnswerHeading(heading)).toBe(true);
      const blocks: ChalkLeeBlockNode[] = [heading, "1-3 ABC"].map((text, index) => ({ type: "paragraph", attrs: { id: `s${index}` }, content: [{ type: "text", text }] }));
      expect(wordSourceEntries(expandWordAnswerSources(blocks)).slice(1).map(entry => [entry.role, entry.questionNumber])).toEqual([["answer", "1"], ["answer", "2"], ["answer", "3"]]);
    }
    for (const heading of ["习题解答", "练习题答案", "课后习题参考答案", "习题答案与提示"]) expect(isImportAnswerHeading(heading)).toBe(true);
    for (const text of ["解答", "练习题", "写出习题答案", "请参考试卷答案", "不要抄写考试参考答案", "根据材料写出答案", "英语考试说明"]) expect(isImportAnswerHeading(text)).toBe(false);
  });
  it("splits a row of two answers below the long answer that ended the label's rows", () => {
    const paragraph = (id: string, text: string): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    const blocks = [
      paragraph("q18", "18. 文中第一段有三个含错别字的成语，请找出并改正。"),
      paragraph("key", "【答案】18. “偷机取巧”改为“投机取巧”；“不甚枚举”改为“不胜"), paragraph("tail", "枚举”。"),
      paragraph("row1", "19. C　20. 而一经诗人的加工创制，又成了不朽的名句。"),
      paragraph("row2", "21. C　22. 示例：过去，有不少青年学子躲在象牙塔里；如今，我们结合所学投"), paragraph("tail2", "身社会。"),
      paragraph("analysis", "【解析】"), paragraph("after", "1. A 2. B 不在答案旁，照原样保留")
    ];
    const result = expandWordAnswerSources(blocks);
    expect(result.filter(block => /_answer_/.test(block.attrs.id)).map(block => [block.attrs.id, wordSourceText(block)])).toEqual([
      ["row1_answer_19", "19. C"], ["row1_answer_20", "20. 而一经诗人的加工创制，又成了不朽的名句。"],
      ["row2_answer_21", "21. C"], ["row2_answer_22", "22. 示例：过去，有不少青年学子躲在象牙塔里；如今，我们结合所学投"]
    ]);
    expect(result.find(block => block.attrs.id === "after")).toEqual(blocks.at(-1));
  });

  it("expands consecutive ranges with exact counts and source offsets", () => {
    const line = "1–5 B C A D B\t6-10 ACCBD";
    const entries = compactImportAnswers(line)!;
    expect(entries.map(entry => entry.number)).toEqual(Array.from({ length: 10 }, (_, i) => String(i + 1)));
    expect(entries.map(entry => entry.text).join("")).toBe("BCADBACCBD");
    expect(entries.every(entry => line.slice(entry.start, entry.end) === entry.text)).toBe(true);
    expect(compactImportAnswers("36. has become  37.dishes  38. by")?.map(entry => entry.text)).toEqual(["has become", "dishes", "by"]);
    expect(compactImportAnswers("36. -1 37. 1.5")?.map(entry => entry.text)).toEqual(["-1", "1.5"]);
    expect(compactImportAnswers("41. is given 42. them 43 invitations 44. to introduce 45. has written")?.map(entry => entry.text)).toEqual(["is given", "them", "invitations", "to introduce", "has written"]);
  });

  it("keeps numbered points listed in an analysis with their question", () => {
    const entries = (texts: string[]) => wordSourceEntries(texts.map((text, i) => ({ type: "paragraph", attrs: { id: `s${i}` }, content: [{ type: "text", text }] })) as any)
      .map(entry => [entry.role, entry.questionNumber]);
    expect(entries(["19．已知函数，求极值．", "【答案】2", "【详解】所以λ的最小值为2．", "【点睛】方法归纳：", "1. 本题为导数与数列结合的综合题型．", "2. 处理参数恒成立问题时可换元．", "3. 求导后需验证充分性．"]).slice(3))
      .toEqual([["analysis", "19"], ["analysis", "19"], ["analysis", "19"], ["analysis", "19"]]);
    // The next question's number ends the list.
    expect(entries(["三、解答题", "15．化简．", "【解析】方法：", "1. 先通分", "2. 再约分", "16．计算下一题．"]).slice(3)).toEqual([["analysis", "15"], ["analysis", "15"], ["body", "16"]]);
    // A question reprinted after an analysis has its own answer, so it is not a list.
    expect(entries(["三、解答题", "19．求极值．", "【解析】所以：", "1．已知集合A．", "A．1", "【答案】B"]).slice(3, 5)).toEqual([["body", "1"], ["body", "1"]]);
  });

  it("starts an unnumbered sample essay after the preceding grammar answer", () => {
    const blocks: any[] = ["参考答案", "65. traditional", "参考范文：", "Notice", "Come to the school event."].map((text, i) => ({ type: "paragraph", attrs: { id: `s${i}` }, content: [{ type: "text", text }] }));
    const entries = wordSourceEntries(blocks);
    expect(entries[1].questionNumber).toBe("65");
    expect(entries.slice(2).every(entry => !entry.questionNumber)).toBe(true);
    expect(entries[2].role).toBe("heading");
    expect(entries[3].role).toBe("answer");
  });

  it("keeps rubric list numbers out of answers and resumes an unnumbered sample essay", () => {
    const blocks: any[] = ["参考答案", "45. went", "IV. 书面表达（15分）", "参考评分细则：按要点给分：", "1、自我提高（2分）", "2、团队合作（2分）", "参考范文：", "Dear Alex,", "Work together.", "阅卷说明：", "1. 不重复扣分。", "评分档次及要求：", "第一档：表达清楚。", "一、选择题", "1. C"].map((text, i) => ({ type: "paragraph", attrs: { id: `r${i}` }, content: [{ type: "text", text }] }));
    const expanded = expandWordAnswerSources(blocks);
    expect(expanded.filter(block => ["r4", "r5", "r10"].includes(block.attrs.id))).toEqual([blocks[4], blocks[5], blocks[10]]);
    const entries = wordSourceEntries(expanded);
    for (const ref of ["r4", "r5", "r10", "r12"]) expect(entries.find(entry => entry.ref === ref)).toMatchObject({ role: "body" });
    expect(entries.filter(entry => ["r4", "r5", "r7", "r8", "r10", "r12"].includes(entry.ref)).every(entry => !entry.questionNumber)).toBe(true);
    expect(entries.find(entry => entry.ref === "r7")).toMatchObject({ role: "answer" });
    expect(entries.at(-1)).toMatchObject({ role: "answer", questionNumber: "1" });
    for (const title of ["评分原则：", "评分档次和要求："]) {
      const rubric = wordSourceEntries([blocks[0], { ...blocks[9], content: [{ type: "text", text: title }] }, blocks[10]]);
      expect(rubric.at(-1)).toMatchObject({ role: "body" });
      expect(rubric.at(-1)?.questionNumber).toBeUndefined();
    }
  });

  it("keeps answer-key mastheads and scoring instructions outside individual answers", () => {
    const blocks: any[] = ["参考答案", "英语（11月）", "1. C", "评分标准：大小写错误扣分。", "2. word"].map((text, i) => ({ type: "paragraph", attrs: { id: `s${i}` }, content: [{ type: "text", text }] }));
    const entries = wordSourceEntries(blocks);
    expect(entries[1]).toMatchObject({ role: "heading" });
    expect(entries[3]).toMatchObject({ role: "heading" });
    expect(entries[3].questionNumber).toBeUndefined();
    expect(entries[4]).toMatchObject({ role: "answer", questionNumber: "2" });
    const volumes: any[] = ["参考答案", "第二卷 笔试部分", "1. C"].map((text, i) => ({ type: "paragraph", attrs: { id: `v${i}` }, content: [{ type: "text", text }] }));
    expect(wordSourceEntries(volumes)[1]).toMatchObject({ role: "heading" });
  });

  it.each(["1-5 ABCD", "1-5 ABCDEF", "5-1 ABCDE", "0-2 ABC", "1-3 ABC 3-5 DEF", "1-3 ABC 7-8 DE", "1-3 ABC notes", "See 1-3 ABC", "36. word 38. next", "36. 37. next", "1. 完成步骤。 2. 检查结果。"])("leaves ambiguous or non-answer text intact: %s", text => {
    expect(compactImportAnswers(text)).toBeUndefined();
    expect(normalizeImportAnswerText(text)).toBe(text);
  });

  it("removes pure spacing formulas before locking while retaining spaces inside real equations", () => {
    expect(isImportSpacingFormula("\\quad \\qquad {\\,}" )).toBe(true);
    for (const latex of ["x\\quad y", "\\text{word}", "\\frac{1}{2}", "", "{}", "\\unknown"]) expect(isImportSpacingFormula(latex)).toBe(false);
    const transcript = lockTranscript(raw("参考答案\n36. has become $\\quad$ 37. dishes $\\quad$ 38. by\n39. $x\\quad y$"));
    expect(transcript.formulas).toEqual({ math_1: "x\\quad y" });
    expect(transcript.markdown).toContain("36. has become\n37. dishes\n38. by");
    const blocks = [{ type: "heading", text: "参考答案" }, answer("36", "has become"), answer("37", "dishes"), answer("38", "by"), answer("39", "[[math_1]]")];
    expect(() => restoreTranscript(blocks, transcript, unit)).not.toThrow();
    expect(() => restoreTranscript([{ ...blocks[0] }, answer("36", "dishes"), answer("37", "has become"), ...blocks.slice(3)], transcript, unit)).toThrow("第 36 题答案");
    expect(() => lockTranscript(raw("$\frac{1}{2}$"))).toThrow("转义损坏");
  });

  it("expands a model's compact answer envelope before validating each source answer", () => {
    const transcript = lockTranscript(raw("参考答案\n1-5 BCADB"));
    const blocks = [{ type: "heading", text: "参考答案" }, answer("1-5", "BCADB")];
    const restored: any[] = restoreTranscript(blocks, transcript, unit);
    expect(restored.slice(1).map(node => [node.number, node.answer[0]])).toEqual([["1", "B"], ["2", "C"], ["3", "A"], ["4", "D"], ["5", "B"]]);
    expect(answerEntryPlan(restored).entries.map(entry => entry.index)).toEqual([1, 2, 3, 4, 5]);
    expect(() => restoreTranscript([blocks[0], answer("1-5", "CBADB")], transcript, unit)).toThrow("第 1 题答案");
  });

  it("does not turn a question's range example into an answer key", () => {
    const transcript = lockTranscript(raw("1-5 BCADB", false));
    expect(transcript.markdown).toBe("1-5 BCADB");
    expect(() => restoreTranscript([answer("1-5", "BCADB")], transcript, unit)).toThrow("原文没有答案");
  });
  it("separates an explicitly numbered choice key bundled into its first answer, including full-width spaces", () => {
    const value = answer("4", "4.B　5.AD　6.C");
    expect(expandImportAnswerRanges([value])).toEqual([answer("4", "B"), answer("5", "AD"), answer("6", "C")]);
    for (const original of [answer("3", "4.B　5.A"), answer("4", "4.B　6.C"), answer("4", "4.计算步骤　5.下一步"), { ...value, parentNumbers: ["20"] }]) expect(expandImportAnswerRanges([original])).toEqual([original]);
  });

  it("preserves Word answer characters and marks across runs only in the explicit answer section", () => {
    const paragraph = (id: string, text: string): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    const compact: ChalkLeeBlockNode = { type: "paragraph", attrs: { id: "key", spaceAfterPt: 3 }, content: [{ type: "text", text: "1-3 A" }, { type: "text", text: "BC", marks: [{ type: "bold" }] }] };
    const input = [paragraph("body", "1-3 ABC"), paragraph("heading", "英语试卷参考答案"), compact];
    const snapshot = structuredClone(input);
    const result = expandWordAnswerSources(input);
    expect(input).toEqual(snapshot);
    expect(result.map(wordSourceText)).toEqual(["1-3 ABC", "英语试卷参考答案", "1. A", "2. B", "3. C"]);
    expect((result[3] as any).content[1].marks).toEqual([{ type: "bold" }]);
    expect(result[3].attrs).toMatchObject({ spaceAfterPt: 3 });
    expect(wordSourceEntries(result).slice(2).map(entry => [entry.role, entry.questionNumber])).toEqual([["answer", "1"], ["answer", "2"], ["answer", "3"]]);
  });

  it("splits inline answer keys and following single rows with explicit roles and printed numbers", () => {
    const paragraph = (id: string, text: string): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    const input = [paragraph("key", "【答案】31. A 32. F"), paragraph("next", "33. B 34. C"), paragraph("last", "35. E"),
      paragraph("analysis", "【解析】"), paragraph("intro", "【导语】阅读说明"), paragraph("detail", "【31题详解】"), paragraph("text", "原稿已有的解释。")];
    const roles: Record<string, "heading" | "answer"> = {}, numbers: Record<string, string> = {};
    const snapshot = structuredClone(input);
    const result = expandWordAnswerSources(input, (ref, number) => {
      roles[ref] = number ? "answer" : "heading";
      if (number) numbers[ref] = number;
    });
    expect(result.map(wordSourceText)).toEqual(["【答案】", "31. A", "32. F", "33. B", "34. C", "35. E", "【解析】", "【导语】阅读说明", "【31题详解】", "原稿已有的解释。"]);
    expect(result.filter(block => roles[block.attrs.id] === "answer").map(block => numbers[block.attrs.id])).toEqual(["31", "32", "33", "34", "35"]);
    expect(input).toEqual(snapshot);
    expect(compactImportAnswers("35. E")).toBeUndefined();
    expect(compactImportAnswers("35. E", true)?.[0].text).toBe("E");
  });
  it("splits an explicit compact key across rich inline formulas while retaining their exact nodes", () => {
    const math: any = { type: "mathInline", attrs: { latex: "\\frac{1}{a}" } };
    const figure: any = { type: "imageInline", attrs: { id: "i", assetId: "source_i", widthPt: 20 } };
    const input: ChalkLeeBlockNode[] = [
      { type: "paragraph", attrs: { id: "h" }, content: [{ type: "text", text: "参考答案" }] },
      { type: "paragraph", attrs: { id: "key" }, content: [{ type: "text", text: "9. 2024  10. " }, math, { type: "text", text: "  11. " }, figure] }
    ];
    const result = expandWordAnswerSources(input);
    expect(result.map(wordSourceText)).toEqual(["参考答案", "9. 2024", "10. $\\frac{1}{a}$", "11. [图片 source_i]"]);
    expect((result[2] as any).content).toContainEqual(math);
    expect((result[3] as any).content).toContainEqual(figure);
    expect(expandWordAnswerSources([input[1]])).toEqual([input[1]]);
  });

  it("ends an inline answer at the next subsection, lead-in or question instead of reading them as answers", () => {
    const paragraph = (id: string, text: string): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    const roles = (texts: string[]) => {
      const blocks = texts.map((text, i) => paragraph(`s${i}`, text));
      // As Word preparation does: roles and numbers of the original lines, then those of split answers.
      const original = wordSourceEntries(blocks);
      const sourceRoles: Record<string, any> = Object.fromEntries(original.map(entry => [entry.ref, entry.role]));
      const numbers: Record<string, string> = Object.fromEntries(original.filter(entry => entry.questionNumber).map(entry => [entry.ref, entry.questionNumber!]));
      const expanded = expandWordAnswerSources(blocks, (ref, number) => { sourceRoles[ref] = number ? "answer" : "heading"; if (number) numbers[ref] = number; });
      expect(expanded.map(block => block.attrs.id)).toEqual(blocks.map(block => block.attrs.id));
      return wordSourceEntries(expanded, sourceRoles, numbers).map(entry => [entry.role, entry.questionNumber]);
    };
    // A question with its reference answer, then a Chinese paper's subsection and the poem it reads.
    expect(roles(["14．崔述说明了什么观点？请概括。（5分）", "【参考答案】观点：不应直接采信。认识：①需加以辨析；②重在理解道理。",
      "（四）阅读IV（本题共2小题，9分）", "阅读下面这首宋诗，完成15～16题。", "元珍以诗送绿石砚", "王安石", "玉堂新样世争传，况以蛮溪绿石镌。",
      "15.下列对这首诗的理解和赏析，不正确的一项是(3分)", "A.诗歌开头没有多加铺垫。", "16.尾联丰富了诗歌的情感内涵，请简要赏析。(6分)"]))
      .toEqual([["body", "14"], ["answer", "14"], ["heading", undefined], ["body", undefined], ["body", undefined], ["body", undefined], ["body", undefined], ["body", "15"], ["body", "15"], ["body", "16"]]);
    // Without a subsection title, the lead-in of the next questions ends the answer.
    expect(roles(["3．补写恰当的语句。（3分）", "【答案】①地势稍高②泥土与根系相和洽", "阅读下面的文字，完成18～22题。", "谐音双关是一种常见的修辞手法。", "19.下列填入文中横线处的句子，衔接最恰当的一项是(3分)"]).slice(2))
      .toEqual([["body", undefined], ["body", undefined], ["body", "19"]]);
    // A question printed right after a one-line answer is the next question, even without a full stop.
    expect(roles(["14. 下列说法正确的是（　）", "A. 甲", "【答案】B", "15. 下列判断不正确的一项是（　）", "A. 乙"]).slice(3))
      .toEqual([["body", "15"], ["body", "15"]]);
    // Choice keys before the written answer of the last question split; the written answer keeps its text.
    const mixed = expandWordAnswerSources([paragraph("key", "【答案】15. D   16. ①两诗都展现出蓬勃有活力的时代气象；")]);
    expect(mixed.map(wordSourceText)).toEqual(["【答案】", "15. D", "16. ①两诗都展现出蓬勃有活力的时代气象；"]);
    expect(compactImportAnswers("15. 题干很长。 16. 另一题。", true)).toBeUndefined();
    // A key running down the lines after a bare label still splits.
    const key = [paragraph("label", "【答案】"), paragraph("first", "1．B"), paragraph("second", "2．D")];
    expect(expandWordAnswerSources(key).map(wordSourceText)).toEqual(["【答案】", "1. B", "2. D"]);
  });

  it("keeps later questions as questions when one answer sits on the line below a bare label", () => {
    const blocks = (texts: string[]) => texts.map((text, i) => ({ type: "paragraph", attrs: { id: `s${i}` }, content: [{ type: "text", text }] })) as ChalkLeeBlockNode[];
    const entries = (texts: string[]) => wordSourceEntries(expandWordAnswerSources(blocks(texts))).map(entry => [entry.text, entry.role, entry.questionNumber]);
    expect(entries(["16. 求边长。", "【答案】12", "【解析】", "解：略。", "17. 求角度。", "【答案】", "（1）5°", "【解析】", "解：略。", "18. 求比值。", "【答案】", "8"])).toEqual([
      ["16. 求边长。", "body", "16"], ["【答案】12", "answer", "16"], ["【解析】", "analysis", "16"], ["解：略。", "analysis", "16"],
      ["17. 求角度。", "body", "17"], ["【答案】", "answer", "17"], ["（1）5°", "answer", "17"], ["【解析】", "analysis", "17"], ["解：略。", "analysis", "17"],
      ["18. 求比值。", "body", "18"], ["【答案】", "answer", "18"], ["8", "answer", "18"]
    ]);
    // A title over a key still opens the answer section, whether the key is numbered or not.
    expect(entries(["1. 第一题。", "2. 第二题。", "【答案】", "1. B", "2. D"]).slice(2)).toEqual([["【答案】", "heading", undefined], ["1. B", "answer", "1"], ["2. D", "answer", "2"]]);
    expect(entries(["1. 第一题。", "2. 第二题。", "【答案】", "BD"])[2]).toEqual(["【答案】", "heading", undefined]);
  });

  it("reads per-question labels with a space or a range as answer and analysis labels", () => {
    const entries = (texts: string[]) => wordSourceEntries(texts.map((text, i) => ({ type: "paragraph", attrs: { id: `s${i}` }, content: [{ type: "text", text }] })) as any)
      .map(entry => [entry.role, entry.questionNumber]);
    expect(entries(["4．分析问答文段的优势。（4分）", "【4 题详解】", "首先明确题干要求。", "5．论证两个观点。（6分）", "【24题答案】", "（1）冬季寒冷", "【1~3 题答案】", "B"]))
      .toEqual([["body", "4"], ["analysis", "4"], ["analysis", "4"], ["body", "5"], ["answer", "24"], ["answer", "24"], ["answer", undefined], ["answer", undefined]]);
    // A letter-spaced text layer spaces out the label's characters too.
    expect(entries(["8.", "【 答 案 】A", "【 详 解 】A ． 手 性 碳 原 子", "B．正确"])).toEqual([["body", "8"], ["answer", "8"], ["analysis", "8"], ["analysis", "8"]]);
  });

  it("reads an answer grid, as a table or flattened to one paragraph per cell, as one answer per question", () => {
    const paragraph = (id: string, text: string): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    const cell = (id: string, text: string) => ({ type: "tableCell", attrs: { id }, content: [paragraph(`${id}_p`, text)] });
    const row = (id: string, texts: string[]) => ({ type: "tableRow", attrs: { id }, content: texts.map((text, i) => cell(`${id}_${i}`, text)) });
    const grid: any = { type: "table", attrs: { id: "key" }, content: [row("n1", ["题号", "1", "2", "3"]), row("a1", ["答案", "C", "A", "BD"]), row("n2", ["题号", "4", "5", ""]), row("a2", ["答案", "D", "B", ""])] };
    const numbers: Record<string, string> = {};
    const result = expandWordAnswerSources([grid], (ref, number) => { if (number) numbers[ref] = number; });
    expect(result.map(wordSourceText)).toEqual(["1. C", "2. A", "3. BD", "4. D", "5. B"]);
    expect(Object.values(numbers)).toEqual(["1", "2", "3", "4", "5"]);
    const flattened = ["题号", "1", "2", "3", "答案", "C", "A", "D"].map((text, i) => paragraph(`f${i}`, text));
    expect(expandWordAnswerSources([paragraph("title", "一、选择题"), ...flattened, paragraph("next", "二、非选择题")]).map(wordSourceText))
      .toEqual(["一、选择题", "1. C", "2. A", "3. D", "二、非选择题"]);
    // A data table, or a grid with something other than answers in it, stays a table.
    const data: any = { ...grid, content: [row("n1", ["年份", "2004", "2010", "2016"]), row("a1", ["产量", "372", "403", "409"])] };
    expect(expandWordAnswerSources([data])).toEqual([data]);
    const prose: any = { ...grid, content: [row("n1", ["题号", "1", "2", "3"]), row("a1", ["答案", "C", "见解析", "D"])] };
    expect(expandWordAnswerSources([prose])).toEqual([prose]);
  });

  it("starts again under each part of a key, and takes a number for an answer only when it goes up", () => {
    const texts = ["习题解答", "第二讲 找规律", "练习题", "1. (1) 9, 13", "(2) 10, 14", "2. 第七层为：1, 6, 15, 6, 1. 第八层为：1, 7, 7, 1", "3. 红色",
      "测试题", "1. (1) 19, 21", "(2) 55, 50", "2. 8"];
    const blocks = texts.map((text, i): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id: `s${i}` }, content: [{ type: "text", text }] }));
    const entries = wordSourceEntries(expandWordAnswerSources(blocks)).map(entry => [entry.text, entry.role, entry.questionNumber]);
    expect(entries.slice(2)).toEqual([
      ["练习题", "heading", undefined], ["1. (1) 9, 13", "answer", "1"], ["(2) 10, 14", "answer", "1"],
      ["2. 第七层为：1, 6, 15, 6, 1. 第八层为：1, 7, 7, 1", "answer", "2"], ["3. 红色", "answer", "3"],
      ["测试题", "heading", undefined], ["1. (1) 19, 21", "answer", "1"], ["(2) 55, 50", "answer", "1"], ["2. 8", "answer", "2"]
    ]);
    expect(compactImportAnswers("7. 1, 6, 1. 7", true)).toBeUndefined();
  });

  it("ends a part's key at the next part's title when that part has a key of its own, whatever the title's style", () => {
    const entries = (texts: string[]) => wordSourceEntries(texts.map((text, i) => ({ type: "paragraph", attrs: { id: `s${i}` }, content: [{ type: "text", text }] })) as any)
      .map(entry => [entry.text.slice(0, 6), entry.role, entry.questionNumber]);
    const topic = (title: string, verbs: string[]) => [title, ...verbs.map((verb, i) => `${i + 1}. He ________ (${verb}) every day.`), "参考答案：",
      ...verbs.flatMap((verb, i) => [`${i + 1}. ${verb}s`, "【详解】句意：……"])];
    expect(entries([...topic("专题01 一般现在时", ["walk", "run"]), ...topic("专题02 现在进行时", ["swim", "read"])]).slice(8)).toEqual([
      ["专题02 现", "heading", undefined], ["1. He ", "body", "1"], ["2. He ", "body", "2"], ["参考答案：", "heading", undefined],
      ["1. swi", "answer", "1"], ["【详解】句意", "analysis", "1"], ["2. rea", "answer", "2"], ["【详解】句意", "analysis", "2"]
    ]);
    // A key at the end of the book, by chapters: the chapters' titles in it are the key's.
    expect(entries(["第一章 一般现在时", "1. He ________ (walk) every day.", "第二章 现在进行时", "1. He ________ (swim) now.", "参考答案：", "第一章", "1. walks", "第二章", "1. is swimming"]).slice(5))
      .toEqual([["第一章", "heading", undefined], ["1. wal", "answer", "1"], ["第二章", "heading", undefined], ["1. is ", "answer", "1"]]);
  });

  it("keeps a solution's points in an answer paper whose title opens an answer section", () => {
    const entries = (texts: string[]) => wordSourceEntries(texts.map((text, i) => ({ type: "paragraph", attrs: { id: `s${i}` }, content: [{ type: "text", text }] })) as any)
      .map(entry => [entry.role, entry.questionNumber]);
    expect(entries(["语文参考答案", "1. 下列说法正确的是（3分）", "【答案】B", "23. 阅读下面的材料，根据要求写作。（60分）", "【详解】", "【审题】", "1.材料信息要点：", "材料分为引文和阐释两部分，层层递进。"]).slice(4))
      .toEqual([["analysis", "23"], ["analysis", "23"], ["analysis", "23"], ["analysis", "23"]]);
  });

  it("keeps a solution's own numbered points with its question, but not a later key row", () => {
    const entries = (texts: string[]) => wordSourceEntries(texts.map((text, i) => ({ type: "paragraph", attrs: { id: `s${i}` }, content: [{ type: "text", text }] })) as any)
      .map(entry => [entry.role, entry.questionNumber]);
    expect(entries(["1. 下列说法正确的是（3分）", "【答案】B", "2. 结合材料分析。（6分）", "【答案】①见解析", "23. 阅读下面的材料，根据要求写作。（60分）", "【解析】",
      "1.材料信息要点：材料分为引文和阐释两部分，层层递进。", "2.核心矛盾：材料存在三组对立统一的矛盾，也是立意抓手。", "【误区提示】只谈不畏挫折。", "1. B"]).slice(5))
      .toEqual([["analysis", "23"], ["analysis", "23"], ["analysis", "23"], ["analysis", "23"], ["body", undefined]]);
  });

  it("does not expand a writing solution's numbered instructions as answers", () => {
    const paragraph = (id: string, text: string): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    const blocks = [paragraph("answer", "【答案】"), paragraph("sample", "A sample letter."), paragraph("analysis", "【解析】"), paragraph("steps", "1. Review the task 2. Plan the paragraphs")];
    expect(expandWordAnswerSources(blocks)).toEqual(blocks);
  });
});
