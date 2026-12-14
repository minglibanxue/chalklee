import { Schema } from "@tiptap/pm/model";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chalkLeeFlowTextPositions } from "./flowTextPositions";

const schema = new Schema({ nodes: {
  doc: { content: "paragraph+" },
  paragraph: { content: "inline*", attrs: { id: { default: null } } },
  mathInline: { group: "inline", inline: true, atom: true },
  text: { group: "inline" }
} });

function positionLookup(duplicate = false) {
  const paragraph = schema.node("paragraph", { id: "body" }, [schema.text("题干"), schema.node("mathInline"), schema.text("求解")]);
  const filler = schema.node("paragraph", null);
  const doc = schema.node("doc", null, [filler, paragraph, ...Array(127).fill(filler), ...(duplicate ? [paragraph] : [])]);
  return chalkLeeFlowTextPositions(doc)!;
}

describe("pagination text positions", () => {
  const { document, window } = parseHTML("<html><body></body></html>");
  beforeEach(() => {
    vi.stubGlobal("Text", window.Text);
    vi.stubGlobal("Element", window.Element);
    document.body.innerHTML = '<p data-node-id="body">题干<span class="node-mathInline"><span data-chalklee-inline-math>公式</span></span>求解</p>';
  });
  afterEach(() => vi.unstubAllGlobals());

  it("locates text on either side of a formula and ignores page widgets", () => {
    const paragraph = document.querySelector("p")!;
    const widget = document.createElement("span");
    widget.className = "chalklee-page-gap";
    paragraph.insertBefore(widget, paragraph.lastChild);
    const pos = positionLookup();
    expect(pos(paragraph.firstChild!)).toBe(3);
    expect(pos(paragraph.querySelector("[data-chalklee-inline-math]")!)).toBe(5);
    expect(pos(paragraph.lastChild!)).toBe(6);
    expect(pos(widget)).toBeUndefined();
  });

  it("leaves duplicate IDs, split text and an unfinished composition to the view", () => {
    const paragraph = document.querySelector("p")!;
    expect(positionLookup(true)(paragraph.firstChild!)).toBeUndefined();
    paragraph.lastChild!.textContent = "正在组字";
    expect(positionLookup()(paragraph.firstChild!)).toBeUndefined();
    paragraph.lastChild!.textContent = "求";
    paragraph.appendChild(document.createTextNode("解"));
    expect(positionLookup()(paragraph.firstChild!)).toBeUndefined();
  });
});
