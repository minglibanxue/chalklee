import { describe, expect, it } from "vitest";
import { CHALKLEE_BOX_PRESETS } from "../document/boxPresets";
import { createEmptyChalkLeeDocument } from "../document/newDocument";
import { patchAgentDesign } from "./design";

const grid = CHALKLEE_BOX_PRESETS.find(preset => preset.id === "grid")!;
const document = () => {
  const value = createEmptyChalkLeeDocument("盒子");
  value.content.content = [{ type: "box", attrs: { id: "box_1", label: "定义" }, content: [{ type: "paragraph", attrs: { id: "p_1" } }] }] as never;
  return value;
};

describe("box styles written by ChalkLee AI", () => {
  it("keep their own decoration CSS and name", () => {
    const style = { name: "树叶便签", backgroundColor: "#f1f8e9", css: "[data-chalklee-box] > [data-chalklee-frame-decoration]::before { content: \"\"; position: absolute; top: -6pt; left: 12pt; width: 40pt; height: 12pt; background: #c5e1a5; }" };
    const next = patchAgentDesign(document(), { boxStyles: { "box.leaf": style } });
    expect(next.appearance.boxStyles?.["box.leaf"]).toEqual(style);
  });

  it("refuse CSS that breaks the rules, naming the style", () => {
    expect(() => patchAgentDesign(document(), { boxStyles: { "box.web": { css: "[data-chalklee-box] { background: url(https://example.com/a.png); }" } } }))
      .toThrow("框样式 box.web 的 css");
    expect(() => patchAgentDesign(document(), { boxStyles: { "box.loose": { css: "p { color: red; }" } } })).toThrow("[data-chalklee-box]");
  });

  it("take a preset by name", () => {
    const preset = patchAgentDesign(document(), { boxStyles: { "box.preset-grid": "方格纸" } });
    expect(preset.appearance.boxStyles?.["box.preset-grid"]).toEqual(grid.style);
    expect(() => patchAgentDesign(document(), { boxStyles: { "box.x": "好看一点" } })).toThrow("不是预设样式名");
  });
});

describe("cover by ChalkLee AI", () => {
  it("adds a cover in a preset look by name, keeps the margins, and removes it", () => {
    const covered = patchAgentDesign(document(), { cover: { subtitle: "第一章", style: "深色" } });
    expect(covered.appearance.cover?.subtitle).toBe("第一章");
    expect(covered.appearance.cover?.style?.titleColor).toBe("#ffffff");
    expect(covered.appearance.page).toEqual(document().appearance.page);
    expect(patchAgentDesign(covered, { cover: null }).appearance.cover).toBeUndefined();
    expect(() => patchAgentDesign(document(), { cover: { style: "好看一点" } })).toThrow("不是预设名");
  });

  it("adds a contents in a preset look by name and removes it", () => {
    const listed = patchAgentDesign(document(), { tableOfContents: { levels: 3, style: "蓝色" } });
    expect(listed.appearance.tableOfContents).toEqual({ levels: 3, style: { accentColor: "#0d74ce" } });
    expect(patchAgentDesign(listed, { tableOfContents: null }).appearance.tableOfContents).toBeUndefined();
    expect(() => patchAgentDesign(document(), { tableOfContents: { style: "好看一点" } })).toThrow("不是预设名");
  });

  it("gives a contents added without a look of its own the look of the document's template, one of the teacher's too", () => {
    const template = { name: "方格本", tableOfContentsStyle: { titleLook: "blocks" as const, leader: "dots" as const } };
    expect(patchAgentDesign(document(), { tableOfContents: {}, template }).appearance.tableOfContents).toEqual({ style: template.tableOfContentsStyle });
    expect(patchAgentDesign(document(), { tableOfContents: { style: "蓝色" }, template }).appearance.tableOfContents).toEqual({ style: { accentColor: "#0d74ce" } });
  });
});

