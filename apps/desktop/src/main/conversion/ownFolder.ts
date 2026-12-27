import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import { CHALKLEE_FORMAT_VERSION, CHALKLEE_MEDIA_TYPE, CHALKLEE_SCHEMA_VERSION, CHALKLEE_STANDARD_APPEARANCE, chalkLeeRequiredCapabilities, type ChalkLeeDocument } from "@chalklee/format";
import { figureTextScale } from "../../shared/conversion/printedText";
import { imageMediaType } from "../../shared/markdown/localImages";

/**
 * A document an external AI makes as a folder: `document.json` as a .chalklee stores it and its pictures in `assets/`,
 * each named by its asset ID. Packed here into the .chalklee it stands for, it is read and checked exactly as one; what
 * the container makes mechanical (the media type entry, the manifest, each picture's length and digest) is done for it.
 */

const MEDIA_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };
const EXTENSIONS: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp", "image/svg+xml": ".svg" };
/** Nodes that carry no ID of their own; every other node needs one. */
const WITHOUT_ID = new Set(["doc", "text", "hardBreak", "mathInline"]);
/** Each top-level block on lines of its own, a paragraph or heading on one line: readable, and each part found by searching. */
const ONE_LINE = new Set(["paragraph", "heading", "text", "mathInline", "image", "imageInline", "graphic", "blockMath", "blank", "hardBreak"]);

export const OWN_FOLDER_DOCUMENT = "document.json";

/** A picture named by where it is printed in the original: `{"type":"image","page":3,"crop":[x,y,width,height]}`, in thousandths of the page. */
export interface CutRequest { page: number; crop: [number, number, number, number] }
/**
 * Such a picture as cut: its bytes, its size on paper, and the box it was cut from, fitted to the drawing; with the size
 * the page's body text is printed at, when known, it is drawn in proportion with the document's text.
 */
export interface CutPicture { data: Uint8Array; mediaType: string; widthPt: number; heightPt: number; box: [number, number, number, number]; fitted: boolean; printedBodyPt?: number }
/** What cuts those pictures from the original. */
export type Cutter = (requests: CutRequest[]) => Promise<CutPicture[]>;
/** Of each picture cut from the original: the node it went in, where it was asked for and where it was cut. */
export interface CutPlace { nodeId: string; page: number; crop: number[]; box: number[]; fitted: boolean }

/** The keys a picture named by place is written with besides a node's own, taken off once it is cut. */
const PLACE_KEYS = ["page", "crop", "path", "alt", "widthPt"] as const;
const isPlaced = (node: Record<string, any>) => node.type === "image" && (node.page !== undefined || node.crop !== undefined) && typeof node.attrs?.assetId !== "string";

async function files(directory: string, base = directory): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const found: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await files(file, base));
    else if (entry.isFile()) found.push(path.relative(base, file).split(path.sep).join("/"));
  }
  return found;
}

/** Every object in a value, attributes and marks included. */
function walk(value: unknown, visit: (node: Record<string, any>) => void): void {
  if (Array.isArray(value)) { for (const item of value) walk(item, visit); return; }
  if (!value || typeof value !== "object") return;
  visit(value as Record<string, any>);
  for (const child of Object.values(value)) if (child && typeof child === "object") walk(child, visit);
}

/** Every node of the content tree; marks, which also have a type, are not nodes. */
function eachNode(node: unknown, visit: (node: Record<string, any>) => void): void {
  if (!node || typeof node !== "object" || Array.isArray(node)) return;
  visit(node as Record<string, any>);
  const content = (node as { content?: unknown }).content;
  if (Array.isArray(content)) for (const child of content) eachNode(child, visit);
}

