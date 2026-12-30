import { DOMParser, Fragment, Slice, type Node as PaperNode, type Schema } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { TextSelection, type EditorState } from "@tiptap/pm/state";
import { markdownClipboardHtml } from "../markdown/render";
import { isChalkLeePlainTextClipboard, setChalkLeeCaretAfterInsertedContent, type ChalkLeeDirectQuestionPasteTarget } from "./editorWorkflow";
import { readableFormula, withSourceFormulas } from "./formulaSource";

const mathMarker = /\$|\\[([]/;
const markdownMarker = /^(?:#{1,6}\s+|[-+*]\s+|\s*\|?\s*:?-{3,}:?\s*\|)|\*\*[^*\n]+\*\*/m;
const displayStart = /^(?:\$\$|\\\[)\s*$/m;

/** A web code sample often has two representations. Only read it as source when the HTML
 * is another spelling of those words. Real formatted documents keep their native paste. */
export function paperPasteSource(data: DataTransfer) {
  const html = data.getData("text/html"), plain = data.getData("text/plain");
  if (!plain.trim() || data.files.length) return null;
  const fence = /^\s*```(?:latex|tex|markdown|md)\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(plain);
  const text = fence?.[1] ?? plain;
  if (/^\s*(?:```|~~~)/m.test(text)) return null;
  if (isChalkLeePlainTextClipboard(Array.from(data.types), 0, html)) return text;
  if (!html || !mathMarker.test(text) && !markdownMarker.test(text)
    || /data-(?:pm-slice|chalklee-)|class=["']?Mso|mso-|<(?!\/?(?:html|head|body|meta|pre|code|span|div|p|br)\b|!--)/i.test(html)) return null;
  if (!/<(?:pre|code)\b/i.test(html) && /(?:font-weight|font-style|text-decoration|color|background)\s*:/i.test(html)) return null;
  const template = document.createElement("template");
  template.innerHTML = html;
  const compact = (value: string) => value.replace(/\s+/gu, "");
  return compact(Array.from(template.content.childNodes, child => child.nodeType === 8 ? "" : child.textContent).join("")) === compact(plain) ? text : null;
}

const id = () => `node_${crypto.randomUUID()}`;

/** Use the same markup as copying a Markdown note, including math and table headers. List
 * items on the paper are ordinary paragraphs carrying their own numbering. */
function markdownBlocks(schema: Schema, text: string): PaperNode[] | null {
  if (!markdownMarker.test(text) && !displayStart.test(text)) return null;
  // Preserve unsupported references literally, including their destination.
  if (/\]\(|^\s{4}\S|^\s*([*-])\1\1+\s*$/m.test(text)) return null;
  const container = document.createElement("div");
  container.innerHTML = markdownClipboardHtml(text);
  const root = container.firstElementChild;
  if (!root || root.querySelector("pre,code,hr,a,blockquote,li li")) return null;
  for (const formula of Array.from(root.querySelectorAll("[latex]"))) {
    // Markdown may recover a single-dollar pair from an unfinished display pair.
    if (formula.previousSibling?.textContent?.endsWith("$") || formula.nextSibling?.textContent?.startsWith("$")) return null;
    if (!readableFormula(formula.getAttribute("latex") ?? "")) return null;
  }
  const parser = DOMParser.fromSchema(schema);
  const blocks: PaperNode[] = [];
  for (const child of Array.from(root.children)) {
    if (child.matches("ol,ul")) {
      const ordered = child.matches("ol");
      let start = Number(child.getAttribute("start") ?? 1);
      for (const item of Array.from(child.children)) {
        const content = parser.parse(item);
        if (content.childCount !== 1 || !content.firstChild?.isTextblock) return null;
        blocks.push(schema.nodes.paragraph.create({ id: id(), listType: ordered ? "ordered" : "bullet", listStart: ordered ? start++ : null }, content.firstChild.content));
      }
    } else {
      const wrapper = document.createElement("div");
      wrapper.append(child);
      const parsed = parser.parse(wrapper);
      blocks.push(...parsed.children);
    }
  }
  return blocks.length ? blocks : null;
}

/** Away from an empty body paragraph, only replace text in its own part. A pasted question
 * in an answer, option or cell must never split that part or promote it to a new question. */
export function pastePaperSource(state: EditorState, source: string, target: ChalkLeeDirectQuestionPasteTarget | null) {
  const { selection, schema } = state;
  if (!(selection instanceof TextSelection) || !selection.$from.sameParent(selection.$to)) return null;
  const markdown = target && markdownBlocks(schema, source);
  if (!markdown && !mathMarker.test(source)) return null;
  const marks = state.storedMarks ?? selection.$from.marks();
  let changed = false;
  const blocks = markdown ?? source.split(/\r?\n/).map(line => {
    const p = schema.nodes.paragraph.create({ id: id() }, line ? schema.text(line, marks) : null);
    const next = withSourceFormulas(p);
    changed ||= p !== next;
    return next;
  });
  if (!changed && !markdown) return null;
  const tr = closeHistory(state.tr);
  if (target) {
    const content = Fragment.fromArray(blocks);
    tr.replaceWith(target.from, target.to, content);
    const end = target.from + content.size;
    if (content.lastChild?.isTextblock) tr.setSelection(TextSelection.create(tr.doc, end - 1));
    else {
      if (!tr.doc.nodeAt(end)) tr.insert(end, schema.nodes.paragraph.create({ id: id() }));
      setChalkLeeCaretAfterInsertedContent(tr, end);
    }
  } else {
    const holder = selection.$from.node(-1);
    if (blocks.some(node => !holder.type.contentMatch.matchType(node.type))) return null;
    tr.replaceSelection(new Slice(Fragment.fromArray(blocks), blocks[0].isTextblock ? 1 : 0, blocks[blocks.length - 1].isTextblock ? 1 : 0));
  }
  return tr.setMeta("paste", true).setMeta("uiEvent", "paste").scrollIntoView();
}
