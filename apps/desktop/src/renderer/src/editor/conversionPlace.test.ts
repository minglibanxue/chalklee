import { Schema } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { conversionPageStart, findChalkLeeConversionPlace } from "./conversionPlace";

const schema = new Schema({ nodes: {
  doc: { content: "block+" },
  paragraph: { group: "block", content: "inline*", attrs: { id: { default: null } } },
  image: { group: "block", attrs: { id: { default: null }, assetId: { default: null } } },
  picture: { group: "inline", inline: true, attrs: { assetId: { default: null } } },
  text: { group: "inline" }
} });

describe("finding a place to check in the document", () => {
  const doc = schema.node("doc", null, [
    schema.node("paragraph", { id: "page_3_source_1" }, [schema.text("例 1")]),
    schema.node("image", { id: "moved", assetId: "page_3_figure_1" }),
    schema.node("paragraph", { id: "page_4_source_1" }, [schema.text("看图"), schema.node("picture", { assetId: "page_4_figure_2" })])
  ]);

  it("uses surviving document order on the same page of the same original for a missing passage", () => {
    const anchors = ["deleted", "page_4_source_1", "moved"].map(nodeId =>
      ({ sourceId: "answers", nodeId, locator: { kind: "pdf" as const, page: 4 } }));
    anchors.push({ sourceId: "paper", nodeId: "page_3_source_1", locator: { kind: "pdf", page: 4 } });
    expect(conversionPageStart(doc, anchors, 4, "answers")).toBe(doc.child(0).nodeSize);
    expect(conversionPageStart(doc, anchors, 4, "paper")).toBe(0);
    expect(conversionPageStart(doc, anchors, 3, "answers")).toBeNull();
    expect(conversionPageStart(doc, anchors.slice(0, 1), 4, "answers")).toBeNull();
  });

  it("goes to the picture itself, also within a line, and to the paragraph once the picture is gone", () => {
    expect(doc.nodeAt(findChalkLeeConversionPlace(doc, { nodeId: "page_3_source_1", assetId: "page_3_figure_1" })!)!.attrs.id).toBe("moved");
    expect(doc.nodeAt(findChalkLeeConversionPlace(doc, { assetId: "page_4_figure_2" })!)!.type.name).toBe("picture");
    expect(doc.nodeAt(findChalkLeeConversionPlace(doc, { nodeId: "page_4_source_1", assetId: "removed" })!)!.textContent).toBe("看图");
  });

  it("finds nothing once both are gone, or without either", () => {
    expect(findChalkLeeConversionPlace(doc, { nodeId: "gone", assetId: "gone" })).toBeNull();
    expect(findChalkLeeConversionPlace(doc, {})).toBeNull();
  });
});
