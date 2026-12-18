import { describe, expect, it } from "vitest";
import { chalkLeeDesignHeadingLevelRules, chalkLeeDesignHeadingsId } from "@chalklee/format";
import {
  CHALKLEE_HEADING_PRESETS, chalkLeeCurrentHeadingLevelPreset, chalkLeeCurrentHeadingPreset, chalkLeeDesignWithHeadingLevelLook,
  chalkLeeDesignWithHeadingLevelPreset, chalkLeeDesignWithHeadingPreset, chalkLeeHeadingLevelPresets
} from "./headingPresets";

const preset = (id: string) => CHALKLEE_HEADING_PRESETS.find(item => item.id === id)!;
const look = (level: number, name: string) => chalkLeeHeadingLevelPresets(level).find(item => item.name === name)!;

describe("a look for one level of headings", () => {
  it("names a look for every level of every preset, and no two looks of a level alike", () => {
    for (const level of [1, 2, 3, 4]) {
      const looks = chalkLeeHeadingLevelPresets(level);
      expect(new Set(looks.map(item => chalkLeeDesignHeadingLevelRules(item.css, level))).size).toBe(looks.length);
      for (const each of CHALKLEE_HEADING_PRESETS) {
        expect(chalkLeeCurrentHeadingLevelPreset(chalkLeeDesignWithHeadingPreset("", each), level), `${each.name} 的标题 ${level}`).not.toBeNull();
      }
    }
    expect(chalkLeeHeadingLevelPresets(5)).toEqual([]);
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
});
