import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeDocument, type ChalkLeeQuestionNode } from "@chalklee/format";
import { AgentWorkspaceService } from "./workspace";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { listDocumentVersions } from "../workspace/versions";
import type { QuestionContentNode } from "../../shared/questionBank/contentEdit";

const paragraph = (id: string, text: string, attrs: Record<string, unknown> = {}) => ({ type: "paragraph" as const, attrs: { id, ...attrs }, content: [{ type: "text" as const, text }] });
function question(id: string, { stem = "原题干", answer = "原答案", score = 2, align }: { stem?: string; answer?: string; score?: number; align?: string } = {}): ChalkLeeQuestionNode {
  return { type: "question", attrs: { id, number: { mode: "fixed", label: id }, score, tags: [`${id}标签`] }, content: [
    { type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, stem, align ? { textAlign: align } : {})] },
    { type: "optionGroup", attrs: { id: `${id}_options`, layout: "two-column" }, content: [
      { type: "option", attrs: { id: `${id}_a`, label: "A" }, content: [paragraph(`${id}_ap`, "选项")] }
    ] },
    { type: "questionAnswer", attrs: { id: `${id}_answer` }, content: [paragraph(`${id}_answerp`, answer)] }
  ] } as ChalkLeeQuestionNode;
}
const withStem = (node: QuestionContentNode, stem: string): QuestionContentNode => {
  const next = structuredClone(node);
  next.content!.find(part => part.type === "questionStem")!.content![0].content = [{ type: "text", text: stem }];
  return next;
};
const withAnswer = (node: QuestionContentNode, answer: string): QuestionContentNode => {
  const next = structuredClone(node);
  next.content!.find(part => part.type === "questionAnswer")!.content![0].content = [{ type: "text", text: answer }];
  return next;
};

let root: string, service: AgentWorkspaceService;
const fileOf = (name: string) => path.join(root, `${name}.chalklee`);
async function write(name: string, ...questions: ChalkLeeQuestionNode[]) {
  const document: ChalkLeeDocument = createEmptyChalkLeeDocument(name);
  document.content.content = questions;
  await writeFile(fileOf(name), await createChalkLeeArchive(document));
}
const saved = async (name: string, id: string) => (await readChalkLeeArchive(await readFile(fileOf(name)))).document.content.content
  .find(node => (node as ChalkLeeQuestionNode).attrs?.id === id) as ChalkLeeQuestionNode;
