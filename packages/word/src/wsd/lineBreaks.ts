import type { WordPrintTypography } from "../model";
import type { StyleReader } from "./styleReader";

type Rules = NonNullable<WordPrintTypography["lineBreaks"]>;
type List = NonNullable<Rules[number]>;

export function readLineBreaks(reader: StyleReader): Rules | undefined {
  reader.byte(); // active set for newly created paragraphs
  const rules: Rules = [];
  for (let i = 0; i < 4; i++) {
    const mode = reader.word();
    if (mode !== 2) continue;
    const first = reader.word(), last = reader.word();
    const noEnd = reader.data.text(reader.take(2 * first), first);
    const noStart = reader.data.text(reader.take(2 * last), last);
    rules[i] = { noEnd, noStart };
  }
  return rules.length ? rules : undefined;
}

const sets = new WeakMap<List, { noEnd: Set<string>; noStart: Set<string> }>();
const opening = /^[（［｛〈《「『【〔〖“‘]$/;
const closing = /^[，、；：。．？！）］｝〉》」』】〕〗”’]$/;

// The language presets also keep a few symbols attached that the
// browser can otherwise wrap. Other opening and closing punctuation
// already follows the browser's East Asian line breaking rules.
const supplements: List[] = [
  { noEnd: "", noStart: "·∶〃―‖¨ˇˉ>＂＇｀｜～" },
  { noEnd: "‵", noStart: "·•—╴︰︱︳︴﹏﹑｜" },
  { noEnd: "", noStart: "︰" },
  { noEnd: "", noStart: "" }
];

/** Apply document-specific CJK break restrictions across text runs.
 * Generated joiners stay out of the source text, selection and search. */
export function customLineBreaks(rules: Rules | undefined, spacing = 0) {
  const index = spacing >> 9 & 7;
  const language = index < 4 ? index : 0, custom = rules?.[language];
  const list = custom ?? supplements[language];
  if (!custom && !list.noStart && !list.noEnd) return;
  let chars = sets.get(list);
  if (!chars) {
    chars = { noEnd: new Set(list.noEnd), noStart: new Set(list.noStart) };
    sets.set(list, chars);
  }
  const { noEnd, noStart } = chars;
  let previous = "";
  return (node?: Node, text?: string) => {
    if (!node || !text) { previous = ""; return node; }
    let offset = 0, start = 0;
    let fragment: DocumentFragment | undefined;
    for (const ch of text) {
      if (previous && !/\s/u.test(ch) && !/\p{M}/u.test(ch)) {
        const keep = noStart.has(ch) || (noEnd.has(previous) && !noStart.has(previous));
        const allow = custom ? opening.test(previous) || closing.test(ch) : ch === "‵" && language === 1;
        if (keep || allow) {
          fragment ??= document.createDocumentFragment();
          if (offset > start) fragment.append(text.slice(start, offset));
          const boundary = document.createElement(keep ? "span" : "wbr");
          if (keep) boundary.dataset.eeJoin = "";
          fragment.append(boundary);
          start = offset;
        }
      }
      previous = /\s/u.test(ch) ? "" : ch;
      offset += ch.length;
    }
    if (!fragment) return node;
    fragment.append(text.slice(start));
    if (node.nodeType === Node.TEXT_NODE) return fragment;
    node.replaceChild(fragment, node.firstChild!);
    return node;
  };
}
