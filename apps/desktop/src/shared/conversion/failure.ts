/**
 * A status code the service answered with: at the start of the message or after a colon, or named as one, and followed by
 * what it says or nothing. Not a number in what a model wrote, as "裁片右边缘约 x=500–532 处": taken for a server error,
 * a figure's finding failed the whole conversion.
 */
function answered(message: string, codes: string): boolean {
  return new RegExp(`(?:^|[：:]\\s*|\\b(?:status(?:\\s*code)?|HTTP(?:\\/[\\d.]+)?)\\s*[:=]?\\s*)(?:[A-Za-z]*Error:\\s*)?(?:${codes})(?=\\s*(?:[:：{]|$)|\\s+[A-Za-z])`, "i").test(message);
}

/** A hiccup on the way to the model: the same request may well go through a moment later. */
export function isTransientImportFailure(message: string): boolean {
  message = message.replace(/第\s*\d+\s*页/g, "");
  if (/insufficient_quota|allocated quota exceeded/i.test(message)) return false;
  return answered(message, "408|429|500|502|503|504") || /timed?\s*out|timeout|ETIMEDOUT|ECONNRESET|EAI_AGAIN|UND_ERR_SOCKET|fetch failed|network error|socket hang up|stream ended without finish_reason|^(?:TypeError:\s*)?terminated$|超时|连接中断|连不上模型服务|限制了请求速度/i.test(message);
}

/** The service turned the request away for coming too soon after others. It wasn't run, so it costs nothing to send again later. */
export function isRateLimitFailure(message: string): boolean {
  message = message.replace(/第\s*\d+\s*页/g, "");
  return !conversionServiceProblem(message) && (answered(message, "429") || /throttl|rate.{0,3}limit|too many requests|请求过于频繁|限制了请求速度/i.test(message));
}

/** The model's account has run out, which another model's may not have. */
export const BALANCE_PROBLEM = "模型余额或额度不足";
/** A conversion used far more of the model than conversions do; it is paused, and the teacher may go on with it. */
export const USAGE_PROBLEM = "这份转换的模型用量比平常高出很多";

const SERVICE_PROBLEMS = [
  [/模型用量比平常高出很多/, "", USAGE_PROBLEM],
  [/insufficient.{0,10}(?:quota|balance)|allocated quota exceeded|余额|额度/i, "402", BALANCE_PROBLEM],
  [/unauthorized|forbidden|invalid.{0,15}key|api.?key|authentication|鉴权|无权限|模型的 Key 无法使用/i, "401|403", "模型的 Key 无法使用"],
  [/invalid.{0,15}model|model.{0,20}not.{0,10}(?:found|exist)|所选模型无法使用/i, "404", "所选模型无法使用"]
] as const;

/** Page numbers in a reason are not status codes. */
const withoutPages = (message: string) => message.replace(/第\s*\d+\s*页/g, "");

/** What only the teacher can put right, in settings or by choosing to go on, so running again by itself changes nothing. */
export const conversionServiceProblem = (message: string) => SERVICE_PROBLEMS.find(([pattern, codes]) => pattern.test(withoutPages(message)) || !!codes && answered(withoutPages(message), codes))?.[2];

/** Whether a service answered with one of these status codes, as "401 Unauthorized". */
export const serviceAnswered = (message: string, codes: string) => answered(withoutPages(message), codes);

/** A failure in the teacher's words; what services and programs report is not meant to be read. */
export function conversionFailureText(message: string): string {
  const problem = conversionServiceProblem(message);
  if (problem) return `${problem}，进度已保存`;
  if (isRateLimitFailure(message)) return "模型服务限制了请求速度，进度已保存";
  if (isTransientImportFailure(withoutPages(message))) return "连不上模型服务，进度已保存";
  return /^[^{}]*[一-鿿][^{}]*$/.test(message) ? message.replace(/[。.]$/, "") : "中途出错，可继续转换";
}
