/** The first complete JSON object in a reply, whatever words or a second object come after it. */
export function firstJsonObject(raw: string): string {
  const start = raw.indexOf("{");
  if (start < 0) return raw;
  let depth = 0, quoted = false, escaped = false;
  for (let index = start; index < raw.length; index++) {
    const char = raw[index];
    if (quoted) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === '"') quoted = false; continue; }
    if (char === '"') quoted = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return raw.slice(start, index + 1);
  }
  return raw.slice(start);
}
