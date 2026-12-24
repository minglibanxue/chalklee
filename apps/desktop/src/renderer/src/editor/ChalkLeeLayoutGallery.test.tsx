import { CHALKLEE_STANDARD_APPEARANCE } from "@chalklee/format";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CHALKLEE_BUILTIN_LAYOUTS } from "../../../shared/document/layouts";
import { ChalkLeeLookSheet } from "./ChalkLeeLayoutGallery";

describe("template thumbnails", () => {
  it("fill the header's fields and draw the page's decorations as the paper does", () => {
    for (const layout of CHALKLEE_BUILTIN_LAYOUTS) {
      const drawn = renderToStaticMarkup(<ChalkLeeLookSheet layout={layout} body={CHALKLEE_STANDARD_APPEARANCE.body} />);
      expect(drawn.replace(/<style>.*?<\/style>/gs, "").replace(/<[^>]+>/g, ""), layout.name).not.toMatch(/[{}]/);
      const picture = /<img class="chalklee-look-sheet-decoration" src="data:image\/svg\+xml,([^"]*)"/.exec(drawn)?.[1];
      expect(Boolean(picture), layout.name).toBe(Boolean(layout.pageDecorations?.length));
      if (picture) expect(decodeURIComponent(picture), layout.name).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"(?!.*\{(?:title|section|page)\})/s);
    }
  });
});