const textOf = (node: QuestionContentNode | undefined): string => node?.type === "text" ? node.text ?? "" : (node?.content ?? []).map(textOf).join("");
const part = (node: QuestionContentNode, type: string) => textOf(node.content?.find(child => child.type === type));
const at = (name: string, questionId: string) => ({ path: fileOf(name), questionId });

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-question-content-")));
  service = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: vi.fn(), version: { reason: "edit" } });
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("editing a question's content from the library", () => {
  it("removes extra paragraphs from an imported stem and restores each copy's source locations on undo", async () => {
    const copies = [at("甲", "a"), at("乙", "b")];
    const read = async (file: string) => (await readChalkLeeArchive(await readFile(file))).document;
    const stem = "两小时是（ ）分钟。";
    for (const [index, { path, questionId: id }] of copies.entries()) {
      const document = createEmptyChalkLeeDocument(id);
      document.content.content = [{ type: "question", attrs: { id, number: { mode: "auto" } }, content: [
        { type: "questionStem", attrs: { id: `${id}_stem` }, content: [
          { type: "paragraph", attrs: { id: `${id}_info` }, content: [{ type: "text", text: "班级____ 姓名" }, { type: "blank", attrs: { id: `${id}_blank` } }] },
          paragraph(`${id}_title`, "一、填空题"), paragraph(`${id}_body`, stem)
        ] }
      ] }, question(`${id}_next`)];
      document.provenance = {
        method: "import", sources: [{ id: "pdf", type: "pdf", fileName: `${id}.pdf` }],
        anchors: ["info", "blank", "title", "body", "next"].map(key => ({
          nodeId: `${id}_${key}`, sourceId: "pdf", locator: { kind: "pdf", page: index + 1 }
        }))
      };
      await writeFile(path, await createChalkLeeArchive(document));
    }
    const originals = await Promise.all(copies.map(copy => read(copy.path)));
    const { node } = await service.readQuestionForEdit(fileOf("甲"), "a", copies);
    const after = structuredClone(node);
    after.content![0].content!.splice(0, 2);
    const result = await service.saveQuestionContent({ ...copies[0], before: node, after }, copies);
    expect(result.changes).toHaveLength(2);
    for (const [index, change] of result.changes.entries()) {
      const edited = await read(change.path), original = originals[index];
      expect(textOf(edited.content.content[0])).toBe(stem);
      expect(edited.content.content[1]).toEqual(original.content.content[1]);
      expect(edited.provenance?.anchors).toEqual(original.provenance!.anchors!.slice(3));
      expect(await service.restoreQuestionContent(change)).toMatchObject({ saved: true, kept: false });
      expect(await read(change.path)).toMatchObject({ content: original.content, provenance: original.provenance });
    }
  });

  it("changes identical copies, keeping each document's number, score, tags and alignment", async () => {
    await write("甲", question("a"));
    await write("乙", question("b", { score: 5, align: "center" }));
    const loaded = await service.readQuestionForEdit(fileOf("甲"), "a", [at("甲", "a"), at("乙", "b")]);
    expect(loaded.syncPapers).toBe(2);
    const result = await service.saveQuestionContent({ ...at("甲", "a"), before: loaded.node, after: withStem(loaded.node, "改好的题干") }, [at("甲", "a"), at("乙", "b")]);
    expect(result).toMatchObject({ different: [], failed: [], error: null });
    expect(result.changes).toHaveLength(2);
    expect(part(await saved("甲", "a"), "questionStem")).toBe("改好的题干");
    const copy = await saved("乙", "b");
    expect(part(copy, "questionStem")).toBe("改好的题干");
    expect(copy.attrs).toMatchObject({ id: "b", score: 5, tags: ["b标签"], number: { mode: "fixed", label: "b" } });
    expect(copy.content[0].content[0]).toMatchObject({ attrs: { id: "b_p", textAlign: "center" } });
    expect((await listDocumentVersions(root, fileOf("乙"), await readFile(fileOf("乙")))).versions).toHaveLength(1);
  });

  it("leaves a copy with different wording untouched and names it", async () => {
    await write("甲", question("a", { stem: "下列说法正确的是" }));
    await write("乙", question("b", { stem: "下列说法不正确的是" }));
    const loaded = await service.readQuestionForEdit(fileOf("甲"), "a", [at("甲", "a"), at("乙", "b")]);
    expect(loaded.syncPapers).toBe(1);
    const before = await readFile(fileOf("乙"));
    const result = await service.saveQuestionContent({ ...at("甲", "a"), before: loaded.node, after: withStem(loaded.node, "下列说法中正确的是") }, [at("甲", "a"), at("乙", "b")]);
    expect(result.different).toEqual(["乙"]);
    expect(result.changes).toHaveLength(1);
    expect((await readFile(fileOf("乙"))).equals(before)).toBe(true);
  });

  it("syncs an edited answer only to copies whose answer read the same", async () => {
    await write("甲", question("a"));
    await write("乙", question("b"));
    await write("丙", question("c", { answer: "更完整的答案" }));
    const copies = [at("甲", "a"), at("乙", "b"), at("丙", "c")];
    const loaded = await service.readQuestionForEdit(fileOf("甲"), "a", copies);
    const result = await service.saveQuestionContent({ ...at("甲", "a"), before: loaded.node, after: withAnswer(withStem(loaded.node, "新题干"), "新答案") }, copies);
    expect(result.different).toEqual(["丙"]);
    expect(part(await saved("乙", "b"), "questionAnswer")).toBe("新答案");
    const third = await saved("丙", "c");
    expect(part(third, "questionStem")).toBe("新题干");
    expect(part(third, "questionAnswer")).toBe("更完整的答案");
  });

  it("keeps a layout-only change in its own document and leaves every copy alone", async () => {
    await write("甲", question("a"));
    await write("乙", question("b"));
    await write("丙", question("c", { stem: "另一种说法" }));
    const copies = [at("甲", "a"), at("乙", "b"), at("丙", "c")];
    const loaded = await service.readQuestionForEdit(fileOf("甲"), "a", copies);
    const after = structuredClone(loaded.node);
    after.content!.find(part => part.type === "questionStem")!.content![0].attrs!.textAlign = "center";
    const untouched = await Promise.all(["乙", "丙"].map(name => readFile(fileOf(name))));
    const result = await service.saveQuestionContent({ ...at("甲", "a"), before: loaded.node, after }, copies);
    expect(result).toMatchObject({ different: [], failed: [], error: null });
    expect(result.changes.map(change => change.path)).toEqual([fileOf("甲")]);
    expect((await saved("甲", "a")).content[0].content[0]).toMatchObject({ attrs: { textAlign: "center" } });
    expect((await readFile(fileOf("乙"))).equals(untouched[0])).toBe(true);
    expect((await readFile(fileOf("丙"))).equals(untouched[1])).toBe(true);
  });

  it("keeps a group's numbers and the links from its blanks to its subquestions in every copy", async () => {
    const group = (id: string, material: string) => ({ type: "questionGroup", attrs: { id, number: { mode: "continue" } }, content: [
      { type: "questionMaterial", attrs: { id: `${id}_m` }, content: [{ type: "paragraph", attrs: { id: `${id}_mp` }, content: [{ type: "text", text: material }, { type: "blank", attrs: { id: `${id}_blank`, label: "1", widthPt: 72 } }] }] },
      { type: "subQuestionList", attrs: { id: `${id}_list` }, content: [{ type: "question", attrs: { id: `${id}_s`, number: { mode: "auto" }, sourceBlankId: `${id}_blank` }, content: [
        { type: "questionStem", attrs: { id: `${id}_ss` }, content: [paragraph(`${id}_sp`, "小题")] }
      ] }] }
    ] }) as unknown as ChalkLeeQuestionNode;
    await write("甲", group("a", "原材料"));
    await write("乙", group("b", "原材料"));
    const copies = [at("甲", "a"), at("乙", "b")];
    const loaded = await service.readQuestionForEdit(fileOf("甲"), "a", copies);
    const after = structuredClone(loaded.node);
    after.content![0].content![0].content![0].text = "改好的材料";
    // The card shows subquestions under the numbers the paper gives them.
    after.content![1].content![0].attrs!.number = { mode: "fixed", label: "33" };
    await service.saveQuestionContent({ ...at("甲", "a"), before: loaded.node, after }, copies);
    for (const [name, id] of [["甲", "a"], ["乙", "b"]]) {
      const node = await saved(name, id) as unknown as QuestionContentNode;
      expect(textOf(node.content![0])).toContain("改好的材料");
      expect(node.attrs!.number).toEqual({ mode: "continue" });
      const sub = node.content![1].content![0];
      expect(sub.attrs).toMatchObject({ id: `${id}_s`, number: { mode: "auto" }, sourceBlankId: `${id}_blank` });
      expect(node.content![0].content![0].content![1].attrs!.id).toBe(`${id}_blank`);
    }
  });

  it("keeps a blank that changed shape after opening an edit or before undoing it", async () => {
    const make = (shape: "box" | "circle", stem = "原题干") => {
      const node = question("a", { stem });
      const first = node.content[0].content[0];
      if (first.type === "paragraph") first.content!.push({ type: "blank", attrs: { id: "gap", shape } });
      return node;
    };
    await write("甲", make("box"));
    const { node } = await service.readQuestionForEdit(fileOf("甲"), "a");
    const edit = { ...at("甲", "a"), before: node, after: make("box", "改后的题干") };
    await write("甲", make("circle"));
    await expect(service.saveQuestionContent(edit, [])).rejects.toThrow("已在别处修改");
    expect(await saved("甲", "a")).toEqual(make("circle"));
    await write("甲", make("box"));
    const result = await service.saveQuestionContent(edit, []);
    await write("甲", make("circle", "改后的题干"));
    expect((await service.restoreQuestionContent(result.changes[0])).kept).toBe(true);
    expect(await saved("甲", "a")).toEqual(make("circle", "改后的题干"));
  });

  it("refuses to overwrite a question changed since it was opened", async () => {
    await write("甲", question("a"));
    const loaded = await service.readQuestionForEdit(fileOf("甲"), "a");
    await service.updateQuestions(fileOf("甲"), undefined, [{ questionId: "a", patch: { stem: ["别处的修改"] } }]);
    await expect(service.saveQuestionContent({ ...at("甲", "a"), before: loaded.node, after: withStem(loaded.node, "卡片上的修改") }, [])).rejects.toThrow("已在别处修改");
    expect(part(await saved("甲", "a"), "questionStem")).toBe("别处的修改");
  });

  it("puts back content but keeps a document changed again, and keeps later tag edits", async () => {
    await write("甲", question("a"));
    await write("乙", question("b"));
    const copies = [at("甲", "a"), at("乙", "b")];
    const loaded = await service.readQuestionForEdit(fileOf("甲"), "a", copies);
    const { changes } = await service.saveQuestionContent({ ...at("甲", "a"), before: loaded.node, after: withStem(loaded.node, "新题干") }, copies);
    await service.updateQuestions(fileOf("甲"), undefined, [{ questionId: "a", patch: { attrs: { tags: ["后来的标签"] } } }]);
    await service.updateQuestions(fileOf("乙"), undefined, [{ questionId: "b", patch: { stem: ["之后又改"] } }]);
    expect(await service.restoreQuestionContent(changes[0])).toMatchObject({ kept: false, saved: true });
    expect(await service.restoreQuestionContent(changes[1])).toMatchObject({ kept: true });
    const first = await saved("甲", "a");
    expect(part(first, "questionStem")).toBe("原题干");
    expect(first.attrs.tags).toEqual(["后来的标签"]);
    expect(part(await saved("乙", "b"), "questionStem")).toBe("之后又改");
  });

  it("confirms AI-written solutions across matching copies and restores the AI mark on undo", async () => {
    const aiQuestion = (id: string, answerText: string, origin?: string): ChalkLeeQuestionNode => ({
      type: "question", attrs: { id, number: { mode: "fixed", label: id } },
      content: [
        { type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, "原题干")] },
        { type: "questionAnswer", attrs: { id: `${id}_answer`, ...(origin ? { origin } : {}) }, content: [paragraph(`${id}_ap`, answerText)] },
        { type: "questionAnalysis", attrs: { id: `${id}_analysis`, ...(origin ? { origin } : {}) }, content: [paragraph(`${id}_anp`, "AI 解析")] }
      ]
    }) as ChalkLeeQuestionNode;
    await write("甲", aiQuestion("a", "B", "ai"));
    await write("乙", aiQuestion("b", "B", "ai"));
    await write("丙", aiQuestion("c", "老师自己的答案"));
    const copies = [at("甲", "a"), at("乙", "b"), at("丙", "c")];

    const result = await service.confirmQuestionAiSolutions(at("甲", "a"), copies);
    expect(result.changes).toHaveLength(2);
    expect(result.different).toEqual(["丙"]);
    const originOf = async (name: string, id: string) => (await saved(name, id)).content
      .filter(child => child.type === "questionAnswer" || child.type === "questionAnalysis")
      .map(child => (child.attrs as Record<string, unknown> | undefined)?.origin);
    expect(await originOf("甲", "a")).toEqual([undefined, undefined]);
    expect(await originOf("乙", "b")).toEqual([undefined, undefined]);
    expect(part(await saved("丙", "c"), "questionAnswer")).toBe("老师自己的答案");

    // Undo puts the AI origin back on both synced copies.
    for (const change of [...result.changes].reverse()) {
      expect(await service.restoreQuestionContent(change)).toMatchObject({ kept: false, saved: true });
    }
    expect(await originOf("甲", "a")).toEqual(["ai", "ai"]);
    expect(await originOf("乙", "b")).toEqual(["ai", "ai"]);
  });
});

