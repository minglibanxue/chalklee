import { describe, expect, it } from "vitest";
import type { ChalkLeeArchiveAssetInput, ChalkLeeDocument } from "@chalklee/format";
import { reconcileRepeatedQuestions } from "./repeatedQuestions";

const p = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
const region = (id: string, type: string, content: any[]): any => ({ type, attrs: { id }, content });
const q = (id: string, text = "计算下列结果。", answer?: string): any => ({ type: "question", attrs: { id, number: { mode: "fixed", label: "1" }, tags: ["原题标签"] }, content: [region(`${id}-stem`, "questionStem", [p(`${id}-p`, text)]),
  ...(answer ? [region(`${id}-answer`, "questionAnswer", [p(`${id}-a`, answer)])] : [])] });
const doc = (content: any[]): ChalkLeeDocument => ({ content: { type: "doc", content }, provenance: { anchors: content.map((node, index) => ({ nodeId: node.attrs.id, sourceId: "original", locator: { kind: "pdf", page: index + 1 } })) } } as ChalkLeeDocument);
const image = (id: string, assetId: string): any => ({ type: "image", attrs: { id, assetId } });
const asset = (id: string): ChalkLeeArchiveAssetInput => ({ id, path: `assets/${id}.png`, mediaType: "image/png", data: Buffer.from(id) });
const links = [{ nodeId: "q", refs: ["original-stem"] }, { nodeId: "solved", refs: ["solved-stem"], answerFor: "original-stem" }];

