import { expect, it } from "vitest";
import { adaptPenColorForSurface, defaultPenShortcuts, migrateLegacyDefaultColor, readPenShortcuts, shortcutKeys } from "./penShortcuts";

it("keeps custom inks separate from chalk and highlighters when reopening the board", () => {
  const saved = readPenShortcuts();
  saved.ink[2] = "#973248";
  saved.chalk[2] = "#f59d1e";
  saved.penWidths[1] = 6;
  saved.highlighterWidths[1] = 24;
  const prefs = readPenShortcuts(JSON.parse(JSON.stringify(saved)));
  const favorites = (highlighter: boolean, surface: "warm" | "light" | "chalkboard") => {
    const { colors, widths } = shortcutKeys(highlighter, surface);
    return [prefs[colors][2], prefs[widths][1]];
  };
  expect(favorites(false, "light")).toEqual(["#973248", 6]);
  expect(favorites(false, "warm")).toEqual(["#973248", 6]);
  expect(favorites(false, "chalkboard")).toEqual(["#f59d1e", 6]);
  expect(favorites(true, "chalkboard")).toEqual([defaultPenShortcuts.highlighter[2], 24]);
});

it("fills missing and invalid shortcuts without losing the teacher's other choices", () => {
  expect(readPenShortcuts()).toEqual(defaultPenShortcuts);
  const prefs = readPenShortcuts({ ink: ["bad", "#ba2277"], penWidths: [0, 4, 800], penDashed: [true, "bad" as unknown as boolean, true] });
  expect(prefs.ink).toEqual(defaultPenShortcuts.ink.with(1, "#ba2277"));
  expect(prefs.penWidths).toEqual([2, 4, 7]);
  expect(prefs.penDashed).toEqual([true, false, true]);
});

it("maps matching hue roles and active shortcut slots when switching between light and chalkboard surfaces", () => {
  const toChalkRed = adaptPenColorForSurface(defaultPenShortcuts.ink[1], "light", "chalkboard", defaultPenShortcuts, 1);
  expect(toChalkRed).toMatchObject({ color: defaultPenShortcuts.chalk[2], slot: 2, adjusted: false });

  const backToLightRed = adaptPenColorForSurface(defaultPenShortcuts.chalk[2], "chalkboard", "warm", defaultPenShortcuts, 2);
  expect(backToLightRed).toMatchObject({ color: defaultPenShortcuts.ink[1], slot: 1, adjusted: false });

  const toChalkWhite = adaptPenColorForSurface(defaultPenShortcuts.ink[0], "light", "chalkboard", defaultPenShortcuts, 0);
  expect(toChalkWhite).toMatchObject({ color: defaultPenShortcuts.chalk[0], slot: 0, adjusted: false });
});

it("refreshes untouched legacy default palettes while keeping custom palettes intact", () => {
  const legacy = {
    ink: ["#1c2024", "#e5484d", "#0090ff", "#30a46c", "#ffc53d"],
    highlighter: ["#e9c162", "#8eceaa", "#8ec8f6", "#f5ae73"]
  };
  expect(readPenShortcuts(legacy)).toEqual(defaultPenShortcuts);
  expect(migrateLegacyDefaultColor("#0090ff", false, legacy)).toBe(defaultPenShortcuts.ink[2]);
  expect(migrateLegacyDefaultColor("#e9c162", true, legacy)).toBe(defaultPenShortcuts.highlighter[0]);

  const customized = {
    ink: ["#1c2024", "#e5484d", "#0090ff", "#30a46c", "#973248"],
    highlighter: ["#e9c162", "#8eceaa", "#8ec8f6", "#ff88cc"]
  };
  expect(readPenShortcuts(customized).ink).toEqual(customized.ink);
  expect(readPenShortcuts(customized).highlighter).toEqual(customized.highlighter);
  expect(migrateLegacyDefaultColor("#0090ff", false, customized)).toBe("#0090ff");
});
