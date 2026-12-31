import { lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ARCHIVE_GUIDE_NAME, COLLECTION_FOLDERS } from "../../shared/questionBank/archivePaths";
import type { WorkspaceFileNode } from "../../shared/contracts";

export const ARCHIVE_GUIDE = `# 关于归档题目

这里按归档月份保存题目。每份 .chalklee 文档都可以独立打开，题目已有的配图、答案和解析会一起保留。即使原试卷被删除，也可以在 ChalkLee 中搜索已归档的题目。

## 整理文件时

- 归档文档可能是某些题目仅存的一份。请勿当作缓存或重复文件清理。
- 归档后，原卷和归档可以分别编辑。相同题面可能有不同的答案或解析。
- 删除试卷前，请在 ChalkLee 中查看哪些题只保存在这份试卷里。想独立保留整卷题目时，请先选择“归档文档中的题目”。

## 使用 AI 整理工作区时

请通过 ChalkLee 移动、改名或删除工作区文件。先检查删除会影响哪些题，告诉老师要移走哪些文件、会保留或失去多少题，得到同意后再执行。只有老师明确要求时，才可以放弃保留题目或删除归档文档。

如果无法连接 ChalkLee，请先打开应用并重试。不要改用系统命令直接删除文件。
`;

/** An optional note for people browsing the folder outside ChalkLee. Never replace a teacher's file. */
export async function ensureArchiveGuide(root: string, folder: typeof COLLECTION_FOLDERS[number]) {
  const directory = path.join(root, folder);
  try {
    if (!(await lstat(directory)).isDirectory()) return;
    await writeFile(path.join(directory, ARCHIVE_GUIDE_NAME), ARCHIVE_GUIDE, { flag: "wx" });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EEXIST" && code !== "ENOENT") console.warn("[workspace] 无法创建归档说明", error);
  }
}

/** Only our unedited guide stays out of the tree and Markdown conversion queues. */
export async function generatedArchiveGuides(root: string, files: WorkspaceFileNode[]) {
  const hidden = new Set<string>();
  const names = new Set(COLLECTION_FOLDERS.map(folder => path.join(root, folder, ARCHIVE_GUIDE_NAME)));
  for (const file of files) {
    if (file.name !== ARCHIVE_GUIDE_NAME || !names.has(file.path) || file.size !== Buffer.byteLength(ARCHIVE_GUIDE)) continue;
    if (await readFile(file.path, "utf8").catch(() => null) === ARCHIVE_GUIDE) hidden.add(file.path);
  }
  return hidden;
}
