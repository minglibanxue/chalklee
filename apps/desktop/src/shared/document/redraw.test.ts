import { getSchema } from "@tiptap/core";
import { DOMParser, DOMSerializer } from "@tiptap/pm/model";
import JSZip from "jszip";
import { parseHTML } from "linkedom";
import { describe, expect, it, vi } from "vitest";
import {
  chalkLeeRedrawAtWidth, chalkLeeRedrawIssues, chalkLeeRedrawSvg, chalkLeeSchemaErrors, createChalkLeeArchive, openChalkLeeArchiveForEditing, readChalkLeeArchive,
  validateChalkLeeSemantics, type ChalkLeeDocument, type ChalkLeeImageRedraw
} from "@chalklee/format";
import { referencedAssetIds } from "../../renderer/src/editor/editorContent";
import { sanitizeChalkLeeEditorJson } from "../../renderer/src/editor/editing";
import { chalkLeeExtensions } from "../../renderer/src/editor/editorSchema";
import { agentReadableContent, patchAgentQuestions } from "../agent/editing";
import { createChalkLeeDocx } from "./docxExport";
import { createEmptyChalkLeeDocument } from "./newDocument";

const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="30pt" height="30pt" viewBox="0 0 40 40"><path d="M0 0L40 40"/></svg>';
const redraw: ChalkLeeImageRedraw = { tikz: "\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}", svg: chalkLeeRedrawSvg(drawing, { width: 400, height: 200 }) };
const bytes = new Uint8Array([1, 2, 3]);
const asset = { id: "original", path: "assets/original.png", mediaType: "image/png", data: bytes };
const image = (id: string, attrs: Record<string, unknown> = {}) => ({ type: "image", attrs: { id, assetId: "original", ...attrs } });
const inline = { type: "paragraph", attrs: { id: "p" }, content: [{ type: "imageInline", attrs: { id: "inline", assetId: "original", redraw } }] };

function paper(...blocks: unknown[]): ChalkLeeDocument {
  const document = createEmptyChalkLeeDocument("题图");
  document.content.content = blocks as ChalkLeeDocument["content"]["content"];
  return document;
}

describe("the drawing", () => {
  it("takes the original's size, centered and whole", () => {
    expect(redraw.svg).toMatch(/^<svg xmlns="[^"]+" width="400" height="200" viewBox="-20 0 80 40"><path/);
    expect(chalkLeeRedrawSvg(drawing, { width: 100, height: 400 })).toContain('viewBox="0 -60 40 160"');
    const wide = chalkLeeRedrawAtWidth(redraw.svg, 1600);
    expect(wide).toMatchObject({ width: 400, height: 200 });
    expect(wide.svg).toContain('width="1600" height="800"');
    expect(wide.svg).toContain('viewBox="-20 0 80 40"');
  });

  it("is checked like any other drawing", () => {
    expect(chalkLeeRedrawIssues(redraw)).toEqual([]);
    const wrong = (value: Partial<ChalkLeeImageRedraw>) => chalkLeeRedrawIssues({ ...redraw, ...value }).join("");
    expect(wrong({ tikz: " " })).toContain("TikZ");
    expect(wrong({ svg: redraw.svg.replace("<path", "<script/><path") })).toContain("脚本");
    expect(wrong({ svg: redraw.svg.replace("<path", '<image href="https://example.com/a.png"/><path') })).toContain("网址");
    expect(wrong({ svg: redraw.svg.replace(' width="400"', "") })).toContain("宽度");
    expect(wrong({ tikz: "x".repeat(200_000) })).toContain("200K");
    for (const key of ["fontSizePt", "lineScale", "spacingScale"] as const) for (const value of [0, 1000, Number.NaN, "8"]) expect(wrong({ [key]: value })).toContain("重画的图的");
    const issues = validateChalkLeeSemantics(paper(image("a", { redraw: { ...redraw, svg: "<svg/>" } })));
    expect(issues).toContainEqual(expect.objectContaining({ code: "redraw", path: "content.content[0].attrs.redraw" }));
  });
});

describe("saving", () => {
  it("keeps the original, the drawing and its source, also after another save", async () => {
    const document = paper(image("a", { widthPt: 180, redraw: { ...redraw, fontSizePt: 12, lineScale: 2.31, spacingScale: 3.06 } }), inline);
    expect(chalkLeeSchemaErrors(document)).toEqual([]);
    const editing = await openChalkLeeArchiveForEditing(await createChalkLeeArchive(document, [asset]));
    // Saving drops the pictures nothing refers to any more; the original must not be one of them.
    const used = referencedAssetIds(editing.archive.document);
    expect([...used]).toEqual(["original"]);
    const { data } = await editing.prepareSave(editing.archive.document, [asset].filter(({ id }) => used.has(id)));
    const reopened = await readChalkLeeArchive(data);
    expect(reopened.document.content).toEqual(document.content);
    expect(reopened.assets.original).toEqual(bytes);
    expect(validateChalkLeeSemantics(reopened.document, reopened.manifest)).toEqual([]);
  });

  it("leaves a document without redrawn pictures as it was", () => {
    const schema = getSchema(chalkLeeExtensions);
    const content = { type: "doc", content: [image("a", { widthPt: 180 })] };
    expect(JSON.stringify(sanitizeChalkLeeEditorJson(schema.nodeFromJSON(content).toJSON()))).not.toContain("redraw");
  });
});

