import { Fragment, Schema } from "@tiptap/pm/model";
import { parseHTML } from "linkedom";
import { describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { encodePng } from "../../../test-fixtures/png";
import { createChalkLeeImageClipboardSerializer, createChalkLeeImageDisplayUrls, trackMeasurementImages } from "./imageDisplayUrls";

describe("image display URLs", () => {
  it("sizes only the hidden paper from image headers, keeping the displayed bytes intact", async () => {
    const schema = new Schema({ nodes: { doc: { content: "text*" }, text: {} } });
    const doc = schema.nodes.doc.create(null, schema.text("abc"));
    const editor = () => ({ state: { doc }, on: vi.fn() } as unknown as Editor);
    const page = editor(), visible = editor();
    trackMeasurementImages(page, "pagination");
    trackMeasurementImages(visible);
    const png = encodePng({ width: 23, height: 12, grey: new Uint8Array(23 * 12) });
    const data = new Uint8Array(png.length + 8);
    data.set(png, 4);
    const images = createChalkLeeImageDisplayUrls(() => ({ data: data.subarray(4, -4), mediaType: "image/png" }));
    expect(images.paginationRatio(page, "p", () => 1)).toBe("23 / 12");
    expect(images.ratio("p")).toBe("auto 23 / 12");
    expect(images.paginationRatio(visible, "p", () => 1)).toBeUndefined();
    const actual = images.measureAsset(visible, "p", () => 1)!;
    try {
      expect(new Uint8Array(await (await fetch(actual.url)).arrayBuffer())).toEqual(png);
    } finally { actual.release(); images.clear(); }
    expect(images.ratio("p")).toBeUndefined();
  });

  it("leaves uncertain sizes and orientation to the browser and remembers the result for reflow", () => {
    const schema = new Schema({ nodes: { doc: { content: "text*" }, text: {} } });
    const doc = schema.nodes.doc.create(null, schema.text("abc"));
    const editor = { state: { doc }, on: vi.fn() } as unknown as Editor;
    trackMeasurementImages(editor, "pagination");
    const frame = [255, 192, 0, 11, 8, 1, 44, 2, 88, 1, 1, 17, 0];
    const scan = [255, 218, 0, 8, 1, 1, 0, 0, 63, 0];
    const streams: Record<string, number[]> = {
      plain: [255, 216, ...frame, ...scan],
      rotated: [255, 216, 255, 225, 0, 8, 69, 120, 105, 102, 0, 0, ...frame, ...scan],
      truncated: [255, 216, ...frame, 255, 218, 0, 8],
      invalid: [255, 216, 255, 192, 0, 0]
    };
    const images = createChalkLeeImageDisplayUrls(id => ({ data: Uint8Array.from(streams[id]), mediaType: "image/jpeg" }));
    const ratio = (id: string) => images.paginationRatio(editor, id, () => 1);
    expect(ratio("plain")).toBe("600 / 300");
    for (const key of ["rotated", "truncated", "invalid"]) expect(ratio(key)).toBeUndefined();
    images.rememberRatio("rotated", { naturalWidth: 300, naturalHeight: 600 } as HTMLImageElement);
    expect(ratio("rotated")).toBe("300 / 600");
  });

  it("keeps repeated header images available after a table body leaves the viewport", async () => {
    const schema = new Schema({ nodes: {
      doc: { content: "table" }, text: {}, table: { content: "tableRow+" },
      tableRow: { content: "text*", attrs: { repeatAsHeader: { default: false } } }
    } });
    const row = (repeatAsHeader: boolean) => schema.nodes.tableRow.create({ repeatAsHeader }, schema.text("a"));
    const doc = schema.nodes.doc.create(null, schema.nodes.table.create(null, [row(true), row(false)]));
    const editor = { state: { doc }, on: vi.fn() } as unknown as Editor;
    trackMeasurementImages(editor, "pagination");
    const images = createChalkLeeImageDisplayUrls(() => ({ data: Uint8Array.of(1), mediaType: "image/png" }));
    images.rememberRatio("header", { naturalWidth: 7, naturalHeight: 9 } as HTMLImageElement);
    expect(images.paginationRatio(editor, "header", () => 2)).toBeUndefined();
    expect(images.measureAsset(editor, "header", () => 2)).toBeUndefined();
    const header = images.getAsset("header")!;
    const body = images.measureAsset(editor, "body", () => 5)!;
    body.release();
    await Promise.resolve();
    try {
      await expect(fetch(body.url)).rejects.toThrow();
      expect((await fetch(header)).ok).toBe(true);
    } finally { images.clear(); }
  });

  it("releases pictures with a measured range without invalidating the foreground or another view", async () => {
    const images = createChalkLeeImageDisplayUrls(() => ({ data: Uint8Array.of(1), mediaType: "image/png" }));
    let close!: () => void;
    const schema = new Schema({ nodes: { doc: { content: "text* table" }, text: {}, table: { inline: true, content: "text*" } } });
    const doc = schema.nodes.doc.create(null, [schema.text("a"), schema.nodes.table.create(null, schema.text("b"))]);
    const view = { state: { doc }, on: (_: string, destroy: () => void) => { close = destroy; } } as unknown as Editor;
    trackMeasurementImages(view);
    expect(images.measureAsset(view, "header", () => 2)).toBeUndefined();
    const first = images.measureAsset(view, "figure", () => 0)!;
    const second = images.measureAsset(view, "figure", () => 0)!;
    const foreground = images.getAsset("figure")!;
    try {
      first.release();
      await expect(fetch(first.url)).rejects.toThrow();
      expect((await fetch(second.url)).ok).toBe(true);
      expect(images.measureAsset(view, "figure", () => 0)).toBeUndefined();
      close();
      second.release();
      await expect(fetch(second.url)).rejects.toThrow();
      expect((await fetch(foreground)).ok).toBe(true);
    } finally { images.clear(); }
  });

  it("reuses a measured picture through an overlapping range and releases it after the last reference", async () => {
    const images = createChalkLeeImageDisplayUrls(() => ({ data: Uint8Array.of(1), mediaType: "image/png" }));
    const schema = new Schema({ nodes: { doc: { content: "text*" }, text: {} } });
    const doc = schema.nodes.doc.create(null, schema.text("abc"));
    let close!: () => void;
    const view = { state: { doc }, on: (_: string, destroy: () => void) => { close = destroy; } } as unknown as Editor;
    trackMeasurementImages(view, "pagination");
    const mount = () => images.measureAsset(view, "figure", () => 1)!;
    try {
      const first = mount(), second = mount();
      first.release();
      first.release();
      expect((await fetch(second.url)).ok).toBe(true);
      second.release();
      const next = mount();
      expect(next.url).toBe(first.url);
      expect((await fetch(next.url)).ok).toBe(true);
      next.release();
      await Promise.resolve();
      await expect(fetch(next.url)).rejects.toThrow();
      const last = mount();
      close();
      await expect(fetch(last.url)).rejects.toThrow();
    } finally { close(); }
  });

  it("keeps earlier sheets' real images until print finishes or is canceled", async () => {
    const schema = new Schema({ nodes: { doc: { content: "text*" }, text: {} } });
    const doc = schema.nodes.doc.create(null, schema.text("abc"));
    let close!: () => void;
    const view = { state: { doc }, on: (_: string, destroy: () => void) => { close = destroy; } } as unknown as Editor;
    trackMeasurementImages(view, "print");
    const png = encodePng({ width: 4, height: 3, grey: new Uint8Array(12) });
    const images = createChalkLeeImageDisplayUrls(() => ({ data: png, mediaType: "image/png" }));
    expect(images.paginationRatio(view, "figure", () => 1)).toBeUndefined();
    const first = images.measureAsset(view, "figure", () => 1)!;
    try {
      first.release();
      await Promise.resolve();
      expect(new Uint8Array(await (await fetch(first.url)).arrayBuffer())).toEqual(png);
    } finally { close(); }
    await expect(fetch(first.url)).rejects.toThrow();
  });

  it("shares the original image bytes and releases the URL with the editor", async () => {
    const images = createChalkLeeImageDisplayUrls();
    const source = "data:image/png;base64,AQID";
    const url = images.get(source);
    try {
      expect(url).toMatch(/^blob:/);
      expect(images.get(source)).toBe(url);
      const response = await fetch(url);
      expect(response.headers.get("content-type")).toBe("image/png");
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    } finally { images.clear(); }
    await expect(fetch(url)).rejects.toThrow();
  });

  it("preserves other sources and embedded formats the browser handles directly", () => {
    const images = createChalkLeeImageDisplayUrls();
    const sources = ["https://example.com/picture.png", "data:image/svg+xml,%3Csvg%2F%3E", "data:image/png;base64,%"];
    expect(sources.map(source => images.get(source))).toEqual(sources);
  });

  it("shares the display URL created straight from an asset and revokes it on close", async () => {
    const read = vi.fn(() => ({ data: new Uint8Array([4, 5, 6]), mediaType: "image/png" }));
    const images = createChalkLeeImageDisplayUrls(read);
    const url = images.getAsset("picture")!;
    try {
      expect(images.getAsset("picture")).toBe(url);
      expect(read).toHaveBeenCalledTimes(1);
      const response = await fetch(url);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([4, 5, 6]));
    } finally { images.clear(); }
    await expect(fetch(url)).rejects.toThrow();
  });
});

