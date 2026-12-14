// Build the upgrade list from the final archive, including files injected after signing.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { getPath7za } from "app-builder-lib/out/toolsets/7zip.js";

const [, , archive, output] = process.argv;
const listing = execFileSync(await getPath7za(), ["l", "-ba", "-slt", "-sccUTF-8", archive], {
  encoding: "utf8", maxBuffer: 16 * 1024 * 1024
});
const files = new Map();
for (const entry of listing.trim().split(/\r?\n\r?\n/)) {
  const name = /^Path = (.+)$/m.exec(entry)?.[1].replaceAll("/", "\\");
  const size = /^Size = (\d+)$/m.exec(entry)?.[1];
  // Only emit literal relative file names into the NSIS script.
  if (!name || !size || name.split("\\").some(part => !/^[\w.@+ -]+$/.test(part) || /[. ]$/.test(part))) {
    throw new Error("Unexpected Windows payload entry: " + entry);
  }
  if (!/^Attributes = D/m.test(entry)) files.set(name, size);
}
if (!files.has("ChalkLee.exe") || !files.has("resources\\app.asar")) throw new Error("Incomplete Windows payload");

// Remove the old executable first so the app cannot start halfway through replacement.
const names = ["ChalkLee.exe", ...[...files.keys()].filter(name => name !== "ChalkLee.exe")];
writeFileSync(output, names.map(name => '!insertmacro ${payloadAction} "' + name + '" ' + files.get(name)).join("\n") + "\n");
