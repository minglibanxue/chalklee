import { OcrError } from "./ocrReference";
import { serviceTurns } from "./serviceTurns";

/**
 * A self-hosted service parses few pages at once, often one after another; a second waiting there keeps it busy
 * between pages, and the rest wait in the app rather than time out in its queue.
 */
const PAGES_AT_ONCE = 2;
/** Once a page's turn comes. The first page may wait for models to load, and a computer without a GPU is slow. */
const PAGE_TIMEOUT = 10 * 60_000;
const MAX_JSON = 16 * 1024 * 1024;

const turnAt = serviceTurns(PAGES_AT_ONCE);

/** An OCR service deployed by the teacher or the school, answering JSON for one page posted as JSON. */
export interface LocalOcrService {
  /** The model, as in "PaddleOCR-VL 未能识别这一页". */
  model: string;
  /** The service in other messages, e.g. "PaddleOCR-VL 本地服务". */
  label: string;
  /** Said when the address answers but has no such service there. */
  noService: string;
  /** The service's own words for a failure, from its answer. */
  reason(body: any): string | undefined;
}

/** Posts one page and returns the service's answer, taking turns with the other pages sent to the same address. */
export function postLocalPage(service: LocalOcrService, baseUrl: string, path: string, payload: unknown, signal: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<any> {
  return turnAt(baseUrl, signal, async () => {
    const timeout = AbortSignal.timeout(PAGE_TIMEOUT);
    try {
      return await post(service, `${baseUrl}${path}`, payload, AbortSignal.any([signal, timeout]), fetchImpl);
    } catch (error) {
      signal.throwIfAborted();
      if (timeout.aborted) throw new OcrError(`${service.label}等待识别结果超时。`);
      throw error;
    }
  });
}

async function post(service: LocalOcrService, url: string, payload: unknown, signal: AbortSignal, fetchImpl: typeof fetch): Promise<any> {
  let response: Response;
  try {
    response = await fetchImpl(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), redirect: "error", signal });
  } catch {
    signal.throwIfAborted();
    // A service that cannot be reached would fail every page.
    throw new OcrError(`无法连接 ${service.label}，请确认服务已经启动、地址正确。`, true);
  }
  let body: any;
  try {
    const text = await response.text();
    body = text.length > MAX_JSON ? undefined : JSON.parse(text);
  } catch {
    signal.throwIfAborted();
    body = undefined;
  }
  const said = body === undefined ? undefined : service.reason(body);
  const reason = said ? `：${said.slice(0, 200)}` : "";
  if (response.status === 404 || response.status === 405) throw new OcrError(service.noService, true);
  if (response.status === 401 || response.status === 403) throw new OcrError(`${service.label}拒绝了请求（HTTP ${response.status}），请确认服务没有开启访问验证。`, true);
  if (response.status === 503) throw new OcrError(`${service.label}暂时不可用，可能还在加载模型，请稍后重试。`);
  if (response.status === 500) throw new OcrError(`${service.model} 未能识别这一页${reason}。`);
  if (!response.ok) throw new OcrError(`${service.label}请求失败（HTTP ${response.status}）${reason}。`);
  if (body === undefined) throw new OcrError(`${service.label}返回了无法读取的结果。`);
  return body;
}
