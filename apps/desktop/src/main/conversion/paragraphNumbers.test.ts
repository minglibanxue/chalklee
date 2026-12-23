import { describe, expect, it } from "vitest";
import { paragraphNumbers } from "./paragraphNumbers";

const entries = ["page_1_source_1", "page_1_source_2_part_1", "page_1_source_2_part_2", "page_2_source_1"].map(ref => ({ ref, text: ref.endsWith("2_source_1") ? "[图片 page_2_figure_4]" : "原文" }));

describe("paragraphs named by their numbers for the model", () => {
  const numbers = paragraphNumbers(entries);

  it("shows each by its number wherever it is named, and leaves other words as they are", () => {
    expect(numbers.shown('[page_1_source_1 第1页] 原文\n[page_2_source_1 第2页] [图片 page_2_figure_4]\n- page_1_source_2_part_1~page_1_source_2_part_2（“原文”）\n{"ref":"page_1_source_1"} page_1_source_10'))
      .toBe('[s1 第1页] 原文\n[s4 第2页] [图片 p1]\n- s2~s3（“原文”）\n{"ref":"s1"} page_1_source_10');
  });

  it("reads a reply back into the paper's names, in the fields that name paragraphs only", () => {
    expect(numbers.named('{"key":"s1","blocks":[{"ref":"s2","stripPrefix":"s3"},{"refs":"s2 ~ s4"},{"refs":["s1","s2"]},{"type":"question","answerFor" : "s4","number":"s1"}]}'))
      .toBe('{"key":"s1","blocks":[{"ref":"page_1_source_2_part_1","stripPrefix":"s3"},{"refs":"page_1_source_2_part_1 ~ page_2_source_1"},{"refs":["page_1_source_1","page_1_source_2_part_1"]},{"type":"question","answerFor" : "page_2_source_1","number":"s1"}]}');
  });

  it("leaves a number the paper does not have, to be sent back as any paragraph that does not exist", () => {
    expect(numbers.named('{"ref":"s9"}')).toBe('{"ref":"s9"}');
    expect(numbers.named('{"ref":"page_1_source_1"}')).toBe('{"ref":"page_1_source_1"}');
  });

  it("changes nothing in a paper that names its paragraphs so already", () => {
    const named = paragraphNumbers([{ ref: "s0", text: "" }, { ref: "s1", text: "" }]);
    expect(named.shown("[s0] 甲\n[s1] 乙")).toBe("[s0] 甲\n[s1] 乙");
    expect(named.named('{"ref":"s1"}')).toBe('{"ref":"s1"}');
  });
});
