import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createChalkLeeArchive, type ChalkLeeDocument } from "@chalklee/format";
import type { WorkspaceFileNode, WorkspaceNode } from "../../shared/contracts";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { skillsPrompt } from "../agent/assistant/prompt";
import { scanWorkspace, writeWorkspaceDocument } from "./files";
import { readSkills } from "./skills";
import { createWorkspaceSkill } from "./htmlPages";
import { parse } from "yaml";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
const files = (nodes: WorkspaceNode[]): WorkspaceFileNode[] => nodes.flatMap(node => node.kind === "directory" ? files(node.children) : [node]);
/** A ChalkLee document whose first line after its title says what it is for. */
const page = (title: string, use: string): ChalkLeeDocument => {
  const document = createEmptyChalkLeeDocument(title);
  document.content.content = [document.content.content[0], { type: "paragraph", attrs: { id: "use" }, content: [{ type: "text", text: use }] }];
  return document;
};
const bytes = async (document: ChalkLeeDocument) => { const data = await createChalkLeeArchive(document); return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer; };

describe("workspace skills", () => {
  it("creates the first skill ready to open, with the same purpose in the tree and AI catalog", async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-skills-"))); roots.push(root);
    const draft = { name: " 课后巩固.md ", description: "根据本节课的讲义出练习。", instructions: "1. 按难度排序。\n2. 答案放在最后。" };
    const { directory, packageDirectory, file } = await createWorkspaceSkill(root, draft);
    expect(directory.path).toBe(path.join(root, "技能"));
    expect(packageDirectory.path).toBe(path.join(directory.path, "ke-hou-gong-gu"));
    expect(file).toMatchObject({ name: "SKILL.md", extension: "md", path: path.join(packageDirectory.path, "SKILL.md"),
      skill: { displayName: "课后巩固", description: draft.description } });
    expect(await readSkills(root)).toEqual([{ name: "课后巩固", path: "技能/ke-hou-gong-gu/SKILL.md", description: draft.description }]);
    expect(files((await scanWorkspace(root)).root.children)[0].skill).toEqual(file.skill);
    await expect(createWorkspaceSkill(root, { ...draft, name: "课后巩固", instructions: "替换" })).rejects.toThrow("已存在");
    const source = await readFile(file.path, "utf8");
    expect(parse(source.split("---")[1])).toEqual({ name: packageDirectory.name, description: draft.description, metadata: { "chalklee-display-name": "课后巩固" } });
    expect(source).toContain(`## 具体要求\n\n${draft.instructions}`);
    const saved = await writeWorkspaceDocument(root, file.path, new TextEncoder().encode(source.replace(draft.description, "检查例题。")).buffer, file.modifiedAt);
    expect(saved.skill).toEqual({ displayName: "课后巩固", description: "检查例题。" });
    const next = await createWorkspaceSkill(root, { name: "校对", description: "检查答案: #1", instructions: "" });
    expect((await readSkills(root)).find(item => item.name === "校对")?.description).toBe("检查答案: #1");
    expect(await readFile(next.file.path, "utf8")).toContain("# 校对\n\n检查答案: #1");
    expect(await readSkills(root)).toHaveLength(2);
  });

  it("reserves the whole package, preserves existing folders and keeps sample files out of the catalog", async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-skills-"))); roots.push(root);
    const draft = { name: "review", description: "检查答案", instructions: "" };
    await mkdir(path.join(root, "技能", "review"), { recursive: true });
    await writeFile(path.join(root, "技能", "review", "样板.md"), "原文");
    await expect(createWorkspaceSkill(root, draft)).rejects.toThrow("已存在");
    expect(await readFile(path.join(root, "技能", "review", "样板.md"), "utf8")).toBe("原文");
    await expect(stat(path.join(root, "技能", "review", "SKILL.md"))).rejects.toMatchObject({ code: "ENOENT" });
    const long = { ...draft, name: "单元复习".repeat(12) };
    const results = await Promise.allSettled([createWorkspaceSkill(root, long), createWorkspaceSkill(root, long)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const [created] = results.flatMap(item => item.status === "fulfilled" ? [item.value] : []);
    expect(created.packageDirectory.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(created.packageDirectory.name.length).toBeLessThanOrEqual(64);
    await mkdir(path.join(created.packageDirectory.path, "references"));
    await writeFile(path.join(created.packageDirectory.path, "references", "样例.md"), "资料");
    expect((await readSkills(root)).map(item => item.name).sort()).toEqual([long.name, "样板"].sort());
  });

  it("rejects invalid drafts before creating a folder and never writes through a linked skills folder", async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-skills-"))); roots.push(root);
    const folder = path.join(root, "技能"), draft = { name: "校对", description: "核对题目与答案。", instructions: "" };
    await expect(createWorkspaceSkill(root, { ...draft, name: "../校对" })).rejects.toThrow("技能名称");
    await expect(createWorkspaceSkill(root, { ...draft, description: " " })).rejects.toThrow("什么时候用");
    await expect(createWorkspaceSkill(root, { ...draft, description: "长".repeat(1025) })).rejects.toThrow("1024");
    await expect(createWorkspaceSkill(root, { name: "备课", markdown: "---\nname: lesson\ndescription: 没有结束" })).rejects.toThrow("YAML");
    await expect(stat(folder)).rejects.toMatchObject({ code: "ENOENT" });
    await symlink(root, folder, "junction");
    await expect(createWorkspaceSkill(root, draft)).rejects.toThrow("普通文件夹");
    await expect(stat(path.join(root, "校对.md"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("lists the skills in the 技能 folder for ChalkLee AI and marks them in the tree", async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-skills-"))); roots.push(root);
    expect(await readSkills(root)).toEqual([]);
    await mkdir(path.join(root, "技能", "unit-review"), { recursive: true });
    await writeFile(path.join(root, "技能", "出单元巩固练习.md"), "---\nname: unit-practice\ndescription: 学完一个单元后出巩固练习\n---\n\n# 步骤");
    await writeFile(path.join(root, "技能", "unit-review", "SKILL.md"), "# 单元复习\n");
    await writeFile(path.join(root, "技能", ".草稿.md"), "description: 不算");
    await writeFile(path.join(root, "SKILL.md"), "---\nname: stray\ndescription: 下载来的，不算\n---\n");
    const skills = await readSkills(root);
    expect(skills).toHaveLength(2);
    expect(skills).toContainEqual({ name: "unit-review", path: "技能/unit-review/SKILL.md", description: "单元复习" });
    expect(skills).toContainEqual({ name: "出单元巩固练习", path: "技能/出单元巩固练习.md", description: "学完一个单元后出巩固练习" });
    expect(skillsPrompt(skills)).toContain("- 《出单元巩固练习》技能/出单元巩固练习.md：学完一个单元后出巩固练习");
    expect(skillsPrompt([])).toBeNull();

    const scanned = files((await scanWorkspace(root)).root.children);
    expect(scanned.find(file => file.name === "出单元巩固练习.md")?.skill).toEqual({ description: "学完一个单元后出巩固练习" });
    expect(scanned.find(file => file.path === path.join(root, "SKILL.md"))?.skill).toBeUndefined();

    // The window skips its own saves when rescanning, so the save reports the skill's new use.
    const file = path.join(root, "技能", "出单元巩固练习.md");
    const saved = await writeWorkspaceDocument(root, file, new TextEncoder().encode("---\nname: unit-practice\ndescription: 按进度出巩固练习\n---\n").buffer, (await stat(file)).mtimeMs);
    expect(saved.skill).toEqual({ description: "按进度出巩固练习" });
    const note = path.join(root, "SKILL.md");
    expect((await writeWorkspaceDocument(root, note, new TextEncoder().encode("改过").buffer, (await stat(note)).mtimeMs)).skill).toBeUndefined();
  });

  it("takes ChalkLee documents as skills, and leaves a SKILL.md folder's other files to that skill", async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-skills-"))); roots.push(root);
    await mkdir(path.join(root, "技能", "unit-review", "参考"), { recursive: true });
    const skill = path.join(root, "技能", "按进度出题.chalklee"), sample = path.join(root, "技能", "unit-review", "样板.chalklee");
    await writeFile(skill, new Uint8Array(await bytes(page("按进度出题", "按教学进度出巩固练习，每次 20 题"))));
    await writeFile(path.join(root, "技能", "unit-review", "SKILL.md"), "---\nname: unit-review\ndescription: 单元复习\n---\n");
    await writeFile(sample, new Uint8Array(await bytes(page("样板", "七年级上册 Unit 1 巩固练习"))));
    await writeFile(path.join(root, "技能", "unit-review", "参考", "题型.md"), "# 题型");

    expect(await readSkills(root)).toEqual([
      { name: "按进度出题", path: "技能/按进度出题.chalklee", description: "按教学进度出巩固练习，每次 20 题" },
      { name: "unit-review", path: "技能/unit-review/SKILL.md", description: "单元复习" }
    ]);
    const scanned = files((await scanWorkspace(root)).root.children);
    expect(scanned.filter(file => file.skill).map(file => [file.name, file.skill!.description])).toEqual([["SKILL.md", "单元复习"], ["按进度出题.chalklee", "按教学进度出巩固练习，每次 20 题"]]);
    // A listing of only the materials still knows whose they are.
    expect(files((await scanWorkspace(path.join(root, "技能", "unit-review", "参考"), { workspaceRoot: root })).root.children)[0].skill).toBeUndefined();

    // Saving reports a document skill's new use; a sample saved beside a SKILL.md stays a sample.
    const saved = await writeWorkspaceDocument(root, skill, await bytes(page("按进度出题", "按教学进度出巩固练习，每次 10 题")), (await stat(skill)).mtimeMs);
    expect(saved.skill).toEqual({ description: "按教学进度出巩固练习，每次 10 题" });
    expect((await writeWorkspaceDocument(root, sample, await bytes(page("样板", "改过")), (await stat(sample)).mtimeMs)).skill).toBeUndefined();
  });

  it("recognizes the same skills in the menu and AI catalog beyond a hundred files and in deep folders", async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-many-skills-"))); roots.push(root);
    const folder = path.join(root, "技能"), deep = path.join(folder, "甲/乙/丙/丁/戊");
    await mkdir(deep, { recursive: true });
    await writeFile(path.join(deep, "SKILL.md"), "出期末试卷");
    await writeFile(path.join(deep, "样板.md"), "例题");
    await Promise.all(Array.from({ length: 101 }, (_, i) => writeFile(path.join(folder, `练习${i}.md`), "出练习")));
    const skills = await readSkills(root);
    expect(skills).toHaveLength(102);
    expect(skills).toContainEqual({ name: "戊", path: "技能/甲/乙/丙/丁/戊/SKILL.md", description: "出期末试卷" });
    const scanned = files((await scanWorkspace(root)).root.children);
    expect(scanned.filter(file => file.skill)).toHaveLength(102);
    expect(scanned.find(file => file.name === "样板.md")?.skill).toBeUndefined();
  });

  it("keeps the list short when there are many skills", () => {
    const many = Array.from({ length: 80 }, (_, index) => ({ name: `技能${index}`, path: `技能/技能${index}.md`, description: "用途".repeat(60) }));
    const prompt = skillsPrompt(many)!;
    expect(prompt.length).toBeLessThan(6500);
    expect(prompt).toMatch(/另有 \d+ 个技能未列出/);
  });
});
