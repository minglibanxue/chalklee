import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FigureStep } from "../../shared/redraw/figureHistory";
import { addFigureStep, figuresWithSteps, readFigureSteps } from "./figureSteps";

let root: string;
const redraw = { lineScale: 2.31, spacingScale: 3.06, tikz: "\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}", svg: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3" viewBox="0 0 4 3"><path d="M0 0L4 3" stroke="#000000"/></svg>' };
const step = (id: string, rest: Partial<FigureStep> = {}): FigureStep => ({ id, assetId: "asset", at: 1, kind: "revise", from: null, said: "改", redraw, ...rest });
const at = (name: string) => path.join(root, name);
const add = (name: string, value: unknown, image = "figure") => addFigureStep(root, at(name), "document_1", image, value);
const read = (name: string, image = "figure") => readFigureSteps(root, at(name), "document_1", image);
const directory = () => at(".chalklee/history/document_1/redraws");
const stored = async () => path.join(directory(), (await readdir(directory()))[0]);

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-figure-steps-")));
  await writeFile(at("期中.chalklee"), "");
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("the steps of a document's pictures", () => {
  it("are kept for each picture in order, without creating anything to read them", async () => {
    expect(await read("期中.chalklee")).toEqual([]);
    expect(await readdir(root)).toEqual(["期中.chalklee"]);
    const steps = [step("a", { kind: "draw", said: undefined, waits: true }), step("b", { from: "a", redraw: undefined }), step("c", { kind: "original", from: "a", said: undefined, redraw: undefined })];
    for (const value of steps) await add("期中.chalklee", value);
    await add("期中.chalklee", { ...step("other"), elsewhere: true, note: "多余的内容", redraw: { ...redraw, note: "多余的内容" } }, "../另一张/图");
    expect(await read("期中.chalklee")).toEqual(steps.map(value => JSON.parse(JSON.stringify(value))));
    expect(await read("期中.chalklee", "../另一张/图")).toEqual([step("other")]);
    for (const name of await readdir(directory())) expect(await readFile(path.join(directory(), name), "utf8")).not.toMatch(/elsewhere|多余的内容/);
    expect((await readdir(directory())).every(name => /^[\da-f]{24}\.json$/.test(name))).toBe(true);
  });

  it("tell which pictures something was done to, whatever else is there", async () => {
    expect(await figuresWithSteps(root, "document_1")).toEqual([]);
    expect(await readdir(root)).toEqual(["期中.chalklee"]);
    await add("期中.chalklee", step("a"));
    await add("期中.chalklee", step("b"), "../另一张/图");
    await writeFile(path.join(directory(), "0123456789abcdef01234567.json"), "{");
    await writeFile(path.join(directory(), "别的文件.json"), JSON.stringify({ imageId: "别的" }));
    expect((await figuresWithSteps(root, "document_1")).sort()).toEqual(["../另一张/图", "figure"]);
    expect(await figuresWithSteps(root, "document_2")).toEqual([]);
    await expect(figuresWithSteps(root, "../document_1")).rejects.toThrow();
  });

  it("all stay when several are added at once, also from a copy, and none twice", async () => {
    await writeFile(at("期中 副本.chalklee"), "");
    await Promise.all(Array.from({ length: 12 }, (_, i) => add(i % 2 ? "期中.chalklee" : "期中 副本.chalklee", step(`s${i}`))));
    await add("期中.chalklee", step("s3"));
    expect((await read("期中.chalklee")).map(value => value.id)).toEqual(Array.from({ length: 12 }, (_, i) => `s${i}`));
    expect((await readdir(directory())).filter(name => name.endsWith(".next"))).toEqual([]);
  });

  it("stay with a document that is renamed, and tell apart those of a copy", async () => {
    await add("期中.chalklee", step("a"));
    await mkdir(at("高一"));
    await rename(at("期中.chalklee"), at("高一/期末.chalklee"));
    expect((await read("高一/期末.chalklee")).map(value => value.elsewhere)).toEqual([undefined]);

    await writeFile(at("副本.chalklee"), "");
    await add("高一/期末.chalklee", step("b"));
    await add("副本.chalklee", step("c"));
    const elsewhere = async (name: string) => (await read(name)).filter(value => value.elsewhere).map(value => value.id);
    expect(await elsewhere("副本.chalklee")).toEqual(["b"]);
    expect(await elsewhere("高一/期末.chalklee")).toEqual(["c"]);
    expect(await readFile(await stored(), "utf8")).not.toContain("elsewhere");
  });

  it("are never written over when they cannot be read", async () => {
    await add("期中.chalklee", step("a"));
    const file = await stored();
    for (const content of ["{", JSON.stringify({ version: 2, steps: [] })]) {
      await writeFile(file, content);
      await expect(read("期中.chalklee")).rejects.toThrow();
      await expect(add("期中.chalklee", step("b"))).rejects.toThrow();
      expect(await readFile(file, "utf8")).toBe(content);
    }
    // A failure does not stop what is added after it.
    await rm(file);
    await add("期中.chalklee", step("c"));
    expect((await read("期中.chalklee")).map(value => value.id)).toEqual(["c"]);
  });

  it("leave out what could not be put into a document or is not in the workspace", async () => {
    const unsafe = { ...redraw, svg: redraw.svg.replace("<path", "<script>alert(1)</script><path") };
    for (const value of [null, {}, step("x", { redraw: unsafe }), step("x", { kind: "other" as never }), step("x", { said: "长".repeat(501) }), step("x", { kind: "original" })]) {
      await expect(add("期中.chalklee", value)).rejects.toThrow("无效");
    }
    const valid = { ...step("a"), file: "期中.chalklee" };
    await add("期中.chalklee", step("a"));
    await writeFile(await stored(), JSON.stringify({ version: 1, imageId: "figure", steps: [valid, { ...valid, id: "b", redraw: unsafe }, { ...valid, id: "c", file: "../外面.chalklee" }, null] }));
    expect((await read("期中.chalklee")).map(value => value.id)).toEqual(["a"]);
  });

  it("drop the oldest beyond a limit and need a document id that names a folder", async () => {
    for (let i = 0; i < 63; i++) await add("期中.chalklee", step(`s${i}`, { redraw: undefined }));
    const ids = (await read("期中.chalklee")).map(value => value.id);
    expect([ids.length, ids[0], ids.at(-1)]).toEqual([60, "s3", "s62"]);
    await expect(addFigureStep(root, at("期中.chalklee"), "../外面", "figure", step("a"))).rejects.toThrow();
    await expect(readFigureSteps(root, at("期中.chalklee"), "..", "figure")).rejects.toThrow();
  });
});
