import type { ChalkLeeDocument } from "@chalklee/format";
import type { ImportNotice } from "../../shared/conversion/types";

const letter = (index: number) => String.fromCharCode(65 + index);

/**
 * Questions that look to be without one of their choices: a letter is left out, or both the question before and the one
 * after have more. OCR can leave out the last choice of a row, and nothing else in the document shows it. Choices named
 * by other than capital letters say nothing.
 */
export function missingChoiceNotices(document: ChalkLeeDocument): ImportNotice[] {
  const questions: { id: string; number: string; labels: string[] }[] = [];
  const visit = (node: any): void => {
    if (node.type === "question") {
      const group = node.content?.find((region: any) => region.type === "optionGroup");
      questions.push({ id: node.attrs.id, number: node.attrs.number?.label ?? "", labels: group?.content?.map((option: any) => option.attrs.label) ?? [] });
    }
    node.content?.forEach(visit);
  };
  visit(document.content);
  return questions.flatMap(({ id, number, labels }, at): ImportNotice[] => {
    if (!labels.length || !labels.every(label => /^[A-H]$/.test(label))) return [];
    const last = Math.max(...labels.map(label => label.charCodeAt(0) - 64)), around = Math.min(questions[at - 1]?.labels.length ?? 0, questions[at + 1]?.labels.length ?? 0);
    const missing = Array.from({ length: Math.max(last, around) }, (_, index) => letter(index)).filter(label => !labels.includes(label));
    return missing.length ? [{ message: `${number ? `第${number.replace(/[.．、]$/, "")}题` : "这道题"}可能漏了选项${missing.join("、")}，请对照原稿检查。`, questionIds: [id] }] : [];
  });
}
