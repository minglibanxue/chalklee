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

  it("take the place of answers ChalkLee AI designed, in its own block or in loose variables", () => {
    const custom = `h2 { color: #c00000; }\n/* chalklee-solutions: custom */\n:root { --design-solution-color: #ad5700; }\n[data-chalklee-region="answer"]::before { content: "【答案】"; }\n/* end chalklee-solutions */`;
    expect(chalkLeeCurrentSolutionPreset(custom)).toBeNull();
    expect(chalkLeeDesignWithSolutionPreset(custom, CHALKLEE_SOLUTION_PRESETS[0])).toBe("h2 { color: #c00000; }");
    const loose = ":root { --design-primary: #ad5700; --design-solution-background: #fff7ed; }\nh2 { color: #c00000; }";
    expect(chalkLeeCurrentSolutionPreset(loose)).toBeNull();
    const standard = chalkLeeDesignWithSolutionPreset(loose, CHALKLEE_SOLUTION_PRESETS[0]);
    expect(standard).toBe(":root { --design-primary: #ad5700; }\nh2 { color: #c00000; }");
    expect(chalkLeeCurrentSolutionPreset(standard)?.id).toBe("standard");
  });

  it("are not claimed for answers a document designs itself", () => {
    expect(chalkLeeCurrentSolutionPreset("[data-chalklee-region=\"answer\"] { color: #0d74ce; }")).toBeNull();
  });
});
