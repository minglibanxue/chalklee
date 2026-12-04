import { expect, it, vi } from "vitest";
vi.mock("electron", () => ({ nativeImage: {} }));
import type { ChalkLeeArchiveAssetInput } from "@chalklee/format";
import { compactConvertedPictures, type PictureReader } from "./compactPictures";

/** Opaque pixels of `colours` different colours, or with one see-through pixel. */
const pixels = (colours: number, seeThrough = false) => {
  const data = new Uint8Array(4000);
  for (let index = 0; index < 1000; index++) data.set([index % colours, (index % colours) >> 8, 7, 255], index * 4);
  if (seeThrough) data[3] = 128;
  return data;
};

it("keeps scans and photographs as JPEG and leaves drawings, see-through and other pictures as they were", async () => {
  const pictures = new Map<ChalkLeeArchiveAssetInput, { pixels: Uint8Array; jpeg: number } | "unreadable">();
  const png = (id: string, picture: { pixels: Uint8Array; jpeg: number } | "unreadable") => {
    const asset = { id, path: `assets/${id}.png`, mediaType: "image/png", data: new Uint8Array(1000) };
    pictures.set(asset, picture);
    return asset;
  };
  const assets = [
    png("scan", { pixels: pixels(1000), jpeg: 300 }),
    png("drawing", { pixels: pixels(200), jpeg: 100 }),
    png("see_through", { pixels: pixels(1000, true), jpeg: 300 }),
    png("barely_smaller", { pixels: pixels(1000), jpeg: 800 }),
    png("unreadable", "unreadable"),
    { id: "photo", path: "assets/photo.jpg", mediaType: "image/jpeg", data: new Uint8Array(1000) }
  ];
  const read = vi.fn<PictureReader>(data => {
    const picture = pictures.get(assets.find(asset => asset.data === data)!);
    if (!picture || picture === "unreadable") throw new Error("cannot read");
    return { pixels: picture.pixels, jpeg: () => new Uint8Array(picture.jpeg) };
  });

  const kept = await compactConvertedPictures(assets, undefined, read);
  expect(kept.map(({ id, path, mediaType, data }) => [id, path, mediaType, data.byteLength])).toEqual([
    ["scan", "assets/scan.jpg", "image/jpeg", 300],
    ["drawing", "assets/drawing.png", "image/png", 1000],
    ["see_through", "assets/see_through.png", "image/png", 1000],
    ["barely_smaller", "assets/barely_smaller.png", "image/png", 1000],
    ["unreadable", "assets/unreadable.png", "image/png", 1000],
    ["photo", "assets/photo.jpg", "image/jpeg", 1000]
  ]);
  expect(read).toHaveBeenCalledTimes(5);
});
