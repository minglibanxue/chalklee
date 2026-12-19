import { chalkLeeCategoryFromText, chalkLeeQuestionCategoryOf, type ChalkLeeBlockNode, type ChalkLeeDocument } from "@chalklee/format";

/**
 * The document with each question of a framed class (例题 in a frame) in a box of that frame: how a box's frame is
 * written where the paper's drawing is not, as in Word. The box neither counts nor carries the style's title: its title
 * is the question's own (整体代入求值), and the question's number stays before its stem, as its class writes it. The
 * document itself keeps its questions as they are.
 */
export function chalkLeeClassFramesAsBoxes(document: ChalkLeeDocument): ChalkLeeDocument {
  const styles = document.appearance.boxStyles ?? {};
  const framed = new Map<number, string>();
  for (const [key, set] of Object.entries(document.appearance.styles?.categories ?? {})) {
    const kind = chalkLeeCategoryFromText(key);
    if (kind !== null && set?.boxStyleRef && styles[set.boxStyleRef]) framed.set(kind, set.boxStyleRef);
  }
  const ownOf = (node: ChalkLeeBlockNode) => node.type === "question" || node.type === "questionGroup" ? node.attrs.ownLook?.boxStyleRef : undefined;
  if (!framed.size && !document.content.content.some(ownOf)) return document;
  const boxStyles = { ...styles };
  const untitled = (ref: string) => {
    const key = `${ref}.plain`;
    if (!boxStyles[key]) {
      const { frame, ...style } = styles[ref];
      boxStyles[key] = frame ? { ...style, frame: { ...frame, label: "", numbered: false } } : style;
    }
    return key;
  };
  let changed = false;
  const content = document.content.content.map((node): ChalkLeeBlockNode => {
    if (node.type !== "question" && node.type !== "questionGroup") return node;
    // One question's own frame, or none, is drawn instead of its class's.
    const own = ownOf(node), ref = own !== undefined && (!own || styles[own]) ? own : framed.get(chalkLeeQuestionCategoryOf(node.attrs.category));
    if (!ref) return node;
    changed = true;
    const title = typeof node.attrs.title === "string" ? node.attrs.title.trim() : "";
    return { type: "box", attrs: { id: `${node.attrs.id}-frame`, styleRef: untitled(ref), ...title ? { label: title } : {} }, content: [node] } as ChalkLeeBlockNode;
  });
  if (!changed) return document;
  return { ...document, appearance: { ...document.appearance, boxStyles }, content: { ...document.content, content } };
}
