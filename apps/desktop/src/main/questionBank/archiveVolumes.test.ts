import { describe, expect, it } from "vitest";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { archiveItem, archiveVolumeEnd, ARCHIVE_TARGET_BYTES } from "./archiveVolumes";

describe("archive volume size", () => {
  const blank = createEmptyChalkLeeDocument("归档");
  const picture = (sha256: string, byteLength: number) => archiveItem({
    type: "question", content: [{ type: "image", attrs: { assetId: "image" } }]
  }, [{ id: "image", sha256, data: { byteLength } }]);
  const large = Math.floor(ARCHIVE_TARGET_BYTES * 0.6);
  const existing = { assets: [{ id: "stored", sha256: "a", byteLength: large, path: "assets/a.png", mediaType: "image/png" }] };

  it("counts pictures shared with the paper and across questions only once", () => {
    const shared = [picture("a", large), picture("a", large)];
    expect(archiveVolumeEnd(blank, existing, shared, 0)).toBe(2);
    expect(archiveVolumeEnd(blank, { assets: [] }, shared, 0)).toBe(2);
    expect(archiveVolumeEnd(blank, existing, [picture("b", large)], 0)).toBe(0);
    expect(archiveVolumeEnd(blank, { assets: [] }, [picture("a", large), picture("b", large)], 0)).toBe(1);
  });

  it("places an oversized question in its own volume without dropping its pictures or the next question", () => {
    const items = [picture("large", ARCHIVE_TARGET_BYTES + 1), picture("small", 100)];
    expect(archiveVolumeEnd(blank, existing, items, 0)).toBe(0);
    expect(archiveVolumeEnd(blank, { assets: [] }, items, 0)).toBe(1);
    expect(archiveVolumeEnd(blank, { assets: [] }, items, 1)).toBe(2);
  });
});
