import JSZip from "jszip";
import { zipChecksum } from "./zipChecksum";
import { chalkLeeAppearanceChanges, chalkLeeResolvedAppearance, type ChalkLeeStoredAppearance } from "./appearance";
import { validateChalkLeeBoxStyleCss, validateChalkLeeDesign } from "./design";
import { CHALKLEE_READABLE_SCHEMA_VERSIONS, chalkLeeBoxedQuestionsByClass, chalkLeeClassBadgesAsNumbers, chalkLeeCategoriesByClass, chalkLeeCategoriesByKind, chalkLeeQuestionFramesAsBoxes, chalkLeeUpgradedAppearance, restoreQuestionsInSolutions } from "./legacy";
import { normalizeChalkLeeDocument } from "./normalize";
import { chalkLeeNumberStart } from "./questionNumbering";
import { CHALKLEE_COVER_FIELD_MAX_LENGTH } from "./cover";
import { CHALKLEE_TOC_TITLE_MAX_LENGTH } from "./tableOfContents";
import { CHALKLEE_BOX_LABEL_MAX_LENGTH, needsLongTitle } from "./title";
import { chalkLeeSvgText, isChalkLeeSvgText, sameSvgLabelKinds } from "./svgText";
import { chalkLeeUnknownTypes } from "./vocabulary";
import {
  CHALKLEE_FORMAT_VERSION,
  CHALKLEE_MEDIA_TYPE,
  CHALKLEE_QUESTION_TITLE_MAX_LENGTH,
  CHALKLEE_SCHEMA_VERSION,
  type ChalkLeeArchive,
  type ChalkLeeArchiveAssetInput,
  type ChalkLeeSvgLabel,
  type ChalkLeeDocument,
  type ChalkLeeManifest
} from "./types";

/** What a reader says when a file needs a later version: a capability it does not know, or content it cannot edit. */
const NEEDS_LATER_VERSION = "这份文档用到了新版 ChalkLee 的功能，请更新 ChalkLee 后再打开。";

/**
 * Room to write in under a question's options: `answerLines` as a part of the question, after its options. Readers that
 * allow it only in the stem would show such a question but fail as it is edited.
 */
export const CHALKLEE_ANSWER_SPACE_AFTER_OPTIONS = "answer-space-after-options";

/** Question numbers that begin again, as in a section numbered from 1: readers without it would print others. */
export const CHALKLEE_QUESTION_NUMBER_START = "question-number-start";

/** Older readers count every child of a subquestion list as a numbered question. */
export const CHALKLEE_INTERLEAVED_MATERIAL = "interleaved-material";

/** A reader must apply the text of each placement instead of showing the SVG's original labels. */
export const CHALKLEE_IMAGE_TEXT = "image-text";

/** A cell can contain a grid of its own, including merged cells. */
export const CHALKLEE_NESTED_TABLES = "nested-tables";

/** What follows starts in a later column of its sheet: readers without it would start a new page there. */
export const CHALKLEE_COLUMN_START = "column-start";

/** Older readers would print decorations that were switched off. */
export const CHALKLEE_HIDDEN_PAGE_DECORATIONS = "hidden-page-decorations";

/** Formula source that exceeds the plain text length of a title field. */
export const CHALKLEE_LONG_TITLES = "long-titles";

/** Capabilities this version understands, as a file's manifest may require them. */
const UNDERSTOOD_CAPABILITIES: ReadonlySet<string> = new Set([
  CHALKLEE_ANSWER_SPACE_AFTER_OPTIONS, CHALKLEE_QUESTION_NUMBER_START, CHALKLEE_IMAGE_TEXT, CHALKLEE_NESTED_TABLES,
  CHALKLEE_COLUMN_START, CHALKLEE_HIDDEN_PAGE_DECORATIONS, CHALKLEE_INTERLEAVED_MATERIAL, CHALKLEE_LONG_TITLES
]);

/** The capabilities a document uses, which its manifest requires of a reader. */
export function chalkLeeRequiredCapabilities(document: ChalkLeeDocument): string[] {
  return collectCapabilities(document);
}

