import { Extension, type JSONContent } from "@tiptap/core";
import { chalkLeeDefinesAttribute, chalkLeeDefinesType } from "@chalklee/format";

/**
 * A file written by a later version may give a node or mark attributes this version does not know. The editor's
 * schema would drop them and the next save would lose them, so they ride along unseen in this attribute and are
 * written back as they were. Content made here (a paragraph split off, a paste) is new and takes none.
 */
export const UNKNOWN_ATTRS = "unknownAttrs";

export const ChalkLeeUnknownAttrsExtension = Extension.create({
  name: "chalkLeeUnknownAttrs",
  addGlobalAttributes() {
    const types = this.extensions.filter(extension => extension.name !== "text").map(extension => extension.name);
    return [{ types, attributes: { [UNKNOWN_ATTRS]: { default: null, rendered: false, keepOnSplit: false } } }];
  }
});

type Attrs = Record<string, unknown>;

/** Attributes the format does not define for this type, set aside; null when there are none. */
function setAside(kind: "node" | "mark", type: string, attrs: Attrs): Attrs | null {
  if (!chalkLeeDefinesType(kind, type)) return null;
  const unknown = Object.keys(attrs).filter(name => !chalkLeeDefinesAttribute(kind, type, name));
  if (!unknown.length) return null;
  return { ...Object.fromEntries(Object.entries(attrs).filter(([name]) => !unknown.includes(name))), [UNKNOWN_ATTRS]: Object.fromEntries(unknown.map(name => [name, attrs[name]])) };
}

/** A saved document's content as it enters the editor, with the attributes this version does not know set aside. */
export function setAsideUnknownAttrs(node: JSONContent): JSONContent {
  const attrs = node.attrs && node.type ? setAside("node", node.type, node.attrs) : null;
  const marks = node.marks?.map(mark => {
    const markAttrs = mark.attrs ? setAside("mark", mark.type, mark.attrs) : null;
    return markAttrs ? { ...mark, attrs: markAttrs } : mark;
  });
  return {
    ...node,
    ...(attrs ? { attrs } : {}),
    ...(marks ? { marks } : {}),
    ...(node.content ? { content: node.content.map(setAsideUnknownAttrs) } : {})
  };
}

/** Attributes as they are saved: those set aside are put back, under the ones the editor knows. */
export function withUnknownAttrs(attrs: Attrs): Attrs {
  const { [UNKNOWN_ATTRS]: unknown, ...own } = attrs;
  return unknown && typeof unknown === "object" && !Array.isArray(unknown) ? { ...unknown as Attrs, ...own } : own;
}
