import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE, chalkLeeStyleTableIssues, type ChalkLeeStyleTable } from "@chalklee/format";
import { chalkLeeCurrentParagraphPreset, chalkLeeParagraphPresets } from "./paragraphLooks";

const fonts = CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies;
const sheet = (key: string, look: object): ChalkLeeStyleTable => ({ version: 1, paragraphs: { [key]: { id: key, name: "说明", look } } });

describe("looks for 副标题, 说明 and 引文", () => {
  it("are told apart by what they draw, whatever colours the template has", () => {
    for (const key of ["role.subtitle", "role.note", "role.quote"]) {
      const presets = chalkLeeParagraphPresets(key, ":root { --design-primary: #123456; }", fonts), recoloured = chalkLeeParagraphPresets(key, undefined, fonts);
      for (const preset of presets) {
        const styles = sheet(key, preset.look);
        expect(chalkLeeStyleTableIssues(styles), `${key} ${preset.name}`).toEqual([]);
        expect(chalkLeeCurrentParagraphPreset(styles, key, presets)?.id).toBe(preset.id);
        expect(chalkLeeCurrentParagraphPreset(styles, key, recoloured)?.id).toBe(preset.id);
      }
    }
  });

  it("are none of them once something else is set, and 标准 with nothing set", () => {
    const presets = chalkLeeParagraphPresets("role.note", undefined, fonts);
    expect(chalkLeeCurrentParagraphPreset(undefined, "role.note", presets)?.id).toBe("standard");
    expect(chalkLeeCurrentParagraphPreset(sheet("role.note", { fontSizePt: 9 }), "role.note", presets)).toBeNull();
  });
});
