import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { workspacePathContains } from "../../shared/workspace/paths";

/** The formats the rest of the pipeline can decode; the same list the editor accepts from disk. */
const MEDIA_TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml"
};

/** A page's figure, not a photo library — the same ceiling a downloaded picture has. */
export const LOCAL_IMAGE_MAX_BYTES = 25 * 1024 * 1024;

/**
 * The file a Markdown picture points at. A path is read beside the Markdown that names it, so a lesson that keeps
 * `图片/第3题.png` next to its `.md` needs no configuration. Anything outside the open workspace is refused: a
 * document should not be able to pull in `../../.ssh/id_rsa` by naming it.
 */
export function localImageFile(sourcePath: string, raw: string, workspaceRoot: string): string {
  // Markdown writes a path either plainly or in angle brackets, and may escape spaces as `%20`; a query string or
  // fragment is not part of a file name.
  const written = raw.trim().replace(/^<|>$/g, "").replace(/[?#].*$/, "");
  if (!written) throw new Error("图片路径为空。");
  let decoded = written;
  try { decoded = decodeURIComponent(written); } catch { /* keep the text as written */ }
  const file = path.isAbsolute(decoded) ? path.normalize(decoded) : path.resolve(path.dirname(sourcePath), decoded);
  // The boundary is checked before the format: a file outside the workspace is refused whatever it is.
  if (!workspacePathContains(workspaceRoot, file)) throw new Error(`图片不在当前工作区内：${written}`);
  const type = MEDIA_TYPES[path.extname(file).slice(1).toLowerCase()];
  if (!type) throw new Error(`不支持的图片格式：${path.basename(file)}（可用 png、jpg、gif、webp、svg）`);
  return file;
}

/** One picture a Markdown original names by path, read as it lies beside it. */
export async function readLocalImage(
  sourcePath: string,
  raw: string,
  workspaceRoot: string
): Promise<{ mediaType: string; data: Uint8Array }> {
  const file = localImageFile(sourcePath, raw, workspaceRoot);
  const info = await stat(file).catch(() => undefined);
  if (!info?.isFile()) throw new Error(`找不到图片：${path.basename(file)}`);
  if (info.size > LOCAL_IMAGE_MAX_BYTES) throw new Error(`图片太大（${Math.round(info.size / 1024 / 1024)} MB），上限 25 MB：${path.basename(file)}`);
  if (!info.size) throw new Error(`图片是空文件：${path.basename(file)}`);
  const bytes = await readFile(file);
  return { mediaType: MEDIA_TYPES[path.extname(file).slice(1).toLowerCase()], data: new Uint8Array(bytes) };
}