function collectCapabilities(document: ChalkLeeDocument, drawings?: Map<string, ChalkLeeSvgLabel[]>): string[] {
  const used = new Set<string>();
  const cover = document.appearance?.cover;
  if (needsLongTitle(cover?.title, CHALKLEE_COVER_FIELD_MAX_LENGTH.title)
    || needsLongTitle(cover?.subtitle, CHALKLEE_COVER_FIELD_MAX_LENGTH.subtitle)
    || needsLongTitle(document.appearance?.tableOfContents?.title, CHALKLEE_TOC_TITLE_MAX_LENGTH)) used.add(CHALKLEE_LONG_TITLES);
  if (document.appearance?.hidePageDecorations && document.appearance.pageDecorations?.length) used.add(CHALKLEE_HIDDEN_PAGE_DECORATIONS);
  type Part = { type?: unknown; attrs?: unknown; content?: unknown } | null | undefined;
  const visit = (node: Part) => {
    if (node?.type === "image" || node?.type === "imageInline") {
      const { svgText, assetId } = node.attrs as { svgText?: unknown; assetId: string } ?? {};
      if (svgText != null) {
        used.add(CHALKLEE_IMAGE_TEXT);
        if (drawings) {
          const other = drawings.get(assetId);
          if (!isChalkLeeSvgText(svgText) || other && !sameSvgLabelKinds(other, svgText)) throw new Error("图中文字与原图不匹配，请核对图片。");
          drawings.set(assetId, svgText);
        }
      }
    }
    if (node?.type === "question" || node?.type === "questionGroup") {
      const attrs = node.attrs as { number?: unknown; title?: unknown } | undefined;
      if (chalkLeeNumberStart(attrs?.number) !== null) used.add(CHALKLEE_QUESTION_NUMBER_START);
      if (needsLongTitle(attrs?.title, CHALKLEE_QUESTION_TITLE_MAX_LENGTH)) used.add(CHALKLEE_LONG_TITLES);
    }
    if (node?.type === "box" && needsLongTitle((node.attrs as { label?: unknown } | undefined)?.label, CHALKLEE_BOX_LABEL_MAX_LENGTH)) used.add(CHALKLEE_LONG_TITLES);
    if (node?.type === "pageBreak" && (node.attrs as { column?: unknown } | undefined)?.column != null) used.add(CHALKLEE_COLUMN_START);
    if (!Array.isArray(node?.content)) return;
    const parts = node.content as Part[];
    if (node.type === "question" && parts.some(part => part?.type === "answerLines")) used.add(CHALKLEE_ANSWER_SPACE_AFTER_OPTIONS);
    if (node.type === "subQuestionList" && parts.some(part => part?.type === "questionMaterial")) used.add(CHALKLEE_INTERLEAVED_MATERIAL);
    if (node.type === "tableCell" && parts.some(part => part?.type === "table")) used.add(CHALKLEE_NESTED_TABLES);
    for (const child of parts) visit(child);
  };
  visit(document.content);
  return [...used].sort();
}

/** Box styles' decoration CSS follows the same rules as document CSS. */
function validateBoxStyles(document: ChalkLeeDocument) {
  for (const [name, style] of Object.entries(document.appearance.boxStyles ?? {})) {
    if (!style.css) continue;
    try { validateChalkLeeBoxStyleCss(style.css); }
    catch (error) { throw new Error(`框样式 ${name}：${error instanceof Error ? error.message : String(error)}`); }
  }
}

const MIMETYPE_PATH = "mimetype";
const MANIFEST_PATH = "manifest.json";
const DOCUMENT_PATH = "document.json";
const COMPRESSED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
const ZIP_STORE_METHOD = "\x00\x00";
const SAVE_BATCH_BYTES = 4 * 1024 * 1024;

interface ChalkLeeArchiveCreationOptions {
  /** Keep already compressed raster images as STORE entries. */
  storeCompressedImages?: boolean;
}

interface PackedArchive {
  loadZip(): Promise<JSZip>;
  assetHashes: ReadonlyMap<string, string>;
  assetBytes: number;
  hasStoredInput: boolean;
  partial?: boolean;
  stored?: WeakMap<Uint8Array, { entry: PackedZipEntry; sha256: string; checksumReady: boolean }>;
}

