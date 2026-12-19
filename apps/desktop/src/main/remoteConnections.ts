import { REMOTE_PAGE_MARK } from "./rendererAssets";
import { REMOTE_ACCESS_PORT } from "./agent/remoteAccess";

/** Another computer's ChalkLee this one has opened, listed in the workspace menu until taken off. */
export interface StoredRemoteConnection { url: string; openedAt: number }

export const MAX_REMOTE_CONNECTIONS = 10;

/**
 * The address typed, as the origin to open: “192.168.1.5”, “192.168.1.5:5275”, “laptop.tail1234.ts.net” or a full
 * link from the other computer's settings. Without a scheme it is plain HTTP on remote access's port, as shown there.
 */
export function remoteConnectionOrigin(input: string): string {
  const typed = input.trim();
  if (!typed) throw new Error("请输入另一台电脑上显示的地址。");
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(typed);
  const invalid = "地址格式不对，请照另一台电脑“设置 > 远程访问”中显示的地址填写。";
  let url: URL;
  try { url = new URL(hasScheme ? typed : `http://${typed}`); } catch { throw new Error(invalid); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("地址应以 http:// 或 https:// 开头。");
  if (!url.hostname || url.username || url.password) throw new Error(invalid);
  if (!url.port && !hasScheme) url.port = String(REMOTE_ACCESS_PORT);
  return url.origin;
}

/** Shown in the menu: the address without the scheme, which is the same for all. */
export function remoteConnectionName(origin: string): string {
  return origin.replace(/^https?:\/\//, "");
}

/** The one just opened goes first; each appears once. */
export function rememberRemoteConnection(list: readonly StoredRemoteConnection[], url: string, now = Date.now()): StoredRemoteConnection[] {
  return [{ url, openedAt: now }, ...list.filter(item => item.url !== url)].slice(0, MAX_REMOTE_CONNECTIONS);
}

export function parseRemoteConnections(value: unknown): StoredRemoteConnection[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const { url, openedAt } = item as Record<string, unknown>;
    if (typeof url !== "string" || seen.has(url)) return [];
    try { if (remoteConnectionOrigin(url) !== url) return []; } catch { return []; }
    seen.add(url);
    return [{ url, openedAt: typeof openedAt === "number" ? openedAt : 0 }];
  }).slice(0, MAX_REMOTE_CONNECTIONS);
}

/** Whether a page is ChalkLee's remote access, which marks the page it serves. */
export const isRemoteAccessPage = (html: string) => html.includes(REMOTE_PAGE_MARK);
