import { describe, expect, it } from "vitest";
import { chalkLeePageDecorationPicture } from "./decorations";
import { chalkLeeRunningHeadings, chalkLeeRunningLineFor, chalkLeeRunningText, chalkLeeRunningTextForEditing, chalkLeeRunningTextFromEditing } from "./running";

describe("running headers and footers", () => {
  const headerFooter = {
    header: { left: "{title}", right: "{chapter}", rule: true, style: { color: "#0d74ce" } },
    footer: { right: "{page}" },
    differentOddEven: true
  };

  it("mirrors the odd pages' text on even pages until they have their own", () => {
    expect(chalkLeeRunningLineFor(headerFooter, "footer", 3)).toEqual({ right: "{page}" });
    expect(chalkLeeRunningLineFor(headerFooter, "footer", 4)).toEqual({ left: "{page}" });
    expect(chalkLeeRunningLineFor(headerFooter, "header", 2)).toEqual({ left: "{chapter}", right: "{title}", rule: true, style: { color: "#0d74ce" } });
    const own = { ...headerFooter, evenHeader: { center: "高一数学" } };
    expect(chalkLeeRunningLineFor(own, "header", 2)).toEqual({ center: "高一数学", rule: true, style: { color: "#0d74ce" } });
    expect(chalkLeeRunningLineFor({ ...own, differentOddEven: false }, "header", 2)).toEqual(headerFooter.header);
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
