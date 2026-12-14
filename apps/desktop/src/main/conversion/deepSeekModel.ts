import type { ImportCredentials } from "./model";

/**
 * A DeepSeek model, from DeepSeek's own service or through a command-line tool on this computer: where a step suits how
 * these models think (a little thought to repair, a time limit), whatever carries the request. How many requests go at
 * once and how thinking is switched in a request stay with DeepSeek's service.
 */
export const isDeepSeekModel = (credentials: ImportCredentials) =>
  credentials.provider === "deepseek" || /^https:\/\/api\.deepseek\.com(?:\/|$)/i.test(credentials.baseUrl) || Boolean(credentials.cli) && /^deepseek/i.test(credentials.model);
