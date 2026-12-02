import { expect, it } from "vitest";
import { ImportPageFailure, pageFailure } from "./draft";

it("keeps a page's own failure to the page though it names a place on it", () => {
  expect(() => pageFailure(new Error("实际题图核对：figure_2: 裁片右边缘约 x=500–532 处图例被裁掉；上边缘 y=403 处带进正文"))).toThrow(ImportPageFailure);
});

it("stops the run for what the service answered", () => {
  for (const message of ["500: Internal Server Error", "401 Unauthorized", "fetch failed"]) {
    let thrown: unknown;
    try { pageFailure(new Error(message)); } catch (error) { thrown = error; }
    expect(thrown).not.toBeInstanceOf(ImportPageFailure);
  }
});
