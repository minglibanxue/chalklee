import { expect, it } from "vitest";
import { importAppearance } from "../../shared/conversion/importDocument";
import type { PreparedImport } from "../../shared/conversion/types";
import { validatePreparedImages } from "./preparedImages";

const picture = "data:image/png;base64," + "A".repeat(2048);
function book(): PreparedImport {
  return {
    sourcePath: "book.pdf", sourceHash: "sample", page: importAppearance().page, warnings: [],
    units: [1, 2].map(page => ({
      id: `page_${page}`, label: String(page), page, blocks: [],
      images: [
        { id: `page_${page}`, dataUrl: picture, widthPt: 600, heightPt: 800 },
        { id: `figure_${page}`, dataUrl: picture, widthPt: 50, heightPt: 30, pageBounds: [page * 10, 20, 80, 40] }
      ]
    }))
  };
}

it("fits repeated PDF artwork once while preserving every placement and charging both page renders", () => {
  const input = book(), before = structuredClone(input);
  const limit = JSON.stringify(input).length - picture.length;
  validatePreparedImages(input, limit);
  expect(input).toEqual(before);
  expect(() => validatePreparedImages(input, limit - 1)).toThrow("页面图像总量过大");
  input.units[1].images[1].dataUrl = picture.slice(0, -1) + "B";
  expect(() => validatePreparedImages(input, limit)).toThrow("页面图像总量过大");
});

it("checks every id and rejects malformed image data even on a later page", () => {
  const input = book(), image = input.units[1].images[1];
  image.id = "../other";
  expect(() => validatePreparedImages(input)).toThrow("原稿图像或分段格式无效");
  image.id = "valid";
  image.dataUrl += "!";
  expect(() => validatePreparedImages(input)).toThrow("原稿图像或分段格式无效");
});
