import MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import { markdownMath } from "./math";

/** One picture a note shows from its folder: a page's figure, not a photo library. */
export const MARKDOWN_IMAGE_MAX_BYTES = 25 * 1024 * 1024;

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const DRIVE = /^[a-z]:[\\/]/i;
const ESCAPED = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g;

/**
 * The files on this computer a picture's address may name, relative to the note's folder unless absolute: the
 * address as written, then with its %-escapes read (markdown-it escapes spaces and Chinese names, and some notes
 * are written that way). Web, data and other addresses name no file here.
 */
export function localImagePaths(src: string): string[] {
  let value = src.trim();
  if (value.startsWith("<") && value.endsWith(">")) value = value.slice(1, -1).trim();
  value = value.replace(ESCAPED, "$1");
  if (!value || value.startsWith("//") || SCHEME.test(value) && !DRIVE.test(value)) return [];
  const paths = [value];
  try { paths.push(decodeURIComponent(value)); } catch { /* A lone % is part of the name. */ }
  return [...new Set(paths.map(item => item.replace(/\\/g, "/")))].filter(Boolean);
}

/** The same reading of a note as the conversion's (shared/markdown/document.ts), for its pictures only. */
const reader = new MarkdownIt({ html: false, breaks: false, typographer: false }).use(markdownMath);

/** Every picture address a note shows, once each, as markdown-it reads them. */
export function markdownImageSources(text: string): string[] {
  const found = new Set<string>();
  const visit = (tokens: Token[]) => {
    for (const token of tokens) {
      if (token.type === "image") { const src = token.attrGet("src"); if (src) found.add(src); }
      if (token.children) visit(token.children);
    }
  };
  visit(reader.parse(text, {}));
  return [...found];
}

/** What a picture file holds, read from its first bytes; an SVG by its name and its root element. */
export function imageMediaType(bytes: Uint8Array, name = ""): string | undefined {
  const starts = (at: number, ...values: number[]) => values.every((value, index) => bytes[at + index] === value);
  if (starts(0, 0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (starts(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  if (starts(0, 0x42, 0x4d)) return "image/bmp";
  if (/\.svg$/i.test(name) && /<svg[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 64 * 1024)))) return "image/svg+xml";
  return undefined;
}
