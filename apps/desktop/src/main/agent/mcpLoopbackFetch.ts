import { Agent, request } from "node:http";
import { Readable } from "node:stream";

// In Node 24 even http.globalAgent can inherit NODE_USE_ENV_PROXY.
// A dedicated agent makes all ChalkLee bridge requests direct connections.
const directAgent = new Agent({ keepAlive: true });

/** The subset of fetch used by the MCP transport and the bridge heartbeat. */
export function mcpLoopbackFetch(origin: string) {
  return async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.origin !== origin ||
        url.username || url.password || url.search || url.hash || !["/mcp", "/mcp/connection"].includes(url.pathname)) {
      throw new Error("桥接请求必须指向本机 ChalkLee MCP。");
    }
    // MCP exchanges use JSON strings (or no body for GET/DELETE).
    const body = init?.body;
    if (body != null && typeof body !== "string") throw new Error("不支持的本机 MCP 请求内容。");
    return new Promise((resolve, reject) => {
      const outgoing = request(url, {
        method: init?.method,
        headers: Object.fromEntries(new Headers(init?.headers)),
        signal: init?.signal ?? undefined,
        agent: directAgent
      }, incoming => {
        try {
          const status = incoming.statusCode ?? 500;
          const headers = new Headers();
          for (let i = 0; i < incoming.rawHeaders.length; i += 2) headers.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
          const noBody = init?.method === "HEAD" || [204, 205, 304].includes(status);
          if (noBody) incoming.resume();
          resolve(new Response(noBody ? null : Readable.toWeb(incoming) as unknown as ReadableStream<Uint8Array>, {
            status, statusText: incoming.statusMessage, headers
          }));
        } catch (error) {
          incoming.destroy();
          reject(error);
        }
      });
      outgoing.once("error", reject);
      outgoing.end(body ?? undefined);
    });
  };
}
