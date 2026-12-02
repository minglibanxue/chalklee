import { nativeImage } from "electron";
import type { PreparedImport } from "../../shared/conversion/types";
import { runImportAgent, type ImportCallObserver, type ImportCredentials } from "./model";
import { readingTokens } from "./ocrReadings";

/** Answers whose numbers were not read, left in the answer before them. */
export interface LostAnswers {
  /** The paragraphs of the answer before, as it was put together, with these answers in it. */
  texts: string[];
  previous: number;
  numbers: number[];
}

interface Words { before: string; after: string }
type Block = PreparedImport["units"][number]["blocks"][number];
interface Place { child: number; start: number; end: number; value: string }

const PROMPT = `图片是教辅书书后参考答案的一页或其中一部分。参考答案一题接一题连着印，每题前面印着题号，如“8.”。文字识别时漏掉了missing中的题号，previous是它们前面一题的题号。在图片中找到missing中每个题号印出的位置，照抄紧挨在题号前面和后面的文字：before是题号前面的最后8到15个字，after是题号后面开头的8到15个字，都不包括题号本身，可以跨行，算式用普通文字写。只抄图片上印着的字，不要改正、补充或推测。图片上没有印出某个题号，就不要写这一项。只返回JSON：{"items":[{"number":8,"before":"……","after":"……"}]}`;

/** What a paragraph says, with where each character is written; undefined for a paragraph that is more than one line of text. */
function placesOf(block: Block): Place[] | undefined {
  const content = (block as { content?: any[] }).content;
  if (block.type !== "paragraph" || !Array.isArray(content)) return undefined;
  return content.flatMap((node, child) => {
    const text = node.type === "text" ? node.text as string : typeof node.attrs?.latex === "string" ? node.attrs.latex as string : "";
    return readingTokens(text).map(token => ({ child, start: token.start, end: token.end, value: token.value }));
  });
}

const values = (text: string) => readingTokens(text).map(token => token.value);
const said = (text: string) => values(text).join("");

/** Where in a paragraph a number stands between these words: the first character after it, and how many before it are its own digits. */
function placeOfNumber(places: readonly Place[], number: number, words: Words): { at: number; digits: number } | undefined {
  const after = values(words.after).slice(0, 8), before = values(words.before).slice(-4), digits = [...String(number)];
  if (after.length < 4 || before.length < 3) return undefined;
  const at = places.flatMap((_, index) => after.every((value, step) => places[index + step]?.value === value) ? [index] : []);
  if (at.length !== 1) return undefined;
  const ends = (end: number, wanted: readonly string[]) => end >= wanted.length && wanted.every((value, step) => places[end - wanted.length + step].value === value);
  if (ends(at[0], before)) return { at: at[0], digits: 0 };
  // "33 9. 这本书" read as "339. 这本书": the number was read into the one before it.
  return ends(at[0], digits) && ends(at[0] - digits.length, before) ? { at: at[0], digits: digits.length } : undefined;
}

/** The paragraph up to the number, and what follows it as that number's answer; undefined where that would break a formula. */
function splitAtNumber(block: Block, places: readonly Place[], { at, digits }: { at: number; digits: number }): { head: any[]; tail: any[] } | undefined {
  const content = (block as { content: any[] }).content, next = places[at], last = places[at - digits - 1];
  if (!last || !next) return undefined;
  const isText = (child: number) => content[child].type === "text";
  if (!isText(next.child) && (places[at - 1].child === next.child || next.child === last.child)) return undefined;
  // Digits taken off the end of a formula leave it whole only where nothing but digits stands there.
  const cutFormula = !isText(last.child) && digits > 0 && places[at - 1].child === last.child;
  if (cutFormula && !/^\d+$/.test(content[last.child].attrs.latex.slice(last.end).trim())) return undefined;
  const head = content.slice(0, last.child + 1).map((node, child) => child !== last.child ? node
    : isText(child) ? { ...node, text: node.text.slice(0, last.end) } : cutFormula ? { ...node, attrs: { ...node.attrs, latex: node.attrs.latex.slice(0, last.end) } } : node);
  const tail = content.slice(next.child).map((node, index) => index || !isText(next.child) ? node : { ...node, text: node.text.slice(next.start) });
  // A picture between the two belongs to the answer before.
  return { head: [...head, ...content.slice(last.child + 1, next.child).filter(node => node.type !== "text" && typeof node.attrs?.latex !== "string")], tail };
}

/**
 * Takes what follows a number out of the answer before it, as that number's own answer. The answers were told apart
 * page by page before this, so the paragraphs that go on from there are given the new number as well.
 */
