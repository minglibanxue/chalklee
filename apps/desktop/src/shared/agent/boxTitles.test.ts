import { describe, expect, it } from "vitest";
import { updateAgentBlocks } from "./documentEditing";

const words = (id: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text: "先化简再代入" }] });
const paper = (attrs: Record<string, unknown>) => ({
  appearance: { page: { size: "A4", orientation: "portrait", marginsPt: { top: 54, right: 54, bottom: 54, left: 54 } }, boxStyles: { "box.method": { frame: { label: "方法" } } }, defaults: {} },
  content: { type: "doc", content: [{ type: "box", attrs: { id: "box", styleRef: "box.method", ...attrs }, content: [words("p")] }] }
}) as any;

describe("a block's title changed by ChalkLee AI", () => {
  it("leaves the block the kind it was, in an older document where only its title said so", () => {
    const own = updateAgentBlocks(paper({ label: "方法2" }), [{ id: "box", label: "考点一" }]).document.content.content[0] as any;
    expect(own.attrs).toMatchObject({ kind: "方法", label: "考点一" });
    const styles = updateAgentBlocks(paper({}), [{ id: "box", label: "技巧" }]).document.content.content[0] as any;
    expect(styles.attrs).toMatchObject({ kind: "方法", label: "技巧" });
    const named = updateAgentBlocks(paper({ kind: "易错点", label: "易错" }), [{ id: "box", label: null }]).document.content.content[0] as any;
    expect(named.attrs).toMatchObject({ kind: "易错点" });
    expect(named.attrs.label).toBeUndefined();
  });
});
