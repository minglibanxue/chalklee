import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { chalkLeeQuestionStopEvent } from "./questionNodes";

describe("a question's own events", () => {
  it("keeps keys typed in a framed question's title from the editor, which has the question selected whole", () => {
    const { window } = parseHTML(`<html><body><div class="chalklee-question-object">
      <span class="chalklee-question-frame-label"><span data-chalklee-frame-caption contenteditable="plaintext-only"></span></span>
      <div class="chalklee-question-object-content"><p>题干</p></div>
    </div></body></html>`);
    const previous = globalThis.Element;
    globalThis.Element = window.Element as typeof Element;
    try {
      const caption = window.document.querySelector("[data-chalklee-frame-caption]")!;
      const stem = window.document.querySelector("p")!;
      // Typed over the selected question, a letter would replace it.
      for (const type of ["keydown", "keypress", "beforeinput", "textInput", "compositionstart", "paste"]) {
        expect(chalkLeeQuestionStopEvent({ event: { type, target: caption } as unknown as Event })).toBe(true);
      }
      expect(chalkLeeQuestionStopEvent({ event: { type: "keydown", target: stem } as unknown as Event })).toBe(false);
    } finally {
      globalThis.Element = previous;
    }
  });
});
