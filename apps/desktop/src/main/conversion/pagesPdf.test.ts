import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { pagesPdf, type PdfPageImage } from "./pagesPdf";

const pdfOf = (...images: PdfPageImage[]) => pagesPdf(images.length, index => images[index]);
const page = (width: number, height: number, colour: [number, number, number]): PdfPageImage => {
  const pixels = new Uint8Array(width * height * 4);
  for (let at = 0; at < pixels.length; at += 4) pixels.set([colour[2], colour[1], colour[0], 255], at);
  return { pixels, width, height, widthPt: width / 2, heightPt: height / 2 };
};

describe("page images as one PDF", () => {
  it("has a page to each image, in order and in its own size", async () => {
    const pdf = (await pdfOf(page(8, 12, [255, 255, 255]), page(20, 10, [40, 40, 40]))).toString("latin1");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("/Count 2/Kids[3 0 R 6 0 R]");
    expect([...pdf.matchAll(/MediaBox\[0 0 ([\d.]+) ([\d.]+)\]/g)].map(found => [found[1], found[2]])).toEqual([["4", "6"], ["10", "5"]]);
  });

  it("asks for each page only once the one before is packed", async () => {
    const asked: number[] = [];
    const made = pagesPdf(3, index => { asked.push(index); return page(8, 12, [255, 255, 255]); });
    expect(asked).toEqual([0]);
    await made;
    expect(asked).toEqual([0, 1, 2]);
  });

  it("points to every object where it is", async () => {
    const pdf = (await pdfOf(page(8, 12, [255, 255, 255]), page(20, 10, [200, 30, 30]))).toString("latin1");
    const table = Number(pdf.match(/startxref\n(\d+)/)![1]);
    expect(pdf.slice(table, table + 4)).toBe("xref");
    const offsets = [...pdf.slice(table).matchAll(/^(\d{10}) 00000 n /gm)].map(found => Number(found[1]));
    expect(offsets).toHaveLength(8);
    offsets.forEach((offset, index) => expect(pdf.slice(offset, offset + 8)).toContain(`${index + 1} 0 obj`));
  });

  it("keeps the pixels: grey pages in one channel, coloured ones in three", async () => {
    const samples = async (image: PdfPageImage) => {
      const pdf = await pdfOf(image), text = pdf.toString("latin1"), at = text.indexOf("/Subtype/Image"), length = Number(text.slice(at).match(/\/Length (\d+)/)![1]), from = text.indexOf("stream\n", at) + 7;
      return { grey: text.includes("/DeviceGray"), data: [...inflateSync(pdf.subarray(from, from + length))] };
    };
    expect(await samples(page(2, 1, [90, 90, 90]))).toEqual({ grey: true, data: [90, 90] });
    expect(await samples(page(2, 1, [200, 30, 10]))).toEqual({ grey: false, data: [200, 30, 10, 200, 30, 10] });
  });
});
