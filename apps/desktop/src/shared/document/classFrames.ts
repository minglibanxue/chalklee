import { chalkLeeQuestionCategoryOf, isChalkLeeNumberedCategory, type ChalkLeeBlockNode, type ChalkLeeDocument } from "@chalklee/format";

/**
 * The document with each question of a framed class (二类题 in 例题框) in a box of that frame numbered by its title,
 * which prints the question's number as its class writes it (例1): how a box's frame and title are written where the
 * paper's drawing is not, as in Word. The document itself keeps its questions as they are.
 */
export function chalkLeeClassFramesAsBoxes(document: ChalkLeeDocument): ChalkLeeDocument {
  const styles = document.appearance.boxStyles ?? {};
  const framed = new Map<number, string>();
  for (const [key, set] of Object.entries(document.appearance.styles?.categories ?? {})) {
    const kind = Number(key);
    if (isChalkLeeNumberedCategory(kind) && set?.boxStyleRef && styles[set.boxStyleRef]) framed.set(kind, set.boxStyleRef);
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
  let changed = false;
  const content = document.content.content.map((node): ChalkLeeBlockNode => {
    if (node.type !== "question" && node.type !== "questionGroup") return node;
    const ref = framed.get(chalkLeeQuestionCategoryOf(node.attrs.category));
    if (!ref) return node;
    changed = true;
    return { type: "box", attrs: { id: `${node.attrs.id}-frame`, styleRef: numbered(ref) }, content: [node] } as ChalkLeeBlockNode;
  });
  if (!changed) return document;
  return { ...document, appearance: { ...document.appearance, boxStyles }, content: { ...document.content, content } };
}
