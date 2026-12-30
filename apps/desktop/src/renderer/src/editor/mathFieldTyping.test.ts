import { parseHTML } from "linkedom";
import type { MathfieldElement } from "mathlive";
import { describe, expect, it, vi } from "vitest";
import { attachLetterKeyboard } from "./mathFieldTyping";

describe("typing in a formula's text box", () => {
  it("keeps the first composition in the numerator and returns to math in the denominator", () => {
    const { document, window } = parseHTML("<html><body></body></html>");
    const field = document.createElement("math-field") as MathfieldElement;
    const sink = document.createElement("input");
    sink.className = "ML__keyboard-sink";
    field.attachShadow({ mode: "open" }).append(sink);
    const atoms = [
      { type: "first" }, { type: "first" }, { type: "placeholder", mode: "text" },
      { type: "first" }, { type: "placeholder", mode: "math" }, { type: "genfrac" }
    ];
    const model = {
      mode: "math",
      at: (offset: number) => atoms[offset],
      offsetOf: (atom: typeof atoms[number]) => atoms.indexOf(atom),
      deleteAtoms([start, end]: [number, number]) {
        atoms.splice(start + 1, end - start);
        field.selection = { ranges: [[start, start]] };
        field.dispatchEvent(new window.Event("selection-change"));
      }
    };
    Object.assign(field, { _mathfield: { model } });
    Object.defineProperty(field, "mode", { get: () => model.mode });
    field.selection = { ranges: [[1, 2]] };
    vi.stubGlobal("window", window);
    const detach = attachLetterKeyboard(field, field);
    try {
      expect([field.mode, sink.type]).toEqual(["text", "text"]);
      field.dispatchEvent(new window.Event("compositionstart"));
      // The field briefly follows the preceding atom while composing the first character.
      model.mode = "math";
      if (!field.dispatchEvent(new window.Event("mode-change", { cancelable: true }))) model.mode = "text";
      expect([field.mode, sink.type]).toEqual(["text", "text"]);
      expect(atoms.map(atom => atom.type)).toEqual(["first", "first", "first", "placeholder", "genfrac"]);
      sink.dispatchEvent(new window.Event("compositionend"));
      field.selection = { ranges: [[2, 3]] };
      field.dispatchEvent(new window.Event("selection-change"));
      expect([field.mode, sink.type]).toEqual(["math", "password"]);
    } finally {
      detach();
      vi.unstubAllGlobals();
    }
  });
});
