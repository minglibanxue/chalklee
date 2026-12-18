import { chalkLeeCategoryFromText, chalkLeeQuestionCategoryOf, isChalkLeeNumberedCategory, type ChalkLeeBlockNode, type ChalkLeeDocument } from "@chalklee/format";

/**
 * The document with each question of a framed class (二类题 in 例题框) in a box of that frame numbered by its title,
 * which prints the question's number as its class writes it (例1): how a box's frame and title are written where the
 * paper's drawing is not, as in Word. A framed 一类 question's box has no title: its number stays before its stem.
 * The document itself keeps its questions as they are.
 */
export function chalkLeeClassFramesAsBoxes(document: ChalkLeeDocument): ChalkLeeDocument {
  const styles = document.appearance.boxStyles ?? {};
  const framed = new Map<number, string>();
  for (const [key, set] of Object.entries(document.appearance.styles?.categories ?? {})) {
    const kind = chalkLeeCategoryFromText(key);
    if (kind !== null && set?.boxStyleRef && styles[set.boxStyleRef]) framed.set(kind, set.boxStyleRef);
  }
  if (!framed.size) return document;
  const boxStyles = { ...styles };
  const numbered = (ref: string) => {
    const key = `${ref}.class`;
    if (!boxStyles[key]) {
      const style = styles[ref];
      boxStyles[key] = { ...style, frame: { label: "", design: "line", labelPosition: "top-left", labelStyle: "plain", ...style.frame, numbered: true } };
    }
    return key;
  };
  // 一类 keeps the paper's numbers: its box neither counts nor carries the style's title.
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
    const kind = chalkLeeQuestionCategoryOf(node.attrs.category);
    const ref = framed.get(kind);
    if (!ref) return node;
    changed = true;
    const styleRef = isChalkLeeNumberedCategory(kind) ? numbered(ref) : untitled(ref);
    // 一类's frame says only the question's own title, as on the paper.
    const title = !isChalkLeeNumberedCategory(kind) && typeof node.attrs.title === "string" ? node.attrs.title.trim() : "";
    return { type: "box", attrs: { id: `${node.attrs.id}-frame`, styleRef, ...title ? { label: title } : {} }, content: [node] } as ChalkLeeBlockNode;
  });
  if (!changed) return document;
  return { ...document, appearance: { ...document.appearance, boxStyles }, content: { ...document.content, content } };
}