describe("redrawn pictures", () => {
  const redrawn = (mark: string) => ({ tikz: `\\draw (0,0)--(${mark},1);`, svg: `<svg viewBox="0 0 2 1" width="20" height="10"><path d="M0 0h${mark}"/></svg>` });
  const picture = { id: "original", path: "assets/original.png", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) };
  async function writeFigure(name: string, id: string, redraw?: ReturnType<typeof redrawn>, data = picture.data) {
    const document: ChalkLeeDocument = createEmptyChalkLeeDocument(name), node = question(id);
    node.content[0].content!.push({ type: "image", attrs: { id: `${id}_figure`, assetId: "original", ...(redraw ? { redraw } : {}) } } as never);
    document.content.content = [node];
    await writeFile(fileOf(name), await createChalkLeeArchive(document, [{ ...picture, data }]));
  }
  const figureOf = (node: QuestionContentNode) => node.content!.find(child => child.type === "questionStem")!.content!.find(child => child.type === "image")!;
  const redrawOf = async (name: string, id: string) => figureOf(await saved(name, id) as QuestionContentNode).attrs!.redraw;
  const withRedraw = (node: QuestionContentNode, redraw?: ReturnType<typeof redrawn>) => {
    const next = structuredClone(node), attrs = figureOf(next).attrs!;
    if (redraw) attrs.redraw = redraw; else delete attrs.redraw;
    return next;
  };
  const open = (name: string, id: string, ...copies: Array<[string, string]>) => service.readQuestionForEdit(fileOf(name), id, [at(name, id), ...copies.map(copy => at(...copy))]);

  it("does not sync across different displayed drawings, even with a shared underlying picture", async () => {
    await writeFigure("甲", "a"); await writeFigure("乙", "b", redrawn("1"));
    const loaded = await open("甲", "a", ["乙", "b"]);
    expect(loaded.syncPapers).toBe(1);
    const before = await readFile(fileOf("乙"));
    const result = await service.saveQuestionContent({ ...at("甲", "a"), before: loaded.node, after: withStem(loaded.node, "改好的题干") }, [at("甲", "a"), at("乙", "b")]);
    expect(result).toMatchObject({ different: ["乙"], failed: [], error: null });
    expect(await readFile(fileOf("乙"))).toEqual(before);
    expect(await redrawOf("乙", "b")).toEqual(redrawn("1"));
    expect(await redrawOf("甲", "a")).toBeUndefined();
  });

  it("syncs wording under the same drawing without replacing either original picture", async () => {
    const second = new Uint8Array([4, 5, 6]);
    await writeFigure("甲", "a", redrawn("1"));
    await writeFigure("乙", "b", redrawn("1"), second);
    const { node, syncPapers } = await open("甲", "a", ["乙", "b"]);
    expect(syncPapers).toBe(2);
    const result = await service.saveQuestionContent({ ...at("甲", "a"), before: node, after: withStem(node, "新的题干") }, [at("甲", "a"), at("乙", "b")]);
    expect(result).toMatchObject({ different: [], failed: [], error: null });
    expect(part(await saved("乙", "b"), "questionStem")).toBe("新的题干");
    for (const [name, bytes] of [["甲", picture.data], ["乙", second]] as const) {
      const archive = await readChalkLeeArchive(await readFile(fileOf(name)));
      expect(archive.assets.original).toEqual(bytes);
      expect(archive.manifest.assets).toHaveLength(1);
    }
  });

  it("gives copies a redrawing that changed, and takes it away again on undo", async () => {
    await writeFigure("甲", "a"); await writeFigure("乙", "b");
    const loaded = await open("甲", "a", ["乙", "b"]);
    const result = await service.saveQuestionContent({ ...at("甲", "a"), before: loaded.node, after: withRedraw(loaded.node, redrawn("2")) }, [at("甲", "a"), at("乙", "b")]);
    expect([await redrawOf("甲", "a"), await redrawOf("乙", "b")]).toEqual([redrawn("2"), redrawn("2")]);
    for (const change of result.changes) expect((await service.restoreQuestionContent(change)).kept).toBe(false);
    expect([await redrawOf("甲", "a"), await redrawOf("乙", "b")]).toEqual([undefined, undefined]);
  });

  it("does not overwrite a picture redrawn meanwhile, when saving or undoing", async () => {
    await writeFigure("甲", "a");
    const loaded = await open("甲", "a");
    await writeFigure("甲", "a", redrawn("3"));
    await expect(service.saveQuestionContent({ ...at("甲", "a"), before: loaded.node, after: withStem(loaded.node, "改好的题干") }, [])).rejects.toThrow("已在别处修改");
    expect(await redrawOf("甲", "a")).toEqual(redrawn("3"));

    const again = await open("甲", "a");
    const { changes } = await service.saveQuestionContent({ ...at("甲", "a"), before: again.node, after: withStem(again.node, "改好的题干") }, []);
    const current = await open("甲", "a");
    await service.saveQuestionContent({ ...at("甲", "a"), before: current.node, after: withRedraw(current.node, redrawn("4")) }, []);
    expect((await service.restoreQuestionContent(changes[0])).kept).toBe(true);
    expect(await redrawOf("甲", "a")).toEqual(redrawn("4"));
  });
});

