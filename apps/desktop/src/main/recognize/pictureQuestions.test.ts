import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createChalkLeeArchive, readChalkLeeArchive } from "@chalklee/format";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { AgentWorkspaceService } from "../agent/workspace";
import { latexJson } from "./latexJson";
import * as pictureParts from "./pictureParts";
import { pictureQuestionBlocks, recognizePictureQuestions, type AskPictureModel } from "./pictureQuestions";

vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => ({
  getSize: () => ({ width: 1000, height: 800 }), toBitmap: () => Buffer.alloc(1000 * 800 * 4, 255), crop: (rect: { width: number; height: number }) => ({ toPNG: () => Buffer.from(`crop ${rect.width}x${rect.height}`) })
}) } }));

let root: string, file: string;
const picture = (id: string, byte: number) => ({ id, path: `assets/${id}.png`, mediaType: "image/png", data: new Uint8Array(64).fill(byte) });
const image = (id: string, assetId: string) => ({ type: "image" as const, attrs: { id, assetId, widthPt: 300, heightPt: 200 } });

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "recognize-")));
  file = path.join(root, "讲义.chalklee");
  const document = createEmptyChalkLeeDocument("讲义", () => "title");
  document.content.content = [document.content.content[0], image("shot", "screenshot"), { type: "paragraph", attrs: { id: "after" }, content: [{ type: "text", text: "后面的话" }] }] as never;
  await writeFile(file, await createChalkLeeArchive(document, [picture("screenshot", 1)]));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const documents = () => new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: () => undefined, editGroup: "run" });
const paper = async () => (await readChalkLeeArchive(await readFile(file)));
const settle = vi.fn(async () => undefined);
const run = (replies: string[], options: { service?: AgentWorkspaceService; before?: () => Promise<unknown>; signal?: AbortSignal } = {}) => {
  const asked: string[] = [];
  const ask: AskPictureModel = async (_system, prompt) => { asked.push(prompt); await options.before?.(); return replies.shift()!; };
  return { asked, result: recognizePictureQuestions({ path: file, imageId: "shot" }, options.service ?? documents(), () => ask, settle, options.signal ?? new AbortController().signal) };
};
const reply = JSON.stringify({
  blocks: [{ type: "question", number: "15", stem: ["集合 $A=\\{x|x^2<1\\}$．", { type: "image", path: "别处.png", crop: [100, 100, 400, 500], alt: "数轴" }, "(1) 求 $A$；"], answer: ["(1) $(-1,1)$"], analysis: ["解方程"] }],
  unsure: []
});

describe("recognizing the questions in a picture", () => {
  it("puts them where the picture was in one edit, as printed there", async () => {
    const { result, asked } = run([reply]);
    expect(await result).toEqual({ status: "done", questions: 1, unsure: [], original: { id: expect.any(String), blocks: [expect.any(String)] } });
    expect(asked).toHaveLength(1);
    const { document, manifest } = await paper(), [title, question, after] = document.content.content as any[];
    expect([title.type, question.type, after.attrs.id]).toEqual(["heading", "question", "after"]);
    expect(question.attrs.number).toEqual({ mode: "fixed", label: "15" });
    expect(question.content.map((region: any) => region.type)).toEqual(["questionStem", "questionAnswer", "questionAnalysis"]);
    // Printed answers are not marked as ChalkLee AI's.
    expect(JSON.stringify(question)).not.toContain('"origin":"ai"');
    // The screenshot goes; the figure cut from it stays.
    expect(manifest.assets.map(asset => asset.id)).toEqual([expect.stringMatching(/^agent_image_/)]);
  });

  it("keeps the picture for checking the questions against", async () => {
    const { result } = run([reply]), done = await result;
    const [, question] = (await paper()).document.content.content as any[];
    expect(done).toMatchObject({ original: { blocks: [question.attrs.id] } });
    const read = await documents().readQuestions(file, { original: true });
    expect(read.questions[0]).toMatchObject({ id: question.attrs.id, fromPicture: true });
    expect(read.originals).toEqual([{ questionIds: [question.attrs.id], images: [1] }]);
    expect(read.pictures).toEqual([`data:image/png;base64,${Buffer.alloc(64, 1).toString("base64")}`]);
    expect(await documents().readQuestions(file)).not.toHaveProperty("pictures");
  });

  it("checks a picture's questions together", async () => {
    const two = JSON.stringify({ blocks: [{ type: "question", number: "1", stem: ["甲"] }, { type: "question", number: "2", stem: ["乙"] }] });
    await run([two]).result;
    const [first, second] = (await documents().readQuestions(file)).questions.map(({ id }) => id);
    expect((await documents().readQuestions(file, { questionIds: [first] })).questions).toHaveLength(1);
    const read = await documents().readQuestions(file, { questionIds: [first], original: true });
    expect(read.questions.map(({ id }) => id)).toEqual([first, second]);
    expect(read.originals).toEqual([{ questionIds: [first, second], images: [1] }]);
  });

  it("asks again once with what was wrong, and leaves the paper alone when that fails too", async () => {
    const before = await readFile(file);
    const good = run(['{"blocks":[{"type":"question","stem":["截断', reply]);
    expect(await good.result).toMatchObject({ status: "done" });
    expect(good.asked[1]).toContain("不是完整的 JSON");
    await writeFile(file, before);
    const bad = run(["不行", "还是不行"]);
    await expect(bad.result).rejects.toThrow("图片没有改动");
    expect(bad.asked).toHaveLength(2);
    expect((await readFile(file)).equals(before)).toBe(true);
  });

  it("leaves the paper alone when nothing is read, or the teacher deleted the picture meanwhile", async () => {
    const before = await readFile(file);
    expect(await run(['{"blocks":[],"unsure":[]}']).result).toEqual({ status: "empty" });
    expect(await run(['{"blocks":[{"type":"image","crop":[0,0,1000,1000]}]}']).result).toEqual({ status: "empty" });
    expect((await readFile(file)).equals(before)).toBe(true);
    const service = documents();
    expect(await run([reply], { service, before: () => service.removeContent(file, ["shot"]) }).result).toEqual({ status: "changed" });
    expect(JSON.stringify((await paper()).document)).not.toContain("集合");
  });

  it("keeps the questions when they cannot be typed and tagged", async () => {
    settle.mockRejectedValueOnce(new Error("超时"));
    expect(await run([reply]).result).toMatchObject({ status: "done", questions: 1 });
  });

  it("writes nothing once stopped", async () => {
    const before = await readFile(file), stop = new AbortController();
    await expect(run([reply], { signal: stop.signal, before: async () => stop.abort() }).result).rejects.toThrow();
    expect((await readFile(file)).equals(before)).toBe(true);
  });
});

