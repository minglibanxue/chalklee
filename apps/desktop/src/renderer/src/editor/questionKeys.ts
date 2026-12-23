import { Extension } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Plugin } from "@tiptap/pm/state";
import { clearChalkLeeManualNumbers } from "./clearManualNumbers";
import { chalkLeeMakeWordsQuestions } from "./wordsToQuestions";
import { chalkLeeKeyedQuestionKinds, chalkLeeQuestionKindChoiceTransaction, chalkLeeSelectedTopQuestions, chalkLeeSetQuestionsCategoryTransaction } from "./questionCategories";

/**
 * Alt+0~9 set the questions the caret is in or the selection covers to a kind, as the 种类 menu lists them: 普通题, 例题,
 * 练习, then the document's own and 变式, beside ⌥⌘0~5, which do the same for paragraphs. Words not read as questions yet,
 * selected or around the caret, become questions of that kind first. The digit is told by its key, as Option
 * types another character on a Mac, and only on the row above the letters: Alt with the number pad writes characters by
 * their code on Windows. ⌘9 (Ctrl+9) takes back the numbers written by hand.
 */
export const ChalkLeeQuestionKeysExtension = Extension.create({
  name: "chalkLeeQuestionKeys",
  // Ahead of the keys that type.
  priority: 1_100,
  addKeyboardShortcuts() {
    return { "Mod-9": () => clearChalkLeeManualNumbers(this.editor.view) };
  },
  addProseMirrorPlugins: () => [new Plugin({
    props: {
      handleKeyDown(view, event) {
        if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || view.composing) return false;
        const digit = /^Digit(\d)$/.exec(event.code)?.[1];
        const choice = digit ? chalkLeeKeyedQuestionKinds(view.state.doc)[Number(digit)] : undefined;
        if (choice && !event.repeat && chalkLeeMakeWordsQuestions(view, choice)) return true;
        const questions = choice ? chalkLeeSelectedTopQuestions(view.state) : [];
        if (!choice || !questions.length) return false;
        // Already that kind: nothing changes, and the key still types nothing.
        const ids = new Set(questions.map(({ node }) => String(node.attrs.id)));
        const set = event.repeat ? null : chalkLeeQuestionKindChoiceTransaction(view.state, choice, (state, category) => chalkLeeSetQuestionsCategoryTransaction(state, ids, category)?.transaction);
        if (set) {
          view.dispatch(set);
          view.dispatch(closeHistory(view.state.tr));
        }
        return true;
      }
    }
  })]
});
