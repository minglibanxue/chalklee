import { Extension } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Plugin } from "@tiptap/pm/state";
import { clearChalkLeeManualNumbers } from "./clearManualNumbers";
import { chalkLeeDocumentCategories, chalkLeeSelectedTopQuestions, chalkLeeSetQuestionsCategoryTransaction } from "./questionCategories";

/**
 * Alt+0~9 set the questions the caret is in or the selection covers to a kind, as the 种类 menu lists them: 普通题, 例题,
 * 练习, then the document's own, beside ⌥⌘0~5, which do the same for paragraphs. The digit is told by its key, as Option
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
        const category = digit ? chalkLeeDocumentCategories(view.state.doc)[Number(digit)] : undefined;
        const questions = category ? chalkLeeSelectedTopQuestions(view.state) : [];
        if (!category || !questions.length) return false;
        // Already that kind: nothing changes, and the key still types nothing.
        const set = event.repeat ? null : chalkLeeSetQuestionsCategoryTransaction(view.state, new Set(questions.map(({ node }) => String(node.attrs.id))), category);
        if (set) {
          view.dispatch(set.transaction);
          view.dispatch(closeHistory(view.state.tr));
        }
        return true;
      }
    }
  })]
});