type PackedZipEntry = JSZip.JSZipObject & {
  _data?: { compression?: { magic: string }; compressedContent?: Uint8Array; uncompressedSize?: number; crc32?: number };
};

/** A prepared ZIP member must contain exactly the supplied JSON, path and timestamp. */
type PrepareDocumentEntry = (path: string, text: string, date: Date) => Promise<JSZip.JSZipObject | undefined>;

export interface EditableChalkLeeArchive {
  archive: ChalkLeeArchive;
  /** An interactive caller can give input a turn between CPU-heavy stages of a large save. */
  prepareSave(document: ChalkLeeDocument, assets: ChalkLeeArchiveAssetInput[], prepareEntry?: PrepareDocumentEntry,
    yieldToInput?: () => Promise<void>): Promise<{ data: ArrayBuffer; canonical: ChalkLeeArchive }>;
}

/**
 * Keep private packed bytes so later text edits can reuse verified asset entries. Callers that own a whole
 * ArrayBuffer may transfer it, detaching the original even if validation subsequently fails. A file with node
 * or mark types this version does not define is refused: the editor would leave them out and save the file without them.
 */
export async function openChalkLeeArchiveForEditing(input: ArrayBuffer | Uint8Array,
  options?: { transfer?: boolean; yieldToInput?: () => Promise<void> }): Promise<EditableChalkLeeArchive> {
  const bytes = input instanceof ArrayBuffer
    ? new Uint8Array(options?.transfer ? structuredClone(input, { transfer: [input] }) : input.slice(0))
    : Uint8Array.from(input);
  const pause = bytes.byteLength >= 16 * 1024 * 1024 ? options?.yieldToInput : undefined;
  if (pause) await pause();
  const zip = await JSZip.loadAsync(bytes);
  if (pause) await pause();
  const reader = await archiveReader(zip);
  if (chalkLeeUnknownTypes(reader.document.content).length) throw new Error(NEEDS_LATER_VERSION);
  const archive = await unpackChalkLeeArchive(reader, pause);
  let packed = retainPackedAssets(zip, archive);
  return {
    archive,
    async prepareSave(document, assets, prepareEntry, yieldToInput) {
      const { data, manifestJson, documentJson } = await packChalkLeeArchive(document, assets, packed, { prepareEntry, yieldToInput, storeCompressedImages: packed.partial });
      if (yieldToInput) await yieldToInput();
      const stored = parseJson<StoredDocument>(documentJson, DOCUMENT_PATH);
      if (yieldToInput) await yieldToInput();
      const metadata = archiveMetadata(parseJson<ChalkLeeManifest>(manifestJson, MANIFEST_PATH), stored);
      // These are the same bytes that were just written or matched by digest.
      const canonical = { ...metadata, assets: Object.fromEntries(assets.map(asset => [asset.id, asset.data])) };
      // A partial cache is already bounded and can reuse an entry after undo.
      // A full cache may keep at most 1 MiB of discarded assets.
      const descriptors = canonical.manifest.assets;
      const remainingBytes = descriptors.reduce((sum, asset) => sum + asset.byteLength, 0);
      const reusePackedAssets = packed.partial || !packed.hasStoredInput && packed.assetBytes - remainingBytes <= 1024 * 1024
        && descriptors.every(asset => packed.assetHashes.get(asset.path) === asset.sha256);
      if (!reusePackedAssets) {
        // Index the new packed entries on demand, once another save needs them.
        packed = packedArchive(data, canonical.manifest);
      }
      // Copy only when the cached ZIP also retains views of the new output.
      const buffer = reusePackedAssets && data.buffer instanceof ArrayBuffer && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
        ? data.buffer : data.slice().buffer;
      return { data: buffer, canonical };
    }
  };
}