describe("a picture too long to read whole", () => {
  const parts = [{ rect: { x: 0, y: 0, width: 1000, height: 400 }, dataUrl: "data:image/png;base64,AA==" }, { rect: { x: 0, y: 400, width: 1000, height: 400 }, dataUrl: "data:image/png;base64,AQ==" }];
  const inParts = (answers: Record<string, string[]>) => {
    vi.spyOn(pictureParts, "readablePicture").mockReturnValue({ size: { width: 1000, height: 800 }, parts });
    const asked: string[] = [];
    return { asked, result: recognizePictureQuestions({ path: file, imageId: "shot" }, documents(), view => async (_system, prompt) => { asked.push(prompt); return answers[view].shift()!; }, settle, new AbortController().signal) };
  };
  afterEach(() => { vi.restoreAllMocks(); });

  it("is read in parts and put back together in order", async () => {
    const { result, asked } = inParts({
      [parts[0].dataUrl]: ['{"blocks":[{"type":"question","number":"1","stem":["甲"]}]}'],
      [parts[1].dataUrl]: ['{"blocks":[{"type":"rest","stem":[{"type":"image","crop":[0,0,500,500]}],"answer":["C"]},{"type":"question","number":"2","stem":["乙"]}]}']
    });
    expect(await result).toMatchObject({ status: "done", questions: 2 });
    expect(asked.map(prompt => /第 (\d) 段，共 2 段/.exec(prompt)?.[1]).sort()).toEqual(["1", "2"]);
    const { document, manifest } = await paper(), [, first, second] = document.content.content as any[];
    expect(first.content.map((region: any) => region.type)).toEqual(["questionStem", "questionAnswer"]);
    expect(JSON.stringify(first.content[0])).toContain("甲");
    expect(JSON.stringify(second)).toContain("乙");
    expect(manifest.assets).toHaveLength(1);
  });

  it("is left as it is when a part cannot be read", async () => {
    const before = await readFile(file);
    const { result } = inParts({ [parts[0].dataUrl]: ['{"blocks":[{"type":"question","number":"1","stem":["甲"]}]}'], [parts[1].dataUrl]: ["不行", "还是不行"] });
    await expect(result).rejects.toThrow("图片没有改动");
    expect((await readFile(file)).equals(before)).toBe(true);
  });
});

describe("LaTeX in a JSON reply", () => {
  const text = (raw: string) => pictureQuestionBlocks(`{"blocks":[{"type":"paragraph","text":"${raw}"}]}`).blocks[0].text;
  it("reads commands whose backslash was not escaped", () => {
    expect(text(String.raw`$\frac{1}{2}\times\theta\neq\{x\}\right)$`)).toBe(String.raw`$\frac{1}{2}\times\theta\neq\{x\}\right)$`);
  });
  it("leaves escaped ones, line breaks and quotes as they are", () => {
    expect(text(String.raw`$\\frac{1}{2}\\\\ x$`)).toBe(String.raw`$\frac{1}{2}\\ x$`);
    expect(text(String.raw`Hello\nI am here.\nto be\t\"x\"`)).toContain("Hello\nI am here.");
    expect(latexJson(String.raw`"第一行\n第二行"`)).toBe(String.raw`"第一行\n第二行"`);
  });
});