/** What a model writing nodes by hand leaves out and nothing but bookkeeping decides: node IDs, the schema version, dates. */
function completed(parsed: unknown, title: string): Record<string, any> {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${OWN_FOLDER_DOCUMENT} 应是一个 JSON 对象，写法见 conversion_guide({part:"document"}) 的“最小示例”。`);
  const document = parsed as Record<string, any>;
  if (Array.isArray(document.content)) document.content = { type: "doc", content: document.content };
  if (document.content?.type !== "doc" || !Array.isArray(document.content.content)) throw new Error(`${OWN_FOLDER_DOCUMENT} 的 content 应为 {"type":"doc","content":[…]}。`);
  const now = new Date().toISOString();
  document.schemaVersion ??= CHALKLEE_SCHEMA_VERSION;
  document.id ??= "document_own";
  document.appearance ??= {};
  document.metadata = { ...document.metadata };
  if (typeof document.metadata.title !== "string" || !document.metadata.title.trim()) document.metadata.title = title;
  document.metadata.createdAt ??= now; document.metadata.updatedAt ??= now;
  const ids = new Set<string>();
  eachNode(document.content, node => { if (typeof node.attrs?.id === "string") ids.add(node.attrs.id); });
  let next = 0;
  eachNode(document.content, node => {
    if (typeof node.type !== "string" || WITHOUT_ID.has(node.type) || typeof node.attrs?.id === "string") return;
    let id: string;
    do id = `node_${++next}`; while (ids.has(id));
    ids.add(id);
    node.attrs = { ...node.attrs, id };
  });
  return document;
}

/** The asset IDs a document refers to, wherever it names one. */
function referencedAssets(document: Record<string, any>) {
  const ids = new Set<string>();
  walk(document, node => { if (typeof node.assetId === "string") ids.add(node.assetId); });
  return ids;
}

/**
 * The pictures the document names by where they are printed in the original, cut by `cut` and put in as pictures of
 * its own, each node then an image of it. Without `cut` (an original that is no PDF) naming one is an error.
 */
async function cutPictures(document: Record<string, any>, cut: Cutter | undefined): Promise<{ assets: { id: string; path: string; mediaType: string; data: Uint8Array }[]; places: CutPlace[] }> {
  const placed: Record<string, any>[] = [];
  eachNode(document.content, node => { if (isPlaced(node)) placed.push(node); });
  if (!placed.length) return { assets: [], places: [] };
  if (!cut) throw new Error("只有 PDF 原稿可以用 page 和 crop 从原稿裁图；其他原稿的图片在底稿的 assets/ 中，或自己放进 assets/ 用 assetId 引用。");
  const requests = placed.map((node): CutRequest => {
    const where = node.attrs?.id ? `图片 ${node.attrs.id}` : "图片";
    if (!Number.isInteger(node.page) || node.page < 1) throw new Error(`${where}的 page 应为原稿的页码（从 1 开始的整数）。`);
    const crop = node.crop;
    if (!Array.isArray(crop) || crop.length !== 4 || crop.some((value: unknown) => typeof value !== "number" || !Number.isFinite(value))) throw new Error(`${where}的 crop 应为 [x, y, 宽, 高]，按整页 0–1000 计算。`);
    const [x, y, width, height] = crop as number[];
    if (x < 0 || y < 0 || width < 5 || height < 5 || x + width > 1000.5 || y + height > 1000.5) throw new Error(`${where}的 crop 超出了页面或太小：[x, y, 宽, 高] 按整页 0–1000 计算，宽高至少 5。`);
    return { page: node.page, crop: [x, y, width, height] };
  });
  const pictures = await cut(requests);
  const assets: { id: string; path: string; mediaType: string; data: Uint8Array }[] = [], places: CutPlace[] = [];
  placed.forEach((node, index) => {
    const picture = pictures[index], request = requests[index];
    // Named by the place: two pictures cut from one place are one picture.
    const id = `cut_p${request.page}_${createHash("sha256").update(JSON.stringify(request)).digest("hex").slice(0, 8)}`;
    if (!assets.some(asset => asset.id === id)) assets.push({ id, path: `assets/cut/${id}${EXTENSIONS[picture.mediaType] ?? ".png"}`, mediaType: picture.mediaType, data: picture.data });
    const given = Number(node.attrs?.widthPt ?? node.widthPt), scale = figureTextScale(Number(document.appearance?.body?.fontSizePt) || CHALKLEE_STANDARD_APPEARANCE.body.fontSizePt, picture.printedBodyPt);
    const widthPt = Number.isFinite(given) && given > 0 ? Math.min(given, 520) : Math.min(picture.widthPt * scale, Math.max(picture.widthPt, 420));
    const alt = typeof node.alt === "string" && node.alt.trim() ? node.alt.trim().slice(0, 200) : node.attrs?.alt;
    for (const key of PLACE_KEYS) delete node[key];
    node.attrs = { ...node.attrs, assetId: id, widthPt: Math.round(widthPt * 100) / 100, heightPt: Math.round(widthPt * picture.heightPt / picture.widthPt * 100) / 100, ...(alt ? { alt } : {}) };
    places.push({ nodeId: node.attrs.id, page: request.page, crop: request.crop, box: picture.box.map(value => Math.round(value * 10) / 10), fitted: picture.fitted });
  });
  return { assets, places };
}

/**
 * Reads the inputs to a folder's .chalklee. A manifest.json left in it (a .chalklee unzipped) still names its
 * pictures' IDs; any other picture is named by its file name without the extension. Only the pictures the document
 * refers to go in, and those it names by their place in the original, cut by `cut`. `revision` stays the same while
 * the folder's content does.
 */
export async function readOwnFolder(folder: string, maxBytes: number, title: string, cut?: Cutter) {
  const text = await readFile(path.join(folder, OWN_FOLDER_DOCUMENT), "utf8").catch(() => { throw new Error(`文件夹中没有 ${OWN_FOLDER_DOCUMENT}：${folder}`); });
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch (error) { throw new Error(`${OWN_FOLDER_DOCUMENT} 不是有效的 JSON：${error instanceof Error ? error.message : String(error)}`); }
  const document = completed(parsed, title);
  const listed = new Map<string, string>();
  try {
    const manifest = JSON.parse(await readFile(path.join(folder, "manifest.json"), "utf8")) as { assets?: { id?: unknown; path?: unknown }[] };
    for (const asset of manifest.assets ?? []) if (typeof asset.id === "string" && typeof asset.path === "string") listed.set(asset.path, asset.id);
  } catch { /* No manifest: each picture is named by its file name. */ }
  const pictures = new Map<string, string>();
  for (const file of (await files(path.join(folder, "assets"))).map(name => `assets/${name}`)) {
    const id = listed.get(file) ?? path.basename(file, path.extname(file));
    if (pictures.has(id)) throw new Error(`assets 中有两张图片都叫“${id}”（${pictures.get(id)}、${file}），文件名去掉扩展名就是 assetId，请改成不同的名字。`);
    pictures.set(id, file);
  }
  const cuts = await cutPictures(document, cut);
  const used = referencedAssets(document);
  for (const asset of cuts.assets) used.delete(asset.id);
  const missing = [...used].filter(id => !pictures.has(id));
  if (missing.length) throw new Error(`${OWN_FOLDER_DOCUMENT} 引用的图片不在 assets 中：${missing.slice(0, 10).join("、")}${missing.length > 10 ? ` 等 ${missing.length} 张` : ""}。图片放在文件夹的 assets/ 中，文件名去掉扩展名就是 assetId，例如 assets/fig_1.png 的 assetId 是 fig_1。`);
  const assets: { id: string; path: string; mediaType: string; data: Uint8Array }[] = [...cuts.assets];
  let total = Buffer.byteLength(text) + cuts.assets.reduce((sum, asset) => sum + asset.data.byteLength, 0);
  const checkSize = () => {
    if (total > maxBytes) throw new Error(`文档超过 ${Math.round(maxBytes / 1024 / 1024)} MB，请压缩其中的图片后再交付。`);
  };
  checkSize();
  for (const id of [...used].sort()) {
    const file = pictures.get(id)!, named = MEDIA_TYPES[path.extname(file).toLowerCase()];
    if (!named) throw new Error(`不支持的图片格式：${file}。请用 PNG、JPEG、GIF、WebP 或 SVG。`);
    const data = await readFile(path.join(folder, ...file.split("/")));
    total += data.byteLength;
    checkSize();
    // A picture is what its bytes say, whatever its file is called.
    const holds = imageMediaType(data);
    assets.push({ id, path: file, mediaType: holds && EXTENSIONS[holds] ? holds : named, data });
  }
  const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
  const manifest = {
    format: "chalklee", formatVersion: CHALKLEE_FORMAT_VERSION, mediaType: CHALKLEE_MEDIA_TYPE, documentPath: OWN_FOLDER_DOCUMENT,
    documentId: document.id, createdAt: document.metadata.createdAt, updatedAt: document.metadata.updatedAt,
    assets: assets.map(asset => ({ id: asset.id, path: asset.path, mediaType: asset.mediaType, byteLength: asset.data.byteLength, sha256: digest(asset.data) }))
  };
  // Only generated cuts follow from the text. An agent can also put ordinary pictures under assets/cut/.
  const filesOnDisk = manifest.assets.slice(cuts.assets.length).map(asset => [asset.path, asset.sha256]);
  const revision = createHash("sha256").update(text).update(JSON.stringify(filesOnDisk)).digest("hex");
  // Hash the actual referenced files on every call, but only build the archive for a new revision.
  const pack = () => {
    const requires = chalkLeeRequiredCapabilities(document as ChalkLeeDocument);
    if (requires.length) Object.assign(manifest, { requires });
    const zip = new JSZip();
    zip.file("mimetype", CHALKLEE_MEDIA_TYPE, { compression: "STORE" });
    zip.file("manifest.json", JSON.stringify(manifest));
    zip.file(OWN_FOLDER_DOCUMENT, JSON.stringify(document));
    // This intermediate archive is read back immediately. Raster images are already compressed.
    for (const asset of assets) zip.file(asset.path, asset.data, { compression: asset.mediaType === "image/svg+xml" ? "DEFLATE" : "STORE" });
    return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  };
  return { pack, revision, cuts: cuts.places };
}

export async function packOwnFolder(folder: string, maxBytes: number, title: string, cut?: Cutter) {
  const { pack, revision, cuts } = await readOwnFolder(folder, maxBytes, title, cut);
  return { bytes: await pack(), revision, cuts };
}

/** JSON with each block on lines of its own and each paragraph on one line. */
export function ownFolderJson(value: unknown, indent = ""): string {
  if (!value || typeof value !== "object") return JSON.stringify(value);
  const node = value as Record<string, any>;
  if (!Array.isArray(value) && ONE_LINE.has(node.type)) return JSON.stringify(value);
  const compact = JSON.stringify(value);
  if (compact.length <= 100) return compact;
  const inner = indent + " ";
  if (Array.isArray(value)) return `[\n${value.map(item => inner + ownFolderJson(item, inner)).join(",\n")}\n${indent}]`;
  const fields = Object.entries(node).filter(([, item]) => item !== undefined);
  return `{\n${fields.map(([key, item]) => `${inner}${JSON.stringify(key)}: ${ownFolderJson(item, inner)}`).join(",\n")}\n${indent}}`;
}

const ID_PREFIXES: Record<string, string> = {
  question: "q", questionGroup: "group", questionStem: "stem", questionMaterial: "material", subQuestionList: "subs", optionGroup: "options",
  option: "opt", questionAnswer: "answer", questionAnalysis: "analysis", paragraph: "p", heading: "h", image: "img", imageInline: "img",
  graphic: "graphic", blockMath: "math", table: "table", tableRow: "row", tableCell: "cell", blank: "blank", box: "box"
};

/** Short IDs by kind (q3, p12, img4) in place of generated ones, with the anchors that name them: shorter to read and to write. */
function shortIds(document: Record<string, any>) {
  const renamed = new Map<string, string>(), counts = new Map<string, number>();
  eachNode(document.content, node => {
    if (typeof node.type !== "string" || typeof node.attrs?.id !== "string") return;
    const prefix = ID_PREFIXES[node.type] ?? "n", count = (counts.get(prefix) ?? 0) + 1;
    counts.set(prefix, count);
    renamed.set(node.attrs.id, `${prefix}${count}`);
    node.attrs.id = `${prefix}${count}`;
  });
  for (const anchor of document.provenance?.anchors ?? []) if (renamed.has(anchor.nodeId)) anchor.nodeId = renamed.get(anchor.nodeId);
  return renamed;
}

/** Sizes and places to a hundredth of a point or of the page's thousandth: what is printed does not change. */
function rounded(value: unknown): unknown {
  if (typeof value === "number") return Number.isInteger(value) ? value : Math.round(value * 100) / 100;
  if (Array.isArray(value)) return value.map(rounded);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rounded(item)]));
  return value;
}

/**
 * Writes a .chalklee out as such a folder, made new (one that is there already is an error), to be read and changed by hand: short IDs, sizes rounded, and
 * pictures put in the subfolder `groups` names for them (such as formulas/ for formulas cut as pictures). A picture
 * whose ID is no file name is given one, and so referred to.
 */
export async function writeOwnFolder(folder: string, archive: Uint8Array, groups: ReadonlyMap<string, string> = new Map()): Promise<{ ids: Map<string, string> }> {
  const zip = await JSZip.loadAsync(archive);
  const manifest = JSON.parse(await zip.file("manifest.json")!.async("text")) as { assets: { id: string; path: string; mediaType: string }[] };
  const document = rounded(JSON.parse(await zip.file(OWN_FOLDER_DOCUMENT)!.async("text"))) as Record<string, any>;
  const ids = shortIds(document);
  // Always a new folder: whatever is there already is never written over.
  await mkdir(path.dirname(folder), { recursive: true });
  await mkdir(folder);
  await mkdir(path.join(folder, "assets"));
  const renamed = new Map<string, string>(), taken = new Set<string>();
  for (const asset of manifest.assets) {
    let name = asset.id.replace(/[^\w.-]/g, "_");
    while (taken.has(name.toLowerCase())) name = `${name}_`;
    taken.add(name.toLowerCase());
    if (name !== asset.id) renamed.set(asset.id, name);
    const extension = EXTENSIONS[asset.mediaType] ?? path.extname(asset.path);
    const directory = path.join(folder, "assets", ...groups.has(asset.id) ? [groups.get(asset.id)!] : []);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, `${name}${extension}`), await zip.file(asset.path)!.async("uint8array"));
  }
  if (renamed.size) walk(document, node => { if (typeof node.assetId === "string" && renamed.has(node.assetId)) node.assetId = renamed.get(node.assetId); });
  await writeFile(path.join(folder, OWN_FOLDER_DOCUMENT), `${ownFolderJson(document)}\n`);
  return { ids };
}

/** Whether a delivered path is such a folder. */
export async function isOwnFolder(file: string): Promise<boolean> {
  return (await stat(file).catch(() => null))?.isDirectory() ?? false;
}
