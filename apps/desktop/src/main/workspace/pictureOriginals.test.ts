import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createChalkLeeArchive } from "@chalklee/format";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { keepPictureOriginal, listPictureOriginals, PICTURE_ORIGINAL_KEPT_MS, readPictureOriginal } from "./pictureOriginals";
import { recordDocumentVersion } from "./versions";

const DAY = 24 * 60 * 60 * 1000, data = new Uint8Array(64).fill(7), start = new Date(2026, 10, 2, 9).getTime();
let root: string, file: string;
beforeEach(async () => { root = await realpath(await mkdtemp(path.join(tmpdir(), "originals-"))); file = path.join(root, `${path.basename(root)}.chalklee`); });
afterEach(() => rm(root, { recursive: true, force: true }));

const paper = createEmptyChalkLeeDocument("讲义", () => "title");
const archive = (text: string, picture: boolean) => {
  const document = structuredClone(paper);
  document.content.content = [document.content.content[0], { type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text }] },
    ...picture ? [{ type: "image", attrs: { id: "shot", assetId: "screenshot", widthPt: 100, heightPt: 100 } }] : []] as never;
  return createChalkLeeArchive(document, picture ? [{ id: "screenshot", path: "assets/screenshot.png", mediaType: "image/png", data }] : []);
};
const version = async (text: string, picture: boolean, now: number) => recordDocumentVersion(root, file, () => archive(text, picture), "assistant", { now });
const pictures = async () => (await readdir(path.join(root, ".chalklee/history", paper.id, "blobs"))).length;

describe("the pictures questions were recognized from", () => {
  it("are the versions' own files, listed with what came out of them", async () => {
    await version("识别前", true, start);
    const before = await pictures();
    const kept = await keepPictureOriginal(root, paper.id, { data, mediaType: "image/png", blocks: ["q1", "q2"] }, start);
    expect(await pictures()).toBe(before);
    expect(await listPictureOriginals(root, paper.id)).toEqual([{ id: kept.id, blocks: ["q1", "q2"] }]);
    expect(await readPictureOriginal(root, paper.id, kept.id)).toBe(`data:image/png;base64,${Buffer.from(data).toString("base64")}`);
  });

  it("stay for a month when the versions are thinned, and go with them after it", async () => {
    await version("识别前", true, start);
    const kept = await keepPictureOriginal(root, paper.id, { data, mediaType: "image/png", blocks: ["q1"] }, start);
    // A later version the same day takes the place of the one with the picture once two days have passed.
    await version("识别后", false, start + 60 * 60 * 1000);
    await version("三天后", false, start + 3 * DAY);
    expect(await readPictureOriginal(root, paper.id, kept.id)).not.toBeNull();
    await version("过期后", false, start + PICTURE_ORIGINAL_KEPT_MS + 3 * DAY);
    await version("过期后又改", false, start + PICTURE_ORIGINAL_KEPT_MS + 3 * DAY + 60 * 60 * 1000);
    await version("再过几天", false, start + PICTURE_ORIGINAL_KEPT_MS + 9 * DAY);
    expect(await readPictureOriginal(root, paper.id, kept.id)).toBeNull();
    expect(await listPictureOriginals(root, paper.id)).toEqual([]);
  });

  it("are all listed when two are done at once, and none for an unknown document", async () => {
    await Promise.all([1, 2, 3].map(byte => keepPictureOriginal(root, paper.id, { data: new Uint8Array(8).fill(byte), mediaType: "image/jpeg", blocks: [`q${byte}`] })));
    expect((await listPictureOriginals(root, paper.id)).map(item => item.blocks[0]).sort()).toEqual(["q1", "q2", "q3"]);
    expect(await listPictureOriginals(root, "没有")).toEqual([]);
    await expect(keepPictureOriginal(root, "../外面", { data, mediaType: "image/png", blocks: [] })).rejects.toThrow();
  });
});
