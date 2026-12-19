import { describe, expect, it, vi } from "vitest";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { readTitlePictures } from "./titlePictures";

const png = (width: number, height: number) => {
  const data = Buffer.alloc(24); data.writeUInt32BE(0x89504e47, 0); data.writeUInt32BE(width, 16); data.writeUInt32BE(height, 20);
  return new Uint8Array(data);
};
const asset = (id: string, width: number, height: number) => ({ id, path: `assets/${id}.png`, mediaType: "image/png", data: png(width, height) });
const picture = (id: string, assetId: string, widthPt: number, text = "") => ({ type: "paragraph", attrs: { id, textAlign: "center" },
  content: [...(text ? [{ type: "text", text }] : []), { type: "imageInline", attrs: { id: `${id}_image`, assetId, widthPt } }] });
const paper = () => {
  const document = createEmptyChalkLeeDocument("讲义");
  document.content.content = [picture("bar", "points", 340), picture("figure", "triangle", 278), picture("again", "points", 340), picture("formula", "formula", 90), picture("beside", "points", 340, "如图")] as never;
  return { document, assets: [asset("points", 1359, 111), asset("triangle", 1113, 366), asset("formula", 400, 60)] };
};
const signal = new AbortController().signal;

describe("titles an original sets as pictures", () => {
  it("become headings with the words a model reads off them, each picture asked about once", async () => {
    const { document, assets } = paper();
    const ask = vi.fn(async (_instructions: string, _prompt: string, images: readonly { id: string }[]) => JSON.stringify({ titles: images.map((_, index) => index ? null : "要点梳理") }));
    expect(await readTitlePictures(document, assets, ask, signal)).toBe(2);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][2]).toHaveLength(2);
    expect((document.content.content as any[]).map(node => [node.type, node.attrs.id, node.type === "heading" ? `${node.attrs.level} ${node.content[0].text}` : ""])).toEqual([
      ["heading", "bar", "2 要点梳理"], ["paragraph", "figure", ""], ["heading", "again", "2 要点梳理"], ["paragraph", "formula", ""], ["paragraph", "beside", ""]]);
  });

  it("stay pictures when the reply does not match them, and nothing is asked without any", async () => {
    const { document, assets } = paper(), before = structuredClone(document);
    expect(await readTitlePictures(document, assets, async () => '{"titles":["要点梳理"]}', signal)).toBe(0);
    expect(document).toEqual(before);
    document.content.content = [picture("figure", "triangle", 278)] as never;
    const ask = vi.fn(async () => "");
    expect(await readTitlePictures(document, assets, ask, signal)).toBe(0);
    expect(ask).not.toHaveBeenCalled();
  });
});
