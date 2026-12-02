import { describe, expect, it } from "vitest";
import { assertImportDocument, importAppearance, importText } from "../../shared/conversion/importDocument";
import { makeDocument } from "./documentImport";
import { groupMaterials } from "./materials";

let next = 0;
const id = () => `node_${++next}`;
const line = (value: string) => ({ type: "paragraph", attrs: { id: id() }, content: [{ type: "text", text: value }] });
const title = (value: string) => ({ type: "heading", attrs: { id: id(), level: 2 }, content: [{ type: "text", text: value }] });
const picture = () => ({ type: "paragraph", attrs: { id: id() }, content: [{ type: "imageInline", attrs: { id: id(), assetId: "asset", widthPt: 60 } }] });
const question = (number: number, choice = true) => ({ type: "question", attrs: { id: id(), kind: choice ? "choice" : "free-response", number: { mode: "fixed", label: `${number}` } }, content: [
  { type: "questionStem", attrs: { id: id() }, content: [line(`第${number}题的题干`)] },
  ...choice ? [{ type: "optionGroup", attrs: { id: id(), layout: "auto" }, content: ["A", "B"].map(label => ({ type: "option", attrs: { id: id(), label }, content: [line(label)] })) }] : []] });
const group = () => ({ type: "questionGroup", attrs: { id: id(), kind: "reading", number: { mode: "continue" } }, content: [
  { type: "questionMaterial", attrs: { id: id() }, content: [line("已有的材料")] }, { type: "subQuestionList", attrs: { id: id() }, content: [question(90), question(91)] }] });
const questions = (from: number, to: number, choice = true) => Array.from({ length: to - from + 1 }, (_, index) => question(from + index, choice));
const PASSAGE = "从前有一条大河，河边住着许多人家。人们在河里捕鱼，在岸上种田，每年夏天都要修一次堤坝，防着大水冲进村里。";

/** Each block by its number or words; a group as its material's lines and its questions' numbers. */
function grouped(...blocks: any[]) {
  const page = new Map<string, number>(), note = (node: any, at: number): void => { if (node.attrs?.id) page.set(node.attrs.id, at); node.content?.forEach((child: any) => note(child, at)); };
  blocks.forEach((block, index) => note(block, index + 1));
  const document = makeDocument("试卷", { sourcePath: "/w/paper.pdf", sourceHash: "a".repeat(64), warnings: [], page: importAppearance().page, units: [] } as never, "/w/paper.pdf");
  document.content.content = blocks;
  document.provenance = { ...document.provenance!, anchors: [...page].map(([nodeId, at]) => ({ nodeId, sourceId: "original", locator: { kind: "pdf", page: at } })) };
  groupMaterials(document);
  const show = (block: any) => block.type === "question" ? Number(block.attrs.number.label)
    : block.type === "questionGroup" ? [block.content[0].content.map((item: any) => importText(item).slice(0, 8)), block.content[1].content.map((item: any) => Number(item.attrs.number.label))] : importText(block).slice(0, 8);
  return { document, shown: document.content.content.map(show) };
}
const stays = (...blocks: any[]) => {
  const before = JSON.stringify(blocks), { document } = grouped(...blocks);
  expect(JSON.stringify(document.content.content)).toBe(before);
};

describe("a material and its questions", () => {
  it("are one group where the paper says which questions, and an instruction stays over it", () => {
    const { document, shown } = grouped(title("（一）文言文阅读"), line("阅读下面的文言文，完成10~12题。"), line(PASSAGE), title("（选自《某书》）"), ...questions(10, 14));
    expect(shown).toEqual(["（一）文言文阅读", "阅读下面的文言文", [["从前有一条大河，", "（选自《某书》）"], [10, 11, 12]], 13, 14]);
    const reading: any = document.content.content[2];
    expect(reading.attrs).toMatchObject({ kind: "reading", number: { mode: "continue" } });
    expect(reading.content[0].content.map((block: any) => block.type)).toEqual(["paragraph", "paragraph"]);
    const pages = (nodeId: string) => document.provenance!.anchors!.filter(anchor => anchor.nodeId === nodeId).map(anchor => (anchor.locator as any).page);
    expect([pages(reading.attrs.id), pages(reading.content[0].attrs.id), pages(reading.content[1].attrs.id)]).toEqual([[3, 4, 5, 6, 7], [3, 4], [5, 6, 7]]);
    expect(() => assertImportDocument(document)).not.toThrow();
  });

  it("are one group where it says how many, with the material's own line in it", () => {
    expect(grouped(question(4), line("下图为某地的地形图。完成下面两题。"), picture(), ...questions(5, 8)).shown).toEqual([4, [["下图为某地的地形", ""], [5, 6]], 7, 8]);
    expect(grouped(group(), line(`${PASSAGE}据此完成下面三题。`), ...questions(5, 7)).shown.slice(1)).toEqual([[["从前有一条大河，"], [5, 6, 7]]]);
  });

  it("are one group where they are all there is up to the next title, or a few choices up to the next material", () => {
    expect(grouped(title("二、语言文字运用"), line(`${PASSAGE}完成下面小题。`), ...questions(18, 20, false), title("三、写作")).shown[1]).toEqual([["从前有一条大河，"], [18, 19, 20]]);
    const next = line(`${PASSAGE}完成下面小题。`);
    expect(grouped(question(9), line("下图为剖面图，据此完成下面小题。"), picture(), ...questions(10, 11), next, question(12)).shown).toEqual([9, [["下图为剖面图，据", ""], [10, 11]], "从前有一条大河，", 12]);
    stays(question(9), line("下图为剖面图，据此完成下面小题。"), picture(), ...questions(10, 11));
    stays(question(9), line("下图为剖面图，据此完成下面小题。"), picture(), ...questions(10, 11, false), title("二、非选择题"));
    stays(question(9), line("下图为剖面图，据此完成下面小题。"), picture(), ...questions(10, 15), title("二、非选择题"));
  });

  it("are left apart where the numbers do not fit, or the material may have begun before", () => {
    stays(title("阅读"), line("阅读下面的文字，完成10~12题。"), line(PASSAGE), ...questions(10, 11), title("写作"));
    stays(title("阅读"), line("阅读下面的文字，完成10~12题。"), line(PASSAGE), ...questions(11, 13));
    stays(question(4), line("下图为地形图。完成下面三题。"), picture(), question(5), question(7), question(8));
    stays(question(4), line(PASSAGE), line("据此完成5~6题。"), picture(), ...questions(5, 6));
    stays(question(4), line("下图为地形图。完成下面两题。"), picture(), title("二、非选择题"), ...questions(5, 6));
    stays(question(4), line("下图为地形图。完成下面两题。"), picture(), group());
  });

  it("are left apart where there is no material, as in a listening test, or only the parts of one question", () => {
    stays(title("听力"), line("听第二段对话，回答第8~9小题。"), ...questions(8, 9));
    stays(question(4), line(`${PASSAGE}回答下列问题。`), ...questions(5, 6, false));
  });
});
