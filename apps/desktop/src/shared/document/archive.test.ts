import { createHash } from "node:crypto";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { createChalkLeeArchive, openChalkLeeArchiveForEditing, openChalkLeeArchiveForReading, readChalkLeeArchive } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "./newDocument";

const image = (id: string, data: number[]) => ({
  id, path: `assets/figures/${id}.png`, mediaType: "image/png", data: Uint8Array.from(data)
});

function zipCompressionMethods(bytes: ArrayBuffer) {
  const zip = new DataView(bytes);
  const decoder = new TextDecoder();
  const methods = new Map<string, number>();
  for (let offset = 0; zip.getUint32(offset, true) === 0x04034b50;) {
    const nameOffset = offset + 30;
    const nameLength = zip.getUint16(offset + 26, true);
    const name = decoder.decode(new Uint8Array(bytes, nameOffset, nameLength));
    methods.set(name, zip.getUint16(offset + 8, true));
    offset = nameOffset + nameLength + zip.getUint16(offset + 28, true) + zip.getUint32(offset + 18, true);
  }
  return methods;
}

it("reads the same document and assets from a temporary export archive", async () => {
  const document = createEmptyChalkLeeDocument("试卷");
  const figure = image("figure", [1, 2, 3]);
  const diagram = { id: "diagram", path: "assets/figures/diagram.svg", mediaType: "image/svg+xml",
    data: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"/></svg>') };
  const assets = [figure, diagram];
  const packed = await createChalkLeeArchive(document, assets);
  const temporary = await createChalkLeeArchive(document, assets, { storeCompressedImages: true });
  expect(await readChalkLeeArchive(temporary)).toEqual(await readChalkLeeArchive(packed));
});

it("checks an asset when selected for unpacking and still rejects corrupt archives when read in full", async () => {
  const document = createEmptyChalkLeeDocument("试卷");
  const figure = image("figure", [1, 2]);
  const damaged = image("damaged", [3, 4]);
  const zip = await JSZip.loadAsync(await createChalkLeeArchive(document, [figure, damaged]));
  zip.file(damaged.path, Uint8Array.from([4, 3]));
  const bytes = await zip.generateAsync({ type: "uint8array" });

  const reader = await openChalkLeeArchiveForReading(bytes);
  expect(reader.document.metadata.title).toBe("试卷");
  expect(await reader.readAsset(figure.id)).toEqual(figure.data);
  await expect(reader.readAsset(damaged.id)).rejects.toThrow(`素材校验失败：${damaged.path}`);
  await expect(readChalkLeeArchive(bytes)).rejects.toThrow(`素材校验失败：${damaged.path}`);
});

it.each([
  ["fixed", () => new ArrayBuffer(7)],
  ["shared", () => new SharedArrayBuffer(7)],
  ["resizable", () => Reflect.construct(ArrayBuffer, [7, { maxByteLength: 14 }]) as ArrayBuffer]
])("hashes only the asset's byte range in a %s backing buffer", async (_type, makeBuffer) => {
  const document = createEmptyChalkLeeDocument("试卷");
  const source = new Uint8Array(makeBuffer());
  source.set([9, 9, 4, 5, 6, 9, 9]);
  const figure = { ...image("figure", []), data: source.subarray(2, 5) };
  const opened = await openChalkLeeArchiveForEditing(await createChalkLeeArchive(document, [figure]));
  const expected = Uint8Array.of(4, 5, 6);
  const { data } = await opened.prepareSave(document, [figure]);
  const saved = await readChalkLeeArchive(data);
  expect(saved.assets.figure).toEqual(expected);
  expect(saved.manifest.assets[0].sha256).toBe(createHash("sha256").update(expected).digest("hex"));
});

describe("saving an editable ChalkLee archive", () => {
  it("rebuilds a bad ZIP checksum and detects an in-place edit to a large stored picture", async () => {
    const document = createEmptyChalkLeeDocument("图文卷");
    const photo = { ...image("photo", []), data: new Uint8Array(16 * 1024 * 1024 + 7).fill(47) };
    const input = Buffer.from(await createChalkLeeArchive(document, [photo], { storeCompressedImages: true }));
    // Damage just the CRC in the central directory. The manifest and image still agree.
    const central = input.lastIndexOf(photo.path) - 46;
    expect(input.readUInt32LE(central)).toBe(0x02014b50);
    input[central + 16] ^= 1;
    await expect(JSZip.loadAsync(input, { checkCRC32: true })).rejects.toThrow();
    const editor = await openChalkLeeArchiveForEditing(input);
    const loaded = { ...photo, data: editor.archive.assets.photo };
    for (const value of [47, 48, 47]) {
      loaded.data[1] = value;
      const { data } = await editor.prepareSave(document, [loaded]);
      const checked = await JSZip.loadAsync(data, { checkCRC32: true });
      const bytes = await checked.file(photo.path)!.async("uint8array");
      expect(Buffer.from(bytes).equals(loaded.data)).toBe(true);
      const { manifest } = await readChalkLeeArchive(data);
      expect(manifest.assets[0].sha256).toBe(createHash("sha256").update(loaded.data).digest("hex"));
    }
  });

  it("saves large raster collections from the current assets through deletion, undo and replacement", async () => {
    const document = createEmptyChalkLeeDocument("图文卷");
    const photo = { ...image("photo", []), data: new Uint8Array(16 * 1024 * 1024).fill(47) };
    const chart = { ...image("chart", []), data: new Uint8Array(4096).fill(1) };
    const source = await JSZip.loadAsync(await createChalkLeeArchive(document, [photo, chart], { storeCompressedImages: true }));
    source.file(chart.path, chart.data, { compression: "DEFLATE" });
    const input = await source.generateAsync({ type: "uint8array" });
    const editor = await openChalkLeeArchiveForEditing(input);
    input.fill(0);
    const changed = { ...chart, data: new Uint8Array(4096).fill(2) };
    for (const assets of [[chart], [photo, chart], [photo, changed], [chart]]) {
      const { data } = await editor.prepareSave(document, assets);
      const zip = await JSZip.loadAsync(data, { checkCRC32: true });
      expect(zip.file(photo.path) !== null).toBe(assets.includes(photo));
      if (assets.includes(chart)) expect(zipCompressionMethods(data).get(chart.path)).toBe(8);
      const saved = await readChalkLeeArchive(data);
      expect(saved.assets.chart).toEqual(assets.at(-1)!.data);
      if (assets.includes(photo)) expect(Buffer.from(saved.assets.photo).equals(photo.data)).toBe(true);
      new Uint8Array(data).fill(0);
    }
  });

  it("saves the same paper and resources with a separately compressed document entry or the ordinary encoder", async () => {
    const paper = createEmptyChalkLeeDocument("试卷");
    const figure = image("figure", [1, 2, 3]);
    const opened = await openChalkLeeArchiveForEditing(await createChalkLeeArchive(paper, [figure]));
    const edited = { ...paper, metadata: { ...paper.metadata, title: "已改" } };
    const saved = await opened.prepareSave(edited, [figure], async (path, text, date) => {
      const entry = new JSZip();
      entry.file(path, text, { date });
      const packed = await entry.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 6 } });
      return (await JSZip.loadAsync(packed)).file(path)!;
    });
    const fallback = await opened.prepareSave(edited, [figure], async () => undefined);
    const zip = await JSZip.loadAsync(saved.data, { checkCRC32: true });
    expect(zip.file("document.json")?.date).toEqual((await JSZip.loadAsync(fallback.data)).file("document.json")?.date);
    expect(await readChalkLeeArchive(saved.data)).toEqual(fallback.canonical);
    expect(await readChalkLeeArchive(fallback.data)).toEqual(saved.canonical);
    expect(zipCompressionMethods(saved.data).get("document.json")).toBe(8);
  });

  it("keeps STORE and DEFLATE entries in a mixed archive across text edits", async () => {
    const document = createEmptyChalkLeeDocument("试卷");
    const figure = image("figure", [1, 2, 3]);
    const diagram = { ...image("diagram", [4, 5, 6]), path: "assets/figures/diagram.svg", mediaType: "image/svg+xml" };
    const input = await createChalkLeeArchive(document, [figure, diagram], { storeCompressedImages: true });
    const editor = await openChalkLeeArchiveForEditing(input);

    for (const title of ["第一次保存", "第二次保存"]) {
      const edited = { ...document, metadata: { ...document.metadata, title } };
      const { data, canonical } = await editor.prepareSave(edited, [figure, diagram]);
      const methods = zipCompressionMethods(data);
      expect(methods.get("mimetype")).toBe(0);
      expect(methods.get(figure.path)).toBe(0);
      expect(methods.get(diagram.path)).toBe(8);
      await expect(readChalkLeeArchive(data)).resolves.toEqual(canonical);
      await expect(JSZip.loadAsync(data, { checkCRC32: true })).resolves.toBeDefined();
    }
    const replacement = image(figure.id, [3, 2, 1]);
    const { data } = await editor.prepareSave(document, [replacement, diagram]);
    expect(zipCompressionMethods(data).get(figure.path)).toBe(8);
    expect((await readChalkLeeArchive(data)).assets[figure.id]).toEqual(replacement.data);
  });

  it("keeps unchanged nested images, replaces changed bytes and removes unused entries", async () => {
    const document = createEmptyChalkLeeDocument("试卷");
    const originalAssets = [image("unchanged", [1, 2]), image("replaced", [3, 4]), image("removed", [5])];
    const input = await JSZip.loadAsync(await createChalkLeeArchive(document, originalAssets));
    input.file("assets/figures/", "", { dir: true });
    input.file("extra.txt", "external metadata");
    const opened = await openChalkLeeArchiveForEditing(await input.generateAsync({ type: "uint8array", compression: "DEFLATE" }));

    const kept = { ...originalAssets[0], data: opened.archive.assets.unchanged };
    const replacement = image("replaced", [4, 3]);
    const added = image("added", [6]);
    const edited = { ...document, metadata: { ...document.metadata, title: "改过的试卷" } };
    const { data, canonical } = await opened.prepareSave(edited, [kept, replacement, added]);
    expect(await readChalkLeeArchive(data)).toEqual(canonical);
    expect(canonical.document.metadata.title).toBe("改过的试卷");
    expect(canonical.assets).toEqual({ unchanged: kept.data, replaced: replacement.data, added: added.data });
    const zip = await JSZip.loadAsync(data, { checkCRC32: true });
    expect(zip.file(originalAssets[2].path)).toBeNull();
    expect(zip.file("extra.txt")).toBeNull();
  });

  it("takes ownership only when requested and keeps the transferred images through repeated saves", async () => {
    const paper = createEmptyChalkLeeDocument("试卷");
    const figure = image("figure", [1, 2, 3]);
    const bytes = await createChalkLeeArchive(paper, [figure]);
    const input = Uint8Array.from(bytes).buffer;
    await openChalkLeeArchiveForEditing(input);
    expect(input.byteLength).toBe(bytes.length);
    const opened = await openChalkLeeArchiveForEditing(input, { transfer: true });
    expect(input.byteLength).toBe(0);
    for (const title of ["修订", "定稿"]) {
      const { data } = await opened.prepareSave({ ...paper, metadata: { ...paper.metadata, title } }, [figure]);
      const saved = await readChalkLeeArchive(data);
      expect(saved.assets.figure).toEqual(figure.data);
      expect(saved.document.metadata.title).toBe(title);
    }
  });

  it("keeps its packed source independent of buffers handed to other callers", async () => {
    const document = createEmptyChalkLeeDocument("试卷");
    const figure = image("figure", [1, 2, 3]);
    const input = await createChalkLeeArchive(document, [figure]);
    const opened = await openChalkLeeArchiveForEditing(input);
    input.fill(0);
    const first = await opened.prepareSave(document, [figure]);
    new Uint8Array(first.data).fill(0);

    const next = await opened.prepareSave(document, [figure]);
    expect((await readChalkLeeArchive(next.data)).assets.figure).toEqual(figure.data);

    const replacement = image("figure", [3, 2, 1]);
    const changed = await opened.prepareSave(document, [replacement]);
    new Uint8Array(changed.data).fill(0);
    const reused = await opened.prepareSave(document, [replacement]);
    expect((await readChalkLeeArchive(reused.data)).assets.figure).toEqual(replacement.data);
  });

  it("keeps reused image entries independent across overlapping saves", async () => {
    const paper = createEmptyChalkLeeDocument("试卷");
    const figure = image("figure", [1, 2, 3]);
    const opened = await openChalkLeeArchiveForEditing(await createChalkLeeArchive(paper, [figure]));
    const documents = ["2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z"].map(updatedAt => ({
      ...paper, metadata: { ...paper.metadata, updatedAt }
    }));
    const saved = await Promise.all(documents.map(document => opened.prepareSave(document, [figure])));
    for (const [index, output] of saved.entries()) {
      expect(await readChalkLeeArchive(output.data)).toEqual(output.canonical);
      const zip = await JSZip.loadAsync(output.data, { checkCRC32: true });
      expect(zip.file(figure.path)?.date.toISOString()).toBe(documents[index].metadata.updatedAt);
    }
  });

  it("can retry after an interrupted save and replace a previously reused picture at the same path", async () => {
    const paper = createEmptyChalkLeeDocument("试卷");
    const figure = image("figure", [1, 2, 3]);
    const opened = await openChalkLeeArchiveForEditing(await createChalkLeeArchive(paper, [figure]));
    const first = await opened.prepareSave(paper, [figure]);
    const edited = { ...paper, metadata: { ...paper.metadata, title: "重试" } };
    const replacement = image("figure", [3, 2, 1]);
    await expect(opened.prepareSave(edited, [replacement], async () => {
      throw new Error("interrupted");
    })).rejects.toThrow("interrupted");
    const retry = await opened.prepareSave(edited, [replacement], undefined, async () => {});
    expect((await readChalkLeeArchive(first.data)).assets.figure).toEqual(figure.data);
    const next = await readChalkLeeArchive(retry.data);
    expect(next).toEqual(retry.canonical);
    expect(next.document.metadata.title).toBe("重试");
    expect(next.assets.figure).toEqual(replacement.data);
    await JSZip.loadAsync(retry.data, { checkCRC32: true });
  });

  it("keeps all long-paper blocks and only the current pictures through deletion and undo", async () => {
    const paper = createEmptyChalkLeeDocument("图文卷");
    const blocks = Array.from({ length: 1050 }, (_, i) => ({
      type: "paragraph" as const, attrs: { id: "p" + i }, content: [{ type: "text" as const, text: "题目 " + i }]
    }));
    paper.content.content.push(...blocks);
    const figures = Array.from({ length: 130 }, (_, i) => image("fig" + i, [i, 2, 3]));
    const original = await createChalkLeeArchive(paper, figures);
    const originalText = await (await JSZip.loadAsync(original)).file("document.json")!.async("string");
    const editor = await openChalkLeeArchiveForEditing(original);
    for (const assets of [figures.slice(1), figures.slice(1), figures]) {
      const { data, canonical } = await editor.prepareSave(paper, assets, undefined, async () => {});
      const saved = await readChalkLeeArchive(data);
      expect(saved).toEqual(canonical);
      expect(saved.document.content).toEqual(paper.content);
      expect(saved.assets).toEqual(Object.fromEntries(assets.map(a => [a.id, a.data])));
      const zip = await JSZip.loadAsync(data, { checkCRC32: true });
      expect(await zip.file("document.json")!.async("string")).toBe(originalText);
      expect(Boolean(zip.file(figures[0].path))).toBe(assets === figures);
    }
  });

  it("rejects an archive with invalid image bytes before making it editable", async () => {
    const document = createEmptyChalkLeeDocument("试卷");
    const figure = image("figure", [1, 2]);
    const damaged = await JSZip.loadAsync(await createChalkLeeArchive(document, [figure]));
    damaged.file(figure.path, Uint8Array.from([2, 1]));
    await expect(openChalkLeeArchiveForEditing(await damaged.generateAsync({ type: "uint8array" }))).rejects.toThrow("素材校验失败");
  });
});
