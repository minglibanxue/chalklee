import { AI_API_THINKING_ORDER } from "../../shared/settings/aiProviders";
import type { ImportCredentials } from "./model";

/** GLM Flash behind a service nothing else is known of: it thinks whatever it is sent. */
const ALWAYS_THINKS = /(?:^|\/)glm-5\.3-flash$/i;

/**
 * The level to send where a step asks for no thought and the model cannot go without: the lowest it has. Sent nothing,
 * such a model thinks over every small check at its service's default, which is high or the highest there is. Undefined
 * where thinking can be switched off, where the step asks for a level, and where thinking is left to the service.
 */
export function leastThinking(credentials: ImportCredentials) {
  const { thinking } = credentials;
  if (credentials.reasoningEffort || credentials.serviceThinking || credentials.cli) return undefined;
  if (!thinking) return ALWAYS_THINKS.test(credentials.model) ? "low" as const : undefined;
  // Qwen's own switch stops models the catalog lists no "off" for: DeepSeek V4.1 Flash answered a check in 7 tokens.
  if (!thinking.reasoning || thinking.levelMap?.off !== null || thinking.compat?.thinkingFormat === "qwen") return undefined;
  const { levelMap } = thinking;
  return AI_API_THINKING_ORDER.find((level): level is Exclude<typeof level, "off"> =>
    level !== "off" && (level === "xhigh" || level === "max" ? typeof levelMap[level] === "string" : levelMap[level] !== null));
}

/** Whether a reply is written after some thought, which takes time and output of its own. */
export const thinksFirst = (credentials: ImportCredentials) =>
  Boolean(credentials.reasoningEffort || credentials.serviceThinking || leastThinking(credentials));
