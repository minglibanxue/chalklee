import { describe, expect, it } from "vitest";
import { chalkLeeDesignHeadingLevelRules, chalkLeeDesignHeadingsId } from "@chalklee/format";
import {
  CHALKLEE_HEADING_PRESETS, chalkLeeCurrentHeadingLevelPreset, chalkLeeCurrentHeadingPreset, chalkLeeDesignWithHeadingLevelLook,
  chalkLeeDesignWithHeadingLevelColour, chalkLeeDesignWithHeadingLevelPreset, chalkLeeDesignWithHeadingPreset, chalkLeeHeadingLevelColour,
  chalkLeeHeadingLevelPresets
} from "./headingPresets";
import { chalkLeeColourVariables } from "./palettes";

const preset = (id: string) => CHALKLEE_HEADING_PRESETS.find(item => item.id === id)!;
const look = (level: number, name: string) => chalkLeeHeadingLevelPresets(level).find(item => item.name === name)!;

describe("a look for one level of headings", () => {
  it("names a look for every level of every preset, and no two looks of a level alike", () => {
    for (const level of [1, 2, 3, 4, 5, 6]) {
      const looks = chalkLeeHeadingLevelPresets(level);
      expect(new Set(looks.map(item => chalkLeeDesignHeadingLevelRules(item.css, level))).size).toBe(looks.length);
      for (const each of CHALKLEE_HEADING_PRESETS) {
        expect(chalkLeeCurrentHeadingLevelPreset(chalkLeeDesignWithHeadingPreset("", each), level), `${each.name} 的标题 ${level}`).not.toBeNull();
      }
    }
    // No set draws the two lowest levels: theirs are 标题 3's, smaller.
    expect(chalkLeeDesignHeadingLevelRules(look(6, "楷体").css, 6)).toContain("font-size: 10pt");
  });

  it("changes the one level and keeps the set's name only while every level is the set's", () => {
    const capsule = chalkLeeDesignWithHeadingPreset(":root { --design-primary: #123456; }", preset("capsule"));
    const mixed = chalkLeeDesignWithHeadingLevelPreset(capsule, look(1, "圆框"));
    expect(chalkLeeCurrentHeadingLevelPreset(mixed, 1)?.name).toBe("圆框");
    expect(chalkLeeCurrentHeadingLevelPreset(mixed, 2)?.name).toBe("胶囊");
    expect(chalkLeeCurrentHeadingPreset(mixed)).toBeNull();
    expect(mixed).toContain("--design-primary: #123456");
    const back = chalkLeeDesignWithHeadingLevelPreset(mixed, look(1, "胶囊"));
    expect(chalkLeeCurrentHeadingPreset(back)?.id).toBe("capsule");
  });

  it("takes the place of formatting given to the level's headings by hand", () => {
    const red = chalkLeeDesignWithHeadingLevelLook("", 2, { color: "#ff0000" });
    expect(chalkLeeCurrentHeadingLevelPreset(red, 2)).toBeNull();
    const band = chalkLeeDesignWithHeadingLevelPreset(red, look(2, "色带"));
    expect(band).not.toMatch(/chalklee-heading-level|#ff0000/);
    expect(chalkLeeCurrentHeadingLevelPreset(band, 2)?.name).toBe("色带");
    expect(chalkLeeDesignWithHeadingLevelPreset(band, look(2, "标准"))).toBe("");
    expect(chalkLeeDesignHeadingsId(band)).toBe("custom");
  });

  it("brings numbering and printed backgrounds with the looks that need them", () => {
    expect(look(2, "箭头")).toMatchObject({ numbered: true, needsBackground: true });
    expect(look(1, "圆框")).toMatchObject({ numbered: false, needsBackground: false });
    expect(look(1, "胶囊").needsBackground).toBe(true);
  });

  it("gives a level a colour of its own that stays through other looks, and is no part of the look", () => {
    let css = chalkLeeDesignWithHeadingPreset("", preset("band"));
    css = chalkLeeDesignWithHeadingLevelColour(css, 2, chalkLeeColourVariables("#ce2c31"));
    expect(chalkLeeHeadingLevelColour(css, 2)).toBe("#ce2c31");
    expect(chalkLeeHeadingLevelColour(css, 3)).toBeNull();
    // Still the look it was, for the level and for the whole set.
    expect(chalkLeeCurrentHeadingLevelPreset(css, 2)?.name).toBe("色带");
    expect(chalkLeeCurrentHeadingPreset(css)?.id).toBe("band");
    // Another look for the level, or for every heading, keeps it.
    css = chalkLeeDesignWithHeadingLevelPreset(css, look(2, "胶囊"));
    expect(chalkLeeCurrentHeadingLevelPreset(css, 2)?.name).toBe("胶囊");
    expect(chalkLeeHeadingLevelColour(css, 2)).toBe("#ce2c31");
    css = chalkLeeDesignWithHeadingPreset(css, preset("tag"));
    expect(chalkLeeHeadingLevelColour(css, 2)).toBe("#ce2c31");
    // The layout's colour again.
    css = chalkLeeDesignWithHeadingLevelColour(css, 2, null);
    expect(chalkLeeHeadingLevelColour(css, 2)).toBeNull();
    expect(css.trimEnd()).toBe(chalkLeeDesignWithHeadingPreset("", preset("tag")).trimEnd());
    // Nothing but colours goes into the block.
    expect(chalkLeeDesignWithHeadingLevelColour("", 2, "color: red } body { display: none")).toBe("");
  });
});
