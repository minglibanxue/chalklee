import { Fragment, Schema } from "@tiptap/pm/model";
import { parseHTML } from "linkedom";
import { describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { createChalkLeeImageClipboardSerializer, createChalkLeeImageDisplayUrls, trackMeasurementImages } from "./imageDisplayUrls";

describe("image display URLs", () => {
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
