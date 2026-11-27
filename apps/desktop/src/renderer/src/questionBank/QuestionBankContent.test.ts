import { describe, expect, it } from "vitest";
import { questionBankGraphicPicture } from "./QuestionBankContent";

describe("questionBankGraphicPicture", () => {
  it("gives viewBox-only SVGs explicit proportional pixel dimensions for shrink-to-fit option layouts", () => {
    const svg = "<svg viewBox='0 0 100 42' xmlns='http://www.w3.org/2000/svg'><rect width='100' height='42'/></svg>";
    const decoded = decodeURIComponent(questionBankGraphicPicture(svg, 88).replace(/^data:image\/svg\+xml,/, ""));
    expect(decoded).toContain('width="88" height="37"');
    expect(decoded).toContain("viewBox='0 0 100 42'");
  });

  it("handles negative viewBox origins and replaces existing width/height attributes", () => {
    const svg = '<svg width="10" height="8" viewBox="-5 -4 10 8"><rect x="-4" y="-3" width="8" height="6"/></svg>';
    const decoded = decodeURIComponent(questionBankGraphicPicture(svg, 168).replace(/^data:image\/svg\+xml,/, ""));
    expect(decoded).toContain('width="168" height="134"');
    expect(decoded).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(decoded).not.toContain('width="10"');
  });

  it("leaves SVGs without a valid viewBox unchanged", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"/></svg>';
    const decoded = decodeURIComponent(questionBankGraphicPicture(svg, 88).replace(/^data:image\/svg\+xml,/, ""));
    expect(decoded).toBe(svg);
  });
});
