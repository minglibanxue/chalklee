import { localImagePaths, markdownImageSources } from "../../../shared/markdown/localImages";
import { readMarkdownSource } from "../../../shared/markdown/source";

type ReadImage = (src: string) => Promise<{ data: ArrayBuffer; mediaType: string } | null>;

/** The pictures one open note shows from its folder, each read once while the note is open. */
export interface MarkdownImages {
  /** The picture's address in this window once read, null when there is none, undefined before it is known. */
  peek(src: string): string | null | undefined;
  load(src: string): Promise<string | null>;
  dispose(): void;
}

/** A picture not found is looked for again after a while: the teacher may be typing its address or copying it in. */
const RETRY_MS = 3000;

export function createMarkdownImages(read: ReadImage): MarkdownImages {
  const cache = new Map<string, { promise: Promise<string | null>; url?: string | null; at: number }>();
  const urls = new Set<string>();
  let disposed = false;
  return {
    peek: src => cache.get(src)?.url,
    load(src) {
      if (disposed || !localImagePaths(src).length) return Promise.resolve(null);
      const known = cache.get(src);
      if (known && !(known.url === null && Date.now() - known.at > RETRY_MS)) return known.promise;
      const entry: { promise: Promise<string | null>; url?: string | null; at: number } = { promise: Promise.resolve(null), at: Date.now() };
      entry.promise = read(src).catch(() => null).then(found => {
        const url = found && !disposed ? URL.createObjectURL(new Blob([found.data], { type: found.mediaType })) : null;
        if (url) urls.add(url);
        entry.url = url; entry.at = Date.now();
        return url;
      });
      cache.set(src, entry);
      return entry.promise;
    },
    dispose() { disposed = true; for (const url of urls) URL.revokeObjectURL(url); urls.clear(); cache.clear(); }
  };
}

/** A picture element once its image is ready to draw, or null when the file does not decode. */
export async function markdownPicture(url: string, alt: string): Promise<HTMLImageElement | null> {
  const image = new Image();
  image.className = "markdown-picture"; image.alt = alt; image.draggable = false; image.src = url;
  try { await image.decode(); return image; } catch { return null; }
}

/** Puts each picture found in place of its label in rendered Markdown (render.ts); the others keep the label. */
export async function showMarkdownImages(root: ParentNode, images: MarkdownImages, shown?: () => void) {
  await Promise.all([...root.querySelectorAll<HTMLElement>(".markdown-image[data-src]")].map(async label => {
    const url = await images.load(label.dataset.src ?? "");
    const picture = url && await markdownPicture(url, label.dataset.alt ?? "");
    if (!picture) return;
    label.replaceWith(picture);
    shown?.();
  }));
}

const MAX_IMAGES = 300;

/** The pictures a note shows from its folder, keyed by their addresses as the conversion reads them, for a page view of it. */
export async function readMarkdownLocalImages(data: ArrayBuffer, read: ReadImage): Promise<Record<string, Uint8Array>> {
  let text: string;
  try { text = readMarkdownSource(data); } catch { return {}; }
  const images: Record<string, Uint8Array> = {};
  const sources = markdownImageSources(text).filter(src => localImagePaths(src).length).slice(0, MAX_IMAGES);
  await Promise.all(sources.map(async src => {
    const found = await read(src).catch(() => null);
    if (found) images[src] = new Uint8Array(found.data);
  }));
  return images;
}
