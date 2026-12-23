import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { saveWsdExport } from "./wsdExport";

it("exports both EE papers without replacing an original, earlier export or internal file", async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "chalklee-export-")));
  try {
    const target = path.join(root, "试卷（教师版）.wsd");
    const previous = path.join(root, "试卷（学生版）（2）.wsd");
    await writeFile(target, "original");
    await writeFile(previous, "student");
    const result = await saveWsdExport(target, Buffer.from("new teacher"), Buffer.from("new student"));
    expect(await readFile(target, "utf8")).toBe("original");
    expect(await readFile(previous, "utf8")).toBe("student");
    expect(await readFile(result.filePath, "utf8")).toBe("new teacher");
    expect(await readFile(result.studentPath!, "utf8")).toBe("new student");
    expect(await readdir(root)).toHaveLength(4);
    await mkdir(path.join(root, ".chalklee"));
    await expect(saveWsdExport(path.join(root, ".chalklee", "test.wsd"), Buffer.from("data"))).rejects.toThrow("内部文件夹");
  } finally { await rm(root, { force: true, recursive: true }); }
});