describe("a paper followed by its solved version", () => {
  it("keeps one question and moves all answers, analysis and their figures without changing original IDs or tags", () => {
    const first = q("q"), solved = q("solved", "计 算下列结果.", "2");
    for (const node of [first, solved]) node.content[0].content[0].content.push({ type: "mathInline", attrs: { latex: "x^2" } });
    solved.content.push(region("analysis", "questionAnalysis", [p("explain", "原稿解析"), image("diagram", "proof")]));
    const title = p("title", "本学期数学试卷"), again = p("again", "本学期数学试卷");
    const document = doc([title, first, again, solved]);
    const result = reconcileRepeatedQuestions(document, [asset("proof")]);
    expect(result.issues).toEqual([]); expect(result.links).toHaveLength(1);
    expect(document.content.content.map(node => node.attrs.id)).toEqual(["title", "q"]);
    expect(first.attrs.tags).toEqual(["原题标签"]);
    expect(first.content.slice(1)).toEqual(solved.content.slice(1));
    expect(result.removedIds).toContain("solved-p"); expect(result.removedIds).not.toContain("diagram");
    expect(result.removedFormulas.get("x^2")).toBe(1);
    expect(document.provenance!.anchors!.filter(anchor => anchor.nodeId === "q").map(anchor => anchor.locator)).toContainEqual({ kind: "pdf", page: 4 });
  });
  it.each(["（1）（本小题 13 分）计算下列结果。", "1．（本小题 13 分）计算下列结果。"])("joins a solved copy whose stem still starts with the question's own number (%s)", printed => {
    const first = q("q", "（本小题 13 分）计算下列结果。"), solved = q("solved", printed, "2");
    const document = doc([first, solved]);
    const result = reconcileRepeatedQuestions(document, [], links);
    expect(result.issues).toEqual([]);
    expect(document.content.content.map(node => node.attrs.id)).toEqual(["q"]);
  });
  it("requires an explicit source association for separately rendered figures and still preserves the original figure", () => {
    const make = () => { const first = q("q"), solved = q("solved", undefined, "B"); first.content[0].content.push(image("image-a", "a")); solved.content[0].content.push(image("image-b", "b")); return doc([first, solved]); };
    const uncertain = make();
    expect(reconcileRepeatedQuestions(uncertain, [asset("a"), asset("b")]).issues.join()).toContain("查看两处原图");
    expect(uncertain.content.content).toHaveLength(2);
    const verified = make();
    expect(reconcileRepeatedQuestions(verified, [asset("a"), asset("b")], links).issues).toEqual([]);
    expect(verified.content.content).toHaveLength(1);
    expect((verified.content.content[0] as any).content[0].content[1].attrs.assetId).toBe("a");
  });
  it.each(["题意不同", "公式不同", "上标不同", "选项不同", "小问不同"])("refuses a same-number association when %s", kind => {
    const first = q("q"), solved = q("solved", undefined, "A");
    if (kind === "题意不同") solved.content[0].content[0].content[0].text = "计算另一个结果。";
    if (kind === "上标不同") { first.content[0].content[0].content[0].text = "计算 x²"; solved.content[0].content[0].content[0].text = "计算 x2"; }
    if (kind === "公式不同") { first.content[0].content.push({ type: "blockMath", attrs: { id: "m1", latex: "x+1" } }); solved.content[0].content.push({ type: "blockMath", attrs: { id: "m2", latex: "x-1" } }); }
    if (kind === "选项不同") { first.content.push(region("o1", "optionGroup", [region("a1", "option", [p("p1", "甲")])])); solved.content.push(region("o2", "optionGroup", [region("a2", "option", [p("p2", "乙")])])); }
    if (kind === "小问不同") { first.type = solved.type = "questionGroup"; first.content.push(region("s1", "subQuestionList", [q("c1", "证明第一问")])); solved.content.push(region("s2", "subQuestionList", [q("c2", "证明第二问")])); }
    const document = doc([first, solved]);
    expect(reconcileRepeatedQuestions(document, [], links).issues.join()).toContain("不按题号强行合并");
    expect(document.content.content).toHaveLength(2);
  });
  it("attaches child solutions to their matching child and retains parent solutions", () => {
    const first = q("q"), solved = q("solved", undefined, "大题答案"); first.type = solved.type = "questionGroup";
    const child = q("child", "求长度"), solvedChild = q("solved-child", "求长度", "3");
    first.content.push(region("children", "subQuestionList", [child])); solved.content.push(region("solved-children", "subQuestionList", [solvedChild]));
    const document = doc([first, solved]);
    expect(reconcileRepeatedQuestions(document, [], links).issues).toEqual([]);
    expect(document.content.content).toHaveLength(1);
    expect(child.content.at(-1).type).toBe("questionAnswer");
    expect(first.content.at(-1).type).toBe("questionAnswer");
  });
  it("keeps conflicting solutions, ambiguous sources and differently titled papers intact", () => {
    const conflict = doc([q("q", undefined, "A"), q("solved", undefined, "B")]);
    expect(reconcileRepeatedQuestions(conflict, [], links).issues.join()).toContain("冲突"); expect(conflict.content.content).toHaveLength(2);
    const ambiguous = doc([q("q"), q("another"), q("solved", undefined, "B")]);
    expect(reconcileRepeatedQuestions(ambiguous, []).issues.join()).toContain("唯一"); expect(ambiguous.content.content).toHaveLength(3);
    const title = (id: string, text: string) => ({ ...p(id, text), type: "heading", attrs: { id, level: 1 } });
    const separate = doc([title("a", "试卷甲"), q("q"), title("b", "试卷乙"), q("solved", undefined, "B")]);
    expect(reconcileRepeatedQuestions(separate, []).links).toEqual([]); expect(separate.content.content).toHaveLength(4);
  });
  it("does not take a reading passage's letter for the start of another paper", () => {
    const letter = (id: string, text: string) => ({ ...p(id, text), type: "heading", attrs: { id, level: 4, textAlign: "center" } });
    const title = (id: string) => ({ ...p(id, "英语试卷"), type: "heading", attrs: { id, level: 1 } });
    const listening = q("listening", "听对话，回答问题。");
    listening.attrs.number.label = "5";
    // The paper puts passage A's question under its letter; the solved copy reprints the title and the question, not the letter.
    const document = doc([title("title"), listening, letter("a", "A"), q("q"), title("again"), q("solved", undefined, "B")]);
    const result = reconcileRepeatedQuestions(document, []);
    expect(result.links).toHaveLength(1); expect(document.content.content.map(node => node.attrs.id)).toEqual(["title", "listening", "a", "q"]);
  });
  it("joins copies that were typeset and recognised differently but say the same thing", () => {
    const math = (latex: string) => ({ type: "mathInline", attrs: { latex } });
    const cell = (id: string, text: string) => ({ type: "tableCell", attrs: { id }, content: [p(`${id}-p`, text)] });
    const table = (id: string, rows: string[][]) => ({ type: "table", attrs: { id }, content: rows.map((row, r) => ({ type: "tableRow", attrs: { id: `${id}-${r}` }, content: row.map((text, c) => cell(`${id}-${r}-${c}`, text)) })) });
    const first = q("q", "面积为"), solved = q("solved", "面积为", "B");
    first.content[0].content[0].content.push(math("672\\mathrm{m}^2"), { type: "text", text: "，周长为 32，" }, math("\\left(-a^2\\right)^3"), { type: "text", text: "，∠1=" }, math("122^\\circ"), math("x\\geq 0"), math("\\{x|-3<x<3\\}"), { type: "text", text: "，∠AON" });
    first.content[0].content.push(image("figure-a", "same"), table("t1", [["习题1：计算", "习题2：解方程"]]), p("q-note", "解：第一步"));
    solved.content[0].content[0].content.push(math("672\\text{m}^{2}"), { type: "text", text: "，周长为" }, math("32"), { type: "text", text: "，" }, math("\\left(-a^{2}\\right)^{3}"), { type: "text", text: "，∠1=" }, math("122^{\\circ}"), math("x\\geqslant 0"), math("\\{x\\mid -3<x<3\\}"), { type: "text", text: "，" }, math("\\angle AON"));
    solved.content[0].content.push(table("t2", [["习题1：计算"], ["习题2：解方程"]]), p("solved-note", "解：第一步"), image("figure-b", "same"));
    // The solved copy repeats the title but not the centred subtitle.
    const heading = (id: string) => ({ type: "heading", attrs: { id, level: 1 }, content: [{ type: "text", text: "本学期数学" }] });
    const subtitle = { ...p("subtitle", "学科素养调查"), attrs: { id: "subtitle", textAlign: "center" } };
    const document = doc([heading("title"), subtitle, first, heading("again"), p("again-subtitle", "学科素养调查"), solved]);
    const result = reconcileRepeatedQuestions(document, [asset("same")]);
    expect(result.issues).toEqual([]);
    expect(document.content.content.filter((node: any) => node.type === "question").map((node: any) => node.attrs.id)).toEqual(["q"]);
    expect(first.content.at(-1).type).toBe("questionAnswer");
  });
  it("joins a system printed with cases or a braced aligned block, a Greek letter as text or a command, and their section titles", () => {
    const math = (latex: string) => ({ type: "mathInline", attrs: { latex } });
    const make = (bound: string) => {
      const first = q("q", "不等式组"), solved = q("solved", "不等式组", "A");
      first.content[0].content[0].content.push(math("\\begin{cases}x+2>0\\\\-x+2\\ge 0\\end{cases}"), { type: "text", text: "，旋转α(0°<α<90°)" });
      solved.content[0].content[0].content.push(math(`\\left\\{\\begin{aligned} x+2&>0 \\\\ -x+${bound}&\\geq0 \\end{aligned}\\right.`), { type: "text", text: "，旋转" }, math("\\alpha(0^{\\circ} < \\alpha < 90^{\\circ})"));
      // The section title's score is a formula in the paper and plain text in the solved copy.
      const title = { type: "heading", attrs: { id: "choice", level: 2 }, content: [{ type: "text", text: "一、选择题（" }, math("8\\times 3=24"), { type: "text", text: " 分）" }] };
      return doc([title, first, p("choiceAgain", "一、选择题（8×3=24分）"), solved]);
    };
    const same = make("2");
    expect(reconcileRepeatedQuestions(same, []).issues).toEqual([]);
    expect(same.content.content.map(node => node.attrs.id)).toEqual(["choice", "q"]);
    // A different system is still a different question, and its title stays with it.
    const different = make("3");
    reconcileRepeatedQuestions(different, []);
    expect(different.content.content).toHaveLength(4);
  });
  it("joins a solved copy that spaces a row break and lists with “、”, and drops its misnumbered section title", () => {
    const math = (latex: string) => ({ type: "mathInline", attrs: { latex } });
    const first = q("q", "甲：9.80，9.70；"), solved = q("solved", "甲：9.80、9.70；", "1");
    first.content[0].content[0].content.push(math("f(x)=\\begin{cases}-ax+1,&x<a,\\\\(x-2)^2,&x\\geqslant a\\end{cases}"));
    solved.content[0].content[0].content.push(math("f(x)=\\begin{cases}-ax+1, & x<a, \\\\ (x-2)^2, & x\\geqslant a\\end{cases}"));
    const section = (id: string, ordinal: string) => p(id, `${ordinal}、填空题共 5 小题，每小题 5 分，共 25 分。`);
    const document = doc([section("section", "一"), first, section("again", "二"), solved]);
    const result = reconcileRepeatedQuestions(document, []);
    expect(result.issues).toEqual([]);
    expect(document.content.content.map(node => node.attrs.id)).toEqual(["section", "q"]);
    // A row break still counts: it is not the spacing command `\ `.
    const broken = q("q"), joined = q("solved", undefined, "1");
    broken.content[0].content[0].content.push(math("a\\\\ b"));
    joined.content[0].content[0].content.push(math("a\\ b"));
    expect(reconcileRepeatedQuestions(doc([broken, joined]), [], links).issues.join()).toContain("第一处不同");
  });
  describe("a linked copy printed slightly differently", () => {
    const stem = "已知函数 f(x)=e^x ln(1+x)。";
    const parts = ["求曲线 y=f(x) 在点 (0,f(0)) 处的切线方程；", "设 g(x)=f'(x)，讨论函数 g(x) 在 [0,+∞) 上的单调性；", "证明：对任意的 s,t∈(0,+∞)，有 f(s+t)>f(s)+f(t)。"];
    // The paper misprints the second part as （I）, so it was not split into parts; the solved copy was.
    const make = (childAnswer = false) => {
      const first = q("q", stem);
      first.content[0].content.push(...["（I）", "（I）", "（III）"].map((label, index) => p(`q-${index}`, label + parts[index])));
      const solved = { ...q("solved", stem), type: "questionGroup" };
      const children = ["（I）", "（II）", "（III）"].map((label, index) => ({ ...q(`solved-${index}`, parts[index], childAnswer && index === 0 ? "y=x" : undefined), attrs: { id: `solved-${index}`, number: { mode: "fixed", label } } }));
      solved.content.push(region("solved-children", "subQuestionList", children), region("analysis", "questionAnalysis", [p("explain", "（II）g'(x)>0")]));
      return { first, document: doc([first, solved]) };
    };
    it("joins it into the earlier question and tells the teacher what differs", () => {
      const { first, document } = make();
      const result = reconcileRepeatedQuestions(document, [], links);
      expect(result.issues).toEqual([]);
      expect(document.content.content.map(node => node.attrs.id)).toEqual(["q"]);
      expect(first.content.at(-1).attrs.id).toBe("analysis");
      expect(result.notices).toHaveLength(1);
      expect(result.notices[0].questionIds).toEqual(["q"]);
      expect(result.notices[0].message).toMatch(/本题“[^”]*;\(I\)设[^”]*”，带解析处“[^”]*;\(II\)设/);
    });
    it("still only asks when the agent has not linked the two", () => {
      const { document } = make();
      expect(reconcileRepeatedQuestions(document, []).issues.join()).toContain("answerFor");
      expect(document.content.content).toHaveLength(2);
    });
    it("keeps both when answers printed for each part have no part to go to", () => {
      const { document } = make(true);
      expect(reconcileRepeatedQuestions(document, [], links).issues.join()).toContain("不按题号强行合并");
      expect(document.content.content).toHaveLength(2);
    });
  });
  it("treats a blank recognised as a blank, an empty underline or underscores as the same blank", () => {
    const math = (latex: string) => ({ type: "mathInline", attrs: { latex } });
    const first = q("q", "（1）"), solved = q("solved", "（1）", "8，7");
    first.content[0].content[0].content.push(math("m=\\underline{\\quad\\quad}"), { type: "text", text: "，" }, math("n=\\underline{\\hspace{2cm}}"), { type: "text", text: "，比较 " }, math("s_1^2\\underline{\\qquad}s_2^2"));
    solved.content[0].content[0].content.push(math("m="), { type: "text", text: " " }, { type: "blank", attrs: { widthPt: 60 } }, { type: "text", text: "，" }, math("n="), { type: "text", text: "____，比较 " }, math("s_1^2"), { type: "blank", attrs: { widthPt: 60 } }, math("s_2^2"));
    const document = doc([first, solved]);
    expect(reconcileRepeatedQuestions(document, [], links).issues).toEqual([]);
    expect(document.content.content.map(node => node.attrs.id)).toEqual(["q"]);
    // An underline with something written in it is part of the question, not a blank.
    const marked = q("q"), blank = q("solved", "计算下列结果。", "2");
    marked.content[0].content[0].content.push(math("\\underline{x}"));
    blank.content[0].content[0].content.push({ type: "blank", attrs: { widthPt: 60 } });
    expect(reconcileRepeatedQuestions(doc([marked, blank]), [], links).issues.join()).toContain("第一处不同");
  });
  it("asks about a likely solved repeat it cannot join, and tells the teacher if it stays", () => {
    const title = (id: string, text: string) => ({ ...p(id, text), type: "heading", attrs: { id, level: 1 } });
    const document = doc([title("a", "本学期数学"), q("q"), title("b", "本学期数学解析"), q("solved", undefined, "B")]);
    const result = reconcileRepeatedQuestions(document, [], [{ nodeId: "q", refs: ["source_3", "source_4"] }, { nodeId: "solved", refs: ["source_9"] }]);
    expect(result.issues.join()).toContain("answerFor");
    // Where both copies start, for whoever links them.
    expect(result.issues.join()).toContain("（原题题干从 source_3 起，解析版这道题从 source_9 起）");
    expect(result.notices).toEqual([{ message: "第1题与前面的同号题目可能是同一道题，未能合并，两处均已保留。", questionIds: ["solved"] }]);
    expect(document.content.content).toHaveLength(4);
    expect(reconcileRepeatedQuestions(doc([q("q"), q("solved", "求另一个三角形的周长。", "B")]), []).issues).toEqual([]);
  });
  it("joins a copy read a little differently under the paper's own masthead printed again, keeping the paper's words", () => {
    const title = (id: string, text: string) => ({ ...p(id, text), type: "heading", attrs: { id, level: 1 } });
    const printed = "计算 3+4 的值，并写出完整的计算过程和每一步的理由。", read = "计算 3十4 的值，并写出完整的计算过程和每一步的理由。";
    const first = q("q", printed), document = doc([title("a", "本学期数学"), first, title("b", "本学期数学"), q("solved", read, "7")]);
    const result = reconcileRepeatedQuestions(document, []);
    expect(result.issues).toEqual([]);
    expect(result.links).toHaveLength(1);
    expect(document.content.content.map(node => node.attrs.id)).not.toContain("solved");
    expect(first.content[0].content[0].content[0].text).toBe(printed);
    expect(first.content.find((region: any) => region.type === "questionAnswer").content[0].content[0].text).toBe("7");
    expect(result.notices.map(notice => notice.message).join()).toContain("印得不完全一致");
  });
  it("joins a copy under the paper's masthead printed again whose figure was cropped from its own page", () => {
    const title = (id: string, text: string) => ({ ...p(id, text), type: "heading", attrs: { id, level: 1 } });
    const drawn = q("q", "如图，求阴影部分的面积。"), copy = q("solved", "如图，求阴影部分的面积。", "8");
    drawn.content[0].content.push(image("paper", "paper"));
    copy.content[0].content.push(image("copy", "copy"));
    const document = doc([title("a", "本学期数学"), drawn, title("b", "本学期数学"), copy]);
    expect(reconcileRepeatedQuestions(document, [asset("paper"), asset("copy")]).issues).toEqual([]);
    expect(document.content.content.map(node => node.attrs.id)).toEqual(["a", "q"]);
    // Without the masthead printed again, the same words over another figure can be another question.
    const apart = q("q", "如图，求阴影部分的面积。"), other = q("solved", "如图，求阴影部分的面积。", "8");
    apart.content[0].content.push(image("paper", "paper"));
    other.content[0].content.push(image("copy", "copy"));
    expect(reconcileRepeatedQuestions(doc([apart, other]), [asset("paper"), asset("copy")]).issues.join()).toContain("图片不同");
  });
  it("leaves a likely copy unjoined when two of the paper's questions could be it, or their figures differ", () => {
    const title = (id: string, text: string) => ({ ...p(id, text), type: "heading", attrs: { id, level: 1 } });
    const printed = "计算 3+4 的值，并写出完整的计算过程和每一步的理由。", read = "计算 3十4 的值，并写出完整的计算过程和每一步的理由。";
    const twice = doc([title("a", "本学期数学"), q("q", printed), q("q2", printed + "再验算一遍。"), title("b", "本学期数学"), q("solved", read, "7")]);
    expect(reconcileRepeatedQuestions(twice, []).issues.join()).toContain("answerFor");
    expect(twice.content.content.map(node => node.attrs.id)).toContain("solved");
    const drawn = q("q", printed);
    drawn.content[0].content.push(image("figure", "figure"));
    const pictured = doc([title("a", "本学期数学"), drawn, title("b", "本学期数学"), q("solved", read, "7")]);
    expect(reconcileRepeatedQuestions(pictured, [asset("figure")]).issues.join()).toContain("answerFor");
    expect(pictured.content.content.map(node => node.attrs.id)).toContain("solved");
  });
  it("still joins an exact copy after a likely one it could not join", () => {
    const title = (id: string, text: string) => ({ ...p(id, text), type: "heading", attrs: { id, level: 1 } });
    const printed = "计算 3+4 的值，并写出完整的计算过程和每一步的理由。", read = "计算 3十4 的值，并写出完整的计算过程和每一步的理由。";
    // The first copy could be either of two questions; the second is printed exactly as the paper's.
    const document = doc([title("a", "本学期数学"), q("q", printed), q("q2", printed + "再验算一遍。"), q("q3", "求 5 的相反数。"),
      title("b", "本学期数学"), q("solved", read, "7"), q("solved3", "求 5 的相反数。", "-5")]);
    reconcileRepeatedQuestions(document, []);
    expect(document.content.content.map(node => node.attrs.id)).toEqual(["a", "q", "q2", "q3", "b", "solved"]);
  });
  it("leaves answer-only envelopes to normal answer reconciliation", () => {
    const first = q("q", "", "A"), second = q("solved", "", "B");
    const document = doc([first, second]);
    expect(reconcileRepeatedQuestions(document, []).issues).toEqual([]); expect(document.content.content).toHaveLength(2);
  });
  it("matches source text split at different page boundaries without losing either answer paragraph", () => {
    const first = q("q", "已知三角形的"), solved = q("solved", "已知三角形的面积，求边长。", "原稿答案");
    first.content[0].content.push(p("continued-stem", "面积，求边长。"));
    solved.content[1].content.push(p("continued-answer", "原稿答案的下一段"));
    const document = doc([first, solved]);
    expect(reconcileRepeatedQuestions(document, [], links).issues).toEqual([]);
    expect(document.content.content).toHaveLength(1);
    expect(first.content[1].content.map((node: any) => node.attrs.id)).toEqual(["solved-a", "continued-answer"]);
  });

  describe("the paper printed again over its solved copy", () => {
    const heading = (id: string, text: string, level = 1): any => ({ ...p(id, text), type: "heading", attrs: { id, level } });
    const numbered = (id: string, label: string, text: string, answer?: string): any => ({ ...q(id, text, answer), attrs: { id, number: { mode: "fixed", label }, tags: [] } });
    const masthead = "2025学年第二学期九年级数学学科素养调查";
    const stems = ["如图，在平面直角坐标系中，点 A 的坐标为 (2,3)，求点 A 关于 x 轴对称的点的坐标。", "某商店把一件商品按标价的八折出售，仍可获利 20%，若进价为 200 元，求标价。",
      "已知一次函数 y=kx+b 的图象经过点 (1,2) 和 (-1,6)，求这个函数的表达式。", "一个不透明的袋子里装有 3 个红球和 5 个白球，从中任意摸出一个球，求摸到红球的概率。"];
    const paper = () => stems.map((stem, index) => numbered(`q${index + 1}`, String(index + 1), stem));
    const ids = (document: ChalkLeeDocument) => document.content.content.map(node => node.attrs.id);
    it("knows its masthead read as ordinary titles over two lines, or with “（解析版）” after it", () => {
      for (const lines of [["2025学年第二学期", "九年级数学学科素养调查"], [`${masthead}（解析版）`]]) {
        const read = stems[1].replace("八折", "八拆");
        const document = doc([heading("title", masthead), ...paper(), ...lines.map((line, index) => heading(`again${index}`, line, 2)), numbered("solved", "2", read, "250 元")]);
        const result = reconcileRepeatedQuestions(document, []);
        expect(result.issues).toEqual([]);
        expect(ids(document)).toEqual(["title", "q1", "q2", "q3", "q4"]);
        expect(result.notices.map(notice => notice.message).join()).toContain("第2题与后面带解析的重复题目印得不完全一致");
      }
      // Another paper of the series, its masthead with a number after it, is not the paper again.
      const next = doc([heading("title", masthead), ...paper(), heading("other", `${masthead}（二）`), numbered("solved", "2", stems[1].replace("200", "2 00"), "250 元")]);
      reconcileRepeatedQuestions(next, []);
      expect(ids(next)).toContain("solved");
    });
    it("joins copies whose figures printed side by side were cut apart in one and not the other", () => {
      const first = numbered("q", "1", stems[0]), solved = numbered("solved", "1", stems[0].replace("(2,3)", "(2, 3)"), "(2,-3)");
      first.content[0].content.push(image("whole", "whole"));
      solved.content[0].content.push(image("left", "left"), image("right", "right"));
      const document = doc([heading("title", masthead), first, heading("again", masthead), solved]);
      expect(reconcileRepeatedQuestions(document, [asset("whole"), asset("left"), asset("right")]).issues).toEqual([]);
      expect(ids(document)).toEqual(["title", "q"]);
      expect(first.content[0].content.map((node: any) => node.attrs.id)).toContain("whole");
    });
    it("joins a linked copy read a little differently, as it would be joined without the link", () => {
      const first = numbered("q", "1", "如图，在 Rt△ABC 中，∠ACB=90°，BC=3，AB=5，将△ABC 绕点 C 旋转得到△A'B'C'，求 AA' 的长。");
      const solved = numbered("solved", "1", "如图，在 Rt ABC 中，∠ACB=90°，BC=3，AB=5，将 A''BC' 绕点 C 旋转得到，求 AA′ 的长。", "2√5");
      const sources = [{ nodeId: "q", refs: ["paper-1"] }, { nodeId: "solved", refs: ["solved-1"], answerFor: "paper-1" }];
      const document = doc([heading("title", masthead), first, heading("again", masthead), solved]);
      expect(reconcileRepeatedQuestions(document, [], sources).issues).toEqual([]);
      expect(ids(document)).toEqual(["title", "q"]);
    });
    it("puts together the paper's question read broken apart from its solved copy read whole", () => {
      const first = numbered("q", "16", "某校随机抽取 5% 的学生参加科学竞赛，并对全体学生进行问卷调查。");
      const split = [heading("collect", "【收集数据】", 2), p("data", "本次竞赛满分 10 分，已收集到三个年级的成绩数据。"), heading("solve", "【解决问题】", 2),
        p("part1", "(1) 求九年级成绩的众数和中位数；"), p("part2", "(2) 比较七、八年级成绩的方差大小。")];
      const solved = { ...numbered("solved", "16", ""), type: "questionGroup" };
      solved.content = [region("material", "questionMaterial", [p("m1", "某校随机抽取 5% 的学生参加科学竞赛，并对全体学生进行问卷调查。"), p("m2", "【收集数据】"), p("m3", "本次竞赛满分 10 分，已收集到三个年级的成绩数据。"), p("m4", "【解决问题】")]),
        region("parts", "subQuestionList", [numbered("s1", "(1)", "求九年级成绩的众数和中位数；", "8，8"), numbered("s2", "(2)", "比较七、八年级成绩的方差大小。", "s₁²>s₂²")])];
      const document = doc([heading("title", masthead), first, ...split, numbered("q17", "17", "解方程 x²-5x+6=0。"), heading("again", masthead), solved, numbered("solved17", "17", "解方程 x²-5x+6=0。", "x=2 或 x=3")]);
      const result = reconcileRepeatedQuestions(document, []);
      expect(result.issues).toEqual([]);
      expect(ids(document)).toEqual(["title", "q", "q17"]);
      expect(first.type).toBe("questionGroup");
      expect(first.attrs.number.label).toBe("16");
      expect(first.content.map((part: any) => part.attrs.id)).toEqual(["material", "parts"]);
      expect(result.notices.map(notice => notice.message)).toContain("第16题在前面被拆成了几段，已按后面带解析的同一道题整理成一道题，请核对。");
      // Where its parts, its copy and the masthead over the copy were printed still locate it.
      expect(document.provenance!.anchors!.filter(anchor => anchor.nodeId === "q")).toHaveLength(8);
      // What the copy does not say is not taken as part of the question.
      const notes = doc([heading("title", masthead), numbered("q", "16", "某校随机抽取 5% 的学生参加科学竞赛，并对全体学生进行问卷调查。"), p("note", "考生注意：本大题请在答题卡上作答，写在试卷上无效。"),
        heading("again", masthead), { ...solved, content: structuredClone(solved.content) }]);
      reconcileRepeatedQuestions(notes, []);
      expect(ids(notes)).toEqual(["title", "q", "note", "again", "solved"]);
    });
    it("leaves out the solved copy's parts read as paragraphs after it, and nothing else", () => {
      const first = { ...numbered("q", "15", ""), type: "questionGroup" };
      const material = "在数学课上，老师展示了两道习题的解答过程。习题1：计算 2/(x+1)-1/(x-1)；习题2：解方程 x/(x-2)=1+2/(x-2)。";
      first.content = [region("material", "questionMaterial", [p("m", material)]),
        region("parts", "subQuestionList", [numbered("c1", "(1)", "第几步开始出错？"), numbered("c2", "(2)", "写出正确的解答过程。")])];
      const solved = numbered("solved", "15", material, "第②步");
      const document = doc([heading("title", masthead), first, heading("again", masthead), solved, p("r1", "(1) 第几步开始出错？"), p("r2", "(2) 写出正确的解答过程。"), p("other", "本题共 8 分，答案写在答题卡上。")]);
      reconcileRepeatedQuestions(document, [], [{ nodeId: "q", refs: ["paper-15"] }, { nodeId: "solved", refs: ["solved-15"], answerFor: "paper-15" }]);
      expect(ids(document)).toEqual(["title", "q", "other"]);
    });
    it("leaves out copies with no answer of a printing that is the paper again, when they print the same digits and letters", () => {
      const copies = () => stems.map((stem, index) => numbered(`copy${index + 1}`, String(index + 1), stem.replace(/，/g, ",")));
      const again = doc([heading("title", masthead), ...paper(), heading("again", masthead), ...copies(), p("key", "【答案】1. (2,-3)  2. 300 元")]);
      expect(reconcileRepeatedQuestions(again, []).issues).toEqual([]);
      expect(ids(again)).toEqual(["title", "q1", "q2", "q3", "q4", "key"]);
      // A version of a question with other numbers is another question.
      const version = copies(); version[2] = numbered("copy3", "3", stems[2].replace("(1,2)", "(1,4)"));
      const versions = doc([heading("title", masthead), ...paper(), heading("again", masthead), ...version]);
      reconcileRepeatedQuestions(versions, []);
      expect(ids(versions)).toEqual(["title", "q1", "q2", "q3", "q4", "again", "copy3"]);
      // A weekly paper prints its masthead on each issue: an issue with only its first question like the last one's is another.
      const issue = [numbered("next1", "1", stems[0]), numbered("next2", "2", "计算：(-2)³+|1-√2|。"), numbered("next3", "3", "解不等式组，并把解集表示在数轴上。"), numbered("next4", "4", "化简求值：(a+1)²-a(a+2)，其中 a=3。")];
      const weekly = doc([heading("title", masthead), ...paper(), heading("again", masthead), ...issue]);
      reconcileRepeatedQuestions(weekly, []);
      expect(ids(weekly)).toEqual(["title", ...paper().map(node => node.attrs.id), "again", ...issue.map(node => node.attrs.id)]);
    });
    it("does not ask for the answer of a question it found to be part of one", () => {
      const first = numbered("q", "16", "某校随机抽取 5% 的学生参加科学竞赛，并对全体学生进行问卷调查。");
      const table = { ...q("table", "平均数 众数 中位数 七年级 6 8 7"), attrs: { id: "table", number: { mode: "auto" }, tags: [] } };
      const solved = numbered("solved", "16", "某校随机抽取 5% 的学生参加科学竞赛，并对全体学生进行问卷调查。平均数 众数 中位数 七年级 6 8 7 求九年级成绩的众数。", "8");
      const document = doc([heading("title", masthead), first, table, heading("again", masthead), solved]);
      const result = reconcileRepeatedQuestions(document, [], [{ nodeId: "q", refs: ["paper-16"] }, { nodeId: "table", refs: ["paper-table"], answerFor: "paper-16" }]);
      expect(result.issues).toEqual([]);
      expect(ids(document)).toEqual(["title", "q"]);
    });
  });
});