// Leave the loaded ZIP outside the save closure when keeping its raster
// entries would duplicate most of a large collection for very little gain.
function retainPackedAssets(zip: JSZip, { manifest, assets }: ChalkLeeArchive): PackedArchive {
  let size = 0, compressed = 0;
  for (const asset of manifest.assets) {
    if (!COMPRESSED_IMAGE_TYPES.has(asset.mediaType)) return packedArchive(zip, manifest);
    size += asset.byteLength;
    compressed += (zip.file(asset.path) as PackedZipEntry | null)?._data?.compressedContent?.byteLength ?? 0;
  }
  if (size < 16 * 1024 * 1024 || compressed < size * .95) return packedArchive(zip, manifest);

  // Illustrations can still benefit from DEFLATE in a book dominated by
  // photos. Copy just those compressed streams off the input buffer.
  const entries = new JSZip();
  const stored: NonNullable<PackedArchive["stored"]> = new WeakMap();
  const assetHashes = new Map<string, string>();
  let assetBytes = 0;
  for (const asset of manifest.assets) {
    const entry = zip.file(asset.path) as PackedZipEntry | null;
    const bytes = entry?._data?.compressedContent;
    if (entry?._data?.compression?.magic === ZIP_STORE_METHOD && typeof entry._data.crc32 === "number"
      && bytes?.byteLength === asset.byteLength && entry._data.uncompressedSize === asset.byteLength) {
      // Keep only the entry metadata while the editor owns this picture.
      // A view into the original ZIP would keep the entire file in memory.
      const data = assets[asset.id];
      entry._data.compressedContent = data;
      stored.set(data, { entry, sha256: asset.sha256, checksumReady: false });
      continue;
    }
    if (!entry?._data || !bytes || bytes.byteLength >= asset.byteLength * .95
      || assetBytes + bytes.byteLength > 8 * 1024 * 1024) continue;
    entry._data.compressedContent = Uint8Array.from(bytes);
    entries.files[asset.path] = entry;
    assetHashes.set(asset.path, asset.sha256);
    assetBytes += bytes.byteLength;
  }
  return { loadZip: async () => entries, assetHashes, assetBytes, hasStoredInput: false, partial: true, stored };
}

function packedArchive(source: JSZip | Uint8Array, manifest: ChalkLeeManifest): PackedArchive {
  let zip: Promise<JSZip> | undefined;
  return {
    loadZip: () => zip ??= source instanceof Uint8Array ? JSZip.loadAsync(source) : Promise.resolve(source),
    assetHashes: new Map(manifest.assets.map(asset => [asset.path, asset.sha256])),
    assetBytes: manifest.assets.reduce((sum, asset) => sum + asset.byteLength, 0),
    // Only STORE entries from the input need their CRC rebuilt on the first
    // save. A paper with only DEFLATE assets can keep its original ZIP index.
    hasStoredInput: !(source instanceof Uint8Array) && manifest.assets.some(asset =>
      (source.file(asset.path) as PackedZipEntry | null)?._data?.compression?.magic === ZIP_STORE_METHOD)
  };
}

export async function createChalkLeeArchive(
  document: ChalkLeeDocument,
  assets: ChalkLeeArchiveAssetInput[] = [],
  options?: ChalkLeeArchiveCreationOptions
): Promise<Uint8Array> {
  return (await packChalkLeeArchive(document, assets, undefined, options)).data;
}

/** Build and check the same manifest as a saved file before deciding which
 * version to write. An intermediate document need not become a ZIP. */
export async function createChalkLeeManifest(document: ChalkLeeDocument, assets: ChalkLeeArchiveAssetInput[] = []): Promise<ChalkLeeManifest> {
  return (await prepareArchive(document, assets)).manifest;
}