function giveAnswer(input: PreparedImport, unit: PreparedImport["units"][number], index: number, number: number, { head, tail }: { head: any[]; tail: any[] }): void {
  const block = unit.blocks[index], ref = block.attrs.id, previous = unit.sourceQuestionNumbers?.[ref];
  const wanted = `${ref.replace(/_answer_.*$/, "")}_answer_${number}`, taken = new Set(unit.blocks.map(item => item.attrs.id));
  const id = taken.has(wanted) ? `${wanted}_restored` : wanted;
  unit.blocks.splice(index, 1, { ...block, content: head } as Block, { ...block, attrs: { ...block.attrs, id }, content: [{ type: "text", text: `${number}. ` }, ...tail] } as Block);
  (unit.sourceRoles ??= {})[id] = unit.sourceRoles[ref] ?? "answer";
  (unit.sourceQuestionNumbers ??= {})[id] = String(number);
  if (previous === undefined) return;
  for (let from = input.units.indexOf(unit), at = index + 2; from < input.units.length; from++, at = 0) {
    const { blocks, sourceRoles, sourceQuestionNumbers } = input.units[from];
    for (; at < blocks.length; at++) {
      const next = blocks[at].attrs.id;
      if (sourceRoles?.[next] !== "answer" || sourceQuestionNumbers?.[next] !== previous) return;
      sourceQuestionNumbers[next] = String(number);
    }
  }
}

/**
 * Puts back the numbers of answers that neither reading of a page has. On one page the last number of a part leaves no
 * gap to be noticed; the book knows its exercises. The model copies what is printed on both sides of each number, from
 * the whole page and from its upper and lower part. Where two looks name the same place, between words that were read
 * there, the number goes back; otherwise the answers stay together and the teacher is told. Returns how many went back.
 */
export async function restoreAnswerNumbers(input: PreparedImport, lost: readonly LostAnswers[], credentials: ImportCredentials, signal: AbortSignal, observe?: ImportCallObserver, ask = runImportAgent): Promise<number> {
  let restored = 0;
  const paragraphs = input.units.flatMap(unit => unit.blocks.flatMap(block => { const places = placesOf(block); return places ? [{ unit, block, text: places.map(place => place.value).join("") }] : []; }));
  const asked = lost.flatMap(item => {
    // An answer is cut out of its source paragraph, so its first or last words are found there.
    const ends = item.texts.map(said).filter(text => text.length >= 8).flatMap(text => [text.slice(0, 16), text.slice(-16)]);
    const from = paragraphs.filter(({ text }) => ends.some(end => text.includes(end)));
    return [...new Set(from.map(({ unit }) => unit))].map(unit => ({ ...item, unit, bases: new Set(from.filter(found => found.unit === unit).map(({ block }) => block.attrs.id)) }));
  });
  const looks = await Promise.all(asked.map(async item => {
    const page = item.unit.images.find(image => image.id === item.unit.id);
    const image = page && nativeImage.createFromDataURL(page.dataUrl), size = image?.getSize();
    if (!page || !image || !size?.width || !size.height) return [];
    const part = (y: number, height: number) => image.crop({ x: 0, y: Math.round(y * size.height), width: size.width, height: Math.floor(height * size.height) }).toDataURL();
    return Promise.all([page.dataUrl, part(0, .6), part(.4, .6)].map(async (dataUrl, index): Promise<Map<number, Words>> => {
      try {
        const raw = await ask(credentials, JSON.stringify({ previous: item.previous, missing: item.numbers }), [{ ...page, id: `answers_${index + 1}`, dataUrl }], signal, PROMPT, observe, "book-answers", "json");
        const items: unknown = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""))?.items;
        return new Map((Array.isArray(items) ? items : []).filter(found => item.numbers.includes(found?.number) && typeof found.before === "string" && typeof found.after === "string")
          .map(found => [found.number, { before: found.before, after: found.after }]));
      } catch { signal.throwIfAborted(); return new Map(); /* The other looks may still agree. */ }
    }));
  }));
  asked.forEach((item, index) => {
    for (const number of item.numbers) {
      // Each number changes the paragraph, so the places are found again for the next one.
      for (const [at, block] of item.unit.blocks.entries()) {
        const places = item.bases.has(block.attrs.id) ? placesOf(block) : undefined;
        if (!places) continue;
        const named = looks[index].flatMap(look => { const words = look.get(number), place = words && placeOfNumber(places, number, words); return place ? [place] : []; });
        if (named.length < 2 || named.some(place => place.at !== named[0].at || place.digits !== named[0].digits)) continue;
        const parts = splitAtNumber(block, places, named[0]);
        if (!parts) continue;
        giveAnswer(input, item.unit, at, number, parts);
        // The next number may follow in the part just taken out.
        item.bases.add(item.unit.blocks[at + 1].attrs.id);
        restored++;
        break;
      }
    }
  });
  return restored;
}
