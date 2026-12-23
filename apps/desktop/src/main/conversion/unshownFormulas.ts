import { validateLatex } from "mathlive/ssr";
import { editorLatex } from "../../shared/conversion/editorLatex";
import { mathLiveLatex } from "../../shared/document/mathLatex";

/** Commands of a formula that the editor shows as errors, as of a structure drawn with \chemfig. */
export function unshownCommands(latex: string): string[] {
  const written = mathLiveLatex(editorLatex(latex));
  // MathLive's chemistry joins a command with what follows its space, "\cdotH", which the editor sets right.
  return [...new Set(validateLatex(written).flatMap(error => error.code === "unknown-command" && error.arg && new RegExp(`${error.arg.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}(?![a-zA-Z])`).test(written) ? [error.arg] : []))];
}

const formulasOf = (markdown: string): string[] => [...new Set([...markdown.matchAll(/(?<!\\)\$\$([\s\S]+?)\$\$|(?<!\\)\$([^$\n]+?)(?<!\\)\$/g)].map(match => (match[1] ?? match[2]).trim()))];

/** The formulas of a page's text that the editor cannot show. */
export const unshownFormulas = (markdown: string): string[] => formulasOf(markdown).filter(latex => unshownCommands(latex).length);

/** Whether a formula has taken in words: paragraphs of them, a printed blank, or the end of one sentence and more. */
export function holdsWords(latex: string): boolean {
  // Words a formula is printed with stand in a command's braces.
  const bare = latex.replace(/\\(?:text|mathrm|textbf|xlongequal|xrightarrow|xleftarrow)(?:\[(?:[^[\]{}]|\{[^{}]*\})*\])?\{[^{}]*\}/g, "");
  return /\n[ \t]*\n|_{4,}|[。；][^\n]*[\u3400-\u9fff]/.test(bare);
}

/**
 * Structures written as a line of letters, "C(=O)". Papers draw these, and a model that should have cropped the drawing
 * has put down what it takes it for, which can be another substance altogether.
 */
export const guessedStructures = (markdown: string): string[] => formulasOf(markdown).filter(latex => /C\(=O\)/.test(latex.replace(/[{}\s]/g, "")));

/**
 * Lines with digits drawn in matchsticks or sticks written down as text: the 2 of sticks is read as a Z beside the other
 * digits ("1Z44", "18Z"), which no printed number has. Such digits are figures; as text the exercise can't be done. In
 * 13,129 pages read from papers of every subject, these were found on the matchstick pages of a book alone.
 */
export const drawnDigitLines = (markdown: string): string[] => [...new Set(markdown.split("\n").filter(line => /(?<![A-Za-z\\])(?:\d+Z|Z\d+)(?![a-z])/.test(line)).map(line => line.trim()))];
