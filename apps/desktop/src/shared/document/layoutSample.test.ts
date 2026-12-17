import { describe, expect, it } from "vitest";
import { chalkLeeSchemaErrors, normalizeChalkLeeDocument, validateChalkLeeSemantics, type ChalkLeeBoxStyle } from "@chalklee/format";
import { applyChalkLeeLayout, CHALKLEE_BUILTIN_LAYOUTS, chalkLeeBoxMatchDescription, chalkLeeDocumentBoxStyle, type ChalkLeeLayout } from "./layouts";
import { chalkLeeLayoutFromSampleDocument, chalkLeeLayoutSampleDocument, chalkLeeSampleBoxKeywords, DEFAULT_SAMPLE_BOX_LABEL, isLayoutSamplePath, isValidLayoutSamplePath } from "./layoutSample";
import { createEmptyChalkLeeDocument } from "./newDocument";

describe("a layout's sample paper", () => {
  it("is a valid paper in every built-in layout", () => {
    for (const layout of CHALKLEE_BUILTIN_LAYOUTS) {
      const document = chalkLeeLayoutSampleDocument(layout);
      expect(chalkLeeSchemaErrors(document), layout.name).toEqual([]);
      expect(validateChalkLeeSemantics(normalizeChalkLeeDocument(document), { assets: [] } as never), layout.name).toEqual([]);
    }
  });

  it("gives back the layout it was made in", () => {
    for (const layout of CHALKLEE_BUILTIN_LAYOUTS) {
      const back = chalkLeeLayoutFromSampleDocument(chalkLeeLayoutSampleDocument(layout), layout.name);
      expect(back.design?.css ?? "", layout.name).toBe(layout.design?.css ?? "");
      expect(back.boxStyles ?? {}, layout.name).toEqual(layout.boxStyles ?? {});
      expect(back.boxStyleRef, layout.name).toBe(layout.boxStyleRef);
      expect(back.headerFooter, layout.name).toEqual(layout.headerFooter);
      expect(back.questionNumbering, layout.name).toEqual(layout.questionNumbering);
      expect(back.page, layout.name).toMatchObject(layout.page ?? {});
    }
  });

  it("shows its example and practice as 二类、三类题 in the frames the layout gives those classes, in no box", () => {
    const layout = CHALKLEE_BUILTIN_LAYOUTS.find(item => item.boxStyles?.["box.example"] && item.boxStyles["box.practice"])!;
    const document = chalkLeeLayoutSampleDocument(layout);
    expect(document.content.content.filter(node => node.type === "box" && node.content.some(child => child.type === "question"))).toEqual([]);
    expect(document.content.content.flatMap(node => node.type === "question" && node.attrs.category ? [node.attrs.category] : [])).toEqual([2, 3]);
    expect(document.appearance.styles?.categories).toEqual({ 2: { boxStyleRef: "box.example" }, 3: { boxStyleRef: "box.practice" } });
    // Saved back, the template keeps the frames its classes are drawn in.
    const back = chalkLeeLayoutFromSampleDocument(document, layout.name);
    expect(back.styles?.categories).toEqual({ 2: { boxStyleRef: "box.example" }, 3: { boxStyleRef: "box.practice" } });
    expect(back.boxStyles?.["box.example"]).toEqual(layout.boxStyles!["box.example"]);
  });

  it("saves a restyled preset box and restyled default box so applying the template uses the new looks", () => {
    const layout = CHALKLEE_BUILTIN_LAYOUTS.find(item => item.name === "蓝绿")!;
    const sample = chalkLeeLayoutSampleDocument(layout);
    const stickyStyle: ChalkLeeBoxStyle = {
      backgroundColor: "#fefce8",
      border: { style: "dashed", widthPt: 1, color: "#ca8a04" },
      borderRadiusPt: 6,
      paddingPt: { top: 14, right: 14, bottom: 10, left: 14 },
      frame: { label: "", design: "line", labelPosition: "top-left", labelStyle: "plain", accentColor: "#ca8a04" }
    };
    const doubleStyle: ChalkLeeBoxStyle = {
      border: { style: "solid", widthPt: 1, color: "#111827" },
      borderRadiusPt: 2,
      paddingPt: { top: 16, right: 14, bottom: 10, left: 14 },
      frame: { label: "", design: "double", labelPosition: "top-center", labelStyle: "plain", accentColor: "#111827" }
    };
    // Simulate picking presets in ChalkLeeBoxProperties (empty frame.label, old box.goal still present).
    sample.appearance.boxStyles = { ...sample.appearance.boxStyles, "box.preset-sticky": stickyStyle, "box.preset-double": doubleStyle };
    for (const node of sample.content.content) {
      if (node.type !== "box") continue;
      if (node.attrs.label === "学习目标") node.attrs.styleRef = "box.preset-sticky";
      if (node.attrs.label === DEFAULT_SAMPLE_BOX_LABEL) node.attrs.styleRef = "box.preset-double";
    }
    const saved = chalkLeeLayoutFromSampleDocument(sample, "我的蓝绿");
    const target = createEmptyChalkLeeDocument("测试讲义");
    target.content.content.push(
      { type: "box", attrs: { id: "b1", label: "学习目标" }, content: [{ type: "paragraph", attrs: { id: "p1" }, content: [{ type: "text", text: "目标" }] }] },
      { type: "box", attrs: { id: "b2", label: "背景资料" }, content: [{ type: "paragraph", attrs: { id: "p2" }, content: [{ type: "text", text: "内容" }] }] }
    );
    const applied = applyChalkLeeLayout(target, saved);
    const goalBox = applied.content.content.find(node => node.type === "box" && node.attrs.id === "b1")!;
    const otherBox = applied.content.content.find(node => node.type === "box" && node.attrs.id === "b2")!;
    expect(chalkLeeDocumentBoxStyle(applied.appearance, goalBox.type === "box" ? goalBox.attrs.styleRef : undefined).backgroundColor).toBe("#fefce8");
    expect(chalkLeeDocumentBoxStyle(applied.appearance, otherBox.type === "box" ? otherBox.attrs.styleRef : undefined).frame?.design).toBe("double");
  });

  it("shows custom box types on the sample paper, preserves them on save, and drops deleted box types", () => {
    const customStyle: ChalkLeeBoxStyle = {
      backgroundColor: "#ecfeff",
      border: { style: "solid", widthPt: 1, color: "#0891b2" },
      borderRadiusPt: 4,
      paddingPt: { top: 14, right: 14, bottom: 10, left: 14 },
      frame: { label: "实验步骤", design: "line", labelPosition: "top-left", labelStyle: "filled", accentColor: "#0891b2" }
    };
    const base = CHALKLEE_BUILTIN_LAYOUTS.find(item => item.name === "蓝绿")!;
    const withCustom: ChalkLeeLayout = { ...base, name: "物理讲义", boxStyles: { ...base.boxStyles, "box.custom": customStyle } };
    const sample = chalkLeeLayoutSampleDocument(withCustom);
    expect(sample.content.content.some(node => node.type === "box" && node.attrs.label === "实验步骤")).toBe(true);
    // Delete 方法总结 from the sample paper.
    sample.content.content = sample.content.content.filter(node => !(node.type === "box" && node.attrs.label === "方法总结"));
    const saved = chalkLeeLayoutFromSampleDocument(sample, "物理讲义");
    expect(Object.values(saved.boxStyles ?? {}).some(style => style.frame?.label === "实验步骤")).toBe(true);
    expect(Object.values(saved.boxStyles ?? {}).some(style => style.frame?.label === "方法总结")).toBe(false);
  });

  it("describes the matching rules of the default, the common and a template's own framed types", () => {
    expect(chalkLeeBoxMatchDescription(DEFAULT_SAMPLE_BOX_LABEL, true)).toContain("默认用这个样式");
    expect(chalkLeeBoxMatchDescription("注意")).toContain("易错");
    expect(chalkLeeBoxMatchDescription("背景资料")).toBe("套用模板时，标题为“背景资料”的框自动使用");
    expect(chalkLeeBoxMatchDescription("实验步骤", false, [])).toBe("套用模板时，标题为“实验步骤”的框自动使用");
    expect(chalkLeeBoxMatchDescription("背景资料", false, ["阅读", "链接"])).toBe("套用模板时，标题为“背景资料”或含阅读、链接的框自动使用");
  });

  it("saves, reloads and applies custom matching keywords, including clearing built-in keywords", () => {
    const base = CHALKLEE_BUILTIN_LAYOUTS.find(item => item.name === "蓝绿")!;
    const labStyle: ChalkLeeBoxStyle = {
      backgroundColor: "#ecfeff",
      border: { style: "solid", widthPt: 1, color: "#0891b2" },
      borderRadiusPt: 4,
      paddingPt: { top: 14, right: 14, bottom: 10, left: 14 },
      frame: { label: "实验探究", design: "line", labelPosition: "top-left", labelStyle: "filled", accentColor: "#0891b2" }
    };
    const withLab: ChalkLeeLayout = {
      ...base,
      name: "物理讲义",
      boxStyles: { ...base.boxStyles, "box.custom": labStyle },
      boxKeywords: { "box.custom": ["实验", "现象", "器材"], "box.note": [] }
    };
    const sample = chalkLeeLayoutSampleDocument(withLab);
    const loadedKeywords = chalkLeeSampleBoxKeywords(sample, withLab);
    const saved = chalkLeeLayoutFromSampleDocument(sample, "物理讲义", { boxKeywordsById: loadedKeywords });
    expect(saved.boxKeywords).toEqual({ "box.custom": ["实验", "现象", "器材"], "box.note": [] });

    const doc = createEmptyChalkLeeDocument("物理课");
    doc.content.content.push(
      { type: "box", attrs: { id: "b1", label: "实验现象记录" }, content: [{ type: "paragraph", attrs: { id: "p1" }, content: [{ type: "text", text: "气泡" }] }] },
      { type: "box", attrs: { id: "b2", label: "易错提醒" }, content: [{ type: "paragraph", attrs: { id: "p2" }, content: [{ type: "text", text: "注意单位" }] }] },
      { type: "box", attrs: { id: "b3", label: "注意" }, content: [{ type: "paragraph", attrs: { id: "p3" }, content: [{ type: "text", text: "同名仍匹配" }] }] }
    );
    const applied = applyChalkLeeLayout(doc, saved);
    const styleOf = (id: string) => {
      const node = applied.content.content.find(item => item.type === "box" && item.attrs.id === id);
      return chalkLeeDocumentBoxStyle(applied.appearance, node?.type === "box" ? node.attrs.styleRef : undefined);
    };
    // Custom keyword matches 实验现象记录 -> labStyle
    expect(styleOf("b1").backgroundColor).toBe("#ecfeff");
    // box.note cleared its keywords -> 易错提醒 falls back to default box (blue tint), while exact 注意 still matches orange
    expect(styleOf("b2").backgroundColor).toBe("#eef4fb");
    expect(styleOf("b3").backgroundColor).toBe("#fff5e9");
  });

  it("recognizes valid layout sample paths", () => {
    expect(isLayoutSamplePath("chalklee:layout-sample/11111111-2222-4333-8444-555555555555")).toBe(true);
    expect(isValidLayoutSamplePath("chalklee:layout-sample/11111111-2222-4333-8444-555555555555")).toBe(true);
    expect(isValidLayoutSamplePath("chalklee:layout-sample/not-a-uuid")).toBe(false);
    expect(isLayoutSamplePath("/workspace/a.chalklee")).toBe(false);
  });
});
