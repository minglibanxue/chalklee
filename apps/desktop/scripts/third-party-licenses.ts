import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Plugin } from "vite";

interface BundledPackage {
  name: string;
  version: string;
  license: string;
  texts: string[];
}

const LEGAL_FILE = /^(licen[cs]e|copying|notice)([.-]|$)/i;
/** pdf.js keeps the licenses of the OpenJPEG and QCMS builds beside them, as LICENSE_OPENJPEG and the like. */
const NESTED_LEGAL_FILE = /^(licen[cs]e|copying|notice)([._-]|$)/i;
const ASSET_NOTICES = [
  { name: "core-js 3.45.1 (bundled in PDF.js legacy)", file: "core-js-LICENSE.txt" },
  { name: "KaTeX font outlines", file: "../../../../../../packages/tikz/glyphs-OFL.txt" },
  { name: "Poppins font subset", file: "Poppins-OFL.txt" },
  { name: "LXGW WenKai Lite font", file: "fonts/lxgw-wenkai-lite/OFL.txt" },
  { name: "LXGW WenKai Lite web font packaging", file: "fonts/lxgw-wenkai-lite/LICENSE-webfont.txt" },
  { name: "Noto Sans SC Black font", file: "fonts/noto-sans-sc-black/OFL.txt" },
  { name: "Lobe Icons", file: "ai-providers/LICENSE" },
  { name: "External app brand artwork", file: "external-apps/README.md" }
];

/** Shared by the main, preload and renderer builds of one electron-vite run. */
const bundled = new Map<string, BundledPackage>();
const readFolders = new Set<string>();

const modulePath = (id: string) => id.replace(/^\0/, "").split("?")[0].replace(/\\/g, "/");

function packageRoot(id: string): string | undefined {
  const path = modulePath(id);
  const at = path.lastIndexOf("/node_modules/");
  if (at < 0) return undefined;
  const base = at + "/node_modules/".length;
  const parts = path.slice(base).split("/");
  return path.slice(0, base) + parts.slice(0, parts[0].startsWith("@") ? 2 : 1).join("/");
}

function licenseName(manifest: { license?: unknown; licenses?: unknown }): string {
  const value = manifest.license ?? manifest.licenses;
  if (typeof value === "string") return value;
  const entries = Array.isArray(value) ? value : value ? [value] : [];
  const names = entries.map(entry => (entry as { type?: unknown })?.type).filter((type): type is string => typeof type === "string");
  return names.length ? names.join(" OR ") : "UNKNOWN";
}

function record(root: string): BundledPackage | undefined {
  let manifest: { name?: string; version?: string; license?: unknown; licenses?: unknown };
  try { manifest = JSON.parse(readFileSync(`${root}/package.json`, "utf8")); } catch { return undefined; }
  if (!manifest.name || manifest.name.startsWith("@chalklee/")) return undefined;
  const key = `${manifest.name}@${manifest.version ?? ""}`;
  const known = bundled.get(key);
  if (known) return known;
  const texts = readdirSync(root).filter(file => LEGAL_FILE.test(file)).sort()
    .map(file => readFileSync(`${root}/${file}`, "utf8").trim());
  const item = { name: manifest.name, version: manifest.version ?? "", license: licenseName(manifest), texts };
  bundled.set(key, item);
  return item;
}

/** Third-party code a package ships in a subfolder, with its own license files there. */
function recordNestedNotices(item: BundledPackage, folder: string): void {
  if (readFolders.has(folder)) return;
  readFolders.add(folder);
  let files: string[];
  try { files = readdirSync(folder).filter(file => NESTED_LEGAL_FILE.test(file)).sort(); } catch { return; }
  for (const file of files) {
    const text = readFileSync(`${folder}/${file}`, "utf8").trim();
    if (!item.texts.includes(text)) item.texts.push(text);
  }
}

export function recordBundledLicenseModules(ids: Iterable<string>): void {
  for (const id of ids) {
    const root = packageRoot(id);
    const item = root ? record(root) : undefined;
    const folder = modulePath(id).replace(/\/[^/]*$/, "");
    if (item && folder !== root) recordNestedNotices(item, folder);
  }
}

function render(): string {
  const rule = "=".repeat(80);
  const packages = [...bundled.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  return [
    "Third-party software and assets included with ChalkLee, with their",
    "license texts and attribution where available.",
    ...packages.map(item => [
      "",
      rule,
      `${item.name} ${item.version}`,
      `License: ${item.license}`,
      rule,
      ...(item.texts.length ? item.texts.flatMap(text => ["", text]) : ["", "This package does not include a separate license file."])
    ].join("\n")),
    ...ASSET_NOTICES.map(({ name, file }) => [
      "",
      rule,
      name,
      rule,
      "",
      readFileSync(`src/renderer/src/assets/${file}`, "utf8").trim()
    ].join("\n")),
    ""
  ].join("\n");
}

/** Writes the license notices for bundled npm packages and third-party assets. */
export function thirdPartyLicenses(output: string): Plugin {
  return {
    name: "chalklee-third-party-licenses",
    apply: "build",
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== "chunk") continue;
        recordBundledLicenseModules(Object.keys(file.modules));
      }
    },
    closeBundle() {
      writeFileSync(output, render());
    }
  };
}
