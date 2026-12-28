import { afterEach, describe, expect, it, vi } from "vitest";
import { parseHTML } from "linkedom";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeParagraphKindAt } from "./kindLook";
import { chalkLeeClassKind } from "./questionCategories";
import { chalkLeeStyleSelector, type ChalkLeeStyleTable } from "@chalklee/format";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { CHALKLEE_TYPESET_BOX, CHALKLEE_TYPESET_NUMBERS, chalkLeeTypesetSelector, chalkLeeTypesetTarget } from "./typesetTargets";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ...chalkLeeStructuralExtensions
]);
const text = (id: string, words: string) => schema.nodes.paragraph.create({ id }, schema.text(words));
const question = (id: string, words: string, category: number | null = null) => schema.nodes.question.create({ id, number: { mode: "auto" }, category },
  schema.nodes.questionStem.create({ id: `${id}_stem` }, text(`${id}_body`, words)));

describe("排版时点中的段落归哪一类", () => {
  it("takes the words of a question in parts for a stem, and the passage of questions numbered one by one for 正文", () => {
    const group = (id: string, mode: string, category: number | null = null) => schema.nodes.questionGroup.create({ id, number: { mode }, category }, [
      schema.nodes.questionMaterial.create({ id: `${id}_m` }, text(`${id}_mp`, "阅读下面的材料")),
      schema.nodes.subQuestionList.create({ id: `${id}_l` }, [question(`${id}_1`, "第一问"), question(`${id}_2`, "第二问")])
    ]);
    const paper = schema.nodes.doc.create(null, [text("p", "说明文字。"), group("g", "auto"), group("r", "continue"), group("h", "auto", 2)]);
    const keys: Array<string | null> = [];
    paper.descendants((node, position) => { if (node.type.name === "paragraph") keys.push(chalkLeeParagraphKindAt(paper, position)); });
    expect(keys).toEqual(["body", "q.stem", "q.stem", "q.stem", "body", "q.stem", "q.stem", "q.2.stem", "q.2.stem", "q.2.stem"]);
  });
});