async function prepareArchive(document: ChalkLeeDocument, assets: ChalkLeeArchiveAssetInput[],
  previous?: PackedArchive, pause?: () => Promise<void>) {
  if (document.appearance.design) validateChalkLeeDesign(document.appearance.design.css);
  validateBoxStyles(document);
  if (document.schemaVersion !== CHALKLEE_SCHEMA_VERSION) {
    throw new Error(`不支持的 ChalkLee 文档版本：${document.schemaVersion}`);
  }

  const sortedAssets = [...assets].sort((left, right) => left.path.localeCompare(right.path));
  assertArchiveAssetInputs(sortedAssets);
  const drawings = new Map<string, ChalkLeeSvgLabel[]>();
  const requires = collectCapabilities(document, drawings);
  if (pause) await pause();

  // Web Crypto takes a copy before returning a promise. Bound that work and
  // the number of simultaneous copies when saving an illustrated paper.
  const descriptors: ChalkLeeManifest["assets"] = [];
  const reusable = new Map<string, PackedZipEntry>();
  for (let start = 0; start < sortedAssets.length;) {
    let end = start, bytes = 0;
    while (end < sortedAssets.length && (!pause || (end - start < 128 && bytes < SAVE_BATCH_BYTES))) {
      bytes += sortedAssets[end++].data.byteLength;
    }
    const batch = await Promise.all(sortedAssets.slice(start, end).map(async asset => {
      const labels = drawings.get(asset.id);
      if (labels) {
        if (asset.mediaType !== "image/svg+xml" || !sameSvgLabelKinds(chalkLeeSvgText(new TextDecoder().decode(asset.data)), labels)) {
          throw new Error("图中文字与原图不匹配，请核对图片。");
        }
        drawings.delete(asset.id);
      }
      const sha256 = await sha256Hex(asset.data);
      const cached = previous?.stored?.get(asset.data);
      if (cached && cached.sha256 === sha256 && cached.entry.name === asset.path && cached.entry._data) {
        // Never trust a checksum supplied by another ZIP writer. Rebuild it
        // once from the verified bytes, in the same bounded batches as SHA.
        if (!cached.checksumReady) {
          let crc = 0;
          for (let offset = 0; offset < asset.data.byteLength; offset += SAVE_BATCH_BYTES) {
            if (offset && pause) await pause();
            crc = zipChecksum(asset.data.subarray(offset, offset + SAVE_BATCH_BYTES), crc);
          }
          cached.entry._data.crc32 = crc;
          cached.checksumReady = true;
        }
        reusable.set(asset.path, cached.entry);
      }
      return { id: asset.id, path: asset.path, mediaType: asset.mediaType, byteLength: asset.data.byteLength, sha256 };
    }));
    for (const entry of batch) descriptors.push(entry);
    start = end;
    if (pause) await pause();
  }
  const manifest: ChalkLeeManifest = {
    format: "chalklee",
    formatVersion: CHALKLEE_FORMAT_VERSION,
    mediaType: CHALKLEE_MEDIA_TYPE,
    documentPath: DOCUMENT_PATH,
    documentId: document.id,
    createdAt: document.metadata.createdAt,
    updatedAt: document.metadata.updatedAt,
    assets: descriptors
  };
  if (drawings.size) throw new Error("图中文字缺少对应的原图，请核对图片。");
  if (requires.length) manifest.requires = requires;
  return { manifest, sortedAssets, reusable };
}

