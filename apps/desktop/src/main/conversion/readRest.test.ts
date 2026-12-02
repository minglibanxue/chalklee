import { beforeEach, describe, expect, it, vi } from "vitest";
import { OcrError, type OcrReference } from "./ocrReference";
const band = vi.hoisted(() => vi.fn());
const crop = vi.hoisted(() => vi.fn());
vi.mock("./crop", () => ({ uncoveredPageBand: band, importCropRect: crop }));
const { joinBand, readRest } = await import("./readRest");

const page = { id: "page_1", dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 420, heightPt: 595 }, signal = new AbortController().signal;
const line = (id: string, box: [number, number, number, number]) => ({ id, type: "text", box, text: id });
const reading = (layouts: object[], tables: object[] = []) => ({ unitId: "page_1", provider: "test", status: "unverified-reference", coordinateSystem: "whole-page-0..1000-[x,y,width,height]", layouts, tables, imageCandidates: [] }) as unknown as OcrReference;
const top = line("top", [100, 100, 300, 20]), foot = line("foot", [100, 900, 300, 20]);

describe("the part of a page that a reading left out", () => {
  beforeEach(() => {
    band.mockReset();
    crop.mockReset().mockReturnValue({ image: { crop: () => ({ toPNG: () => Buffer.from("part") }) }, rect: {} });
  });

  it("goes between what is over and under it, with the places of all it has on the page", () => {
    const rest = reading([{ ...line("words", [100, 500, 300, 100]), pictures: [[200, 500, 100, 100]] }, { id: "t1", type: "table", box: [0, 800, 1000, 200] }], [{ id: "t1", markdown: "| 甲 |" }]);
    const whole = joinBand(reading([top, foot], [{ id: "t1", markdown: "| 乙 |" }]), rest, [400, 400], "part_1");
    expect(whole.layouts.map(layout => [layout.id, layout.box])).toEqual([["top", top.box], ["part_1_words", [100, 600, 300, 40]], ["part_1_t1", [0, 720, 1000, 80]], ["foot", foot.box]]);
    expect(whole.layouts[1].pictures).toEqual([[200, 600, 100, 40]]);
    // A table of the part is not taken for one of the page's with the same name.
    expect(whole.tables).toEqual([{ id: "t1", markdown: "| 乙 |" }, { id: "part_1_t1", markdown: "| 甲 |" }]);
    expect(joinBand(reading([top]), reading([line("words", [100, 0, 300, 100])]), [400, 400], "part_1").layouts.map(layout => layout.id)).toEqual(["top", "part_1_words"]);
  });

  it("adds no line that the block next to it has already, whose place it takes", () => {
    const words = (id: string, box: [number, number, number, number], text: string) => ({ id, type: "text", box, text });
    // The service put four lines in a block whose place holds the first two.
    const stem = words("stem", [100, 400, 800, 60], "5. 一句题干\n①第一种说法是这样的\n②第二种说法是那样的\n③第三种说法又是一样"), choices = words("choices", [100, 600, 500, 20], "A. ①③");
    const join = (text: string) => joinBand(reading([stem, choices]), reading([words("again", [80, 0, 900, 1000], text)]), [480, 100], "part_2").layouts.map(layout => [layout.id, layout.text, layout.box]);
    const placed = [["stem", stem.text, [80, 400, 900, 180]], ["choices", "A. ①③", choices.box]];
    expect(join("②第二种说法是那样的\n③第三种说法又是一样")).toEqual(placed);
    // Read a little differently the second time.
    expect(join("②第二种说法是哪样的\n③ 第三种说法，又是一样")).toEqual(placed);
    // A line that was not read stays, and so do lines in another order.
    expect(join("③第三种说法又是一样\n④第四种说法没有读到").map(([id, text]) => [id, text])).toEqual([["stem", stem.text], ["part_2_again", "④第四种说法没有读到"], ["choices", "A. ①③"]]);
    for (const text of ["④第四种说法没有读到", "④第四种说法没有读到\n③第三种说法又是一样", "②第二种说法是那样的"]) expect(join(text)[1].slice(0, 2)).toEqual(["part_2_again", text]);
    // The lines at its end, against the block under it.
    const under = joinBand(reading([top, words("under", [100, 600, 800, 60], "③第三种说法又是一样\n④第四种说法没有读到")]), reading([words("rest", [100, 0, 800, 1000], "②第二种说法是那样的\n③第三种说法又是一样")]), [480, 100], "part_1");
    expect(under.layouts.map(layout => [layout.id, layout.text])).toEqual([["top", "top"], ["part_1_rest", "②第二种说法是那样的"], ["under", "③第三种说法又是一样\n④第四种说法没有读到"]]);
    expect(under.layouts[2].box).toEqual([100, 480, 800, 180]);
    // The same choices can follow each other.
    const same = joinBand(reading([words("five", [100, 400, 500, 20], "A. ①③")]), reading([words("six", [100, 0, 500, 1000], "A. ①③")]), [480, 100], "part_1");
    expect(same.layouts.map(layout => layout.text)).toEqual(["A. ①③", "A. ①③"]);
  });

  it("is read on its own, once or twice, until little is left", async () => {
    const recognize = vi.fn(async () => reading([line("rest", [100, 100, 300, 100])]));
    band.mockReturnValueOnce({ top: 360, height: 330 }).mockReturnValueOnce({ top: 600, height: 90 }).mockReturnValueOnce({ top: 600, height: 90 }).mockReturnValue({ top: 0, height: 4 });
    const whole = await readRest({ recognize }, page, reading([top]), 80, signal);
    expect(whole.layouts.map(layout => layout.id)).toEqual(["top", "part_1_rest", "part_2_rest"]);
    expect(crop.mock.calls.map(call => call[1])).toEqual([[0, 354, 1000, 342], [0, 594, 1000, 102]]);
    // Nothing is read where nothing is left out.
    recognize.mockClear();
    band.mockReset().mockReturnValueOnce({ top: 0, height: 10 });
    const first = reading([top]);
    expect(await readRest({ recognize }, page, first, 80, signal)).toBe(first);
    expect(recognize).not.toHaveBeenCalled();
  });

  it("keeps what could be read where the rest cannot, and does not ask again for a band it got nothing of", async () => {
    const first = reading([top]);
    band.mockReturnValue({ top: 360, height: 330 });
    expect(await readRest({ recognize: async () => { throw new OcrError("识别超时"); } }, page, first, 80, signal)).toBe(first);
    const recognize = vi.fn(async () => reading([line("little", [100, 0, 300, 10])]));
    expect(await readRest({ recognize }, page, first, 80, signal)).toBe(first);
    expect(recognize).toHaveBeenCalledTimes(1);
    band.mockReset().mockReturnValueOnce({ top: 360, height: 330 }).mockReturnValue({ top: 500, height: 100 });
    const some = vi.fn().mockResolvedValueOnce(reading([line("half", [100, 0, 300, 400])])).mockRejectedValue(new OcrError("识别超时"));
    expect((await readRest({ recognize: some }, page, first, 80, signal)).layouts.map(layout => layout.id)).toEqual(["top", "part_1_half"]);
    await expect(readRest({ recognize: async () => { throw new OcrError("余额不足", true); } }, page, first, 80, signal)).rejects.toThrow("余额不足");
  });
});
