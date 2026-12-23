import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { layoutWord, type ChalkWordLayout } from "./layout";
import { paragraph, type WordParagraph, type WordSection } from "./model";

let host: HTMLElement;
const heights: Record<string, number> = { one: 100, two: 100, three: 20, h1: 10, h2: 10, formula: 20 };
const page = { width: 200, height: 200, top: 20, bottom: 20, left: 10, right: 10, header: 0, footer: 0 };
const p = (id: string): WordParagraph => {
  const result = paragraph(id); result.inlines = [{ kind: "text", text: id, style: {} }, { kind: "page-number" }, { kind: "text", text: "/", style: {} }, { kind: "section-page-count" }];
  return result;
};
const section = (id: string, extra: Partial<WordSection> = {}): WordSection => ({ page, blocks: [p(id)], header: [p(id === "one" ? "h1" : "h2")], footer: [], ...extra });
const layout = (sections: WordSection[]) => layoutWord({ format: "docx", sections, assets: [], warnings: [] }, host, [], new AbortController().signal);
const text = (html: string) => { const el = document.createElement("div"); el.innerHTML = html; return el.textContent; };

beforeEach(() => {
  const { document } = parseHTML("<html><body></body></html>"); vi.stubGlobal("document", document); vi.stubGlobal("NodeFilter", { SHOW_TEXT: 4 });
  Object.defineProperty(document, "fonts", { value: { ready: Promise.resolve() } });
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
    const el = create(tag);
    if (tag === "img") Object.assign(el, { decode: async () => {} });
    el.getBoundingClientRect = () => {
      const height = heights[el.dataset.wordBlock!] ?? Array.from(el.children).reduce((sum, child) => sum + child.getBoundingClientRect().height, 0);
      let top = 0;
      if (el.dataset.wordBlock) for (let sibling = el.previousElementSibling; sibling; sibling = sibling.previousElementSibling) top += sibling.getBoundingClientRect().height;
      return { top, bottom: top + height, left: 0, right: 180, width: 180, height } as DOMRect;
    };
    return el;
  }) as typeof document.createElement);
  vi.spyOn(document, "createTreeWalker").mockReturnValue({ nextNode: () => null } as unknown as TreeWalker);
  host = create("div");
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("where Word blocks are printed", () => {
  it("starts an oversized linked question on a fresh page and lets its continuation split", async () => {
    const head = { ...p("one"), print: { role: 8, blankLines: 0 } };
    const part = { ...p("three"), print: { role: 8, blankLines: 0, keepPrevious: true } };
    const tail = { ...p("two"), print: { role: 10, blankLines: 0, keepPrevious: true } };
    const sheet: WordSection = { blocks: [p("h1"), head, part, tail], header: [], footer: [], page,
      paperArt: { mirror: false, theme: "#010203" } };
    const result = await layoutWord({ format: "wsd", sections: [sheet], assets: [], warnings: [] }, host,
      [], new AbortController().signal);
    expect(result.pages.map(page => page.blocks?.map(b => b.id))).toEqual([["h1"], ["one", "three"], ["two"]]);
    expect(result.pages.map(page => page.contentHeight)).toEqual([10, 120, 100]);
  });

  it("places facing stationery at the outer margins without repeating the section break", async () => {
    const first = p("one"), second = p("two");
    first.pageBreakBefore = true;
    first.print = { role: 0, blankLines: 2 };
    const fields = [{ x: 30, y: 180, size: 12, color: "#ffffff" }];
    const paper = { ...page, right: 30 };
    const sheet: WordSection = { blocks: [first, second], header: [], footer: [], page: paper, pageNumberStart: 3,
      paperArt: { odd: { asset: 0, fields }, even: { asset: 1, fields }, mirror: true, theme: "#010203" } };
    const before = JSON.stringify(sheet);
    const result = await layoutWord({ format: "wsd", sections: [sheet], assets: [], warnings: [] }, host,
      ["blob:odd", "blob:even"], new AbortController().signal);
    expect(result.pages.map(p => [p.page.left, p.page.right, text(p.background!)])).toEqual([[10, 30, "3"], [30, 10, "4"]]);
    expect(result.pages[0].background).toContain("blob:odd");
    expect(result.pages[1].background).toContain("blob:even");
    expect(JSON.stringify(sheet)).toBe(before);
  });
  it("moves a question to the next page if its right-hand illustration would be cropped", async () => {
    // A fixed illustration reserves its entire height alongside the stem.
    // A wrapping canvas has a different rule and can move independently.
    const question: WordParagraph = { ...p("three"), print: { blankLines: 0, role: 8 }, styleId: "ee-question",
      drawings: [{ x: { relative: "margin", offset: 140 }, y: { relative: "paragraph", offset: 10 },
        width: 40, height: 60, order: 0, behind: false,
        content: { kind: "image", width: 40, height: 60, asset: 0, alt: "题图" } }] };
    const analysis = { ...p("formula"), print: { blankLines: 0, role: 10 }, styleId: "ee-analysis" };
    const sheet: WordSection = { page, header: [], footer: [], blocks: [p("one"), question, analysis],
      paperArt: { mirror: false, theme: "#010203" } };
    const result = await layoutWord({ format: "wsd", sections: [sheet], assets: [], warnings: [] }, host,
      ["blob:diagram"], new AbortController().signal);
    expect(result.pages.map(p => p.blocks?.map(b => b.id))).toEqual([["one"], ["three", "formula"]]);
    expect(result.pages[0].drawings).not.toContain("blob:diagram");
    expect(result.pages[1].drawings).toContain("blob:diagram");
    const layer = document.createElement("div");
    layer.innerHTML = result.pages[1].drawings!;
    const drawing = layer.querySelector("img")!.parentElement!;
    expect(parseFloat(drawing.style.left) + 40).toBe(page.width - page.right);
    expect(parseFloat(drawing.style.top) + 60).toBeLessThanOrEqual(page.height - page.bottom);
  });

  it("retains a diagram inline if its untagged negative offset leaves no room beside the text", async () => {
    const question = { ...p("three"), print: { blankLines: 0, role: 8 }, styleId: "ee-question" };
    const image: WordParagraph = { ...paragraph("drawing"), inlines: [{ kind: "image", width: 40, height: 60, asset: 0, alt: "题图" }],
      print: { role: 0, blankLines: 0, anchor: { horizontal: 10, x: -7300, y: 1000 } } };
    const analysis = { ...p("formula"), print: { blankLines: 0, role: 10 }, styleId: "ee-analysis" };
    const sheet: WordSection = { page, header: [], footer: [], blocks: [p("one"), question, image, analysis],
      paperArt: { mirror: false, theme: "#010203" } };
    const result = await layoutWord({ format: "wsd", sections: [sheet], assets: [], warnings: [] }, host,
      ["blob:diagram"], new AbortController().signal);
    expect(result.pages.flatMap(p => p.blocks!.map(b => b.id))).toEqual(["one", "three", "drawing", "formula"]);
    expect(result.pages.map(p => p.html).join("").match(/blob:diagram/g)).toHaveLength(1);
    expect(result.pages.some(p => p.drawings?.includes("blob:diagram"))).toBe(false);
  });
  it("moves a wrapping illustration up within the column when its midpoint still fits", async () => {
    const answer = { ...p("three"), print: { blankLines: 0, role: 10 }, styleId: "ee-answer" };
    const drawing: WordParagraph = { ...paragraph("drawing"), inlines: [{ kind: "image", width: 40, height: 80, asset: 0, alt: "图" }],
      print: { role: 0, blankLines: 0, anchor: { horizontal: 10, align: 3, x: 0, y: 1000 } } };
    const sheet: WordSection = { page, header: [], footer: [], blocks: [p("one"), answer, drawing, p("formula")],
      paperArt: { mirror: false, theme: "#010203" } };
    const before = JSON.stringify(sheet);
    const result = await layoutWord({ format: "wsd", sections: [sheet], assets: [], warnings: [] }, host,
      ["blob:diagram"], new AbortController().signal);
    expect(result.pages).toHaveLength(1);
    const image = document.createElement("div");
    image.innerHTML = result.pages[0].drawings!;
    expect(image.firstElementChild?.querySelector("img")?.getAttribute("src")).toBe("blob:diagram");
    expect(parseFloat((image.firstElementChild as HTMLElement).style.top) + 80).toBe(page.height - page.bottom);
    expect(JSON.stringify(sheet)).toBe(before);
  });
  it.each([[10, "drawings"], [14, "background"]] as const)(
    "carries a picture past the midpoint independently of its paragraph (mode %i)", async (mode, layer) => {
      const anchor = { ...p("three"), print: { blankLines: 0, role: 10 }, styleId: "ee-analysis" };
      const image: WordParagraph = { ...paragraph("image"), inlines: [{ kind: "image", width: 40, height: 80, asset: 0, alt: "图" }],
        print: { role: 0, blankLines: 0, anchor: { horizontal: mode, align: 3, x: 0, y: 3000 } } };
      const sheet: WordSection = { page, header: [], footer: [], blocks: [p("one"), anchor, image, p("two")],
        paperArt: { mirror: false, theme: "#010203" } };
      const before = JSON.stringify(sheet);
      const result = await layoutWord({ format: "wsd", sections: [sheet], assets: [], warnings: [] }, host,
        ["blob:figure"], new AbortController().signal);
      expect(result.pages.map(p => p.blocks?.map(b => b.id))).toEqual([["one", "three"], ["two"]]);
      expect(result.pages[0][layer]).not.toContain("blob:figure");
      const view = document.createElement("div");
      view.innerHTML = result.pages[1][layer]!;
      expect(view.querySelectorAll('img[src="blob:figure"]')).toHaveLength(1);
      expect(parseFloat((view.querySelector("img")!.parentElement as HTMLElement).style.top)).toBe(page.top);
      expect(JSON.stringify(sheet)).toBe(before);
    });

  it("uses each section's first-page canvas once, even when numbering starts on an even page", async () => {
    const sheet: WordSection = { page, header: [], footer: [], blocks: [p("one"), p("two")], pageNumberStart: 2,
      paperArt: { first: { asset: 0, fields: [] }, odd: { asset: 1, fields: [] },
        even: { asset: 2, fields: [] }, mirror: false, theme: "#010203" } };
    const result = await layoutWord({ format: "wsd", sections: [sheet, sheet], assets: [], warnings: [] }, host,
      ["blob:cover", "blob:odd", "blob:even"], new AbortController().signal);
    expect(result.pages.map(p => p.background)).toEqual(["cover", "odd", "cover", "odd"].map(id => expect.stringContaining("blob:" + id)));
  });
  it("keeps a formula's place among a block's words without running the words either side together", async () => {
    const block = paragraph("formula");
    block.inlines = [{ kind: "text", text: "设 ", style: {} }, { kind: "math", mathml: "<math><mi>x</mi></math>" }, { kind: "text", text: "为正数", style: {} }];
    const result = await layout([{ page, blocks: [block], header: [], footer: [] }]);
    expect(result.pages[0]!.blocks).toEqual([{ id: "formula", top: 0, bottom: 20, text: "设 \uFFFC为正数" }]);
  });
});

