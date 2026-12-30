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

/** A brief rate limit eligible for automatic retry. Longer service pauses wait for the teacher to continue. */
export function isRateLimitFailure(message: string): boolean {
  message = message.replace(/第\s*\d+\s*页/g, "");
  return !conversionServiceProblem(message) && (answered(message, "429") || /throttl|rate.{0,3}limit|too many requests|请求过于频繁|限制了请求速度/i.test(message));
}

/** The model's account has run out, which another model's may not have. */
export const BALANCE_PROBLEM = "模型余额或额度不足";
/** A conversion used far more of the model than conversions do; it is paused, and the teacher may go on with it. */
export const USAGE_PROBLEM = "这份转换的模型用量比平常高出很多";

/** These pauses can outlast a short retry loop. They require neither payment nor an automatic model switch. */
export const DOUBAO_BUSY = "豆包 CLI 请求过于频繁";
export const DOUBAO_PACED = "已达到 ChalkLee 设置的豆包 CLI 每小时提问上限";
export const DOUBAO_DISCONNECTED = "豆包 CLI 连接已断开";
export const DOUBAO_LOGIN = "豆包 CLI 尚未登录或登录已过期";
export const DOUBAO_NO_REPLY = "豆包 CLI 没有返回转换结果";

const SERVICE_PROBLEMS = [
  [new RegExp(DOUBAO_BUSY), "", DOUBAO_BUSY],
  [new RegExp(DOUBAO_PACED), "", DOUBAO_PACED],
  [new RegExp(DOUBAO_DISCONNECTED), "", DOUBAO_DISCONNECTED],
  [new RegExp(DOUBAO_LOGIN), "", DOUBAO_LOGIN],
  [new RegExp(DOUBAO_NO_REPLY), "", DOUBAO_NO_REPLY],
  [/模型用量比平常高出很多/, "", USAGE_PROBLEM],
  [/insufficient.{0,10}(?:quota|balance)|allocated quota exceeded|余额|额度/i, "402", BALANCE_PROBLEM],
  [/unauthorized|forbidden|invalid.{0,15}key|api.?key|authentication|鉴权|无权限|模型的 Key 无法使用/i, "401|403", "模型的 Key 无法使用"],
  [/invalid.{0,15}model|model.{0,20}not.{0,10}(?:found|exist)|所选模型无法使用/i, "404", "所选模型无法使用"],
  [/豆包 CLI 运行失败/, "", DOUBAO_NO_REPLY]
] as const;

/** Page numbers in a reason are not status codes. */
const withoutPages = (message: string) => message.replace(/第\s*\d+\s*页/g, "");

/** What only the teacher can put right, in settings or by choosing to go on, so running again by itself changes nothing. */
export const conversionServiceProblem = (message: string) => SERVICE_PROBLEMS.find(([pattern, codes]) => pattern.test(withoutPages(message)) || !!codes && answered(withoutPages(message), codes))?.[2];

export function doubaoResumeHint(message: string) {
  switch (conversionServiceProblem(message)) {
    case DOUBAO_BUSY:
    case DOUBAO_NO_REPLY: return "稍后";
    case DOUBAO_PACED: return "到时";
    case DOUBAO_DISCONNECTED: return "连接恢复后";
    case DOUBAO_LOGIN: return "登录后";
  }
}

/**
 * A command-line tool's plan used up, as the tool's failure is worded (cliErrorMessage) or as said below: which tool, and
 * when it is back where that is known.
 */
const ALLOWANCE = /([^，。；：（）\s]+(?: Code)? CLI) ?(这一小时)?的(?:使用)?额度已用完(?:，预计 ([^，。；（）]+) 恢复)?/;
/** Whether what ran out is a plan's allowance, which comes back by itself and is not topped up. */
export const allowanceSpent = (service: string) => ALLOWANCE.test(service);

/**
 * Why the model stopped a conversion, as the teacher is told and as it is kept with the conversion. Its kind is
 * `conversionServiceProblem` of it, as of the message itself.
 */
export function conversionServiceReason(message: string): string | undefined {
  const problem = conversionServiceProblem(message), spent = problem === BALANCE_PROBLEM && ALLOWANCE.exec(message);
  if (problem === DOUBAO_PACED) {
    const detail = message.slice(message.indexOf(problem) + problem.length);
    return problem + (/^（\d+ 次），预计 [^，。；（）]+ 恢复/.exec(detail)?.[0] ?? "");
  }
  if (!spent) return problem;
  const [, tool, hour, back] = spent;
  return `${tool} ${hour ?? ""}的额度已用完${back ? `，预计 ${back} 恢复` : ""}`;
}

/** Whether a service answered with one of these status codes, as "401 Unauthorized". */
export const serviceAnswered = (message: string, codes: string) => answered(withoutPages(message), codes);

/** A failure in the teacher's words; what services and programs report is not meant to be read. */
export function conversionFailureText(message: string): string {
  const problem = conversionServiceReason(message);
  const when = problem && doubaoResumeHint(problem);
  if (when) return `${problem}，进度已保存，${when}可继续转换`;
  if (problem) return `${problem}，进度已保存`;
  if (isRateLimitFailure(message)) return "模型服务限制了请求速度，进度已保存";
  if (isTransientImportFailure(withoutPages(message))) return "连不上模型服务，进度已保存";
  return /^[^{}]*[一-鿿][^{}]*$/.test(message) ? message.replace(/[。.]$/, "") : "中途出错，可继续转换";
}
