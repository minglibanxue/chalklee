import { describe, expect, it } from "vitest";
import { updateAgentBlocks } from "./documentEditing";
import { patchAgentDesign } from "./design";

const words = (id: string, text = "说明") => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
const question = (id: string) => ({ type: "question", attrs: { id, number: { mode: "auto" } }, content: [{ type: "questionStem", attrs: { id: `${id}-stem` }, content: [words(`${id}-p`, "求值")] }] });
const paper = () => ({
  appearance: { page: { size: "A4", orientation: "portrait", marginsPt: { top: 54, right: 54, bottom: 54, left: 54 } }, boxStyles: {}, defaults: {} },
  content: { type: "doc", content: [
    words("intro"), { type: "heading", attrs: { id: "h1", level: 2 }, content: [{ type: "text", text: "一、选择题" }] },
    question("q1"), { type: "paragraph", attrs: { id: "blank" } }, question("q2"),
    { type: "heading", attrs: { id: "h2", level: 2 }, content: [{ type: "text", text: "二、填空题" }] },
    question("q3"),
    { type: "box", attrs: { id: "key", kind: "知识要点", styleRef: "box.key" }, content: [words("k1"), words("k2")] }
  ] }
}) as any;
const kinds = (document: any) => document.content.content.map((node: any) => node.type === "box" ? `${node.attrs.kind}:${node.content.map((child: any) => child.attrs.id).join(",")}` : node.attrs.id);

describe("columns for ChalkLee AI", () => {
  it("sets the questions between two headings in columns, each run its own block, the headings across the page", () => {
    const { document, replaced } = updateAgentBlocks(paper(), [{ columns: { count: 2, rule: { style: "dashed" } }, from: "q1", to: "q3" }]);
    expect(replaced).toBe(2);
    expect(kinds(document)).toEqual(["intro", "h1", "分栏:q1,blank,q2", "h2", "分栏:q3", "知识要点:k1,k2"]);
    const run = document.content.content[2] as any;
    expect(run.attrs).toMatchObject({ kind: "分栏", label: "", columns: { count: 2, rule: { style: "dashed" } } });
    // Drawn without a frame where the template has no look for it.
    expect(document.appearance.boxStyles?.[run.attrs.styleRef]).toMatchObject({ appliesTo: ["分栏"] });
    expect(document.appearance.boxStyles?.[run.attrs.styleRef]?.border).toBeUndefined();
  });

  it("sets one box in columns and takes a run out of them again", () => {
    const set = updateAgentBlocks(paper(), [{ columns: { count: 3 }, id: "key" }, { columns: { count: 2 }, from: "q1", to: "q2" }]).document as any;
    expect(set.content.content.at(-1).attrs.columns).toEqual({ count: 3 });
    const run = set.content.content.find((node: any) => node.attrs.kind === "分栏");
    const back = updateAgentBlocks(set, [{ columns: null, id: run.attrs.id }, { columns: null, id: "key" }]).document as any;
    expect(kinds(back)).toEqual(["intro", "h1", "q1", "blank", "q2", "h2", "q3", "知识要点:k1,k2"]);
    expect(back.content.content.at(-1).attrs.columns).toBeUndefined();
  });

  it("retains the knowledge mark of a named run when removing its columns", () => {
    const doc = paper();
    const box = doc.content.content.at(-1);
    const knowledge = { title: "考点回顾", tags: ["测量"] };
    Object.assign(box.attrs, { kind: "分栏", knowledge, columns: { count: 2 } });
    const next = updateAgentBlocks(doc, [{ columns: null, id: "key" }]).document;
    expect(next.content.content.at(-1)?.attrs).toMatchObject({ id: "key", knowledge });
    expect(next.content.content.at(-1)?.attrs).not.toHaveProperty("columns");
  });

  it("joins blocks already in columns into the run set over them", () => {
    const apart = updateAgentBlocks(paper(), [{ columns: { count: 2 }, from: "q1" }, { columns: { count: 2 }, from: "q2" }]).document as any;
    expect(kinds(apart)).toEqual(["intro", "h1", "分栏:q1", "blank", "分栏:q2", "h2", "q3", "知识要点:k1,k2"]);
    const ids = apart.content.content.filter((node: any) => node.attrs.kind === "分栏").map((node: any) => node.attrs.id);
    const joined = updateAgentBlocks(apart, [{ columns: { count: 3 }, from: ids[0], to: ids[1] }]);
    expect(joined.replaced).toBe(1);
    expect(kinds(joined.document)).toEqual(["intro", "h1", "分栏:q1,blank,q2", "h2", "q3", "知识要点:k1,k2"]);
  });

  it("refuses columns that cannot be", () => {
    expect(() => updateAgentBlocks(paper(), [{ columns: { count: 5 }, from: "q1" }])).toThrow("2 到 4 栏");
    expect(() => updateAgentBlocks(paper(), [{ columns: { count: 2 }, from: "h1" }])).toThrow("标题和框不分栏");
    expect(() => updateAgentBlocks(paper(), [{ columns: { count: 2 }, from: "q1-p" }])).toThrow("不在正文最外层");
    const columned = paper();
    columned.appearance.page.columnCount = 2;
    expect(() => updateAgentBlocks(columned, [{ columns: { count: 2 }, from: "q1" }])).toThrow("整份文档已经分栏");
  });

  it("draws a line between the paper's columns, and none on a paper of one column", () => {
    const lined = patchAgentDesign(paper(), { page: { columnCount: 2, columnRule: { style: "dotted", color: "#8B8D98" } } }) as any;
    expect(lined.appearance.page).toMatchObject({ columnCount: 2, columnRule: { style: "dotted", color: "#8B8D98" } });
    expect((patchAgentDesign(lined, { page: { columnCount: 1 } }) as any).appearance.page.columnRule).toBeUndefined();
    expect((patchAgentDesign(lined, { page: { columnRule: null } }) as any).appearance.page.columnRule).toBeUndefined();
  });
});
