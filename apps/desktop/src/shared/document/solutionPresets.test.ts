import { describe, expect, it } from "vitest";
import { compileChalkLeeDesign } from "@chalklee/format";
import { CHALKLEE_HEADING_PRESETS, chalkLeeDesignWithHeadingPreset } from "./headingPresets";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeCurrentSolutionPreset, chalkLeeDesignWithSolutionPreset } from "./solutionPresets";

describe("answer and analysis looks", () => {
  it("are all valid document CSS", () => {
    for (const preset of CHALKLEE_SOLUTION_PRESETS) expect(() => compileChalkLeeDesign(chalkLeeDesignWithSolutionPreset("", preset), "scope")).not.toThrow();
  });

  it("take each other's place and leave the rest of the document CSS as it is", () => {
    const own = "h2 { color: #c00000; }";
    const tag = chalkLeeDesignWithSolutionPreset(own, CHALKLEE_SOLUTION_PRESETS[1]);
    expect(chalkLeeCurrentSolutionPreset(tag)?.id).toBe("tag");
    const tint = chalkLeeDesignWithSolutionPreset(tag, CHALKLEE_SOLUTION_PRESETS[2]);
    expect(chalkLeeCurrentSolutionPreset(tint)?.id).toBe("tint");
    expect(tint.match(/chalklee-solutions:/g)).toHaveLength(1);
    expect(chalkLeeDesignWithSolutionPreset(tint, CHALKLEE_SOLUTION_PRESETS[0])).toBe(own);
    expect(chalkLeeCurrentSolutionPreset(own)?.id).toBe("standard");
  });

  it("stay when the headings take another look", () => {
    const tag = chalkLeeDesignWithSolutionPreset("", CHALKLEE_SOLUTION_PRESETS[1]);
    const headings = chalkLeeDesignWithHeadingPreset(tag, CHALKLEE_HEADING_PRESETS[2]);
    expect(chalkLeeCurrentSolutionPreset(headings)?.id).toBe("tag");
  });

  it("are not claimed for answers a document designs itself", () => {
    expect(chalkLeeCurrentSolutionPreset("[data-chalklee-region=\"answer\"] { color: #0d74ce; }")).toBeNull();
  });
});
