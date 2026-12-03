import type { ChalkLeeBlockNode, ChalkLeeDocument, ChalkLeeInlineNode, ChalkLeeQuestionContentBlock, ChalkLeeQuestionNode } from "@chalklee/format";
import { applyChalkLeeLayout, chalkLeeLabelKind, type ChalkLeeLayout } from "./layouts";
import { createEmptyChalkLeeDocument } from "./newDocument";

/**
 * A sample paper for designing a layout: every kind of content a layout gives a look to — headings of each level,
 * body text, the five kinds of boxes, framed examples and practice, choice, fill-in and worked questions, answers and
 * analyses, a question group, a table and formulas — in that layout. The teacher restyles it with the same panels as
 * any paper, and the look goes back into the layout; the words are only there to show it.
 */
export function chalkLeeLayoutSampleDocument(layout: ChalkLeeLayout, createId: () => string = () => `node_${crypto.randomUUID()}`): ChalkLeeDocument {
  const base = createEmptyChalkLeeDocument("二次根式的加减", createId);
  const text = (value: string): ChalkLeeInlineNode => ({ type: "text", text: value });
  const math = (latex: string): ChalkLeeInlineNode => ({ type: "mathInline", attrs: { latex } } as ChalkLeeInlineNode);
  const paragraph = (...content: Array<string | ChalkLeeInlineNode>) => ({
    type: "paragraph" as const, attrs: { id: createId() }, content: content.map(part => typeof part === "string" ? text(part) : part)
  });
  const heading = (level: number, value: string): ChalkLeeBlockNode => ({ type: "heading", attrs: { id: createId(), level }, content: [text(value)] } as ChalkLeeBlockNode);
  const box = (label: string, ...content: ChalkLeeQuestionContentBlock[]): ChalkLeeBlockNode => ({ type: "box", attrs: { id: createId(), label }, content });
  const region = (type: "questionAnswer" | "questionAnalysis", ...content: Array<string | ChalkLeeInlineNode>) => ({ type, attrs: { id: createId() }, content: [paragraph(...content)] });
  const question = (kind: string, stem: ChalkLeeQuestionContentBlock[], ...rest: unknown[]): ChalkLeeQuestionNode => ({
    type: "question", attrs: { id: createId(), kind, number: { mode: "auto" } },
    content: [{ type: "questionStem", attrs: { id: createId() }, content: stem }, ...rest]
  } as ChalkLeeQuestionNode);
  const options = (...labels: Array<[string, string]>) => ({
    type: "optionGroup", attrs: { id: createId() },
    content: labels.map(([label, latex]) => ({ type: "option", attrs: { id: createId(), label }, content: [paragraph(math(latex))] }))
  });
  const cell = (...content: Array<string | ChalkLeeInlineNode>) => ({ type: "tableCell", attrs: { id: createId(), colspan: 1, rowspan: 1 }, content: [paragraph(...content)] });
  const row = (cells: ReturnType<typeof cell>[], header = false) => ({ type: "tableRow", attrs: { id: createId(), ...(header ? { repeatAsHeader: true } : {}) }, content: cells });

  const example = question("free-response", [paragraph("计算：", math("\\sqrt{12}+\\sqrt{27}-\\sqrt{3}"), "．")],
    region("questionAnswer", math("4\\sqrt{3}")),
    region("questionAnalysis", "原式", math("=2\\sqrt{3}+3\\sqrt{3}-\\sqrt{3}=4\\sqrt{3}"), "．"));
  const variant = question("free-response", [paragraph("计算：", math("\\sqrt{18}-\\sqrt{8}+\\sqrt{2}"), "．")],
    region("questionAnswer", math("2\\sqrt{2}")));
  const content: ChalkLeeBlockNode[] = [
    base.content.content[0],
    { ...paragraph("八年级数学 第十六章 二次根式"), attrs: { id: createId(), role: "subtitle" } } as ChalkLeeBlockNode,
    box("学习目标", paragraph("1．理解同类二次根式的概念．"), paragraph("2．会进行二次根式的加减运算．")),
    heading(2, "一、知识要点"),
    box("知识要点", paragraph("化成最简二次根式后，被开方数相同的二次根式叫做同类二次根式．"),
      { type: "blockMath", attrs: { id: createId(), latex: "a\\sqrt{c}+b\\sqrt{c}=(a+b)\\sqrt{c}\\quad(c\\ge 0)" } }),
    heading(3, "1．同类二次根式"),
    paragraph("二次根式加减时，先把各个二次根式化成最简二次根式，再把被开方数相同的二次根式合并．例如 ", math("\\sqrt{8}+\\sqrt{2}=2\\sqrt{2}+\\sqrt{2}=3\\sqrt{2}"), "．"),
    box("注意", paragraph("被开方数不同的二次根式不能合并，如 ", math("\\sqrt{2}+\\sqrt{3}"), " 不能写成 ", math("\\sqrt{5}"), "．")),
    heading(2, "二、典例精讲"),
    example,
    variant,
    box("方法总结", paragraph("一化：化成最简二次根式；二找：找出同类二次根式；三合并：合并同类二次根式．")),
    heading(2, "三、随堂练习"),
    question("single-choice", [paragraph("下列二次根式中，与 ", math("\\sqrt{2}"), " 是同类二次根式的是（　　）")],
      options(["A", "\\sqrt{4}"], ["B", "\\sqrt{8}"], ["C", "\\sqrt{12}"], ["D", "\\sqrt{20}"]),
      region("questionAnswer", "B"),
      region("questionAnalysis", math("\\sqrt{8}=2\\sqrt{2}"), "，被开方数是 2，与 ", math("\\sqrt{2}"), " 是同类二次根式．")),
    question("fill-blank", [paragraph("计算：", math("\\sqrt{50}-\\sqrt{32}="), { type: "blank", attrs: { id: createId(), widthPt: 60 } } as ChalkLeeInlineNode, "．")],
      region("questionAnswer", math("\\sqrt{2}"))),
    question("free-response", [paragraph("已知 ", math("a=\\sqrt{3}+1"), "，求 ", math("a^2-2a"), " 的值．"),
      { type: "answerLines", attrs: { id: createId() }, content: [{ type: "answerLine", attrs: { id: createId() } }, { type: "answerLine", attrs: { id: createId() } }] }],
      region("questionAnswer", math("2")),
      region("questionAnalysis", math("a^2-2a=(a-1)^2-1=(\\sqrt{3})^2-1=2"), "．")),
    {
      type: "questionGroup", attrs: { id: createId(), kind: "composite", number: { mode: "auto" } },
      content: [
        { type: "questionMaterial", attrs: { id: createId() }, content: [paragraph("一个长方形的长为 ", math("\\sqrt{12}"), " cm，宽为 ", math("\\sqrt{3}"), " cm．")] },
        { type: "subQuestionList", attrs: { id: createId() }, content: [
          question("fill-blank", [paragraph("它的周长是________cm；")], region("questionAnswer", math("6\\sqrt{3}"))),
          question("fill-blank", [paragraph("它的面积是________", math("\\text{cm}^2"), "．")], region("questionAnswer", "6"))
        ] }
      ]
    } as ChalkLeeBlockNode,
    box("想一想", paragraph("下表中哪些二次根式能与 ", math("\\sqrt{3}"), " 合并？")),
    {
      type: "table", attrs: { id: createId() },
      content: [
        row([cell("二次根式"), cell("化简结果"), cell("能否与 ", math("\\sqrt{3}"), " 合并")], true),
        row([cell(math("\\sqrt{12}")), cell(math("2\\sqrt{3}")), cell("能")]),
        row([cell(math("\\sqrt{18}")), cell(math("3\\sqrt{2}")), cell("不能")])
      ]
    } as ChalkLeeBlockNode,
    paragraph()
  ];
  const document = applyChalkLeeLayout({ ...base, content: { type: "doc", content } }, layout);
  // The layout's frames, now the paper's, if it has any: its 例题 frame on the example, its 变式训练 frame on the next question.
  const frames = Object.entries(document.appearance.questionStyles).filter(([, style]) => style.frame || style.border || style.backgroundColor);
  const frame = (kind: string, fallback: number) => (frames.find(([, style]) => chalkLeeLabelKind(style.frame?.label) === kind) ?? frames[fallback])?.[0];
  const exampleRef = frame("example", 0);
  const variantRef = frame("practice", 1);
  for (const node of document.content.content) {
    if (node.type !== "question") continue;
    if (node.attrs.id === example.attrs.id && exampleRef) node.attrs.styleRef = exampleRef;
    if (node.attrs.id === variant.attrs.id && variantRef && variantRef !== exampleRef) node.attrs.styleRef = variantRef;
  }
  return document;
}
