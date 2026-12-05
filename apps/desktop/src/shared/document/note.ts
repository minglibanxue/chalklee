import { CHALKLEE_NOTE_MAX_LENGTH } from "@chalklee/format";

/**
 * A document's note as it is kept and searched: without surrounding blank space, cut to the format's length,
 * and null when there is none.
 */
export function documentNote(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const note = value.trim().slice(0, CHALKLEE_NOTE_MAX_LENGTH).trimEnd();
  return note || null;
}

/** A question's note is kept the same way, on its own question. */
export const questionNote = documentNote;

/**
 * Whether every word of a file search is in the file's name or its note, and the note when it holds any of
 * them, to show why the file was found.
 */
export function matchDocumentSearch(words: readonly string[], name: string, note?: string | null): { matched: boolean; note: boolean } {
  const lowerName = name.toLocaleLowerCase(), lowerNote = note?.toLocaleLowerCase() ?? "";
  let inNote = false;
  for (const word of words) {
    const named = lowerName.includes(word), noted = Boolean(lowerNote) && lowerNote.includes(word);
    if (!named && !noted) return { matched: false, note: false };
    if (noted) inNote = true;
  }
  return { matched: true, note: inNote };
}

/** The words of a file search, lower-cased; a search is the words it is typed with, in any order. */
export const documentSearchWords = (query: string) => query.toLocaleLowerCase().split(/\s+/).filter(Boolean);

/**
 * One line of the note around the first word found, for a search result. Only a few characters lead up to the
 * word, so it still shows after the “备注：” label in a narrow sidebar.
 */
export function documentNoteExcerpt(note: string, words: readonly string[], before = 6): string {
  const flat = note.replace(/\s+/g, " ").trim();
  const lower = flat.toLocaleLowerCase();
  const first = words.map(word => lower.indexOf(word)).filter(index => index >= 0).sort((left, right) => left - right)[0] ?? 0;
  return first > before ? `…${flat.slice(first - before).trimStart()}` : flat;
}
