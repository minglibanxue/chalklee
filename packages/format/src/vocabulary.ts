import schema from "../schema/document.schema.json";

/**
 * The node and mark types of this version of the format, each with the attributes it defines, as the document
 * schema gives them. A file written by a later version may hold more: an attribute this version does not know is
 * kept as it is, a type it does not know means the file cannot be edited here (see `docs/chalklee-format.md`).
 */
type Definition = { $ref?: string; const?: unknown; enum?: unknown[]; properties?: Record<string, Definition>; items?: Definition; oneOf?: Definition[]; anyOf?: Definition[] };

const definitions = schema.$defs as unknown as Record<string, Definition>;
const resolved = (definition: Definition | undefined) => definition?.$ref ? definitions[definition.$ref.slice("#/$defs/".length)] : definition;

const nodeAttributes = new Map<string, ReadonlySet<string>>();
const markAttributes = new Map<string, ReadonlySet<string>>();

// Walk from the root through each node's content and marks, so other objects with a `type` (sources, paints) are not taken for nodes.
const seen = new Set<Definition>();
const collect = (entry: Definition, into: Map<string, ReadonlySet<string>>) => {
  const definition = resolved(entry);
  if (!definition || seen.has(definition)) return;
  seen.add(definition);
  for (const variant of definition.oneOf ?? definition.anyOf ?? []) collect(variant, into);
  const type = definition.properties?.type;
  if (!type) return;
  const attributes = new Set(Object.keys(resolved(definition.properties?.attrs)?.properties ?? {}));
  for (const name of type.const !== undefined ? [type.const] : type.enum ?? []) into.set(String(name), attributes);
  const content = definition.properties?.content?.items;
  if (content) collect(content, nodeAttributes);
  const marks = definition.properties?.marks?.items;
  if (marks) collect(marks, markAttributes);
};
collect({ $ref: "#/$defs/rootNode" }, nodeAttributes);

/** Whether this version of the format defines nodes (or marks) of this type. */
export function chalkLeeDefinesType(kind: "node" | "mark", type: string): boolean {
  return (kind === "node" ? nodeAttributes : markAttributes).has(type);
}

/** Whether this version of the format defines the attribute on nodes (or marks) of this type. */
export function chalkLeeDefinesAttribute(kind: "node" | "mark", type: string, attribute: string): boolean {
  return (kind === "node" ? nodeAttributes : markAttributes).get(type)?.has(attribute) ?? false;
}

/** The node and mark types in a content tree that this version of the format does not define, each once. */
export function chalkLeeUnknownTypes(content: unknown): string[] {
  const unknown = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== "object") return;
    const node = value as { type?: unknown; content?: unknown; marks?: unknown };
    if (typeof node.type === "string" && !nodeAttributes.has(node.type)) unknown.add(node.type);
    if (Array.isArray(node.marks)) for (const mark of node.marks) {
      const type = (mark as { type?: unknown } | null)?.type;
      if (typeof type === "string" && !markAttributes.has(type)) unknown.add(type);
    }
    visit(node.content);
  };
  visit(content);
  return [...unknown];
}