describe("排版时在卷面上点一道题", () => {
  afterEach(() => vi.unstubAllGlobals());
  const paper = () => {
    const { window, document } = parseHTML(`<html><body><div id="root">
      <h2 data-pstyle="h2" id="h">一、选择题</h2>
      <div class="chalklee-question-object" id="q1">
        <span class="chalklee-question-number" id="n1">1.</span>
        <div data-chalklee-region="stem" id="r1"><p data-pstyle="body" id="s1">已知 x+y=3</p></div>
        <div data-chalklee-option id="o1">A. 3</div>
        <section data-chalklee-subquestions><div class="chalklee-question-object" id="q1a"><span class="chalklee-question-number" id="n1a">(1)</span><div data-chalklee-region="stem"><p data-pstyle="body" id="s1a">第一问</p></div></div></section>
      </div>
      <div class="chalklee-question-object" data-chalklee-category="2" id="q2">
        <span class="chalklee-question-number" id="n2">例1</span>
        <div data-chalklee-region="stem"><p data-pstyle="body" id="s2">这是一道例题</p></div>
      </div>
      <p data-pstyle="role.key" id="k">两向量的和</p>
      <div class="chalklee-box" data-node-id="b1" id="b1">
        <span class="chalklee-question-frame-label-text">方法</span>
        <div class="chalklee-box-content"><p data-pstyle="body" id="w1">先化简</p>
          <div data-chalklee-table data-table-id="t1" id="t1"><p data-pstyle="body" id="c1">格子</p></div>
          <div class="chalklee-question-object" id="q3"><div data-chalklee-region="stem"><p data-pstyle="body" id="s3">框里的题</p></div></div></div>
      </div>
    </div></body></html>`);
    vi.stubGlobal("Element", window.Element);
    const root = document.getElementById("root") as unknown as HTMLElement;
    const at = (id: string) => document.getElementById(id);
    return { root, at, click: (id: string, picked?: string | null) => {
      const found = chalkLeeTypesetTarget(at(id), root, undefined, picked);
      return found && { kind: found.kind, element: found.element.id };
    } };
  };

  it("picks a framed block by its words as by its frame, and a table or question in it by itself", () => {
    const { click } = paper();
    expect(click("b1")).toEqual({ kind: CHALKLEE_TYPESET_BOX, element: "b1" });
    expect(click("w1")).toEqual({ kind: CHALKLEE_TYPESET_BOX, element: "b1" });
    expect(click("c1")).toEqual({ kind: "table:t1", element: "t1" });
    expect(click("s3")).toEqual({ kind: chalkLeeClassKind(1), element: "q3" });
  });

  it("picks the question whole first, as its class, a subquestion with the question it is in", () => {
    const { click } = paper();
    expect(click("s1")).toEqual({ kind: chalkLeeClassKind(1), element: "q1" });
    expect(click("o1")).toEqual({ kind: chalkLeeClassKind(1), element: "q1" });
    expect(click("n1")).toEqual({ kind: chalkLeeClassKind(1), element: "q1" });
    expect(click("s1a")).toEqual({ kind: chalkLeeClassKind(1), element: "q1" });
    expect(click("s2")).toEqual({ kind: chalkLeeClassKind(2), element: "q2" });
    // What is not in a question is picked at once.
    expect(click("h")).toEqual({ kind: "h2", element: "h" });
  });

  it("opens the parts' settings from their number or frame, except for numbers of the whole paper", () => {
    const { click, at } = paper();
    expect(click("n1a")).toEqual({ kind: "subNumbers", element: "q1a" });
    expect(click("q1a")).toEqual({ kind: "subNumbers", element: "q1a" });
    at("q1")!.setAttribute("data-question-number-mode", "continue");
    expect(click("n1a")?.kind).toBe(chalkLeeClassKind(1));
  });

  it("goes into the part under the pointer once the class is picked, and from one part to another", () => {
    const { click } = paper();
    expect(click("s1", chalkLeeClassKind(1))).toEqual({ kind: chalkLeeClassKind(1, "stem"), element: "r1" });
    expect(click("o1", chalkLeeClassKind(1, "stem"))).toEqual({ kind: chalkLeeClassKind(1, "option"), element: "o1" });
    expect(click("n1", chalkLeeClassKind(1, "option"))?.kind).toBe(CHALKLEE_TYPESET_NUMBERS);
    expect(click("s1", CHALKLEE_TYPESET_NUMBERS)?.kind).toBe(chalkLeeClassKind(1, "stem"));
    // A question of another class is picked whole again.
    expect(click("s2", chalkLeeClassKind(1, "stem"))).toEqual({ kind: chalkLeeClassKind(2), element: "q2" });
    expect(click("s2", chalkLeeClassKind(2))?.kind).toBe(chalkLeeClassKind(2, "stem"));
  });

  it("calls a special paragraph by the name the document gives it, as the tag in the margin does", () => {
    const { root, at } = paper(), label = (styles?: ChalkLeeStyleTable) => chalkLeeTypesetTarget(at("k"), root, styles)?.label;
    expect(label()).toBe("重点句");
    expect(label({ version: 1, paragraphs: { "role.key": { id: "role.key", name: "结论", look: {} } } })).toBe("结论");
  });

  it("marks 普通题's parts with every question's, and alone once they look their own way", () => {
    const shown = (styles: ChalkLeeStyleTable | undefined) => chalkLeeTypesetSelector(chalkLeeClassKind(1, "stem"), schema.nodes.doc.create({ runtimeLayout: { boxStyles: {}, styles } as ChalkLeeEditorLayout }, [question("a", "甲")]));
    expect(shown(undefined)).toBe(chalkLeeStyleSelector("q.stem"));
    expect(shown({ version: 1, paragraphs: {}, categories: { 1: { apart: {} } } })).toBe(chalkLeeStyleSelector("q.1.stem"));
  });
});
