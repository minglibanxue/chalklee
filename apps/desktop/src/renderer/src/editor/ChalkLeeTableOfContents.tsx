import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { CHALKLEE_TITLE_SOURCE_PATTERN, chalkLeeFontFamilyWithLatin, chalkLeeSpanFontFamily, chalkLeeTocLook, chalkLeeTocMargins, chalkLeeTocPicture, chalkLeeTocTitle, chalkLeeTocTitleHeightPt, type ChalkLeePageAppearance, type ChalkLeeTableOfContents, type ChalkLeeTocPart } from "@chalklee/format";
import { quoteCssFontFamily } from "../../../shared/document/bodyFonts";
import { ListX } from "lucide-react";
import { memo, useEffect, useMemo, useState } from "react";
import type { ChalkLeeContentsRow } from "../../../shared/document/contentsLayout";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { ChalkLeePaperTextEditor } from "./ChalkLeeCover";
import { chalkLeeHeadingAnchor } from "./headingAnchors";
import { renderChalkLeeMathMarkup } from "./mathMarkup";
import { titleWithMath } from "../ui/titleMath";
import { chalkLeeTocTransaction } from "./paperElements";
import { CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID } from "./solutionsAppendix";

const titleSource = new RegExp(CHALKLEE_TITLE_SOURCE_PATTERN);

/** Faces chosen for the contents, applied to their own script. */
const chosenFaces = (families: string[] | undefined) => families?.length ? chalkLeeSpanFontFamily(families.map(quoteCssFontFamily).join(", ")) : undefined;

/**
 * The contents drawn over the pages after the cover, one block per page: the title on the first, or on each, then a
 * line per heading with the page it is on. Click selects it; click an entry to go to its heading, or the title to change it.
 * An entry pointed at offers to take its heading off the contents.
 * Printing moves these same blocks onto pages of their own.
 */