describe("body appearance by ChalkLee AI", () => {
  it("sets body Chinese/Latin faces, size and line height, clears conflicting :root CSS, and resets faces on null", () => {
    const base = document();
    base.appearance.design = { name: "橙色", css: ":root { --design-primary: #e8710a; line-height: 1.65 !important; font-size: 11pt; }" };
    const updated = patchAgentDesign(base, { body: { chineseFont: "楷体", fontSizePt: 16, lineHeight: 1.9, paragraphSpaceAfterPt: 6 } });
    expect(updated.appearance.body.fontFamilies).toEqual(["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", "serif"]);
    expect(updated.appearance.body).toMatchObject({ fontSizePt: 16, lineHeight: 1.9, paragraphSpaceAfterPt: 6 });
    expect(updated.appearance.design?.css).toContain("--design-primary: #e8710a");
    expect(updated.appearance.design?.css).not.toMatch(/line-height|font-size/);

    const withTimes = patchAgentDesign(updated, { body: { latinFont: "Times New Roman", chineseFont: "宋体" } });
    expect(withTimes.appearance.body.fontFamilies).toEqual(["Times New Roman", "Times", "Songti SC", "STSong", "SimSun", "Noto Serif SC", "serif"]);

    const same = patchAgentDesign(updated, { body: { latinFont: "与中文字体相同" } });
    expect(same.appearance.body.fontFamilies).toEqual(["ChalkLee Same As Chinese", "Kaiti SC", "KaiTi", "STKaiti", "serif"]);
    expect(() => patchAgentDesign(updated, { body: { latinFont: "楷体" } })).toThrow("与中文字体相同");

    const reset = patchAgentDesign(withTimes, { body: { latinFont: null, chineseFont: null, paragraphSpaceAfterPt: 0 } });
    expect(reset.appearance.body.fontFamilies).toEqual(["Times New Roman", "Songti SC", "SimSun", "Noto Serif SC", "serif"]);
    expect(reset.appearance.body.paragraphSpaceAfterPt).toBeUndefined();
  });
});

describe("paragraph styles and classes by ChalkLee AI", () => {
  it("write a kind's look as 排版 does, take fields off and reset it", () => {
    const red = patchAgentDesign(document(), { paragraphStyles: { h2: { color: "#c62828", fontWeight: "bold" }, "q.2.answer": { color: "#1565c0" } } });
    expect(red.appearance.styles?.paragraphs.h2).toEqual({ id: "h2", name: "标题 1", look: { color: "#c62828", fontWeight: "bold" } });
    expect(red.appearance.styles?.paragraphs["q.2.answer"]?.look).toEqual({ color: "#1565c0" });
    const plain = patchAgentDesign(red, { paragraphStyles: { h2: { color: null } } });
    expect(plain.appearance.styles?.paragraphs.h2?.look).toEqual({ fontWeight: "bold" });
    const reset = patchAgentDesign(plain, { paragraphStyles: { h2: null, "q.2.answer": null } });
    expect(reset.appearance.styles).toBeUndefined();
    expect(() => patchAgentDesign(document(), { paragraphStyles: { title: { color: "#000000" } } })).toThrow("不是能设样式的段落");
  });

  it("number a class and frame its questions, by a preset or a style of their own", () => {
    const framed = patchAgentDesign(document(), { classes: { "2": { label: "变式", brackets: true, frame: "方格纸" } } });
    const numbering = framed.appearance.styles?.categories?.["2"];
    expect(numbering).toMatchObject({ label: "变式", brackets: true, boxStyleRef: "box.class-2" });
    expect(framed.appearance.boxStyles?.["box.class-2"]).toEqual(grid.style);
    const unframed = patchAgentDesign(framed, { classes: { "2": { frame: null } } });
    expect(unframed.appearance.styles?.categories?.["2"]?.boxStyleRef).toBeUndefined();
    expect(() => patchAgentDesign(document(), { classes: { "0": { label: "例" } } })).toThrow("1 至 20");
  });
});
