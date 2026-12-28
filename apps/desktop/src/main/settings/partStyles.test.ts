import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { PartStyle } from "../../shared/document/savedPartStyle";
import { PartStyleLibrary } from "./partStyles";

let file: string;
beforeEach(async () => { file = path.join(await mkdtemp(path.join(tmpdir(), "chalklee-style-")), "styles.json"); });
afterEach(() => rm(path.dirname(file), { recursive: true, force: true }));

it("keeps concurrent saves across restarts, deduplicates copies and numbers duplicate names per part", async () => {
  const library = new PartStyleLibrary(file);
  const styles: PartStyle[] = [
    { for: "h2", css: "h2 { color: #c25e00 }", colours: "--design-primary: #aabbcc;", look: { fontSizePt: 13 } },
    { for: "tables", css: "", tableStyle: { look: "stripes", cellPaddingPt: 4 } },
    { for: "tables", css: "", tableStyle: { cellPaddingPt: 4, look: "stripes" } },
    { for: "tables", css: "", tableStyle: { look: "header" } },
    { for: "solutions", css: ":root { --design-solution-color: #7c3aed; }", category: { solutionSpacePt: 12 } },
    { for: "number.2", css: "", numbering: { numberLook: "pill" }, category: { brackets: true } },
    { for: "number.1", css: "", questionNumbering: { style: "circle" } },
    { for: "subNumbers", css: "", questionNumbering: { subLook: "disc" } }
  ];
  await Promise.all(styles.map(style => library.save({ name: "课堂", style })));
  const items = await new PartStyleLibrary(file).list();
  expect(items).toHaveLength(7);
  expect(items[2].name).toBe("课堂（2）");
  await expect(library.rename(items[2].id, "课堂")).rejects.toThrow("已经有");
  await library.rename(items[2].id, "练习");
  await library.delete(items[1].id);
  expect((await library.list())[1]).toMatchObject({ name: "练习", style: styles[3] });
});

it("refuses unrelated fields or CSS and does not overwrite an unreadable library", async () => {
  const library = new PartStyleLibrary(file);
  for (const style of [
    { for: "h1", css: "h2 { color: red; }" }, { for: "tables", css: "", tableStyle: { cellPaddingPt: 300 } },
    { for: "solutions", css: "body { color: red; }" }, { for: "subNumbers", css: "", questionNumbering: { subGapPt: 6 } }
  ]) await expect(library.save({ name: "试卷", style })).rejects.toThrow("不能保存");
  await writeFile(file, "incomplete");
  const item = { name: "练习", style: { for: "h2", css: "" } };
  await expect(library.save(item)).rejects.toThrow();
  expect(await readFile(file, "utf8")).toBe("incomplete");
  await rm(file);
  expect(await library.save(item)).toHaveLength(1);
});
