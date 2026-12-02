import { describe, expect, it, vi } from "vitest";
import type { PreparedImport } from "../../shared/conversion/types";

const image = { getSize: () => ({ width: 100, height: 100 }), crop: () => ({ toDataURL: () => "data:image/png;base64,part" }) };
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => image } }));
const { restoreAnswerNumbers } = await import("./bookAnswers");

const text = (value: string) => ({ type: "text", text: value }), math = (latex: string) => ({ type: "mathInline", attrs: { latex } });
const answer = (id: string, ...content: unknown[]) => ({ type: "paragraph", attrs: { id }, content });
function book(...content: unknown[]): PreparedImport {
  const ids = ["page_1_source_1_answer_9", "page_1_source_2"];
  return { sourcePath: "/b.pdf", sourceHash: "0".repeat(64), warnings: [], units: [{
    id: "page_1", label: "第 1 页", page: 1, text: "", images: [{ id: "page_1", dataUrl: "data:image/png;base64,page", widthPt: 100, heightPt: 100 }],
    blocks: [answer(ids[0], text("9. "), ...content), answer(ids[1], text("所以一共有八个圆"))],
    sourceRoles: { [ids[0]]: "answer", [ids[1]]: "answer" }, sourceQuestionNumbers: { [ids[0]]: "9", [ids[1]]: "9" }
  }] } as unknown as PreparedImport;
}
const says = (...answers: (Record<string, unknown>[] | string)[]) => {
  let at = 0;
  return vi.fn(async () => { const answer = answers[at++]; return typeof answer === "string" ? answer : JSON.stringify({ items: answer }); }) as never;
};
const restore = (input: PreparedImport, numbers: number[], ask: never) =>
  restoreAnswerNumbers(input, [{ texts: ["蓝色的圆片比白色的多七个", "每行都有十二个格子"], previous: 9, numbers }], {} as never, new AbortController().signal, undefined, ask);
const found = (number: number, before: string, after: string) => ({ number, before, after });

describe("answers whose numbers were not read", () => {
  const content = text("蓝色的圆片比白色的多七个. 每行都有十二个格子重复");
  const right = found(10, "比白色的多七个", "每行都有十二个格子");

  it("gives what follows the number its own answer, with the paragraphs that go on from it", async () => {
    const input = book(content);
    expect(await restore(input, [10], says([right], [], [right]))).toBe(1);
    const { sourceRoles, sourceQuestionNumbers } = input.units[0], blocks = input.units[0].blocks as any[];
    expect(blocks.map(block => block.attrs.id)).toEqual(["page_1_source_1_answer_9", "page_1_source_1_answer_10", "page_1_source_2"]);
    expect(JSON.stringify(blocks[0].content)).toContain("多七个");
    expect(JSON.stringify(blocks[0].content)).not.toContain("每行");
    expect(blocks[1].content).toEqual([text("10. "), text("每行都有十二个格子重复")]);
    expect(sourceRoles!["page_1_source_1_answer_10"]).toBe("answer");
    expect(sourceQuestionNumbers).toEqual({ "page_1_source_1_answer_9": "9", "page_1_source_1_answer_10": "10", "page_1_source_2": "10" });
  });

  it("changes nothing where only one look names the place, or the words were never read", async () => {
    for (const ask of [says([right], [], "坏的"), says([right], [found(10, "圆片比白色的多", "七个每行都有十二")], []), says([found(10, "没有印过的字", "另外的一些文字")], [found(10, "没有印过的字", "另外的一些文字")], [])]) {
      const input = book(content), before = JSON.stringify(input);
      expect(await restore(input, [10], ask)).toBe(0);
      expect(JSON.stringify(input)).toBe(before);
    }
  });

  it("takes the number out of the one before it in a formula, and leaves the formula whole", async () => {
    const input = book(text("蓝色的圆片比白色的多七个，"), math("3 \\times 11 = 3310"), text(" 每行都有十二个格子"));
    const look = [found(10, "3×11=33", "每行都有十二个格子")];
    expect(await restore(input, [10], says(look, look, look))).toBe(1);
    expect((input.units[0].blocks as any[])[0].content.at(-1)).toEqual(math("3 \\times 11 = 33"));
  });

  it("finds one number after another in the same answer", async () => {
    const input = book(text("蓝色的圆片比白色的多七个. 每行都有十二个格子重复. 因为六加七等于十三"));
    const look = [right, found(11, "十二个格子重复", "因为六加七等于十三")];
    expect(await restore(input, [10, 11], says(look, look, look))).toBe(2);
    expect(input.units[0].blocks.map(block => input.units[0].sourceQuestionNumbers![block.attrs.id])).toEqual(["9", "10", "11", "11"]);
  });
});
