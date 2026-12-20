import { Extension } from "@tiptap/core";
import { clearChalkLeeManualNumbers } from "./clearManualNumbers";

/** ⌘9 (Ctrl+9) takes back the numbers written by hand on the questions the caret is in or the selection covers. */
export const ChalkLeeQuestionKeysExtension = Extension.create({
  name: "chalkLeeQuestionKeys",
  // Ahead of the keys that type.
  priority: 1_100,
  addKeyboardShortcuts() {
    return { "Mod-9": () => clearChalkLeeManualNumbers(this.editor.view) };
  }
});