it("embeds referenced images for copying and carries pasted sources through as supplied", () => {
  const { document } = parseHTML("<html></html>");
  const schema = new Schema({ nodes: {
    doc: { content: "picture*" }, text: {},
    picture: {
      attrs: { assetId: {}, src: { default: null } },
      toDOM: node => ["figure", { "data-chalklee-image": "", "data-asset-id": node.attrs.assetId }, ["img", { src: node.attrs.src }]]
    }
  } });
  const picture = (assetId: string, src?: string) => schema.nodes.picture.create({ assetId, src });
  const content = Fragment.fromArray([picture("paper"), picture("paper"), picture("paper", "data:image/png;base64,/w=="), picture("missing")]);
  const read = vi.fn((id: string) => id === "paper" ? { mediaType: "image/png", data: new Uint8Array([1, 2, 3]) } : undefined);
  const serializer = createChalkLeeImageClipboardSerializer(schema, read);
  const copied = serializer.serializeFragment(content, { document });
  expect(Array.from(copied.querySelectorAll("img"), image => image.getAttribute("src"))).toEqual([
    "data:image/png;base64,AQID", "data:image/png;base64,AQID", "data:image/png;base64,/w==", null
  ]);
  expect(read.mock.calls).toEqual([["paper"], ["missing"]]);
  expect(content.firstChild?.attrs.src).toBeNull();
});
