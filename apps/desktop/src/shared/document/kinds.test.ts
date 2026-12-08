import { describe, expect, it } from "vitest";
import { DOCUMENT_KINDS, isConvertibleKind, isOriginalKind, isUnsupportedKind } from "./kinds";

describe("document kinds", () => {
  it("lists an EE document without making it an original or convertible", () => {
    expect(DOCUMENT_KINDS).toContain("wsd");
    expect(isOriginalKind("wsd")).toBe(false);
    expect(isConvertibleKind("wsd")).toBe(false);
  });

  it("marks only the EE document as one ChalkLee cannot read", () => {
    expect(DOCUMENT_KINDS.filter(isUnsupportedKind)).toEqual(["wsd"]);
  });
});
