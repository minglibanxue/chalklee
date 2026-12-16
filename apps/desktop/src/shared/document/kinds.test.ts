import { expect, it } from "vitest";
import { isConvertibleKind, isOriginalKind, sourceFormat } from "./kinds";

it("recognizes EE originals and records their format independently of Word", () => {
  expect(isOriginalKind("wsd")).toBe(true);
  expect(isConvertibleKind("wsd")).toBe(true);
  expect(sourceFormat("讲义.WSD")).toBe("wsd");
});
