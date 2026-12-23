import { expect, it } from "vitest";
import { isQuestionLine, withoutEmptyParts, withPartsBeside } from "./replyParts";
import { normalizeWordImportPlan } from "./wordPlan";

it("sets a part whose own parts have choices as those parts, and leaves out a part that names no line", () => {
  const texts: [string, string][] = [["m", "24. 如图是淋浴房。(1) 求证：全等。"], ["p1", "(1) 在推拉门移动的过程中，"], ["a1", "①最小值为____；"], ["a2", "②面积的变化情况是（ ）"], ["A", "A. 变大"], ["B", "B. 变小"], ["p2", "(2) 求面积。"]];
  const source: any = { id: "part", label: "原稿", images: [], nativeReferences: true, blocks: texts.map(([id, text]) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] })) };
  const question = (number: string, refs: string[], more: object = {}) => ({ type: "question", number, kind: "free-response", stem: refs.map(ref => ({ ref })), ...more });
  const group = (...questions: object[]) => withPartsBeside(normalizeWordImportPlan(withoutEmptyParts([{ type: "question", number: "24", kind: "composite", stem: [{ ref: "m" }], questions }]), source))[0];
  const choices = { kind: "choice", options: ["A", "B"].map(label => ({ label, content: [{ ref: label, stripPrefix: `${label}.` }] })) };
  const nested = group({ type: "question", number: "(1)", kind: "composite", stem: [{ ref: "p1" }], questions: [question("①", ["a1"]), question("②", ["a2"], choices)] }, question("(2)", ["p2"]));
  expect(nested.questions.map((item: any) => [item.type, item.number, item.stem.map((ref: any) => ref.ref), item.options?.length ?? 0])).toEqual([["question", "(1)①", ["p1", "a1"], 0], ["question", "(1)②", ["a2"], 2], ["question", "(2)", ["p2"], 0]]);
  expect(group(question("(1)", []), question("(2)", ["p2"])).questions.map((item: any) => item.number)).toEqual(["(2)"]);
});

it("tells a question's line from page furniture", () => {
  expect(["A. 变大", "(2) 求面积", "$\\frac{1}{2}$", "答：____"].map(isQuestionLine)).toEqual([true, true, true, true]);
  expect(["第 3 页 共 8 页", "九年级数学"].map(isQuestionLine)).toEqual([false, false]);
});
