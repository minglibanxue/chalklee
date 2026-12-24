import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { chalkLeeFrontPageCount, chalkLeeTocEntries, chalkLeeTocHeading, type ChalkLeeHeadingNode, type ChalkLeePageAppearance, type ChalkLeeTocEntry, type ChalkLeeTocHeading } from "@chalklee/format";
import { chalkLeeContentsPages, type ChalkLeeContentsRow } from "../../../shared/document/contentsLayout";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID } from "./solutionsAppendix";

// A heading's node changes only with the heading, and a book has hundreds of them.
const headingsRead = new WeakMap<ProseMirrorNode, ChalkLeeTocHeading>();

/** The body's top-level headings, as the contents and automatic heading numbers count them. */
export function chalkLeeEditorHeadings(doc: ProseMirrorNode): ChalkLeeTocHeading[] {
  const headings: ChalkLeeTocHeading[] = [];
  doc.forEach(node => {
    if (node.type.name !== "heading") return;
    let heading = headingsRead.get(node);
    if (!heading) {
      const json = node.toJSON() as ChalkLeeHeadingNode;
      headingsRead.set(node, heading = chalkLeeTocHeading({ ...json, attrs: { ...json.attrs, id: String(json.attrs.id), level: (Number(json.attrs.level) || 1) as ChalkLeeHeadingNode["attrs"]["level"] } }));
    }
    headings.push(heading);
  });
  return headings;
}

/** What the contents lists for the open document; empty without a contents. Solutions collected after the body come last. */
export function chalkLeeEditorTocEntries(doc: ProseMirrorNode, layout: ChalkLeeEditorLayout | null | undefined): ChalkLeeTocEntry[] {
  if (!layout?.tableOfContents) return [];
  const last = doc.lastChild, title = last?.type.name === "outputAppendix" ? String(last.attrs.title ?? "").trim() : "";
  return chalkLeeTocEntries(chalkLeeEditorHeadings(doc), layout.tableOfContents, layout.headingNumbering, title ? { id: CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID, title } : undefined);
}

/** The contents' pages for the open document, one at least; none without a contents. */
export function chalkLeeEditorContentsPages(doc: ProseMirrorNode, layout: ChalkLeeEditorLayout | null | undefined, page: ChalkLeePageAppearance): ChalkLeeContentsRow[][] {
  return layout?.tableOfContents ? chalkLeeContentsPages(chalkLeeEditorTocEntries(doc, layout), { page, tableOfContents: layout.tableOfContents }) : [];
}

/** Pages before the body: the cover and the contents. */
export function chalkLeeEditorFrontPages(doc: ProseMirrorNode, layout: ChalkLeeEditorLayout | null | undefined, page: ChalkLeePageAppearance): number {
  if (!layout) return 0;
  return chalkLeeFrontPageCount(layout, chalkLeeEditorContentsPages(doc, layout, page).length);
}

/** The headings the teacher took off the contents; one under another is left out with it, so it is not named again. */
export function chalkLeeEditorOmittedHeadings(doc: ProseMirrorNode): ChalkLeeTocHeading[] {
  let under = Infinity;
  return chalkLeeEditorHeadings(doc).filter(({ level, omitted }) => {
    if (level > under) return false;
    under = omitted ? level : Infinity;
    return Boolean(omitted);
  });
}

/** Takes a heading off the contents, with those under it, or lists it again; null when it already is so. */
export function chalkLeeTocListingTransaction(state: EditorState, id: string, listed: boolean): Transaction | null {
  let transaction: Transaction | null = null;
  state.doc.forEach((node, offset) => {
    if (transaction || node.type.name !== "heading" || String(node.attrs.id) !== id || Boolean(node.attrs.omitFromContents) !== listed) return;
    transaction = state.tr.setNodeAttribute(offset, "omitFromContents", listed ? null : true);
  });
  return transaction;
}
