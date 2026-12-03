import { describe, expect, it } from "vitest";
import { foldLibraryFilterRow } from "./libraryFilterFold";

describe("foldLibraryFilterRow", () => {
  // "全部" is 40 wide, each value 50, gaps 5 and 更多 45: a 310 room holds 全部 and four values beside 更多.
  const widths = Array(10).fill(50);

  it("shows every value when they fit", () => {
    expect(foldLibraryFilterRow(600, 40, widths, 5, 45, -1)).toEqual({ folds: false, shown: 10, pinned: false });
  });

  it("keeps the values that fit beside 更多", () => {
    expect(foldLibraryFilterRow(310, 40, widths, 5, 45, -1)).toEqual({ folds: true, shown: 4, pinned: false });
    expect(foldLibraryFilterRow(310, 40, widths, 5, 45, 2)).toEqual({ folds: true, shown: 4, pinned: false });
  });

  it("gives a chosen value past the line the line's last place", () => {
    expect(foldLibraryFilterRow(310, 40, widths, 5, 45, 8)).toEqual({ folds: true, shown: 3, pinned: true });
  });
});
