import { describe, expect, it, vi } from "vitest";
import type { QuestionSnapshot } from "../../../shared/questionBank/search";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { createQuestionSnapshotLoader, readCardSnapshot } from "./questionSnapshotCache";

const item = (questionId: string) => ({ path: "/paper.chalklee", questionId, renderHash: "render", relativePath: "paper.chalklee", documentTitle: "paper", contentHash: "hash", number: "1" });
const snapshot = (size: number) => ({ assets: [{ data: new ArrayBuffer(size) }] }) as QuestionSnapshot;
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe("question snapshot cache", () => {
  it("isolates the preview of a saved open paper and reads from disk again when it no longer matches", async () => {
    const doc = createEmptyChalkLeeDocument("paper");
    doc.content.content = [{ type: "question", attrs: { id: "q1", number: { mode: "auto" } }, content: [
      { type: "questionStem", attrs: { id: "stem" }, content: [
        { type: "image", attrs: { id: "fig", assetId: "img1", widthPt: 120 } }
      ] }
    ] }] as ChalkLeeDocument["content"]["content"];
    const image = { id: "img1", path: "assets/img1.png", mediaType: "image/png", data: Uint8Array.of(137, 80, 78, 71) };
    const archive = await readChalkLeeArchive(await createChalkLeeArchive(doc, [image]));
    const first = await readCardSnapshot(item("q1"), async () => archive);
    expect(first.location.number).toBe("1");
    expect(first.assets.map(asset => asset.id)).toEqual(["img1"]);
    first.document!.metadata.title = "card";
    new Uint8Array(first.assets[0].data)[0] = 0;
    expect(archive.document.metadata.title).toBe("paper");
    expect(archive.assets.img1).toEqual(image.data);
    const readQuestionSnapshot = vi.fn(async () => first);
    vi.stubGlobal("window", { chalkLee: { readQuestionSnapshot } });
    try {
      expect(await readCardSnapshot(item("q1"), async () => undefined)).toBe(first);
      expect(readQuestionSnapshot).toHaveBeenCalledWith("/paper.chalklee", "q1");
    } finally { vi.unstubAllGlobals(); }
  });

  it("evicts images by bytes, keeps the visible question, and releases large snapshots after leaving the viewport", async () => {
    const read = vi.fn(async ({ questionId }: { questionId: string }) => snapshot(questionId === "large" ? 20 : 6));
    const cache = createQuestionSnapshotLoader(read, { byteBudget: 10 });
    const a = item("a"), b = item("b"), large = item("large");
    const releaseA = cache.retain(a);
    cache.request(a); await settle();
    const releaseB = cache.retain(b);
    cache.request(b); await settle();
    expect(cache.get(a)).toBeDefined();
    releaseA();
    expect(cache.get(a)).toBeUndefined();
    expect(cache.get(b)).toBeDefined();
    releaseB();
    const releaseLarge = cache.retain(large);
    cache.request(large); await settle();
    expect(cache.get(b)).toBeUndefined();
    expect(cache.get(large)).toBeDefined();
    releaseLarge();
    expect(cache.get(large)).toBeUndefined();
  });

  it("drops waiting reads when cards leave and ignores an in-flight old workspace reply", async () => {
    let complete!: (value: QuestionSnapshot) => void;
    const read = vi.fn(() => new Promise<QuestionSnapshot>(resolve => { complete = resolve; }));
    const cache = createQuestionSnapshotLoader(read, { concurrency: 1 });
    const a = item("a"), b = item("b");
    cache.retain(a); cache.request(a);
    const releaseB = cache.retain(b); cache.request(b); releaseB();
    cache.clear(); complete(snapshot(6)); await settle();
    expect(read).toHaveBeenCalledTimes(1);
    expect(cache.get(a)).toBeUndefined();
    expect(cache.get(b)).toBeUndefined();
  });
});
