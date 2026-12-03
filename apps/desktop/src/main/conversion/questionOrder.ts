import { normalizeImportNumber } from "../../shared/conversion/answerSource";

type Node = { type?: string; attrs?: { number?: { mode?: string; label?: string } }; content?: Node[] };

/**
 * Questions put before one numbered lower: "8, 10, 9, 11". Numbers going back to 1 start a new chapter or part, as a book's
 * do; going back to any other number is almost always two questions in the wrong order. Only the printed (fixed) numbers of
 * the questions and question groups in the body, boxes included, are compared.
 */
export function questionsOutOfOrder(blocks: readonly Node[]): { first: string; second: string }[] {
  const numbers: string[] = [];
  const visit = (node: Node) => {
    if (node.type === "question" || node.type === "questionGroup") {
      if (node.attrs?.number?.mode === "fixed" && node.attrs.number.label) numbers.push(normalizeImportNumber(node.attrs.number.label));
      return;
    }
    if (node.type === "box") node.content?.forEach(visit);
  };
  blocks.forEach(visit);
  const result: { first: string; second: string }[] = [];
  for (let index = 1; index < numbers.length; index++) {
    const [before, after] = [numbers[index - 1], numbers[index]].map(Number);
    if (Number.isInteger(before) && Number.isInteger(after) && after > 1 && after < before) result.push({ first: numbers[index - 1], second: numbers[index] });
  }
  return result;
}