async function packChalkLeeArchive(
  document: ChalkLeeDocument,
  assets: ChalkLeeArchiveAssetInput[],
  previous?: PackedArchive,
  options?: ChalkLeeArchiveCreationOptions & { prepareEntry?: PrepareDocumentEntry; yieldToInput?: () => Promise<void> }
) {
  const pause = options?.yieldToInput;
  const { manifest, sortedAssets, reusable } = await prepareArchive(document, assets, previous, pause);
  const archiveDate = validArchiveDate(document.metadata.updatedAt);
  const packed = previous && manifest.assets.some(asset => previous.assetHashes.get(asset.path) === asset.sha256)
    ? await previous.loadZip() : null;
  const manifestJson = stableJson(manifest);
  const stored = storedDocument(normalizeChalkLeeDocument(document));
  if (pause) await pause();
  // On long papers indentation alone can be larger than all the content.
  const documentJson = stored.content.content.length < 1024 ? stableJson(stored)
    : pause ? await longDocumentJson(stored, pause) : JSON.stringify(stored) + "\n";
  if (pause) await pause();
  const zip = new JSZip();
  zip.file(MIMETYPE_PATH, CHALKLEE_MEDIA_TYPE, { compression: "STORE", date: archiveDate });
  zip.file(MANIFEST_PATH, manifestJson, { date: archiveDate });
  const documentEntry = await options?.prepareEntry?.(DOCUMENT_PATH, documentJson, archiveDate);
  if (documentEntry) zip.files[DOCUMENT_PATH] = documentEntry;
  else zip.file(DOCUMENT_PATH, documentJson, {
    date: archiveDate,
    // Interactive saves favor low latency. The document JSON is highly
    // compressible; keep the same ZIP format and reuse verified image entries.
    ...(previous ? { compressionOptions: { level: 6 } } : {})
  });
  if (sortedAssets.length) {
    zip.file("assets/", new Uint8Array(), { compression: "STORE", createFolders: false, date: archiveDate, dir: true });
  }
  for (const [index, asset] of sortedAssets.entries()) {
    const entry = reusable.get(asset.path) ??
      (previous?.assetHashes.get(asset.path) === manifest.assets[index].sha256 ? packed?.file(asset.path) : null);
    // JSZip keeps the on-disk method on its packed data, independently of the write options.
    const packedData = (entry as PackedZipEntry | null | undefined)?._data;
    const storedBytes = packedData?.compression?.magic === ZIP_STORE_METHOD ? packedData.compressedContent : undefined;
    // Rebuild the CRC for STORE entries from the input using the digest-verified bytes.
    if (entry && !(storedBytes && previous?.hasStoredInput)) {
      // Share the compressed bytes, but keep each save's entry metadata private.
      zip.files[asset.path] = Object.assign(Object.create(Object.getPrototypeOf(entry)), entry, {
        date: archiveDate, comment: "", unixPermissions: null, dosPermissions: null,
        options: { ...entry.options, compression: storedBytes ? "STORE" : "DEFLATE" }
      });
    } else {
      const compression = storedBytes || (options?.storeCompressedImages && COMPRESSED_IMAGE_TYPES.has(asset.mediaType)) ? "STORE" : undefined;
      zip.file(asset.path, storedBytes ?? asset.data, { compression, createFolders: false, date: archiveDate });
    }
  }

  const data = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 9 },
    platform: "UNIX"
  });
  return { data, manifestJson, documentJson };
}

export async function readChalkLeeArchive(input: ArrayBuffer | Uint8Array): Promise<ChalkLeeArchive> {
  return unpackChalkLeeArchive(await openChalkLeeArchiveForReading(input));
}

/** Read an unpacked document through the same upgrades, manifest and asset
 * checks as a saved file, without first building a temporary ZIP. */
export async function readChalkLeeArchiveFiles(files: ReadonlyMap<string, string | Uint8Array>): Promise<ChalkLeeArchive> {
  const zip = new JSZip();
  for (const [path, data] of files) zip.file(path, data, { createFolders: false });
  return unpackChalkLeeArchive(await archiveReader(zip));
}

async function unpackChalkLeeArchive({ manifest, document, readAsset }: ChalkLeeArchiveReader,
  pause?: () => Promise<void>): Promise<ChalkLeeArchive> {
  const assets: Record<string, Uint8Array> = {};
  let bytes = 0, count = 0;
  if (pause) await pause();
  for (const descriptor of manifest.assets) {
    assets[descriptor.id] = await readAsset(descriptor.id);
    bytes += descriptor.byteLength;
    count++;
    if (pause && (bytes >= 8 * 1024 * 1024 || count >= 128)) {
      await pause();
      bytes = count = 0;
    }
  }
  if (pause) await pause();
  return { manifest, document, assets };
}

export interface ChalkLeeArchiveReader extends Pick<ChalkLeeArchive, "manifest" | "document"> {
  readAsset(id: string): Promise<Uint8Array>;
}

/** Read metadata once and verify each requested asset as it is unpacked. */
export async function openChalkLeeArchiveForReading(input: ArrayBuffer | Uint8Array): Promise<ChalkLeeArchiveReader> {
  return archiveReader(await JSZip.loadAsync(input));
}

