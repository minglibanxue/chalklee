import { describe, expect, it } from "vitest";
import { PREVIEW_BLOCKS, previewHtmlOn } from "./previewHtml";

describe("the HTML of a preview", () => {
  const paper = (blocks: [number, number, string][]) => ({ shell: `<main><div>${PREVIEW_BLOCKS}</div></main>`, blocks: blocks.map(([from, to, html]) => ({ from, to, html })) });
  it("holds the pages looked at, with what runs on over them", () => {
    const long = paper([[1, 1, "<h1>甲</h1>"], [2, 4, "<section>乙$&</section>"], [3, 3, "<p>丙</p>"], [5, 5, "<p>丁</p>"]]);
    expect(previewHtmlOn(long, [3])).toEqual({ renderedHtml: "<main><div><section>乙$&</section><p>丙</p></div></main>", htmlTruncated: false });
    expect(previewHtmlOn(long, [1, 5]).renderedHtml).toBe("<main><div><h1>甲</h1><p>丁</p></div></main>");
  });
  it("leaves out whole blocks past what an AI application can take in", () => {
    const block = `<p>${"字".repeat(25_000)}</p>`, value = previewHtmlOn(paper([[1, 1, block], [1, 1, block], [1, 1, block]]), [1]);
    expect(value).toEqual({ renderedHtml: `<main><div>${block}${block}</div></main>`, htmlTruncated: true });
    const huge = previewHtmlOn(paper([[1, 1, `<p>${"字".repeat(90_000)}</p>`]]), [1]);
    expect(huge.htmlTruncated).toBe(true);
    expect(huge.renderedHtml.length).toBeGreaterThan(50_000);
  });
});
