import type { TSchema } from "typebox";
import { Value } from "typebox/value";
import { APP_TOOLS } from "./appTools";
import { CONVERSION_SESSION_TOOLS } from "./conversionSessionTools";
import { DOCUMENT_TOOLS } from "./documentTools";
import { FIGURE_TOOLS } from "./figureTools";
import { FILL_ANSWER_TOOLS } from "./fillAnswers";
import { PLUGIN_TOOLS } from "./pluginTools";
import { REQUIREMENT_TOOLS } from "./conversionRequirements";
import { SIMILAR_QUESTION_TOOLS } from "./similarQuestions";
import { WEB_SEARCH_TOOLS } from "./webSearchTools";
import { schemaText } from "./schemaText";
import type { ChalkLeeTool, ToolSurface } from "./toolKit";

/** Every ChalkLee agent tool, defined once. The built-in assistant (Pi) and the MCP server
 * both derive their tools from this list, filtered by each tool's `surfaces`. */
export const CHALKLEE_TOOLS: readonly ChalkLeeTool[] = [...DOCUMENT_TOOLS, ...APP_TOOLS, ...FIGURE_TOOLS, ...FILL_ANSWER_TOOLS, ...SIMILAR_QUESTION_TOOLS, ...CONVERSION_SESSION_TOOLS, ...WEB_SEARCH_TOOLS, ...PLUGIN_TOOLS, ...REQUIREMENT_TOOLS];

const names = new Set<string>();
for (const tool of CHALKLEE_TOOLS) {
  if (names.has(tool.name)) throw new Error(`重复的工具名：${tool.name}`);
  names.add(tool.name);
}

export const chalkLeeTools = (surface: ToolSurface) => CHALKLEE_TOOLS.filter(tool => tool.surfaces.includes(surface));

/** Fill declared defaults, then validate; both surfaces see the same arguments and the same errors. */
export function toolArguments(tool: ChalkLeeTool, input: unknown): Record<string, unknown> {
  const value = Value.Default(tool.parameters, tool.brief ? unquoted(tool.parameters, structuredClone(input ?? {})) : structuredClone(input ?? {}));
  if (Value.Check(tool.parameters, value)) return value as Record<string, unknown>;
  const errors = [...Value.Errors(tool.parameters, value)].slice(0, 3);
  const problems = errors.map(error => `${error.instancePath || "参数"} ${error.message}`);
  // A field the model was only told the use of: say how it is written, so the next try needs no reading first.
  const fields = tool.brief ? [...new Set(errors.map(error => error.instancePath.split("/")[1]).filter(Boolean))] : [];
  const { properties = {} } = tool.parameters as { properties?: Record<string, TSchema> };
  const written = fields.flatMap(field => properties[field] ? [`${field} 的写法：${schemaText(properties[field])}`] : []);
  throw new Error([`${tool.name} 的参数无效：${problems.join("；")}`, ...written].join("\n"));
}

/** Some models write a field without a full schema as JSON in a string. A field that may be that very string stays as it is. */
function unquoted(parameters: TSchema, input: unknown): unknown {
  const { properties = {} } = parameters as { properties?: Record<string, TSchema> };
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  return Object.fromEntries(Object.entries(input).map(([key, value]) => {
    const schema = properties[key];
    if (!schema || typeof value !== "string" || Value.Check(schema, value)) return [key, value];
    try { const parsed: unknown = JSON.parse(value); return [key, Value.Check(schema, parsed) ? parsed : value]; } catch { return [key, value]; }
  }));
}

/** The JSON Schema MCP clients see: TypeBox schemas without their internal symbols. */
export const toolJsonSchema = (tool: ChalkLeeTool) => JSON.parse(JSON.stringify(tool.brief ?? tool.parameters)) as { type: "object"; [key: string]: unknown };