async function archiveReader(zip: JSZip): Promise<ChalkLeeArchiveReader> {
  const metadata = await readArchiveMetadata(zip);
  const descriptors = new Map(metadata.manifest.assets.map(asset => [asset.id, asset]));
  return {
    ...metadata,
    async readAsset(id) {
      const descriptor = descriptors.get(id);
      if (!descriptor) throw new Error(`ChalkLee 缺少素材：${id}`);
      const entry: PackedZipEntry = requiredFile(zip, descriptor.path);
      const packed = entry._data;
      const stored = packed?.compression?.magic === ZIP_STORE_METHOD ? packed.compressedContent : undefined;
      // An uncompressed member needs a private copy, but no streaming decode.
      // Keep both ZIP and manifest length checks, including for Buffer slices.
      const data = stored instanceof Uint8Array && stored.byteLength === packed?.uncompressedSize
        ? Uint8Array.from(stored) : await entry.async("uint8array");
      if (data.byteLength !== descriptor.byteLength) throw new Error(`素材长度不匹配：${descriptor.path}`);
      if (await sha256Hex(data) !== descriptor.sha256) throw new Error(`素材校验失败：${descriptor.path}`);
      return data;
    }
  };
}

/** Read document metadata without decompressing or hashing image assets. */
export async function readChalkLeeArchiveMetadata(input: ArrayBuffer | Uint8Array): Promise<Pick<ChalkLeeArchive, "manifest" | "document">> {
  return readArchiveMetadata(await JSZip.loadAsync(input));
}

async function readArchiveMetadata(zip: JSZip): Promise<Pick<ChalkLeeArchive, "manifest" | "document">> {
  const mimetype = await requiredFile(zip, MIMETYPE_PATH).async("text");
  if (mimetype !== CHALKLEE_MEDIA_TYPE) {
    throw new Error(`不是有效的 ChalkLee 文件：mimetype 为 ${JSON.stringify(mimetype)}`);
  }

  const manifest = parseJson<ChalkLeeManifest>(await requiredFile(zip, MANIFEST_PATH).async("text"), MANIFEST_PATH);
  const documentJson = await requiredFile(zip, DOCUMENT_PATH).async("text");
  const metadata = archiveMetadata(manifest, parseJson<StoredDocument>(documentJson, DOCUMENT_PATH));
  for (const descriptor of manifest.assets) requiredFile(zip, descriptor.path);
  return metadata;
}

let documentUpgrade: ((document: ChalkLeeDocument) => ChalkLeeDocument) | null = null;

/**
 * How the application brings what older documents wrote into its current form as each file is read: documents
 * written before ChalkLee 0.4 say how a question is answered in `attrs.kind`, which the application turns into
 * question types. Without one, a document is read as it was written.
 */
export function setChalkLeeDocumentUpgrade(upgrade: ((document: ChalkLeeDocument) => ChalkLeeDocument) | null) {
  documentUpgrade = upgrade;
}

function archiveMetadata(manifest: ChalkLeeManifest, stored: StoredDocument) {
  const normalized = normalizeChalkLeeDocument(openedDocument(stored));
  const document = documentUpgrade ? documentUpgrade(normalized) : normalized;
  assertManifestHeader(manifest, document);
  if (document.appearance.design) validateChalkLeeDesign(document.appearance.design.css);
  validateBoxStyles(document);
  assertManifestAssets(manifest);

  return { manifest, document };
}

type StoredDocument = Omit<ChalkLeeDocument, "schemaVersion" | "appearance"> & { schemaVersion: string; appearance?: ChalkLeeStoredAppearance };

/** Keep the compact JSON and property order of a long paper while letting the editor
 * paint between batches. The only array split here is the root list of blocks. */
async function longDocumentJson(document: StoredDocument, pause: () => Promise<void>) {
  const blocks = document.content.content;
  const chunks: string[] = [];
  let start = performance.now();
  for (let i = 0; i < blocks.length; i += 128) {
    chunks.push(JSON.stringify(blocks.slice(i, i + 128)).slice(1, -1));
    if (performance.now() - start >= 4) {
      await pause();
      start = performance.now();
    }
  }
  const withContent = (object: object, content: string) => {
    const fields: string[] = [];
    for (const [key, value] of Object.entries(object)) {
      const json = key === "content" ? content : JSON.stringify(value);
      if (json !== undefined) fields.push(JSON.stringify(key) + ":" + json);
    }
    return "{" + fields.join(",") + "}";
  };
  return withContent(document, withContent(document.content, "[" + chunks.join(",") + "]")) + "\n";
}

/** A file keeps only the appearance items the document changed; the rest follows the standard appearance. */
function storedDocument(document: ChalkLeeDocument): StoredDocument {
  return { ...document, appearance: chalkLeeAppearanceChanges(document.appearance) };
}

