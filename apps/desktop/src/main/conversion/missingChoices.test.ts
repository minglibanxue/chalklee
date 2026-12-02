import type { ChalkLeeDocument } from "@chalklee/format";
import { expect, it } from "vitest";
import { missingChoiceNotices } from "./missingChoices";

const question = (number: string, labels: string) => ({ type: "question", attrs: { id: `q${number}`, number: number ? { label: number } : null }, content: [
  { type: "questionStem", content: [] }, ...(labels ? [{ type: "optionGroup", content: [...labels].map(label => ({ type: "option", attrs: { label } })) }] : [])
] });
const found = (...content: object[]) => missingChoiceNotices({ content: { type: "doc", content } } as unknown as ChalkLeeDocument).map(({ message, questionIds }) => [message, questionIds]);

it("points to a question with fewer choices than the ones before and after it, or without a letter", () => {
  expect(found(question("3", "ABCD"), question("4", "ABC"), question("5", "ABCD"))).toEqual([["第4题可能漏了选项D，请对照原稿检查。", ["q4"]]]);
  expect(found(question("3", "ABCDE"), question("4", "AB"), question("5.", "ABCD"))).toEqual([["第4题可能漏了选项C、D，请对照原稿检查。", ["q4"]]]);
  expect(found(question("", "ABD"))).toEqual([["这道题可能漏了选项C，请对照原稿检查。", ["q"]]]);
  // Questions of one group follow each other too.
  expect(found({ type: "questionGroup", content: [{ type: "subQuestionList", content: [question("21", "ABCD"), question("22", "ABC"), question("23", "ABCD")] }] })).toHaveLength(1);
});

it("says nothing where the paper has as few, or the choices have other names", () => {
  expect(found(question("1", "ABC"), question("2", "ABC"), question("3", "ABCD"), question("4", "ABCD"))).toEqual([]);
  expect(found(question("1", "ABCD"), question("2", "ABC"))).toEqual([]);
  expect(found(question("1", "ABCD"), question("2", "ABC"), question("3", ""), question("4", "ABCD"))).toEqual([]);
  expect(found(question("1", "ABCD"), question("2", "bd"), question("3", "①②"), question("4", "ABCD"))).toEqual([]);
});