describe("continuous Word sections", () => {
  it("publishes settled pages before completion without exposing a mutable continuous-section tail", async () => {
    const one = section("one"), two = section("two", { breakType: "continuous" }), three = section("three", { breakType: "continuous" });
    const before = JSON.stringify([one, two, three]), snapshots: { height: number; html: string }[] = [];
    const result = await layoutWord({ format: "docx", assets: [], warnings: [], sections: [one, two, three] }, host, [], new AbortController().signal, {
      onProgress: partial => {
        expect(partial.pages).toHaveLength(1);
        const page = partial.pages[0]!; snapshots.push({ height: page.contentHeight, html: page.html }); Object.freeze(page);
      }
    });
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]!.height).toBe(160);
    expect(text(snapshots[0]!.html)).toContain("two1/…");
    expect(text(snapshots[0]!.html)).not.toContain("three");
    expect(text(result.pages[0]!.html)).toContain("two1/2");
    expect(JSON.stringify([one, two, three])).toBe(before);
  });

  it("publishes a complete first section before preparing later pages and honours close during the yield", async () => {
    const controller = new AbortController(), progress = vi.fn((_partial: ChalkWordLayout) => controller.abort());
    await expect(layoutWord({ format: "docx", assets: [], warnings: [], sections: [section("one"), section("two")] }, host, [], controller.signal, { onProgress: progress })).rejects.toThrow();
    expect(progress).toHaveBeenCalledTimes(1);
    expect(progress.mock.calls[0]![0].pages).toHaveLength(1);
    expect(progress.mock.calls[0]![0].pages[0].html).not.toContain("two");
  });

  it("continues on the current paper, keeps each section's page counts and preserves later page headers", async () => {
    const two = section("two", { breakType: "continuous" }); (two.blocks[0] as WordParagraph).heading = 1;
    const result = await layout([section("one"), two, section("three", { breakType: "continuous" })]);
    expect(result.pages).toHaveLength(2);
    expect(result.pages.map(p => p.contentHeight)).toEqual([160, 60]);
    // Where each block is printed, the one over two pages on both.
    expect(result.pages.map(p => p.blocks?.map(({ id, top, bottom }) => ({ id, top, bottom })))).toEqual([
      [{ id: "one", top: 0, bottom: 100 }, { id: "two", top: 100, bottom: 160 }],
      [{ id: "two", top: 0, bottom: 40 }, { id: "three", top: 40, bottom: 60 }]
    ]);
    // Its words go with the page it starts on.
    expect(result.pages.map(p => p.blocks?.map(block => block.text?.slice(0, 5)))).toEqual([["one1/", "two1/"], [undefined, "three"]]);
    expect(result.pages.map(p => p.number)).toEqual([1, 2]);
    expect(result.pages[0]!.sectionIndices).toEqual([0, 1]);
    expect(result.pages[1]!.sectionIndices).toEqual([1, 2]);
    expect(text(result.pages[0]!.html)).toContain("one1/1");
    expect(text(result.pages[0]!.html)).toContain("two1/2");
    expect(text(result.pages[1]!.html)).toContain("two2/2");
    expect(text(result.pages[1]!.html)).toContain("three2/1");
    expect(text(result.pages[0]!.header)).toBe("h11/1");
    expect(text(result.pages[1]!.header)).toBe("h22/2");
    expect(result.outline[0]!.target).toEqual({ page: 1 });
  });

  it.each(["keepLines", "before", "after", "geometry", "restart"])("starts a fresh page when required by %s", async reason => {
    const one = section("one"), two = section("two", { breakType: "continuous" });
    if (reason === "keepLines") (two.blocks[0] as WordParagraph).style.keepLines = true;
    if (reason === "before") (two.blocks[0] as WordParagraph).pageBreakBefore = true;
    if (reason === "after") (one.blocks[0] as WordParagraph).pageBreakAfter = true;
    if (reason === "geometry") two.page = { ...page, width: 300 };
    if (reason === "restart") two.pageNumberStart = 1;
    const result = await layout([one, two]);
    expect(result.pages).toHaveLength(2);
    expect(text(result.pages[0]!.html)).not.toContain("two");
    expect(text(result.pages[1]!.html)).toContain("two");
    expect(result.pages[0]!.contentHeight).toBe(100);
    if (reason === "restart") expect(result.pages[1]!.number).toBe(1);
  });

  it("inserts only the parity page required by odd/even section starts, then restarts numbering", async () => {
    const odd = await layout([section("one"), section("two", { breakType: "oddPage", pageNumberStart: 1 })]);
    expect(odd.pages.map(p => p.number)).toEqual([1, 2, 1]);
    expect(odd.pages[1]).toMatchObject({ html: "", header: "", footer: "", contentHeight: 0 });
    expect(text(odd.pages[2]!.html)).toContain("two1/1");
    const even = await layout([section("one"), section("two", { breakType: "evenPage" })]);
    expect(even.pages).toHaveLength(2);
    expect(text(even.pages[1]!.html)).toContain("two2/1");
  });
});
