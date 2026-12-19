/**
 * LaTeX commands whose first letter JSON reads as an escape: \frac as a form feed and "rac", \times as a tab and
 * "imes". Only whole commands count, as a line may also break before a word.
 */
const COMMANDS = new RegExp(`^(?:${[
  "b(?:ar|ecause|egin|eta|ig[a-z]*|inom|ot|oxed|ullet|mod|f)", "f(?:rac|orall|lat)", "n(?:abla|e|eg|eq|geq|leq|mid|ot|otin|parallel|u|subseteq)",
  "r(?:angle|brace|ceil|floor|ho|ight|ightarrow|ightleftharpoons|m)", "t(?:an|au|ext[a-z]*|frac|herefore|heta|imes|o|riangle|ilde)"
].join("|")})(?![a-z])`);
const ESCAPE = /^(?:["\\/bfnrt]|u[0-9a-fA-F]{4})/;

/** Doubles the backslashes of LaTeX a model wrote in JSON without escaping them; what is escaped already stays. */
export function latexJson(raw: string): string {
  let result = "";
  for (let index = 0; index < raw.length; index++) {
    const char = raw[index];
    if (char !== "\\") { result += char; continue; }
    const rest = raw.slice(index + 1, index + 24);
    if (COMMANDS.test(rest) || !ESCAPE.test(rest)) result += "\\\\";
    else result += char + raw[++index];
  }
  return result;
}
