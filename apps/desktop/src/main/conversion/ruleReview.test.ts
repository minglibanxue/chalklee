import { describe, expect, it } from "vitest";
import { expandReview, gatherBareGroups, ruleLabels, withoutApartLines } from "./ruleReview";

const item = (key: string, block: unknown) => ({ key, order: 0, unitIds: ["part_1"], blocks: [block], continuesPrevious: false, warnings: [] });
const items = [
  item("program_section_0", { ref: "s1", as: "heading", level: 2 }),
  item("program_21_3", { type: "question", number: "21", kind: "choice", stem: [{ ref: "s4", stripPrefix: "21." }], options: [{ label: "A", content: [{ ref: "s5", stripPrefix: "A." }] }], answer: [{ ref: "s6" }] }),
  item("program_22_7", { type: "question", number: "22", kind: "choice", stem: [{ ref: "s7", stripPrefix: "22." }], analysis: [{ ref: "s8" }] })
];
const order = ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"];

describe("rules first, corrections after", () => {
  it("tells the model what each paragraph is in the rules' reading, and where the rules are not sure", () => {
    const labels = ruleLabels(items, [{ number: "22", ref: "s7", reason: "题号不接着上一题" }]);
    expect(Object.fromEntries(labels)).toEqual({ s1: "R1标题", s4: "R2题干", s5: "R2选项A", s6: "R2答案", s7: "R3题干 规则存疑：题号不接着上一题", s8: "R3解析" });
  });

  it("writes out a correction that names the rules' questions and a run of paragraphs", () => {
    const { fragments, refused } = expandReview([{ key: "reading", part: 0, blocks: [{ type: "questionGroup", number: "", kind: "reading", material: [{ refs: "s2~s3" }], questions: [{ rules: "R2~R3" }] }] }], items, order);
    expect(refused).toEqual([]);
    expect(fragments[0].part).toBe(0);
    expect(fragments[0].blocks).toEqual([{ type: "questionGroup", number: "", kind: "reading", material: [{ ref: "s2" }, { ref: "s3" }], questions: [items[1].blocks[0], items[2].blocks[0]] }]);
    // The rules' own items are not changed by what is done with a copy.
    (fragments[0].blocks[0] as any).questions[0].number = "x";
    expect((items[1].blocks[0] as any).number).toBe("21");
  });

  it("makes a passage's numbered blanks questions with no stem, and takes one item or one paragraph alone", () => {
    const { fragments } = expandReview([{ key: "fill", blocks: [{ rules: "R1" }, { type: "questionGroup", number: "", kind: "grammar-fill", material: { refs: "s2" }, questions: [{ blanks: "41~43" }] }] }], items, order);
    expect(fragments[0].blocks).toEqual([items[0].blocks[0], { type: "questionGroup", number: "", kind: "grammar-fill", material: [{ ref: "s2" }],
      questions: ["41", "42", "43"].map(number => ({ type: "question", number, kind: "fill-blank", stem: [] })) }]);
  });

  it("sets out the questions of a group that shares nothing as questions of their own", () => {
    const { fragments } = expandReview([{ key: "topic", blocks: [{ type: "questionGroup", number: "", kind: "grammar-fill", material: [], questions: [{ rules: "R2~R3" }] }] }], items, order);
    expect(fragments[0].blocks).toEqual([items[1].blocks[0], items[2].blocks[0]]);
    // A question printed with parts and nothing above them is the model's to put right.
    const parts = expandReview([{ key: "q8", blocks: [{ type: "questionGroup", number: "", kind: "composite", questions: [{ type: "question", number: "(1)", stem: [{ ref: "s3" }] }, { type: "question", number: "(2)", stem: [{ ref: "s4" }] }] }] }], items, order);
    expect((parts.fragments[0].blocks[0] as any).type).toBe("questionGroup");
  });

  it("puts figures given a field of their own and printed solutions written as the answer where they belong", () => {
    const roles = new Map([["s6", "answer"], ["s7", "analysis"], ["s8", "analysis"]]);
    const { fragments } = expandReview([{ key: "q8", blocks: [{ type: "questionGroup", number: "8", kind: "composite", material: [{ ref: "s1" }], images: [{ ref: "s2" }],
      questions: [{ type: "question", number: "(1)", stem: [{ ref: "s3" }], figure: { ref: "s4" }, answer: [{ ref: "s6" }, { ref: "s7" }, { ref: "s8" }] }] }] }], items, order, roles);
    expect(fragments[0].blocks).toEqual([{ type: "questionGroup", number: "8", kind: "composite", material: [{ ref: "s1" }, { ref: "s2" }],
      questions: [{ type: "question", number: "(1)", stem: [{ ref: "s3" }, { ref: "s4" }], answer: [{ ref: "s6" }], analysis: [{ ref: "s7" }, { ref: "s8" }] }] }]);
  });

  it("reads a paragraph written short as the example's way of writing it, and keeps the label of a question with no number", () => {
    const words = ["source_1", "source_2", "source_3"];
    const { fragments, refused } = expandReview([{ key: "q", blocks: [{ type: "question", number: "", kind: "free-response", stem: [{ ref: "s1", stripPrefix: "练1 " }], analysis: [{ refs: "s2~source_3" }] }] }], [], words);
    expect(refused).toEqual([]);
    expect(fragments[0].blocks).toEqual([{ type: "question", number: "", kind: "free-response", stem: [{ ref: "source_1" }], analysis: [{ ref: "source_2" }, { ref: "source_3" }] }]);
  });

  it("sends back a group whose printed parts skip one", () => {
    const part = (number: string, ref: string) => ({ type: "question", number, stem: [{ ref }] });
    const { refused } = expandReview([{ key: "q19", blocks: [{ type: "questionGroup", number: "19", kind: "composite", material: [{ ref: "s1" }, { ref: "s3" }], questions: [part("(1)", "s2"), part("(3)", "s4")] }] }], items, order);
    expect(refused.map(item => item.error)).toEqual(["第19题的小问写成了 (1)(3)，原稿的小问是连续的，漏掉的小问要写成小问，不能放进材料或别的小问"]);
  });

  it("sends back a correction that skips lines between its own, but not one whose answer comes from a key further on", () => {
    // The key's heading, then the later half of the key as plain lines: the half skipped would come after all of it.
    const { fragments, refused } = expandReview([{ key: "answers", blocks: [{ ref: "s1", as: "heading", level: 1 }, { ref: "s6" }, { ref: "s7" }, { ref: "s8" }] },
      { key: "q1", blocks: [{ type: "question", number: "1", kind: "choice", stem: [{ ref: "s2" }], options: [{ label: "A", content: [{ ref: "s3" }] }], answer: [{ ref: "s8" }] }] }], items, order);
    expect(refused.map(item => [item.fragment.key, item.error])).toEqual([["answers", expect.stringContaining("中间跳过了 s2~s5")]]);
    expect(fragments.map(fragment => fragment.key)).toEqual(["q1"]);
  });

  it("cuts a correction of questions where it skips lines, and takes the lines of a question read apart from it", () => {
    const lines = ["3. 下列说法正确的是", "A. 甲", "B. 乙", "A. 丙", "B. 丁", "4. 计算", "5. 化简", "考点三", "12. 如图，结论正确的是", "C. 戊", "D. 己"].map((text, index) => [`s${index + 1}`, text] as const);
    const words = lines.map(([ref]) => ref), texts = new Map<string, string>(lines), question = (number: string, stem: string, options: string[] = []) =>
      ({ type: "question", number, kind: "choice", stem: [{ ref: stem }], options: options.map((ref, index) => ({ label: "ABCD"[index], content: [{ ref }] })) });
    const apart = question("12", "s9", ["s4", "s5", "s10", "s11"]);
    const { fragments, refused } = expandReview([{ key: "section", blocks: [question("3", "s1", ["s2", "s3"]), question("5", "s7")] }, { key: "q12", blocks: [apart] }], [], words, new Map(), texts);
    expect(refused).toEqual([]);
    expect(fragments.map(fragment => [fragment.key, fragment.blocks.length])).toEqual([["section", 1], ["section_2", 1], ["q12", 1]]);
    // Between the lines read apart are other questions and a heading, each where it belongs.
    const order = "原稿顺序校验未通过：s8（考点三）在原稿中位于第12题之内", inside = "原稿顺序校验未通过：s10（C. 戊）在原稿中位于第12题之内";
    expect(withoutApartLines([order, inside, "其他问题"], [question("3", "s1", ["s2", "s3"]), question("4", "s6"), question("5", "s7"), apart], words, ref => texts.get(ref))).toEqual([inside, "其他问题"]);
    // One that takes another question's first line is still sent back.
    expect(expandReview([{ key: "q12", blocks: [question("12", "s9", ["s6", "s10", "s11"])] }], [], words, new Map(), texts).refused).toHaveLength(1);
  });

  it("gathers into a group of parts with neither number nor material its own line and material set out before it", () => {
    const part = (number: string, ref: string) => ({ type: "question", number, kind: "free-response", stem: [{ ref }] });
    const group = { type: "questionGroup", number: "", kind: "composite", material: [], questions: [part("(1)", "s5"), part("(2)", "s6")] };
    const lines = ["s1", "s2", "s3", "s4", "s5", "s6"], texts = new Map([["s1", "（二）非选择题"], ["s2", "17. 根据材料回答问题。"], ["s3", "材料一"], ["s4", "汉武帝实行盐铁官营。"]]);
    const written = [{ key: "section", blocks: [{ ref: "s1", as: "heading", level: 2 }, { ref: "s2", as: "heading", level: 3 }] }, { key: "material", blocks: [{ ref: "s3" }, { ref: "s4" }] }, { key: "q17", blocks: [group] }];
    const { fragments, bare } = gatherBareGroups(written, lines, texts);
    expect(bare).toEqual([]);
    expect(fragments).toEqual([{ key: "section", blocks: [{ ref: "s1", as: "heading", level: 2 }] },
      { key: "q17", blocks: [{ ...group, number: "17", material: [{ ref: "s2", as: "heading", level: 3, stripPrefix: "17. " }, { ref: "s3" }, { ref: "s4" }] }] }]);
    // Before it, a line already in a question: there is no telling which lines are its own, and it is sent back.
    const inQuestion = [{ key: "q16", blocks: [{ type: "question", number: "16", stem: [{ ref: "s1" }, { ref: "s2" }] }] }, { key: "material", blocks: [{ ref: "s3" }, { ref: "s4" }] }, { key: "q17", blocks: [group] }];
    expect(gatherBareGroups(inQuestion, lines, texts)).toEqual({ fragments: inQuestion, bare: ["q17"] });
  });

  it("sends back a correction naming what is not there, with the reason, and keeps the others", () => {
    const { fragments, refused } = expandReview([
      { key: "bad_rule", blocks: [{ rules: "R9" }] },
      { key: "backwards", blocks: [{ refs: "s5~s2" }] },
      { key: "good", blocks: [{ refs: "s2" }] }
    ], items, order);
    expect(fragments.map(fragment => fragment.key)).toEqual(["good"]);
    expect(refused.map(item => [item.fragment.key, item.error])).toEqual([["bad_rule", "没有程序整理的 R9"], ["backwards", "段落范围 s5~s2 不对：两头要是原稿中先后出现的 ref"]]);
  });
});
