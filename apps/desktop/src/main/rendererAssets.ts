import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

export const REMOTE_PAGE_MARK = '<meta name="chalklee-access" content="remote">';
export const SERVER_PAGE_MARK = '<meta name="chalklee-server" content="headless">';

export const rendererTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".wasm": "application/wasm"
};

export interface RendererSource { rendererDirectory: string; devRendererUrl?: string }

/** The same editor runs in a local window, a connected window and a browser. Only the
 * connection type and the availability of server settings go into the remote entry page. */
export async function rendererAsset(source: RendererSource, url: URL, accept: string, mode: "local" | "remote" | "headless") {
  let type: string, bytes: Buffer<ArrayBuffer>, status = 200;
  let entry: boolean;
  if (source.devRendererUrl) {
    const target = new URL(source.devRendererUrl);
    target.pathname = url.pathname;
    target.search = url.search;
    const response = await fetch(target, { headers: { Accept: accept }, redirect: "error" });
    status = response.status;
    type = response.headers.get("content-type") ?? "application/octet-stream";
    bytes = Buffer.from(await response.arrayBuffer());
    entry = type.includes("text/html");
  } else {
    const base = await realpath(source.rendererDirectory);
    const candidate = await realpath(path.join(base, decodeURIComponent(url.pathname === "/" ? "index.html" : url.pathname)));
    const relative = path.relative(base, candidate);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || !(await stat(candidate)).isFile()) return null;
    type = rendererTypes[path.extname(candidate)] ?? "application/octet-stream";
    bytes = await readFile(candidate);
    entry = relative === "index.html";
  }
  if (mode !== "local" && entry) {
    const marks = REMOTE_PAGE_MARK + (mode === "headless" ? SERVER_PAGE_MARK : "");
    bytes = Buffer.from(bytes.toString("utf8").replace(/<head(\s[^>]*)?>/i, head => head + marks));
  }
  return { status, type, bytes };
}
