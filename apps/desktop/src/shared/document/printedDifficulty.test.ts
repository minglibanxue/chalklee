import { describe, expect, it } from "vitest";
import { chalkLeeSchemaErrors } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { chalkLeeDifficultyStyleSettled, printedDifficulty } from "./printedDifficulty";
import { chalkLeeTint } from "./colorTint";
import { chalkLeeEditorLayout, withChalkLeeEditorLayout } from "../../renderer/src/editor/layoutAppearance";

describe("printed difficulty", () => {
  it("prints each look, out of five where it counts", () => {
    expect(["stars", "rated", "dots", "meter", "words", "tag"].map(look => printedDifficulty("medium", look as never)))
      .toEqual(["★★★", "★★★☆☆", "●●●○○", "■■■□□", "〔中档〕", "中档"]);
    expect(printedDifficulty("very-hard", "rated")).toBe("★★★★★");
    expect(printedDifficulty(null, "words")).toBeNull();
  });

  it("keeps a style only where it differs from black stars, and keeps it through the editor", () => {
    expect(chalkLeeDifficultyStyleSettled({ look: "stars" })).toBeUndefined();
    expect(chalkLeeDifficultyStyleSettled({ look: "nope" as never, color: "red" })).toBeUndefined();
    expect(chalkLeeDifficultyStyleSettled({ look: "tag", color: "#B91C1C" })).toEqual({ look: "tag", color: "#b91c1c" });
    // Coloured by difficulty, its one colour has no part.
    expect(chalkLeeDifficultyStyleSettled({ look: "meter", color: "#B91C1C", colorBy: "level" })).toEqual({ look: "meter", colorBy: "level" });
    expect(chalkLeeDifficultyStyleSettled({ colorBy: "rainbow" as never })).toBeUndefined();
    expect(chalkLeeTint("#e5484d", .2)).toBe("#fadadb");
    const document = createEmptyChalkLeeDocument("难度");
    document.appearance.difficultyStyle = { look: "meter", colorBy: "level" };
    expect(chalkLeeSchemaErrors(document)).toEqual([]);
    expect(withChalkLeeEditorLayout(document, chalkLeeEditorLayout(document)).appearance.difficultyStyle).toEqual({ look: "meter", colorBy: "level" });
    document.appearance.difficultyStyle = { look: "dots", color: "#b91c1c" };
    expect(chalkLeeSchemaErrors(document)).toEqual([]);
    const back = withChalkLeeEditorLayout(document, chalkLeeEditorLayout(document));
    expect(back.appearance.difficultyStyle).toEqual({ look: "dots", color: "#b91c1c" });
    expect(withChalkLeeEditorLayout(document, { ...chalkLeeEditorLayout(document), difficultyStyle: undefined }).appearance).not.toHaveProperty("difficultyStyle");
  });
});