export function ChalkLeeTableOfContentsLayer({ editor, toc, primary, pages, page, firstPage, bodyStart, headingPages, fontFamilies, pageWidthPx, pageHeightPx, selected, onSelect, onGoTo, onOmit }: {
  editor: Editor | null;
  toc: ChalkLeeTableOfContents | undefined;
  /** The template's main colour, which a decorated contents page is drawn in. */
  primary?: string;
  /** The entries on each page the contents takes, as they are laid out. */
  pages: ChalkLeeContentsRow[][];
  page: ChalkLeePageAppearance;
  /** The sheet the contents starts on: after the cover when there is one. */
  firstPage: number;
  /** The sheet the body starts on, page 1 of its numbers. */
  bodyStart: number;
  /** The sheet each heading is on, as the paper is paginated now. */
  headingPages: Record<string, number>;
  fontFamilies: string[];
  pageWidthPx: number;
  pageHeightPx: number;
  selected: boolean;
  onSelect(): void;
  onGoTo(headingId: string): void;
  onOmit(headingId: string): void;
}) {
  const editable = Boolean(editor?.isEditable);
  const [editingTitle, setEditingTitle] = useState(false);
  useEffect(() => { if (!selected) setEditingTitle(false); }, [selected]);
  const picture = useMemo(() => chalkLeeTocPicture(page, toc?.style, ""), [page, toc?.style]);
  if (!toc) return null;
  const look = chalkLeeTocLook(toc.style, primary);
  const title = chalkLeeTocTitle(toc);
  const margins = chalkLeeTocMargins(page, toc.style);
  const titleHeight = { height: `${chalkLeeTocTitleHeightPt(toc.style)}pt` };
  const titleBlock = () => {
    if (editingTitle && editor) {
      return <ChalkLeePaperTextEditor className="chalklee-toc-title" field="title" label="目录标题" placeholder="目录标题" text={title} onDone={value => {
        setEditingTitle(false);
        const transaction = chalkLeeTocTransaction(editor.state, { title: value });
        if (transaction) editor.view.dispatch(closeHistory(transaction));
        editor.view.dispatch(closeHistory(editor.state.tr));
      }} />;
    }
    // Without a title its place shows only while selected, as a place to type one.
    if (!title && !(selected && editable)) return null;
    // Keep formula source together even when it is unfinished and still shown as text.
    const words = titleWithMath(title);
    const blocks = look.titleLook !== "plain" && title && !titleSource.test(title);
    return <div className="chalklee-toc-title" data-look={blocks ? look.titleLook : undefined} style={titleHeight} data-empty={title ? undefined : "true"} data-editable={editable ? "true" : undefined}
      title={editable ? "点击修改目录标题" : undefined}
      onMouseDown={event => { if (editable) event.preventDefault(); }}
      onClick={event => {
        if (!editable) return;
        event.stopPropagation();
        onSelect();
        setEditingTitle(true);
      }}>{blocks ? <>{[...title.replace(/\s+/g, "")].map((character, at) => <span key={at} className="chalklee-toc-title-block">{character}</span>)}<span className="chalklee-toc-title-latin">CONTENTS</span></> : words || "目录标题"}</div>;
  };
  return (
    <div className="chalklee-paper-running chalklee-toc-layer">
      {pages.map((items, index) => (
        <section key={index} className="chalklee-toc-page" aria-label={index ? undefined : "目录"} data-selected={selected ? "true" : undefined}
          data-leader={look.leader} data-title-align={look.titleAlign} data-first-bold={look.firstLevelBold ? "true" : undefined}
          data-first-look={look.firstLevelLook === "plain" ? undefined : look.firstLevelLook}
          data-indent={look.indent ? undefined : "none"} data-dense={look.dense ? "true" : undefined}
          style={{
            top: (firstPage + index) * (pageHeightPx + DOCUMENT_PAGE_GAP_PX), width: pageWidthPx, height: pageHeightPx,
            padding: `${margins.top}pt ${margins.right}pt ${margins.bottom}pt ${margins.left}pt`,
            // Without faces of its own it is in the body's.
            fontFamily: (chosenFaces(look.fontFamilies) ?? chalkLeeFontFamilyWithLatin(fontFamilies.map(quoteCssFontFamily).join(", "))) || undefined,
            "--chalklee-toc-color": look.color, "--chalklee-toc-accent": look.accentColor, "--chalklee-toc-first": look.firstLevelColor
          } as React.CSSProperties}
          onClick={() => onSelect()}>
          {picture ? <img className="chalklee-toc-picture" src={picture} alt="" draggable={false} /> : null}
          {index === 0 || look.titleOnEveryPage ? titleBlock() : null}
          {index === 0 && !items.length ? <p className="chalklee-toc-empty" data-empty="true">正文中的标题会自动列在这里</p> : null}
          <ol className="chalklee-toc-entries">
            {items.map(entry => {
              const sheet = headingPages[entry.id];
              const boxed = look.firstLevelLook === "box" && !entry.depth;
              const omittable = editable && entry.id !== CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID;
              return <li key={entry.id} className="chalklee-toc-entry" data-heading={entry.id} data-depth={entry.depth} data-omittable={omittable || undefined} style={{
                height: `${entry.heightPt - (boxed ? 4 : 0)}pt`, fontSize: `${look.sizesPt[entry.depth] ?? look.sizesPt[2]}pt`,
                ...(entry.spaceBeforePt ? { marginTop: `${entry.spaceBeforePt + (boxed ? 2 : 0)}pt` } : {}),
                ...(entry.depth ? {} : { fontFamily: chosenFaces(look.firstLevelFontFamilies) })
              }}
                onMouseDown={event => event.preventDefault()}
                onClick={event => { event.stopPropagation(); onGoTo(entry.id); }}>
                {/* A link in the PDF; on the paper the entry itself is clicked. */}
                <a className="chalklee-toc-text" href={`#${chalkLeeHeadingAnchor(entry.id)}`} tabIndex={-1} draggable={false} onClick={event => event.preventDefault()}>
                  {entry.lines.map((line, at) => <span key={at} className="chalklee-toc-line" style={{ height: `${line.heightPt - (boxed && !at ? 5.5 : 0)}pt`, lineHeight: `${line.heightPt - (boxed && !at ? 5.5 : 0)}pt` }}>
                    {/* Further lines start under the words, not under the number. */}
                    {entry.number ? <span className="chalklee-toc-number" data-closed={/[、）]$/.test(entry.number) ? "true" : undefined} aria-hidden={at ? true : undefined}>{entry.number}</span> : null}
                    <span className="chalklee-toc-words">{line.parts.map((part, index) => <ChalkLeeContentsWords key={index} part={part} />)}</span>
                    {at === entry.lines.length - 1 ? <span className="chalklee-toc-leader" aria-hidden="true" /> : null}
                  </span>)}
                </a>
                {omittable ? <button type="button" className="chalklee-toc-omit" title="不列入目录" aria-label={`不列入目录：${entry.text}`}
                  onClick={event => { event.stopPropagation(); onOmit(entry.id); }}><ListX size={14} strokeWidth={1.75} aria-hidden="true" /></button> : null}
                <span className="chalklee-toc-page-number">{sheet === undefined || sheet < bodyStart ? "" : sheet - bodyStart + 1}</span>
              </li>;
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** Words of an entry, or a formula drawn as in the heading. */
export const ChalkLeeContentsWords = memo(function ChalkLeeContentsWords({ part }: { part: ChalkLeeTocPart }) {
  if ("text" in part) return part.script === "super" ? <sup>{part.text}</sup> : part.script === "sub" ? <sub>{part.text}</sub> : <>{part.text}</>;
  try { return <span className="chalklee-math-render" dangerouslySetInnerHTML={{ __html: renderChalkLeeMathMarkup(part.latex) }} />; }
  catch { return <>{part.latex}</>; }
}, (before, after) => JSON.stringify(before.part) === JSON.stringify(after.part));
