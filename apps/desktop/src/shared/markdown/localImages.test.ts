import { describe, expect, it } from "vitest";
import { imageMediaType, localImagePaths, markdownImageSources } from "./localImages";

describe("pictures a note shows from its folder", () => {
  it("reads an address as a file path, as written and with its escapes read", () => {
    expect(localImagePaths("images/a.png")).toEqual(["images/a.png"]);
    expect(localImagePaths("./%E5%9B%BE%E7%89%87/a%20b.png")).toEqual(["./%E5%9B%BE%E7%89%87/a%20b.png", "./图片/a b.png"]);
    expect(localImagePaths("<图片/a b.png>")).toEqual(["图片/a b.png"]);
    expect(localImagePaths("a\\_b.png")).toEqual(["a_b.png"]);
    expect(localImagePaths("figures\\q1.png")).toEqual(["figures/q1.png"]);
    expect(localImagePaths("100%.png")).toEqual(["100%.png"]);
    expect(localImagePaths("/Users/teacher/卷/a.png")).toEqual(["/Users/teacher/卷/a.png"]);
    expect(localImagePaths("C:\\卷\\a.png")).toEqual(["C:/卷/a.png"]);
    for (const address of ["", "https://example.com/a.png", "//example.com/a.png", "data:image/png;base64,AAAA", "file:///Users/a.png", "javascript:alert(1)"])
      expect(localImagePaths(address)).toEqual([]);
  });

  it("finds every picture once, in tables and links too", () => {
    expect(markdownImageSources("![甲](a.png)\n\n| 图 |\n|---|\n| ![乙](图/b.png) |\n\n[![丙](c.png)](https://example.com)\n\n![甲](a.png)\n\n`![不是](d.png)`"))
      .toEqual(["a.png", "%E5%9B%BE/b.png", "c.png"]);
  });

  it("tells a picture by its first bytes, whatever its name says", () => {
    expect(imageMediaType(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), "a.jpg")).toBe("image/png");
    expect(imageMediaType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), "a.png")).toBe("image/jpeg");
    expect(imageMediaType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "), "a")).toBe("image/webp");
    expect(imageMediaType(new TextEncoder().encode('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'), "a.svg")).toBe("image/svg+xml");
    expect(imageMediaType(new TextEncoder().encode("<svg></svg>"), "a.txt")).toBeUndefined();
    expect(imageMediaType(new TextEncoder().encode("%PDF-1.7"), "a.png")).toBeUndefined();
  });
});
