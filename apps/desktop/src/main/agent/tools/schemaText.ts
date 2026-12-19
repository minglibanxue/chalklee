import type { TSchema } from "typebox";

type Schema = {
  type?: string; const?: unknown; anyOf?: Schema[]; items?: Schema; description?: string;
  properties?: Record<string, Schema>; required?: string[]; patternProperties?: Record<string, Schema>; additionalProperties?: Schema | boolean;
  pattern?: string; minimum?: number; maximum?: number; minItems?: number; maxItems?: number; maxLength?: number;
};

/** Patterns models know by a shorter name. */
const PATTERNS: Record<string, string> = { "^#[0-9A-Fa-f]{6}$": "#RRGGBB", "^#[0-9a-fA-F]{6}$": "#RRGGBB" };
const range = (least: number | undefined, most: number | undefined, unit = "") => least === undefined && most === undefined ? "" : `(${least ?? ""}–${most ?? ""}${unit})`;

function write(schema: Schema): string {
  const { description } = schema, note = description ? ` /* ${description} */` : "";
  return `${shape(schema)}${note}`;
}

function shape(schema: Schema): string {
  if (schema.anyOf) return schema.anyOf.map(write).join(" | ");
  if ("const" in schema) return JSON.stringify(schema.const);
  if (schema.type === "array") {
    const item = write(schema.items ?? {});
    return `${/[|*]/.test(item) ? `(${item})` : item}[]${range(undefined, schema.maxItems, " 项")}`;
  }
  if (schema.type === "object") {
    const named = Object.entries(schema.properties ?? {}).map(([key, value]) => `${key}${schema.required?.includes(key) ? "" : "?"}: ${write(value)}`);
    const keyed = Object.entries(schema.patternProperties ?? {}).map(([key, value]) => `[名称 ${key}]: ${write(value)}`);
    return `{ ${[...named, ...keyed].join("; ")} }`;
  }
  if (schema.type === "number" || schema.type === "integer") return `${schema.type}${range(schema.minimum, schema.maximum)}`;
  if (schema.type === "string") return schema.pattern ? PATTERNS[schema.pattern] ?? `string(${schema.pattern})` : `string${range(undefined, schema.maxLength, " 字")}`;
  return schema.type ?? "any";
}

/** A parameter as a type with its notes, far shorter than its JSON Schema, for models to read. */
export const schemaText = (schema: TSchema) => write(JSON.parse(JSON.stringify(schema)) as Schema);