describe("pictures changed on the card", () => {
  const original = { id: "page_1_figure_1", path: "assets/page_1_figure_1.png", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) };
  async function writeFigure(name: string, id: string, widthPt = 120) {
    const document: ChalkLeeDocument = createEmptyChalkLeeDocument(name), node = question(id);
    node.content[0].content!.push({ type: "image", attrs: { id: `${id}_figure`, assetId: original.id, widthPt } } as never);
    document.content.content = [node];
    document.provenance = {
      method: "import", sources: [{ id: "pdf", type: "pdf", fileName: "figures.pdf" }],
      anchors: [{ nodeId: `${id}_figure`, sourceId: "pdf", locator: { kind: "pdf", page: 1 } }]
    };
    await writeFile(fileOf(name), await createChalkLeeArchive(document, [original]));
  }
  const figureOf = (node: QuestionContentNode) => node.content!.find(child => child.type === "questionStem")!.content!.find(child => child.type === "image");
  const pictureIn = async (name: string, id: string) => {
    const archive = await readChalkLeeArchive(await readFile(fileOf(name)));
    const figure = figureOf(archive.document.content.content.find(node => (node as ChalkLeeQuestionNode).attrs?.id === id) as QuestionContentNode);
    return figure ? archive.assets[String(figure.attrs!.assetId)] : null;
  };
  const withPicture = (node: QuestionContentNode, assetId: string | null, widthPt?: number) => {
    const next = structuredClone(node), stem = next.content!.find(child => child.type === "questionStem")!;
    if (assetId) Object.assign(figureOf(next)!.attrs!, { assetId, ...(widthPt ? { widthPt } : {}) });
    else stem.content = stem.content!.filter(child => child.type !== "image");
    return next;
  };
  const cropped = { id: `asset_${crypto.randomUUID()}`, mediaType: "image/png", data: new Uint8Array([9, 8, 7, 6]) };

  it("moves a converted figure on one card, retaining its source pages once, and restores the figure line on undo", async () => {
    const document = createEmptyChalkLeeDocument("图题"), node = question("q");
    const attrs = { id: "picture", assetId: original.id, widthPt: 120 };
    node.content[0].content!.push({ type: "paragraph", attrs: { id: "line" }, content: [{ type: "imageInline", attrs }] } as never);
    document.content.content = [node];
    const anchor = (nodeId: string, page: number) => ({ nodeId, sourceId: "pdf", locator: { kind: "pdf" as const, page } });
    document.provenance = {
      method: "import", sources: [{ id: "pdf", type: "pdf", fileName: "figures.pdf" }],
      anchors: [anchor("line", 1), anchor("picture", 1), anchor("q_p", 2), anchor("line", 2), anchor("picture", 2), anchor("line", 3)]
    };
    const bytes = await createChalkLeeArchive(document, [original]);
    await writeFile(fileOf("甲"), bytes);
    await writeFile(fileOf("乙"), bytes);
    const copies = [at("甲", "q"), at("乙", "q")];
    const loaded = await service.readQuestionForEdit(fileOf("甲"), "q", copies);
    const after = structuredClone(loaded.node), stem = after.content![0];
    const moved = { type: "image", attrs: { ...attrs, layout: "wrap-left", insetPt: 15, offsetYPt: 42 } };
    stem.content = [moved, stem.content![0]];
    const result = await service.saveQuestionContent({ ...copies[0], before: loaded.node, after }, copies);
    expect(result).toMatchObject({ different: [], failed: [], error: null });
    expect(result.changes).toHaveLength(1);
    expect((await readFile(fileOf("乙"))).equals(bytes)).toBe(true);
    const saved = await readChalkLeeArchive(await readFile(fileOf("甲")));
    expect(saved.document.provenance?.anchors).toEqual([anchor("picture", 1), anchor("q_p", 2), anchor("picture", 2), anchor("picture", 3)]);
    expect(figureOf(saved.document.content.content[0] as QuestionContentNode)).toMatchObject(moved);
    expect(saved.assets[original.id]).toEqual(original.data);
    expect(await service.restoreQuestionContent(result.changes[0])).toMatchObject({ saved: true, kept: false });
    const restored = await readChalkLeeArchive(await readFile(fileOf("甲")));
    expect(restored.document.provenance).toEqual(document.provenance);
    expect(restored.document.content).toEqual(document.content);
  });

  it("saves a picture made on the card to its document and to the copies, and undo brings the old one back", async () => {
    await writeFigure("甲", "a"); await writeFigure("乙", "b", 200);
    const copies = [at("甲", "a"), at("乙", "b")];
    const loaded = await service.readQuestionForEdit(fileOf("甲"), "a", copies);
    // Cropped to its left half, the picture keeps its scale: half as wide.
    const result = await service.saveQuestionContent({ ...at("甲", "a"), before: loaded.node, after: withPicture(loaded.node, cropped.id, 60) }, copies, [cropped]);
    expect(result).toMatchObject({ different: [], failed: [], error: null });
    expect(result.changes).toHaveLength(2);
    expect(await pictureIn("甲", "a")).toEqual(cropped.data);
    expect(await pictureIn("乙", "b")).toEqual(cropped.data);
    // The copy keeps its own size for the picture, changed as much as the edited one.
    expect(figureOf(await saved("乙", "b") as QuestionContentNode)!.attrs).toMatchObject({ id: "b_figure", widthPt: 100 });
    for (const change of [...result.changes].reverse()) expect(await service.restoreQuestionContent(change)).toMatchObject({ kept: false, saved: true });
    expect(await pictureIn("甲", "a")).toEqual(original.data);
    expect(await pictureIn("乙", "b")).toEqual(original.data);
  });

  it("deletes a picture in the copies too, and puts it back on undo", async () => {
    await writeFigure("甲", "a"); await writeFigure("乙", "b");
    const copies = [at("甲", "a"), at("乙", "b")];
    const sources = () => Promise.all(copies.map(async copy => (await readChalkLeeArchive(await readFile(copy.path))).document.provenance));
    const before = await sources();
    const loaded = await service.readQuestionForEdit(fileOf("甲"), "a", copies);
    const { changes, different } = await service.saveQuestionContent({ ...at("甲", "a"), before: loaded.node, after: withPicture(loaded.node, null) }, copies);
    expect(different).toEqual([]);
    expect([await pictureIn("甲", "a"), await pictureIn("乙", "b")]).toEqual([null, null]);
    expect((await sources()).map(source => source?.anchors)).toEqual([[], []]);
    expect((await readChalkLeeArchive(await readFile(fileOf("甲")))).assets[original.id]).toBeUndefined();
    for (const change of [...changes].reverse()) expect(await service.restoreQuestionContent(change)).toMatchObject({ kept: false, saved: true });
    expect([await pictureIn("甲", "a"), await pictureIn("乙", "b")]).toEqual([original.data, original.data]);
    expect(await sources()).toEqual(before);
  });

  it("does not reuse an id a copy already has for another picture", async () => {
    await writeFigure("甲", "a");
    const other = { ...cropped, id: `asset_${crypto.randomUUID()}`, data: new Uint8Array([5, 5, 5]) };
    // The copy's document holds a different picture under the id the card made.
    const document: ChalkLeeDocument = createEmptyChalkLeeDocument("乙"), node = question("b");
    node.content[0].content!.push({ type: "image", attrs: { id: "b_figure", assetId: original.id } } as never);
    document.content.content = [node, { type: "paragraph", attrs: { id: "tail" }, content: [] } as never];
    (document.content.content[1] as { content: unknown[] }).content = [{ type: "imageInline", attrs: { id: "tail_figure", assetId: other.id } }];
    await writeFile(fileOf("乙"), await createChalkLeeArchive(document, [original, { ...other, path: `assets/${other.id}.png` }]));
    const copies = [at("甲", "a"), at("乙", "b")];
    const loaded = await service.readQuestionForEdit(fileOf("甲"), "a", copies);
    const made = { ...cropped, id: other.id };
    await service.saveQuestionContent({ ...at("甲", "a"), before: loaded.node, after: withPicture(loaded.node, made.id) }, copies, [made]);
    expect(await pictureIn("乙", "b")).toEqual(made.data);
    const archive = await readChalkLeeArchive(await readFile(fileOf("乙")));
    expect(archive.assets[other.id]).toEqual(other.data);
  });
});