/** Documents in memory always carry their full appearance, in the current form whatever version wrote them. */
function openedDocument(stored: StoredDocument): ChalkLeeDocument {
  if (!CHALKLEE_READABLE_SCHEMA_VERSIONS.includes(stored.schemaVersion)) {
    throw new Error(`ChalkLee document 版本不受支持：${stored.schemaVersion}`);
  }
  const appearance = chalkLeeResolvedAppearance(chalkLeeUpgradedAppearance(stored.schemaVersion, stored.appearance));
  const document = restoreQuestionsInSolutions({ ...stored, schemaVersion: CHALKLEE_SCHEMA_VERSION, appearance });
  return chalkLeeClassBadgesAsNumbers(chalkLeeBoxedQuestionsByClass(chalkLeeCategoriesByClass(chalkLeeCategoriesByKind(chalkLeeQuestionFramesAsBoxes(document)))));
}

function assertManifestAssets(manifest: ChalkLeeManifest) {
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const asset of manifest.assets) {
    assertSafeAssetPath(asset.path);
    if (ids.has(asset.id)) throw new Error(`manifest 中存在重复素材 id：${asset.id}`);
    if (paths.has(asset.path)) throw new Error(`manifest 中存在重复素材路径：${asset.path}`);
    ids.add(asset.id);
    paths.add(asset.path);
  }
}

function assertArchiveAssetInputs(assets: ChalkLeeArchiveAssetInput[]) {
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const asset of assets) {
    if (!asset.id) throw new Error("ChalkLee 素材必须有稳定 id");
    if (ids.has(asset.id)) throw new Error(`重复的素材 id：${asset.id}`);
    if (paths.has(asset.path)) throw new Error(`重复的素材路径：${asset.path}`);
    assertSafeAssetPath(asset.path);
    ids.add(asset.id);
    paths.add(asset.path);
  }
}

function assertSafeAssetPath(assetPath: string) {
  if (!assetPath.startsWith("assets/") || assetPath.includes("\\") || assetPath.split("/").includes("..")) {
    throw new Error(`非法的 ChalkLee 素材路径：${assetPath}`);
  }
}

function assertManifestHeader(manifest: ChalkLeeManifest, document: ChalkLeeDocument) {
  if (
    manifest.format !== "chalklee" ||
    manifest.formatVersion !== CHALKLEE_FORMAT_VERSION ||
    manifest.mediaType !== CHALKLEE_MEDIA_TYPE ||
    manifest.documentPath !== DOCUMENT_PATH
  ) {
    throw new Error("ChalkLee manifest 版本或媒体类型不受支持");
  }
  const { requires } = manifest;
  if (requires !== undefined && (!Array.isArray(requires) || requires.some(capability => !UNDERSTOOD_CAPABILITIES.has(capability)))) {
    throw new Error(NEEDS_LATER_VERSION);
  }
  if (document.schemaVersion !== CHALKLEE_SCHEMA_VERSION) {
    throw new Error(`ChalkLee document 版本不受支持：${document.schemaVersion}`);
  }
  if (manifest.documentId !== document.id) {
    throw new Error("ChalkLee manifest 与 document 的 id 不一致");
  }
}

function requiredFile(zip: JSZip, path: string) {
  const file = zip.file(path);
  if (!file) throw new Error(`ChalkLee 缺少 ${path}`);
  return file;
}

function parseJson<T>(source: string, path: string): T {
  try {
    return JSON.parse(source) as T;
  } catch {
    throw new Error(`ChalkLee 中的 ${path} 不是有效 JSON`);
  }
}

function stableJson(value: unknown) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function validArchiveDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? new Date("2000-01-01T00:00:00.000Z") : date;
}

async function sha256Hex(data: Uint8Array) {
  const { buffer, byteOffset, byteLength } = data;
  // Web Crypto snapshots the bytes at the supplied offset. Copy only when
  // the backing buffer cannot be passed to a browser's digest implementation.
  const bytes = buffer instanceof ArrayBuffer && !("resizable" in buffer && buffer.resizable)
    ? new Uint8Array(buffer, byteOffset, byteLength)
    : Uint8Array.from(data);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
