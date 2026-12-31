/** Archive volumes are ordinary documents in a top-level folder. */
export const QUESTION_COLLECTION_FOLDER = "归档题目";
export const LEGACY_COLLECTION_FOLDER = "收录题目";
export const ARCHIVE_GUIDE_NAME = "归档说明.md";
export const COLLECTION_FOLDERS = [QUESTION_COLLECTION_FOLDER, LEGACY_COLLECTION_FOLDER] as const;

export function questionCollectionDocumentName(now = new Date(), volume = 1) {
  const month = now.getFullYear() + "年" + (now.getMonth() + 1) + "月";
  return volume === 1 ? month : month + "（" + volume + "）";
}

/** Copies are visible in the archive but never picked as a destination for new questions. */
export function archiveVolumeName(file: string) {
  const match = /^((\d{4}年\d{1,2}月)(?:（([1-9]\d*)）)?( 副本(?: \d+)?)?)\.chalklee$/.exec(file);
  if (!match) return;
  const volume = match[3] ? Number(match[3]) : 1;
  if (!Number.isSafeInteger(volume) || match[3] && volume === 1) return;
  return { title: match[1], month: match[2], volume, copy: Boolean(match[4]) };
}

export function isQuestionCollectionPath(relativePath: string) {
  const root = relativePath.replace(/\\/g, "/").split("/")[0];
  return COLLECTION_FOLDERS.some(name => root === name);
}

/** Old papers retain their original provenance. Only the names changed by a collision need a mapping. */
export type ArchiveRenames = [string, string][];

export function archivePathResolver(renames?: ArchiveRenames) {
  const names = renames && new Map(renames);
  return (value: string) => {
    if (!names || !value.startsWith(LEGACY_COLLECTION_FOLDER)) return value;
    const [folder, name, ...rest] = value.split(/[\\/]/);
    if (folder !== LEGACY_COLLECTION_FOLDER) return value;
    return name ? [QUESTION_COLLECTION_FOLDER, names.get(name) ?? name, ...rest].join("/") : QUESTION_COLLECTION_FOLDER;
  };
}

/** Session paths are absolute and use the workspace's own separator. */
export function archiveWorkspaceResolver(root: string, renames?: ArchiveRenames) {
  const resolve = archivePathResolver(renames);
  const sep = root.includes("\\") ? "\\" : "/";
  const prefix = root.endsWith(sep) ? root : root + sep;
  return (value: string) => {
    if (!renames || !value.startsWith(prefix)) return value;
    const relative = value.slice(prefix.length);
    const next = resolve(relative);
    return next === relative ? value : prefix + next.split("/").join(sep);
  };
}
