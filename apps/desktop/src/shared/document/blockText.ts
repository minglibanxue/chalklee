import { chalkLeeParagraphLook, chalkLeeParagraphLookDeclarations, type ChalkLeeBlockText, type ChalkLeeStyleTable } from "@chalklee/format";

/** How a framed block's words are written, as CSS for its style: after the style's own, which may set them too. */
export function chalkLeeBlockTextCss(text: ChalkLeeBlockText | undefined): string {
  const declarations = chalkLeeParagraphLookDeclarations({ ...text });
  if (!declarations.length) return "";
  // A line under the words is the paragraphs' own: from the block round them, no word could be without it.
  const inherited = declarations.filter(declaration => !declaration.startsWith("text-decoration"));
  return [
    ...inherited.length ? [`[data-chalklee-box] > .chalklee-box-content { ${inherited.join("; ")}; }`] : [],
    `[data-chalklee-box] > .chalklee-box-content p { ${declarations.join("; ")}; }`
  ].join("\n");
}

/** The document's style sheet with 正文 written as a framed block's words are, for what reads looks from a sheet. */
export function chalkLeeStyleTableInBlock(table: ChalkLeeStyleTable | undefined, text: ChalkLeeBlockText): ChalkLeeStyleTable {
  return { version: 1, paragraphs: { body: { id: "body", name: "正文", look: { ...chalkLeeParagraphLook(table, "body"), ...text } } } };
}

/** A block's words with part of how they are written changed; `null` takes a setting off. Undefined when none is left. */
export function chalkLeeBlockTextWith(text: ChalkLeeBlockText | undefined, patch: { [K in keyof ChalkLeeBlockText]?: ChalkLeeBlockText[K] | null }): ChalkLeeBlockText | undefined {
  const next = Object.fromEntries(Object.entries({ ...text, ...patch }).filter(([, value]) => value !== null && value !== undefined)) as ChalkLeeBlockText;
  return Object.keys(next).length ? next : undefined;
}
