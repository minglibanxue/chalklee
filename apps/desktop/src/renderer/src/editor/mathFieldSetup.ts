import type { MathfieldElement } from "mathlive";
import "mathlive";
import { typeMathInLetters } from "./mathFieldTyping";

// The stylesheet serves the bundled fonts. Set this before creating a math field. Fields make no sounds.
const mathField = globalThis.customElements?.get("math-field") as typeof MathfieldElement | undefined;
if (mathField) { mathField.fontsDirectory = null; mathField.soundsDirectory = null; typeMathInLetters(mathField); }
