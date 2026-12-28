import { expect, it, vi } from "vitest";
import { nativeImage, type NativeImage } from "electron";
vi.mock("electron", () => ({ nativeImage: { createFromBuffer: vi.fn() } }));
import type { ChalkLeeArchiveAssetInput } from "@chalklee/format";
import { compactConvertedPictures, keptPngHashes, type PictureReader } from "./compactPictures";

/** Opaque pixels of `colours` different colours, or with one see-through pixel. */
const pixels = (colours: number, seeThrough = false) => {
  const data = new Uint8Array(4000);
  for (let index = 0; index < 1000; index++) data.set([index % colours, (index % colours) >> 8, 7, 255], index * 4);
  if (seeThrough) data[3] = 128;
  return data;
};
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const bytes = (...start: number[]) => { const data = new Uint8Array(1000); data.set(start); return data; };

it("reuses a drawing decision by content and retries failed or changed pictures", async () => {
  const decode = vi.mocked(nativeImage.createFromBuffer);
  const art = (colours: number) => ({
    isEmpty: () => false, toBitmap: () => pixels(colours), toJPEG: () => new Uint8Array(200)
  } as unknown as NativeImage);
  decode.mockReturnValueOnce({ isEmpty: () => true } as NativeImage)
    .mockReturnValueOnce(art(10)).mockReturnValueOnce(art(1000));
  const asset = { id: "ink", path: "assets/ink.png", mediaType: "image/png", data: bytes(...PNG, 11) };
  expect((await compactConvertedPictures([asset]))[0]).toBe(asset);
  expect((await compactConvertedPictures([asset]))[0]).toBe(asset);
  const hashes = keptPngHashes();
  vi.resetModules();
  const nextWorker = await import("./compactPictures");
  nextWorker.restoreKeptPngs(hashes);
  const copy = { ...asset, id: "copy", path: "assets/copy.png", data: asset.data.slice() };
  expect((await nextWorker.compactConvertedPictures([copy]))[0]).toBe(copy);
  expect(decode).toHaveBeenCalledTimes(2);
  asset.data[8]++;
  const [changed] = await nextWorker.compactConvertedPictures([asset]);
  expect(changed).toMatchObject({ path: "assets/ink.jpg", mediaType: "image/jpeg" });
  expect(changed.data.byteLength).toBe(200);
  expect(decode).toHaveBeenCalledTimes(3);
});

it("keeps scans and photographs as JPEG and leaves drawings, see-through and other pictures as they were", async () => {
  const pictures = new Map<ChalkLeeArchiveAssetInput, { pixels: Uint8Array; jpeg: number } | "unreadable">();
  const png = (id: string, picture: { pixels: Uint8Array; jpeg: number } | "unreadable", named = { extension: "png", mediaType: "image/png" }) => {
    const asset = { id, path: `assets/${id}.${named.extension}`, mediaType: named.mediaType, data: bytes(...PNG) };
    pictures.set(asset, picture);
    return asset;
  };
  const assets = [
    png("scan", { pixels: pixels(1000), jpeg: 300 }),
    png("grey_scan", { pixels: pixels(200), jpeg: 300 }),
    png("smooth_drawing", { pixels: pixels(200), jpeg: 400 }),
    png("drawing", { pixels: pixels(100), jpeg: 100 }),
    png("called_jpeg", { pixels: pixels(200), jpeg: 300 }, { extension: "jpg", mediaType: "image/jpeg" }),
    png("see_through", { pixels: pixels(1000, true), jpeg: 300 }),
    png("barely_smaller", { pixels: pixels(1000), jpeg: 800 }),
    png("unreadable", "unreadable"),
    { id: "photo", path: "assets/photo.jpg", mediaType: "image/jpeg", data: bytes(0xff, 0xd8, 0xff) }
  ];
  const read = vi.fn<PictureReader>(data => {
    const picture = pictures.get(assets.find(asset => asset.data === data)!);
    if (!picture || picture === "unreadable") throw new Error("cannot read");
    return { pixels: picture.pixels, jpeg: () => new Uint8Array(picture.jpeg) };
  });

  const kept = await compactConvertedPictures(assets, undefined, read);
  expect(kept.map(({ id, path, mediaType, data }) => [id, path, mediaType, data.byteLength])).toEqual([
    ["scan", "assets/scan.jpg", "image/jpeg", 300],
    ["grey_scan", "assets/grey_scan.jpg", "image/jpeg", 300],
    ["smooth_drawing", "assets/smooth_drawing.png", "image/png", 1000],
    ["drawing", "assets/drawing.png", "image/png", 1000],
    ["called_jpeg", "assets/called_jpeg.jpg", "image/jpeg", 300],
    ["see_through", "assets/see_through.png", "image/png", 1000],
    ["barely_smaller", "assets/barely_smaller.png", "image/png", 1000],
    ["unreadable", "assets/unreadable.png", "image/png", 1000],
    ["photo", "assets/photo.jpg", "image/jpeg", 1000]
  ]);
  expect(read).toHaveBeenCalledTimes(8);
});