describe("copying in the editor", () => {
  const schema = getSchema(chalkLeeExtensions);
  const { document } = parseHTML("<html><body></body></html>");
  const pasted = (html: string) => {
    const holder = document.createElement("div");
    holder.innerHTML = html;
    const found: unknown[] = [];
    DOMParser.fromSchema(schema).parse(holder as unknown as globalThis.Node).descendants(node => { if (node.type.name.startsWith("image")) found.push([node.attrs.assetId, node.attrs.redraw]); });
    return found;
  };

  it("carries the drawing along with the original", () => {
    const scaled = { ...redraw, fontSizePt: 12, lineScale: 2.31, spacingScale: 3.06 };
    const source = schema.nodeFromJSON({ type: "doc", content: [image("a", { redraw: scaled }), inline] });
    const holder = document.createElement("div");
    holder.append(DOMSerializer.fromSchema(schema).serializeFragment(source.content, { document: document as unknown as Document }));
    expect(pasted(holder.innerHTML)).toEqual([["original", scaled], ["original", redraw]]);
  });

  it("ignores a drawing ChalkLee could not have saved", () => {
    const figure = (value: string) => `<figure data-chalklee-image="" data-asset-id="original" data-image-redraw='${value}'><img></figure>`;
    expect(pasted(figure("not json"))).toEqual([["original", null]]);
    expect(pasted(figure(JSON.stringify({ ...redraw, svg: '<svg viewBox="0 0 1 1" width="1" height="1"><script></script></svg>' }).replaceAll("<", "&lt;")))).toEqual([["original", null]]);
  });
});

it("exports the drawing to Word in the original's place, and the original where it was not redrawn", async () => {
  const seen: Array<{ mediaType: string; text: string }> = [];
  const reader = vi.fn(async (data: Uint8Array, mediaType: string) => { seen.push({ mediaType, text: new TextDecoder().decode(data) }); return { data, mediaType: "image/png", width: 400, height: 200 }; });
  const archive = await readChalkLeeArchive(await createChalkLeeArchive(paper(image("a", { widthPt: 180, redraw }), image("b", { widthPt: 180 }), inline), [asset]));
  const body = await (await JSZip.loadAsync(await createChalkLeeDocx(archive, {}, reader))).file("word/document.xml")!.async("string");
  // The same original, redrawn in one place only, must not come out redrawn in both.
  expect(seen.map(item => item.mediaType)).toEqual(["image/svg+xml", "image/png", "image/svg+xml"]);
  // Twice the 240 px it takes on the page, before pictures are drawn at twice their size.
  expect(seen[0].text).toContain('width="480" height="240"');
  const sizes = [...body.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)].map(match => [Number(match[1]) / 12700, Number(match[2]) / 12700]);
  expect(sizes[0]).toEqual([180, 90]);
  // Without a width of its own it is as big as the 400 px original.
  expect(sizes[2]).toEqual([300, 150]);
});

describe("ChalkLee AI changing a question", () => {
  const stem = (...content: unknown[]) => ({ type: "question", attrs: { id: "q", kind: "choice", number: { mode: "auto" } }, content: [{ type: "questionStem", attrs: { id: "stem" }, content }] });
  const text = { type: "paragraph", attrs: { id: "text" }, content: [{ type: "text", text: "如图" }] };
  const imagesOf = (document: ChalkLeeDocument) => { const found: any[] = []; const visit = (node: any) => { if (String(node.type).startsWith("image")) found.push(node.attrs); node.content?.forEach(visit); }; visit(document.content); return found; };

  it("never reads the drawing, and gets it back when it returns the picture", () => {
    const document = paper(stem(text, image("figure", { redraw }), inline));
    const read = agentReadableContent((document.content.content[0] as any).content[0].content);
    expect(JSON.stringify(read)).not.toContain("svg");
    expect(imagesOf(document)[0].redraw).toEqual(redraw);
    const edited = patchAgentQuestions(document, [{ questionId: "q", patch: { stem: ["改好的题干", ...read.slice(1)] } }]);
    expect(imagesOf(edited).map(attrs => attrs.redraw)).toEqual([redraw, redraw]);
  });

  it("cannot write a drawing of its own, or keep one for another picture", () => {
    const document = paper(stem(text, image("figure", { redraw })), image("plain"));
    const patch = (node: unknown) => imagesOf(patchAgentQuestions(document, [{ questionId: "q", patch: { stem: ["如图", node as never] } }]))[0];
    expect(patch(image("figure", { assetId: "another" })).redraw).toBeUndefined();
    expect(patch(image("plain", { redraw })).redraw).toBeUndefined();
    expect(patch(image("figure", { redraw: { tikz: "x", svg: "<svg/>" } })).redraw).toEqual(redraw);
  });
});
