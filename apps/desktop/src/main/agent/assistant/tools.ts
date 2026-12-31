import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import type { TextContent } from "@earendil-works/pi-ai";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { AssistantToolDetails } from "../../../shared/agent/assistant";
import { EditorReadTimeout } from "../editorBridge";
import { chalkLeeTools, toolArguments } from "../tools/catalog";
import { toolDescription, type ChalkLeeTool, type ToolConfirmation, type ToolHost, type ToolOutput } from "../tools/toolKit";

/** A catalog tool as Pi runs it, plus the confirmation it needs before running, if any. */
export type AssistantTool = ToolDefinition<any, any> & {
  confirm?(args: unknown): Promise<ToolConfirmation | null>;
};

const MAX_TEXT = 24_000;

function piResult({ value, images = [], details = {} }: ToolOutput): AgentToolResult<AssistantToolDetails> {
  let text = typeof value === "string" ? value : JSON.stringify(value);
  if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}…（内容过长已截断，请缩小范围后再读取）`;
  return { content: [{ type: "text", text } satisfies TextContent, ...images], details: { ...details, ...(images.length ? { images: images.length } : {}) } };
}

/** Reading the outline, questions or preview all needs the same live document. Allow one retry per silent editor. */
export function assistantRunTools(stop: (reason: string) => void, describe: (name: string, result: ToolOutput) => ToolOutput): ChalkLeeTool[] {
  const timeouts = new Set<string>();
  return chalkLeeTools("assistant").map(tool => ({
    ...tool,
    async execute(args, host, signal) {
      try { return describe(tool.name, await tool.execute(args, host, signal)); }
      catch (error) {
        if (tool.kind === "read" && error instanceof EditorReadTimeout) {
          if (timeouts.has(error.lastReplyOrEditorId)) stop(error.message);
          timeouts.add(error.lastReplyOrEditorId);
        }
        throw error;
      }
    }
  }));
}

/** The built-in assistant's tools: every catalog tool offered to it, bound to one workspace. */
export function createAssistantTools(host: ToolHost, tools = chalkLeeTools("assistant")): AssistantTool[] {
  return tools.map(tool => ({
    name: tool.name, label: tool.label, description: toolDescription(tool, "assistant"), parameters: tool.brief ?? tool.parameters, executionMode: "sequential",
    execute: async (_id, params, signal) => piResult(await tool.execute(toolArguments(tool, params), host, signal)),
    ...(tool.confirm ? { confirm: async (args: unknown) => tool.confirm!(toolArguments(tool, args), host) } : {})
  } satisfies AssistantTool));
}
