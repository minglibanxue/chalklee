/** Where a contents entry leads in a PDF. */
export const chalkLeeHeadingAnchor = (id: string) => `contents-${id}`;

/** The anchor of a heading the contents can list, a top-level one or the title of the solutions collected at the end; null for others. */
export function chalkLeeHeadingAnchorOf(heading: Element): string | null {
  const block = heading.parentElement?.matches("[data-chalklee-output-appendix]") ? heading.parentElement : heading;
  const id = block.getAttribute("data-node-id");
  return id && block.parentElement?.matches(".chalklee-editor-content") && heading.matches("h1, h2, h3, h4, h5, h6") ? chalkLeeHeadingAnchor(id) : null;
}
