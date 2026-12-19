import { rendererAsset, type RendererSource } from "./rendererAssets";

export type RemoteMode = "remote" | "headless";

/** Keep each server's origin for its existing pairing, storage, downloads and HTML previews.
 * Inside a connected desktop window the editor itself always comes from this installation. */
export function remoteRenderer(
  source: RendererSource,
  modeFor: (origin: string) => RemoteMode | undefined,
  network: (request: Request) => Promise<Response>
) {
  return async (request: Request) => {
    const url = new URL(request.url);
    const mode = modeFor(url.origin);
    if (!mode || url.pathname.startsWith("/api/") || url.pathname.startsWith("/pages/")) {
      // An interrupted poll should reach the editor's reconnect handler as a failed fetch.
      return network(request).catch(() => Response.error());
    }
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
    const asset = await rendererAsset(source, url, request.headers.get("accept") ?? "*/*", mode).catch(() => null);
    if (!asset) return new Response(null, { status: 404 });
    let body = asset.bytes;
    if (source.devRendererUrl && url.pathname === "/@vite/client") {
      // The dev client derives its hot reload socket from its module URL. Keep it on this computer.
      const localClient = new URL("/@vite/client", source.devRendererUrl);
      body = Buffer.from(body.toString("utf8").replaceAll("import.meta.url", JSON.stringify(localClient.href)));
    }
    return new Response(request.method === "HEAD" ? null : body, {
      status: asset.status, headers: { "Content-Type": asset.type, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" }
    });
  };
}
