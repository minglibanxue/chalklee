import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { chalkLeeBoxKindChoices, chalkLeeBoxKindMembers, chalkLeeBoxKinds, chalkLeeBoxPick, chalkLeeTemplateBoxStyles } from "./boxKinds";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeTypesetSelector } from "./typesetTargets";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions]);
const p = (id: string) => schema.nodes.paragraph.create({ id }, schema.text("内容"));
const box = (id: string, attrs: Record<string, unknown> = {}) => schema.nodes.box.create({ id, ...attrs }, p(`${id}-p`));
const layout = { boxStyles: {
  "box.example": { name: "例题框", frame: { label: "例题" } }, "box.note": { frame: { label: "注意" } },
  "box.lab": { frame: { label: "实验步骤" } }, "box.lab.numbered": { frame: { label: "实验步骤", numbered: true } }
} } as unknown as ChalkLeeEditorLayout;
const doc = schema.nodes.doc.create({ runtimeLayout: layout }, [
  box("a", { styleRef: "box.example", label: "例1" }), p("x"), box("b", { styleRef: "box.example", label: "【例2】" }),
  box("c", { styleRef: "box.example", label: "变式1-1" }), box("d", { styleRef: "box.note" }), box("e"),
  box("f", { label: "学习目标" }), box("g", { label: "归纳" }), box("h", { label: "归纳" })
]);

describe("带框的类型", () => {
  it("lists each type once, by its style and its title without the number", () => {
    expect(chalkLeeBoxKinds(doc).map(kind => [kind.name, kind.look, kind.count])).toEqual([
      ["例", "例题框", 2], ["变式", "例题框", 1], ["注意", "注意", 1], ["知识", "默认", 1], ["学习目标", "默认", 1], ["归纳", "默认", 2]
    ]);
  });

  it("calls an unnamed look by what teachers know it as, never by the key it is kept under", () => {
    const paper = schema.nodes.doc.create({ runtimeLayout: { boxStyles: { "box.points.look": { frame: { label: "" } }, "box.plan": { name: "思路" } } } as unknown as ChalkLeeEditorLayout }, [box("a", { styleRef: "box.points.look" }), box("b", { styleRef: "box.plan" })]);
    expect(chalkLeeBoxKinds(paper).map(kind => [kind.name, kind.look])).toEqual([["知识", "自定义"], ["思路", "思路"]]);
  });

  it("makes a title of its own a type of its own, so it is set apart from the others of its look", () => {
    const last = (id: string) => { let at = -1; doc.forEach((node, position) => { if (node.attrs.id === id) at = position; }); return at; };
    expect(chalkLeeBoxKindMembers(doc, chalkLeeBoxPick(doc, last("f"))!.kind).map(member => member.id)).toEqual(["f"]);
    expect(chalkLeeBoxPick(doc, last("g"))!.label).toBe("归纳");
  });

  it("offers 学习目标 and the common kinds of 知识, the paper's own, then the template's and those added before", () => {
    const choices = chalkLeeBoxKindChoices(doc);
    expect(choices.filter(kind => kind.group === "body").map(kind => kind.name)).toEqual(["学习目标"]);
    // The template's 实验步骤 is for what is called a 步骤, as 方法 is: it stands where 方法 would.
    expect(choices.filter(kind => kind.group === "knowledge" && kind.common).map(kind => kind.name)).toEqual(["知识要点", "实验步骤", "注意", "例", "变式", "归纳"]);
    expect(choices.find(kind => kind.name === "知识要点")).toMatchObject({ style: null, word: "知识要点" });
    const remembered = chalkLeeBoxKindChoices(doc, ["记忆口诀", "注意"]);
    expect(remembered.filter(kind => kind.remembered).map(kind => kind.name)).toEqual(["记忆口诀"]);
  });

  it("offers the template's styles for 知识, the default always, though 例题 are framed in it too", () => {
    const shared = { boxStyleRef: "box.plain", boxStyles: { "box.plain": { frame: {} }, "box.goal": { frame: { label: "学习目标" } }, "box.tip": { frame: { label: "方法" } } },
      styles: { categories: { 2: { boxStyleRef: "box.plain" } } } } as unknown as ChalkLeeEditorLayout;
    expect(chalkLeeTemplateBoxStyles(shared, "knowledge").map(style => style.name)).toEqual(["默认", "方法"]);
  });

  it("picks a box as its kind, which counts and outlines every box of it", () => {
    let third = 0;
    doc.forEach((node, position, index) => { if (index === 2) third = position; });
    const pick = chalkLeeBoxPick(doc, third)!;
    expect(pick.label).toBe("例");
    expect(chalkLeeBoxKindMembers(doc, pick.kind).map(member => member.id)).toEqual(["a", "b"]);
    expect(chalkLeeTypesetSelector(pick.kind, doc)).toBe('.chalklee-box[data-node-id="a"], .chalklee-box[data-node-id="b"]');
    expect(chalkLeeBoxPick(doc, 0 + doc.child(0).nodeSize)).toBeNull();
  });
});
