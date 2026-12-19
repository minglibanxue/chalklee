import { CHALKLEE_SCHEMA_VERSION, CHALKLEE_STANDARD_APPEARANCE, type ChalkLeeDocument, type ChalkLeeRootNode } from "@chalklee/format";
import { chalkLeeClassNames } from "./classLooks";
import { applyChalkLeeLayout, type ChalkLeeLayout } from "./layouts";

export function createEmptyChalkLeeDocument(
  requestedTitle: string,
  createId: () => string = () => `node_${crypto.randomUUID()}`,
  now = new Date().toISOString()
): ChalkLeeDocument {
  const title = requestedTitle.trim() || "未命名讲义";
  return {
    schemaVersion: CHALKLEE_SCHEMA_VERSION,
    id: `document_${crypto.randomUUID()}`,
    // Its knowledge is what is made knowledge in it, never guessed from its headings.
    metadata: { title, language: "zh-CN", knowledgeMarked: true, createdAt: now, updatedAt: now },
    content: {
      type: "doc",
      content: [
        {
          type: "heading",
          // No size or spacing of its own: the paper's own title look, and a template's or 排版's the moment there is one.
          attrs: { id: createId(), level: 1, textAlign: "center" },
          content: [{ type: "text", text: title, marks: [{ type: "bold" }] }]
        },
        { type: "paragraph", attrs: { id: createId() } }
      ]
    },
    appearance: structuredClone(CHALKLEE_STANDARD_APPEARANCE) as ChalkLeeDocument["appearance"],
    provenance: { method: "manual", sources: [] }
  };
}

/**
 * A new document made from a template: its look, its style sheet and — when the template keeps one — its skeleton of
 * words. Every node gets an id of its own, so two documents made from one template never share them.
 *
 * A skeleton that opens with the document's title takes the new document's name there, keeping how that title is set;
 * one that opens with a section head keeps every word as written. What only the template's own document had — a
 * question style it defined, a picture among its files — does not come along: such a question takes the standard look
 * and the picture is left out, so the new document saves like any other.
 */
export function createChalkLeeDocumentFromLayout(
  layout: ChalkLeeLayout,
  requestedTitle: string,
  createId: () => string = () => `node_${crypto.randomUUID()}`,
  now = new Date().toISOString()
): ChalkLeeDocument {
  const title = requestedTitle.trim() || "未命名讲义";
  const base = createEmptyChalkLeeDocument(title, createId, now);
  const skeleton = layout.content ? renameIds(layout.content, createId) : null;
  // What the template's questions are called and print is the new document's from the start.
  const names = chalkLeeClassNames(layout.styles);
  if (names) base.appearance = { ...base.appearance, styles: names };
  const withSkeleton = skeleton ? { ...base, content: withTitle(skeleton, title) } : base;
  const document = applyChalkLeeLayout(withSkeleton, layout);
  return skeleton ? withoutForeignReferences(document) : document;
}

/** The skeleton without the styles and pictures the new document does not have. */
function withoutForeignReferences(document: ChalkLeeDocument): ChalkLeeDocument {
  const { questionStyles, optionStyles } = document.appearance;
  const stylesOf: Record<string, Record<string, unknown>> = {
    question: questionStyles, questionGroup: questionStyles, optionGroup: optionStyles, option: optionStyles
  };
  const keep = (nodes: unknown[]): unknown[] => nodes.flatMap(node => {
    const item = node as { type?: string; attrs?: Record<string, unknown>; content?: unknown[] };
    if (!item || typeof item !== "object") return [node];
    if (typeof item.attrs?.assetId === "string") return [];
    const styles = item.type ? stylesOf[item.type] : undefined;
    if (styles && typeof item.attrs?.styleRef === "string" && !styles[item.attrs.styleRef]) delete item.attrs.styleRef;
    if (Array.isArray(item.content)) item.content = keep(item.content);
    return [item];
  });
  document.content.content = keep(document.content.content) as ChalkLeeRootNode["content"];
  return document;
}

/**
 * The whole tree with a fresh id on every node that has one, and what pointed at a node by its id (a question's blank
 * that holds its answer) pointing at the same node under its new one; nothing else changes.
 */
function renameIds(root: ChalkLeeRootNode, createId: () => string): ChalkLeeRootNode {
  const next = structuredClone(root);
  const renamed = new Map<string, string>();
  const nodes: Array<Record<string, unknown>> = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const item = node as { attrs?: Record<string, unknown>; content?: unknown[] };
    if (item.attrs) nodes.push(item.attrs);
    if (item.attrs && typeof item.attrs.id === "string") {
      const fresh = createId();
      renamed.set(item.attrs.id, fresh);
      item.attrs.id = fresh;
    }
    for (const child of item.content ?? []) visit(child);
  };
  for (const node of next.content) visit(node);
  for (const attrs of nodes) {
    for (const [key, value] of Object.entries(attrs)) {
      if (key !== "id" && typeof value === "string" && renamed.has(value)) attrs[key] = renamed.get(value);
    }
  }
  return next;
}

/** The skeleton's own title heading, if it opens with one, now saying the new document's name in the same marks. */
function withTitle(root: ChalkLeeRootNode, title: string): ChalkLeeRootNode {
  const first = root.content[0] as { type?: unknown; attrs?: Record<string, unknown>; content?: unknown[] } | undefined;
  if (first?.type !== "heading" || Number(first.attrs?.level) !== 1) return root;
  const runs = (first.content ?? []) as Array<{ type?: unknown; marks?: unknown[] }>;
  const text = runs.find(run => run.type === "text");
  const marks = text?.marks?.length ? text.marks : [{ type: "bold" }];
  first.content = [{ type: "text", text: title, marks }];
  return root;
}
