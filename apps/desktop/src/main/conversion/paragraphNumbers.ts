/**
 * A model names a paragraph every time it places one, and a page's names are long ("page_12_source_33_part_2"): in the
 * structure written for a book they were over a quarter of what was written, and in what was read two fifths were names
 * and labels. The model is shown each paragraph by its number in the paper instead, "s347", and what it writes is put
 * back into the paper's own names before anything reads it.
 */
export interface ParagraphNumbers {
  /** Text for the model, each paragraph it names by its number. */
  shown: (text: string) => string;
  /** A reply with the paragraphs it names as the paper names them; a number the paper does not have stays as written. */
  named: (raw: string) => string;
}

const NUMBERED = /^s\d+$/;

export function paragraphNumbers(entries: readonly { ref: string; text: string }[]): ParagraphNumbers {
  // A paper that names its paragraphs so already keeps its names: numbering them again would mix the two.
  if (entries.some(entry => NUMBERED.test(entry.ref))) return { shown: text => text, named: raw => raw };
  // A name of one short word is as short as a number, and may be a word of the instructions or a fragment's key.
  const numbers = new Map<string, string>(entries.flatMap((entry, index) => entry.ref.includes("_") ? [[entry.ref, `s${index + 1}`] as const] : []));
  let pictures = 0;
  // A picture is listed by its file's name, which no reply uses.
  for (const entry of entries) for (const [, picture] of entry.text.matchAll(/\[图片 ([\w-]+)\]/g)) if (!numbers.has(picture)) numbers.set(picture, `p${++pictures}`);
  return {
    shown: text => text.replace(/[\w-]+/g, word => numbers.get(word) ?? word),
    named: raw => raw.replace(/"(ref|refs|answerFor)"(\s*:\s*)("[^"]*"|\[[^\][{}]*\])/g, (_match, field: string, colon: string, value: string) =>
      `"${field}"${colon}${value.replace(/(?<![\w-])s(\d+)(?![\w-])/g, (written, number: string) => entries[Number(number) - 1]?.ref ?? written)}`)
  };
}
