import { describe, expect, it } from "vitest";
import { applyChalkLeeLayout, CHALKLEE_BUILTIN_LAYOUTS, type ChalkLeeLayout } from "./layouts";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { CHALKLEE_BOX_PRESETS } from "./boxPresets";
import { CHALKLEE_PALETTES, chalkLeeColorOf, chalkLeeCustomPalette, chalkLeeCustomPaletteColours, chalkLeeDocumentInPalette, chalkLeeDocumentPalette, chalkLeeInColour, chalkLeeShippedInPalette, chalkLeeLookHasColours, chalkLeeMainColour, chalkLeeLookInPalette, chalkLeeLookPalette, chalkLeeLookRecoloured, chalkLeePaletteById, chalkLeePaletteNamed, chalkLeePaletteOf, chalkLeePalettesForTemplate, chalkLeeTemplateInPalette } from "./palettes";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeDesignWithSolutionPreset } from "./solutionPresets";

const layout = (name: string) => CHALKLEE_BUILTIN_LAYOUTS.find(item => item.name === name)!;
const palette = (name: string) => CHALKLEE_PALETTES.find(item => item.name === name)!;
const coloured = CHALKLEE_BUILTIN_LAYOUTS.filter(chalkLeeLookHasColours);

describe("palettes", () => {
  it("draws a preset frame put in a document in the document's colours, and leaves it as shipped where it has none", () => {
    const card = CHALKLEE_BOX_PRESETS.find(preset => preset.name === "知识卡")!.style;
    const orange = palette("橙"), css = chalkLeeLookInPalette(layout("胶囊"), orange).design!.css;
    expect(chalkLeeDocumentPalette(css)?.id).toBe("orange");
    const drawn = chalkLeeShippedInPalette(card, chalkLeeDocumentPalette(css));
    expect(drawn).toMatchObject({ border: { color: orange.primary.line }, frame: { accentColor: orange.primary.strong }, backgroundColor: orange.primary.faint });
    expect(drawn.name).toBe("知识卡");
    expect(chalkLeeDocumentPalette(undefined)).toBeNull();
    expect(chalkLeeShippedInPalette(card, null)).toBe(card);
  });

  it("gives every template the palette's colours, its title, boxes, numbers and running lines alike", () => {
    const look = chalkLeeLookInPalette(layout("胶囊"), palette("紫"));
    expect(look.design!.css).toContain("--design-primary: #5c4996; --design-secondary: #24768a; --design-soft: #f2f0fa");
    expect(look.questionNumbering?.color).toBe("#5c4996");
    expect(look.headerFooter?.header?.style).toMatchObject({ color: "#5c4996", rule: { color: "#c0b5df" } });
    expect(look.boxStyles!["box.goal"]).toMatchObject({ border: { color: "#c0b5df" }, backgroundColor: "#f8f7fd", frame: { label: "学习目标", accentColor: "#5c4996" } });
    expect(look.boxStyles!["box.method"].frame?.accentColor).toBe("#24768a");
    expect(JSON.stringify(look)).not.toMatch(/#1b6ec2|#157c7c/);
  });

  it("leaves what warns red, and the greys as they are", () => {
    const sky = layout("胶囊"), look = chalkLeeLookInPalette(sky, palette("青"));
    expect(look.boxStyles!["box.note"]).toEqual(sky.boxStyles!["box.note"]);
    expect(look.design!.css).toContain(`[data-role="subtitle"] { text-align: center; color: #4b5563;`);
    expect(chalkLeeLookInPalette(layout("端正"), palette("绿")).design!.css).toContain(`[data-role="subtitle"] { text-align: center; color: #4b5563;`);
    // Also in a look that is red itself and was changed since, so it is recoloured rule by rule.
    const red = chalkLeeLookInPalette(sky, palette("朱红"));
    const changed = { ...red, design: { css: chalkLeeDesignWithSolutionPreset(`${red.design!.css}\nh3 { letter-spacing: 1pt; }`, CHALKLEE_SOLUTION_PRESETS.find(item => item.id === "red")!) } };
    expect(chalkLeeLookRecoloured(changed, palette("绿"), sky).design!.css).toContain("#c43038");
  });

  it("sets 注意 apart from the rest in every template and palette", () => {
    const away = (left: string, right: string) => {
      const [a, b] = [left, right].map(hex => { const { chroma, hue } = chalkLeeColorOf(hex), at = hue * Math.PI / 180; return [chroma * Math.cos(at), chroma * Math.sin(at)]; });
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    };
    for (const item of coloured) {
      // A black-and-white template tells 注意 by its line, not its colour.
      const note = item.boxStyles?.["box.note"]?.frame?.accentColor;
      if (!note || chalkLeeColorOf(note).chroma < .05) continue;
      for (const next of CHALKLEE_PALETTES) {
        const accent = chalkLeeLookInPalette(item, next).boxStyles!["box.note"].frame!.accentColor!, name = `${item.name} ${next.name}`;
        if (item.boxStyles!["box.goal"].frame!.accentColor === next.primary.strong) continue;
        expect(Math.min(away(accent, next.primary.strong), away(accent, next.secondary.strong)), name).toBeGreaterThan(.085);
      }
    }
  });

  it("leaves no third colour of the template's own behind, and draws two shades of one colour in two shades of the new", () => {
    for (const name of ["色带", "胶囊"]) {
      const look = chalkLeeLookInPalette(layout(name), palette("玫红"));
      expect(Object.values(look.styles!.categories!).map(kind => kind.color).filter(Boolean).pop()).toBe("#69468c");
      expect(look.boxStyles!["box.method"].frame!.accentColor).toBe("#69468c");
    }
    const band = chalkLeeLookInPalette(layout("色带"), palette("藏青")), goal = chalkLeeColorOf(band.boxStyles!["box.goal"].frame!.accentColor!), own = chalkLeeColorOf("#1d3557");
    expect(Math.abs(goal.hue - own.hue)).toBeLessThan(12);
    expect(goal.light).toBeGreaterThan(own.light + .1);
    expect(goal.light).toBeLessThan(.67);
  });

  it("gives a black-and-white template colour, and one ink to any", () => {
    expect(JSON.stringify(chalkLeeLookInPalette(layout("线框"), palette("藏青")))).not.toContain("#111111");
    for (const item of coloured) {
      const look = chalkLeeLookInPalette(item, palette("墨"));
      const { "box.note": _note, ...boxes } = look.boxStyles ?? {};
      for (const hex of JSON.stringify([look.headerFooter, look.questionNumbering, boxes]).match(/#[0-9a-f]{6}/g) ?? []) expect(chalkLeeColorOf(hex).chroma, `${item.name} ${hex}`).toBeLessThan(.04);
    }
  });

  it("draws a document's contents page in its new colours, as its template's", () => {
    const tabs = layout("页签"), green = palette("绿");
    expect(chalkLeeLookInPalette(tabs, green).tableOfContentsStyle).toEqual({ accentColor: green.primary.strong, leader: "line" });
    const document = applyChalkLeeLayout(createEmptyChalkLeeDocument("讲义"), tabs);
    document.appearance.tableOfContents = { levels: 3, style: tabs.tableOfContentsStyle };
    const recoloured = chalkLeeDocumentInPalette(document, green, tabs).appearance.tableOfContents;
    expect(recoloured).toEqual({ levels: 3, style: { accentColor: green.primary.strong, leader: "line" } });
  });

  it("comes back to the template's own colours however many palettes were tried", () => {
    for (const item of coloured) {
      let look: Parameters<typeof chalkLeeLookRecoloured>[0] = item;
      for (const next of [...CHALKLEE_PALETTES, chalkLeeCustomPalette("#7a1fa2")!]) look = chalkLeeLookRecoloured(look, next, item);
      expect(chalkLeePaletteOf(look.design!.css)?.id).toBe("#7a1fa2");
      expect({ ...item, ...chalkLeeLookRecoloured(look, null, item) }).toEqual(item);
    }
  });

  it("keeps what the teacher changed since, in the new colours", () => {
    const sky = layout("胶囊");
    const changed: ChalkLeeLayout = { ...sky, boxStyles: { ...sky.boxStyles, "box.goal": { ...sky.boxStyles!["box.goal"], paddingPt: { top: 1, right: 1, bottom: 1, left: 1 } } },
      styles: { version: 1, paragraphs: { "q.stem": { id: "q.stem", name: "题干", look: { color: "#1b6ec2" } }, "q.option": { id: "q.option", name: "选项", look: { color: "#3250a0" } } } } };
    const green = chalkLeeLookRecoloured(changed, palette("绿"), sky);
    expect(green.boxStyles!["box.goal"]).toMatchObject({ paddingPt: { top: 1 }, backgroundColor: "#f5fbf8", frame: { accentColor: "#23704b" } });
    expect(green.styles!.paragraphs["q.stem"].look.color).toBe("#23704b");
    // A colour of their own that the look never had stays theirs.
    expect(green.styles!.paragraphs["q.option"].look.color).toBe("#3250a0");
    expect(chalkLeeLookRecoloured(green, null, sky).boxStyles!["box.goal"]).toMatchObject({ paddingPt: { top: 1 }, frame: { accentColor: "#1b6ec2" } });
  });

  it("draws a template saved in a palette in it, and in no other until chosen", () => {
    const own = { ...layout("色带"), ...chalkLeeLookInPalette(layout("色带"), palette("玫红")), name: "我的" };
    expect(chalkLeeTemplateInPalette(own, palette("玫红"))).toBe(own);
    expect(chalkLeePaletteOf(chalkLeeTemplateInPalette(own, palette("青")).design!.css)?.name).toBe("青");
    const document = applyChalkLeeLayout(createEmptyChalkLeeDocument("讲义"), chalkLeeTemplateInPalette(own, palette("青")));
    const back = chalkLeeLookRecoloured(document.appearance, null, own);
    expect(back.design!.css).toBe(own.design!.css);
    expect(back.boxStyles).toEqual(own.boxStyles);
  });

  it("makes a palette of any colour, dark enough for white words", () => {
    expect(chalkLeeCustomPalette("red")).toBeNull();
    const yellow = chalkLeePaletteById("#ffe629")!;
    expect(chalkLeeColorOf(yellow.primary.strong).light).toBeLessThan(.67);
    expect(chalkLeeColorOf(yellow.primary.soft).light).toBeGreaterThan(.93);
  });

  it("draws shapes on the page in just the colour chosen, however pale", () => {
    expect(chalkLeeCustomPalette("#ed9043", { exact: true })?.primary.strong).toBe("#ed9043");
    expect(chalkLeeLookPalette(":root { --design-primary: #ed9043; }", { exact: true }).primary.strong).toBe("#ed9043");
    expect(chalkLeeCustomPalette("#ed9043")?.primary.strong).not.toBe("#ed9043");
  });

  it("makes a palette of two colours of the teacher's own, and reads it back from the look", () => {
    const two = chalkLeeCustomPalette("#8A1538-#e8a317")!;
    expect(two.id).toBe("#8a1538-#e8a317");
    expect(two.primary.strong).toBe("#8a1538");
    // White words go on the second too, so a pale one is deepened like the first.
    expect(chalkLeeColorOf(two.secondary.strong).light).toBeLessThan(.67);
    expect(chalkLeeColorOf(two.secondary.strong).hue).toBeCloseTo(chalkLeeColorOf("#e8a317").hue, -1);
    expect(chalkLeeCustomPaletteColours(two.id)).toEqual({ primary: "#8a1538", secondary: "#e8a317" });
    expect(chalkLeeCustomPaletteColours("#8a1538")).toEqual({ primary: "#8a1538", secondary: null });
    const own = CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === "斜标")!;
    const painted = chalkLeeTemplateInPalette(own, two);
    expect(chalkLeePaletteOf(painted.design!.css)?.id).toBe(two.id);
    expect(painted.design!.css).toContain(two.secondary.strong);
    expect(chalkLeePaletteNamed("#8a1538 和 #e8a317")?.id).toBe(two.id);
    expect(chalkLeePaletteNamed("#8a1538-#e8a317-#000000")).toBeNull();
  });

  it("draws one kind's look in a colour of its own, leaving black, greys and other hues", () => {
    const style = { border: { color: "#1f2d5c", widthPt: 1, style: "solid" }, background: "#eef1f8", frame: { label: "例", accentColor: "#1f2d5c", textColor: "#111111", warnColor: "#cc4e00" } };
    expect(chalkLeeMainColour(style)).toBe("#1f2d5c");
    const red = chalkLeeInColour(style, "#ce2c31");
    expect(red.border.color).toBe("#ce2c31");
    expect(red.frame.accentColor).toBe("#ce2c31");
    // Its tint becomes the new colour's, and what is not of its colour stays.
    expect(Math.abs(chalkLeeColorOf(red.background).hue - chalkLeeColorOf("#ce2c31").hue)).toBeLessThan(12);
    expect(chalkLeeColorOf(red.background).light).toBeGreaterThan(.9);
    expect(red.frame.textColor).toBe("#111111");
    expect(red.frame.warnColor).toBe("#cc4e00");
    expect(red.frame.label).toBe("例");
    expect(chalkLeeMainColour({ color: "#60646c", rule: { color: "#111111" } })).toBeNull();
  });

  it("recolours a look ChalkLee AI wrote without naming its colours", () => {
    const look = chalkLeeLookInPalette({ design: { css: "h1 { color: #1565c0; } h2 { color: #1565c0; border-color: rgba(21, 101, 192, .4); background: #e3f2fd; } p { color: #333333; }" } }, palette("绿"));
    expect(look.design!.css).toContain("h1 { color: #23704b; } h2 { color: #23704b; border-color: rgba(35, 112, 75, .4); background: #ebf6f0; } p { color: #333333; }");
  });

  it("recolours inline SVG data-URL hex colours and page decorations on illustrated templates", () => {
    const green = palette("绿");
    const starlight = layout("星辉");
    const painted = chalkLeeLookInPalette(starlight, green);
    expect(painted.design!.css).toContain(green.primary.strong.replace("#", "%23"));
    expect(painted.design!.css).not.toContain("%231b467a");
    expect(painted.pageDecorations![0].svg).toContain(green.primary.strong);
    expect(painted.pageDecorations![0].svg).not.toContain("#1b467a");
  });

  it("offers tailored curated palettes for illustrated and minimal templates and round-trips every one cleanly", () => {
    for (const name of ["星辉", "青绿", "浮金", "森屿", "晴空", "紫藤"]) {
      const item = layout(name);
      const list = chalkLeePalettesForTemplate(name);
      expect(list.length).toBe(5);
      expect(list.at(-1)?.id).toBe("ink");
      let look: Parameters<typeof chalkLeeLookRecoloured>[0] = item;
      for (const next of list) {
        expect(chalkLeePaletteById(next.id)).toEqual(next);
        expect(chalkLeeColorOf(next.primary.strong).light, `${name} ${next.name}`).toBeLessThan(.66);
        look = chalkLeeLookRecoloured(look, next, item);
        expect(chalkLeePaletteOf(look.design!.css)?.id).toBe(next.id);
      }
      expect({ ...item, ...chalkLeeLookRecoloured(look, null, item) }).toEqual(item);
    }
    expect(chalkLeePalettesForTemplate("端正").map(item => item.id)).toEqual(["navy", "green", "red", "brown", "indigo"]);
    expect(chalkLeePalettesForTemplate("胶囊")).toBe(CHALKLEE_PALETTES);
  });
});
