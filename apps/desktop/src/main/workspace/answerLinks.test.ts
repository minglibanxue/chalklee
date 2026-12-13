import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { conversionItemFor, conversionItems } from "../../shared/conversion/answerConversions";
import { setAnswerLinks } from "./answerLinks";
import { scanWorkspace } from "./files";

let root = "";
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); });

it("uses the teacher's selection after reopening, without silently taking a replacement or restoring a removed match", async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "chalklee-links-")));
  const [paper, suggested, key, notes] = ["周测试卷.pdf", "周测答案.pdf", "速查.docx", "讲评.pdf"].map(name => path.join(root, name));
  await Promise.all([paper, suggested, key, notes].map(file => writeFile(file, path.basename(file))));
  const scan = async () => (await scanWorkspace(root)).root.children.filter(node => node.kind === "file");
  const plan = async () => {
    const files = await scan();
    const item = conversionItemFor(files.find(file => file.path === paper)!, files);
    return item.joined?.map(file => file.path) ?? [];
  };
  expect(await plan()).toEqual([suggested]);
  await setAnswerLinks(root, paper, [key, notes]);
  expect(await plan()).toEqual([key, notes]);
  const files = await scan();
  const batch = conversionItems(files.filter(file => file.path !== suggested).reverse(), files);
  expect(batch.map(item => item.file.path)).toEqual([paper]);
  expect(batch[0].joined?.map(file => file.path)).toEqual([key, notes]);
  await writeFile(notes, "不同的讲评稿");
  expect(await plan()).toEqual([key]);
  await setAnswerLinks(root, paper, []);
  expect(await plan()).toEqual([]);
  const reopened = await scan();
  expect(conversionItems(reopened.filter(file => [paper, suggested].includes(file.path)), reopened)).toHaveLength(2);
});
