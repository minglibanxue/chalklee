import { describe, expect, it } from "vitest";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { assertImportDocument } from "../../shared/conversion/importDocument";
import { boxImportFramedTables } from "./importBoxes";

type Node = { type: string; attrs?: Record<string, any>; content?: Node[]; text?: string };
let ids = 0;
const text = (value: string, marks?: unknown[]) => ({ type: "paragraph", attrs: { id: `p${++ids}` }, content: [{ type: "text", text: value, ...(marks ? { marks } : {}) }] });
const question = (number: unknown, ...stem: Node[]) => ({ type: "question", attrs: { id: `q${++ids}`, kind: "free-response", number },
  content: [{ type: "questionStem", attrs: { id: `s${++ids}` }, content: stem.length ? stem : [text("题干")] }] });
const heading = (value: string) => ({ type: "heading", attrs: { id: `h${++ids}`, level: 2 }, content: [{ type: "text", text: value }] });
const table = (cells: Node[][][], attrs: Record<string, unknown> = {}) => ({ type: "table", attrs: { id: `t${++ids}`, ...attrs },
  content: cells.map(row => ({ type: "tableRow", content: row.map(cell => ({ type: "tableCell", attrs: { id: `c${++ids}`, colspan: 1, rowspan: 1 }, content: cell })) })) });
function paper(...blocks: unknown[]) {
  const document = createEmptyChalkLeeDocument("讲义");
  document.content.content = structuredClone(blocks) as never;
  return document;
}
const plain = (node: Node): string => node.text ?? (node.content ?? []).map(plain).join("");

describe("frames round words in boxes", () => {
  it("makes a table of one cell in the body a box, its title printed at the top the box's", () => {
    const document = paper(
      table([[[text("【方法总结】"), text("先找等量关系，再列方程。")]]]),
      table([[[text("注意：", [{ type: "bold" }]), text("不可数名词没有复数形式。")]]]),
      table([[[text("【易错点】a 和 an 看读音，不看字母。")]]]),
      table([[[text("▼分类：定冠词 the、不定冠词 a 或 an"), text("▼位置：名词前面")]]])
    );
    const ids = (document.content.content as Node[]).map(block => block.attrs!.id);
    boxImportFramedTables(document);
    const boxes = document.content.content as Node[];
    expect(boxes.map(box => [box.type, box.attrs?.label, box.content!.map(plain).join("/")])).toEqual([
      ["box", "方法总结", "先找等量关系，再列方程。"],
      ["box", "注意", "不可数名词没有复数形式。"],
      ["box", "易错点", "a 和 an 看读音，不看字母。"],
      ["box", undefined, "▼分类：定冠词 the、不定冠词 a 或 an/▼位置：名词前面"]
    ]);
    // A title the heading before it prints already is not printed again.
    const headed = paper(heading("一、知识要点和基本方法"), table([[[text("一、知识要点和基本方法", [{ type: "bold" }]), text("找规律是解决数学问题的一种重要手段。")]]]));
    boxImportFramedTables(headed);
    expect((headed.content.content as Node[]).map(block => [block.type, block.attrs?.label, plain(block)])).toEqual([
      ["heading", undefined, "一、知识要点和基本方法"], ["box", undefined, "找规律是解决数学问题的一种重要手段。"]]);
    // The box stands where the table stood: what pointed at the table (its place on the original) points at the box.
    expect(boxes.map(box => box.attrs!.id)).toEqual(ids);
    expect(() => assertImportDocument(document)).not.toThrow();
  });

  it("keeps tables of several cells, without lines, without words, narrow or in a question", () => {
    const blocks = [
      table([[[text("左")], [text("右")]]]),
      table([[[text("口算")]]], { borderless: true }),
      table([[[{ type: "paragraph", attrs: { id: "empty" }, content: [] }]]]),
      table([[[text("apple banana")]]], { columnWidthsPt: [120] }),
      question({ mode: "fixed", label: "1" }, text("读下面的表。"), table([[[text("框里的话")]]]))
    ];
    const document = paper(...blocks);
    boxImportFramedTables(document);
    expect((document.content.content as Node[]).map(block => block.type)).toEqual(["table", "table", "table", "table", "question"]);
  });

  it("keeps a frame round what a question works on a table, so 合成一道题 can still take it in", () => {
    const document = paper(
      text("Ⅲ、短文填空。请阅读全文，并从下面方框里的六个句子中选择五个还原到原文中。"),
      table([[[text("Talk with them.")]]]),
      table([[[text("A.Let them know you're listening.          B.Tell them what you think.")]]]),
      table([[[text("ask, take, look after, help, carry")]]]),
      table([[[text("ask take look help")]]]),
      heading("四、语法"),
      table([[[text("分类：定冠词、不定冠词、零冠词")]]])
    );
    boxImportFramedTables(document);
    expect((document.content.content as Node[]).map(block => block.type)).toEqual(["paragraph", "table", "table", "table", "table", "heading", "box"]);
  });
});
