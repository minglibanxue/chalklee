import { describe, expect, it } from "vitest";
import { chalkLeeSchemaErrors } from "@chalklee/format";
import { chalkLeeCitationStyleSettled, leadingCitation, liftLeadingCitations, printedCitation, questionCitation } from "./citation";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { chalkLeeEditorLayout, withChalkLeeEditorLayout } from "../../renderer/src/editor/layoutAppearance";

describe("question citations", () => {
  it("prints a citation in each look, and keeps a look only where it differs from round brackets", () => {
    expect(["paren", "bracket", "small", "tag", "outline"].map(look => printedCitation("2018 蛟川二模", look as never)))
      .toEqual(["（2018 蛟川二模）", "【2018 蛟川二模】", "（2018 蛟川二模）", "2018 蛟川二模", "2018 蛟川二模"]);
    expect(chalkLeeCitationStyleSettled({ look: "paren" })).toBeUndefined();
    expect(chalkLeeCitationStyleSettled({ look: "nope" as never, color: "red" })).toBeUndefined();
    expect(chalkLeeCitationStyleSettled({ look: "outline", color: "#B91C1C" })).toEqual({ look: "outline", color: "#b91c1c" });
    const document = createEmptyChalkLeeDocument("出处");
    document.appearance.citationStyle = { look: "tag", color: "#b91c1c" };
    expect(chalkLeeSchemaErrors(document)).toEqual([]);
    expect(withChalkLeeEditorLayout(document, chalkLeeEditorLayout(document)).appearance.citationStyle).toEqual({ look: "tag", color: "#b91c1c" });
    expect(withChalkLeeEditorLayout(document, { ...chalkLeeEditorLayout(document), citationStyle: undefined }).appearance).not.toHaveProperty("citationStyle");
  });

  it("keeps a citation without its brackets and extra space", () => {
    expect(questionCitation("  （2018  蛟川二模） ")).toBe("2018 蛟川二模");
    expect(questionCitation("(2016 保送)")).toBe("2016 保送");
    expect(questionCitation("2022 效实、鄞中大讲堂")).toBe("2022 效实、鄞中大讲堂");
    expect(questionCitation(" ")).toBeNull();
    expect(questionCitation(3)).toBeNull();
  });

  it("finds the source a collection prints before a question", () => {
    expect(leadingCitation("（2018 蛟川二模）若 a、b 满足")).toEqual({ citation: "2018 蛟川二模", length: 11 });
    expect(leadingCitation("(2008 提前批)对每个 x")?.citation).toBe("2008 提前批");
    expect(leadingCitation("（25宁外八下培优）如图，△")?.citation).toBe("25宁外八下培优");
    expect(leadingCitation("（2024鄞中大讲堂）（多选）已知直线")).toEqual({ citation: "2024鄞中大讲堂", length: 11 });
    expect(leadingCitation("（2022 效实、鄞中大讲堂）已知 21 个数")?.citation).toBe("2022 效实、鄞中大讲堂");
    expect(leadingCitation("（2019·北京卷）下列说法正确的是")?.citation).toBe("2019·北京卷");
    expect(leadingCitation("【2021·全国甲卷 I】已知集合")?.citation).toBe("2021·全国甲卷 I");
  });

  it("leaves brackets that are part of the question", () => {
    for (const text of ["（10分）计算", "（2）求证", "（多选）下列", "（2023）年", "（12 题）", "（2018 蛟川二模】若", "（3000 年后）", "（2020=x+1）", "(2019 年)"]) {
      expect(leadingCitation(text)).toBeNull();
    }
  });

  it("moves a printed source onto the question of a converted paper", () => {
    const stem = (text: string) => ({ type: "questionStem", content: [{ type: "paragraph", content: [{ type: "text", text }, { type: "mathInline", attrs: { latex: "x" } }] }] });
    const document = { content: { type: "doc", content: [
      { type: "question", attrs: { id: "a", number: { mode: "auto" } }, content: [stem("（2016慈溪提前批）点 A 在直线")] },
      { type: "question", attrs: { id: "b", number: { mode: "auto" }, citation: "老师写的" }, content: [stem("（2017 蛟川一模）若")] },
      { type: "box", content: [{ type: "question", attrs: { id: "c", number: { mode: "auto" } }, content: [stem("（2014北仑保送）")] }] },
      { type: "questionGroup", attrs: { id: "d", number: { mode: "auto" } }, content: [{ type: "questionMaterial", content: [{ type: "paragraph", content: [{ type: "text", text: "（2019 蛟川一模）如图" }] }] }] }
    ] } };
    expect(liftLeadingCitations(document as never)).toBe(3);
    const [a, b, box, d] = document.content.content as any[];
    expect(a.attrs.citation).toBe("2016慈溪提前批");
    expect(a.content[0].content[0].content[0].text).toBe("点 A 在直线");
    expect(b.attrs.citation).toBe("老师写的");
    expect(b.content[0].content[0].content[0].text).toBe("（2017 蛟川一模）若");
    expect(box.content[0].attrs.citation).toBe("2014北仑保送");
    expect(box.content[0].content[0].content[0].content[0].type).toBe("mathInline");
    expect(d.attrs.citation).toBe("2019 蛟川一模");
    expect(d.content[0].content[0].content[0].text).toBe("如图");
  });
});
