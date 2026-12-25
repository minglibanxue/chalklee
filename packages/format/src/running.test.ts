import { describe, expect, it } from "vitest";
import { chalkLeePageDecorationPicture } from "./decorations";
import { chalkLeeRunningHeadings, chalkLeeRunningLineBox, chalkLeeRunningLineFor, chalkLeeRunningText, chalkLeeRunningTextForEditing, chalkLeeRunningTextFromEditing } from "./running";

describe("running headers and footers", () => {
  const headerFooter = {
    header: { left: "{title}", right: "{chapter}", rule: true, style: { color: "#0d74ce" } },
    footer: { right: "{page}" }
  };

  it("mirrors the odd pages' text on even pages until they have their own", () => {
    expect(chalkLeeRunningLineFor(headerFooter, "footer", 3, true)).toEqual({ right: "{page}" });
    expect(chalkLeeRunningLineFor(headerFooter, "footer", 4, true)).toEqual({ left: "{page}" });
    expect(chalkLeeRunningLineFor(headerFooter, "header", 2, true)).toEqual({ left: "{chapter}", right: "{title}", rule: true, style: { color: "#0d74ce" } });
    const own = { ...headerFooter, evenHeader: { center: "高一数学" } };
    expect(chalkLeeRunningLineFor(own, "header", 2, true)).toEqual({ center: "高一数学", rule: true, style: { color: "#0d74ce" } });
    expect(chalkLeeRunningLineFor(own, "header", 2, false)).toEqual(headerFooter.header);
  });

  it("names the chapter and section each page is in", () => {
    const headings = [
      { level: 1, text: "第一章 集合", page: 1 },
      { level: 2, text: "1.1 集合的概念", page: 1 },
      { level: 2, text: "1.2 集合的运算", page: 3 },
      { level: 2, text: "1.3 小结", page: 5 },
      { level: 1, text: "第二章 函数", page: 5 },
      { level: 2, text: "2.1 函数的概念", page: 6 }
    ];
    expect(chalkLeeRunningHeadings(headings, 6)).toEqual([
      { chapter: "第一章 集合", section: "1.1 集合的概念" },
      { chapter: "第一章 集合", section: "1.1 集合的概念" },
      { chapter: "第一章 集合", section: "1.2 集合的运算" },
      { chapter: "第一章 集合", section: "1.2 集合的运算" },
      // A chapter starting on the page wins over the end of the one before; it has no section yet.
      { chapter: "第二章 函数", section: "" },
      { chapter: "第二章 函数", section: "2.1 函数的概念" }
    ]);
  });

  it("lets teachers write the fields by their Chinese names", () => {
    const edited = chalkLeeRunningTextFromEditing("{大标题}｜{标题 1}｜{标题1}｜第{页码}页");
    expect(edited).toBe("{chapter}｜{section}｜{section}｜第{page}页");
    expect(chalkLeeRunningTextForEditing(edited)).toBe("{大标题}｜{标题 1}｜{标题 1}｜第{页码}页");
    expect(chalkLeeRunningText(edited, { page: 7, pages: 9, title: "讲义", chapter: "第三章" })).toBe("第三章｜｜｜第7页");
  });

  it("writes the page's fields into a drawing", () => {
    const picture = chalkLeePageDecorationPicture([{ place: "page", svg: "<svg><text>{page}·{chapter}·{title}</text></svg>" }],
      { width: 100, height: 100 }, { page: 12, pages: 20, title: "A&B", chapter: "第二章" });
    expect(decodeURIComponent(picture!)).toContain("<text>12·第二章·A&#38;B</text>");
  });
});

describe("where a header and a footer stand on the sheet", () => {
  const page = { size: "A4" as const, orientation: "portrait" as const, marginsPt: { top: 84, right: 56, bottom: 56, left: 56 } };
  it("puts the header's words just above the body and the footer's just below it, with their rules", () => {
    expect(chalkLeeRunningLineBox(page, { header: { right: "{chapter}", style: { fontSizePt: 12 } } }, "header")).toEqual({ leftPt: 56, rightPt: 539.3, topPt: 55.2, bottomPt: 72 });
    // A rule under the words takes its padding and width as well.
    expect(chalkLeeRunningLineBox(page, { header: { left: "讲义", style: { fontSizePt: 10, rule: { widthPt: 1 } } } }, "header")).toEqual({ leftPt: 56, rightPt: 539.3, topPt: 54, bottomPt: 72 });
    // The standard footer: 9pt words 12pt below the body, the most a gap takes.
    expect(chalkLeeRunningLineBox(page, { footer: { center: "第 {page} 页" } }, "footer")).toEqual({ leftPt: 56, rightPt: 539.3, topPt: 797.9, bottomPt: 810.5 });
    // One line's own distance from the body leaves the other's as it is.
    const own = { header: { right: "{chapter}", style: { fontSizePt: 12, gapPt: 0 } }, footer: { center: "第 {page} 页" } };
    expect(chalkLeeRunningLineBox(page, own, "header")).toEqual({ leftPt: 56, rightPt: 539.3, topPt: 67.2, bottomPt: 84 });
    expect(chalkLeeRunningLineBox(page, own, "footer")).toEqual({ leftPt: 56, rightPt: 539.3, topPt: 797.9, bottomPt: 810.5 });
  });

  it("stands on a left-hand page with the spine's margin on its right when the margins mirror", () => {
    const book = { ...page, differentOddEven: true, marginsPt: { ...page.marginsPt, left: 80 } };
    const header = { header: { right: "{chapter}", style: { fontSizePt: 12 } } };
    expect(chalkLeeRunningLineBox(book, header, "header", 1)).toMatchObject({ leftPt: 80, rightPt: 539.3 });
    expect(chalkLeeRunningLineBox(book, header, "header", 2)).toMatchObject({ leftPt: 56, rightPt: 515.3 });
    expect(chalkLeeRunningLineBox({ ...book, differentOddEven: false }, header, "header", 2)).toMatchObject({ leftPt: 80, rightPt: 539.3 });
  });
});
