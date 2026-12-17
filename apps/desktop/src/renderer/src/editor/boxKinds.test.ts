import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { chalkLeeBoxKindChoices, chalkLeeBoxKindMembers, chalkLeeBoxKinds, chalkLeeBoxPick } from "./boxKinds";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeTypesetCount, chalkLeeTypesetSelector } from "./typesetTargets";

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
      ["例", "例题框", 2], ["变式", "例题框", 1], ["注意", "注意", 1], ["框", "默认", 1], ["学习目标", "默认", 1], ["归纳", "默认", 2]
    ]);
  });

  it("makes a title of its own a type of its own, so it is set apart from the others of its look", () => {
    const last = (id: string) => { let at = -1; doc.forEach((node, position) => { if (node.attrs.id === id) at = position; }); return at; };
    expect(chalkLeeBoxKindMembers(doc, chalkLeeBoxPick(doc, last("f"))!.kind).map(member => member.id)).toEqual(["f"]);
    expect(chalkLeeBoxPick(doc, last("g"))!.label).toBe("归纳");
  });

  it("offers the paper's types, its template's, and 学习目标, 注意 and 方法 where it has none like them", () => {
    const choices = chalkLeeBoxKindChoices(doc);
    expect(choices.filter(kind => kind.common).map(kind => kind.name)).toEqual(["学习目标", "注意", "方法", "例", "变式", "框", "归纳"]);
    // 方法 is offered in the default look. Of the template's own, 例题 is like the paper's 例 and the numbered 实验步骤 is
    // its plain twin: only 实验步骤 waits under 更多.
    expect(choices.find(kind => kind.name === "方法")).toMatchObject({ style: null, word: "方法" });
    expect(choices.filter(kind => !kind.common).map(kind => kind.name)).toEqual(["实验步骤"]);
  });

  it("picks a box as its kind, which counts and outlines every box of it", () => {
    let third = 0;
    doc.forEach((node, position, index) => { if (index === 2) third = position; });
    const pick = chalkLeeBoxPick(doc, third)!;
    expect(pick.label).toBe("例");
    expect(chalkLeeBoxKindMembers(doc, pick.kind).map(member => member.id)).toEqual(["a", "b"]);
    expect(chalkLeeTypesetCount(doc, pick.kind)).toBe(2);
    expect(chalkLeeTypesetSelector(pick.kind, doc)).toBe('.chalklee-box[data-node-id="a"], .chalklee-box[data-node-id="b"]');
    expect(chalkLeeBoxPick(doc, 0 + doc.child(0).nodeSize)).toBeNull();
  });
});
