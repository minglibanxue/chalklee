import { randomUUID } from "node:crypto";
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WorkspaceFileNode } from "../../shared/contracts";
import { canLinkAnswers } from "../../shared/conversion/answerFiles";
import { readWorkspaceSourceHash } from "../conversion/workspaceLinks";
import { isIgnoredName } from "./treeEntries";
import { workspaceStorageDirectory } from "./storage";

type Original = { name: string; size: number; hash: string };
type Link = { folder: string; paper: Original; answers: Original[] };
const fileName = "answer-links.json";
const folderOf = (root: string, file: string) => path.relative(root, path.dirname(file)).split(path.sep).join("/");

async function links(root: string): Promise<Link[]> {
  try {
    const directory = await workspaceStorageDirectory(root, ["originals"], false);
    const value = JSON.parse(await readFile(path.join(directory, fileName), "utf8"));
    const valid = (file: Original) => file && typeof file.name === "string" && Number.isSafeInteger(file.size) && /^[a-f0-9]{64}$/.test(file.hash);
    if (!Array.isArray(value) || !value.every(row => typeof row?.folder === "string" && valid(row.paper) && Array.isArray(row.answers) && row.answers.every(valid)))
      throw new Error("无法读取答案和解析的关联记录。");
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Paths have been resolved within the workspace. Only the originals themselves, never copies, are used. */
export async function setAnswerLinks(root: string, paper: string, answers: string[]) {
  const files = [paper, ...answers];
  if (new Set(files).size !== files.length || files.some(file => path.dirname(file) !== path.dirname(paper)
    || path.relative(root, file).split(path.sep).some(isIgnoredName) || !/\.(pdf|docx?)$/i.test(file))) throw new Error("请选择试卷所在文件夹中的其他 PDF 或 Word 原稿。");
  const [original, ...attached] = await Promise.all(files.map(async file => ({
    name: path.basename(file), size: (await stat(file)).size, hash: await readWorkspaceSourceHash(file)
  })));
  const folder = folderOf(root, paper);
  const names = new Set(files.map(file => path.basename(file)));
  const rows = (await links(root)).filter(row => row.folder !== folder || !names.has(row.paper.name));
  for (const row of rows) if (row.folder === folder) row.answers = row.answers.filter(answer => !names.has(answer.name));
  rows.push({ folder, paper: original, answers: attached });
  const directory = await workspaceStorageDirectory(root, ["originals"], true);
  const target = path.join(directory, fileName), tmp = target + "." + randomUUID() + ".next";
  await writeFile(tmp, JSON.stringify(rows), { mode: 0o600, flag: "wx" });
  await rename(tmp, target);
}

/** Never attach a different document just because it now has an old name. [] means explicitly unlinked. */
export async function applyAnswerLinks(root: string, files: WorkspaceFileNode[]) {
  const rows = await links(root);
  if (!rows.length) return;
  const byName = new Map(files.filter(canLinkAnswers).map(file => [JSON.stringify([folderOf(root, file.path), file.name]), file]));
  for (const row of rows) {
    const find = async (source: Original) => {
      const file = byName.get(JSON.stringify([row.folder, source.name]));
      return file && file.size === source.size && await readWorkspaceSourceHash(file.path).catch(() => "") === source.hash ? file : undefined;
    };
    const paper = await find(row.paper);
    if (!paper) continue;
    const answers = await Promise.all(row.answers.map(find));
    paper.answerPaths = answers.flatMap(file => file ? [file.path] : []);
  }
}
