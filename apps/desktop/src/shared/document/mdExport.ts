/**
 * ChalkLee document → Markdown.
 *
 * Pictures are written by the main process into a folder beside the .md file; the serializer only names them by
 * relative path. Answers and analyses carry the 【答案】 and 【解析】 labels that a conversion reads back, so a
 * document exported here converts into the same questions again.
 */
import { chalkLeeQuestionPlaces } from "./numbering";
import { outputSolutionEntries, outputSolutionsTitle, type DocumentOutputOptions } from "./output";
import { questionNote } from "./note";
import { printedCitation, questionCitation } from "./citation";
import { printedDifficulty } from "./printedDifficulty";
import type { ChalkLeeArchive, ChalkLeeBlockNode, ChalkLeeInlineNode, ChalkLeeQuestionNode, ChalkLeeQuestionGroupNode } from "@chalklee/format";

export interface MdExportOptions extends DocumentOutputOptions {
  /** The folder beside the .md file that holds its pictures. */
  assetFolder?: string;
}

export interface MdExportResult {
  markdown: string;
  /** Path relative to the .md file → bytes to write. */
  assets: Array<{ path: string; data: Uint8Array }>;
}

type Question = ChalkLeeQuestionNode | ChalkLeeQuestionGroupNode;

const ANSWER = "【答案】", ANALYSIS = "【解析】";
const mediaExtension: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg"
};

/** Characters Markdown would read as formatting, a link or a formula. */
const escapeText = (text: string) => text.replace(/\\/g, "\\\\").replace(/([*_`[\]$<])/g, "\\$1");
const escapeLink = (path: string) => encodeURI(path).replace(/[()]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);

export function createChalkLeeMarkdown(archive: ChalkLeeArchive, options: MdExportOptions = {}): MdExportResult {
  const document = archive.document, folder = options.assetFolder || "images";
  const assets: MdExportResult["assets"] = [], written = new Set<string>();
  const places = chalkLeeQuestionPlaces(document.content.content);
  const atEnd = options.solutionPlacement === "end";

  const keep = (name: string, data: Uint8Array) => {
    const path = `${folder}/${name}`;
    if (!written.has(path)) { written.add(path); assets.push({ path, data }); }
    return path;
  };
  const picture = (assetId: string, alt: string) => {
    const asset = archive.manifest.assets.find(item => item.id === assetId), data = archive.assets[assetId];
    if (!asset || !data) return `\\[${escapeText(alt)}\\]`;
    const extension = (asset.mediaType && mediaExtension[asset.mediaType]) || asset.path.split(".").pop() || "png";
    return `![${escapeText(alt)}](${escapeLink(keep(`${assetId.replace(/[^\w-]/g, "_")}.${extension}`, data))})`;
  };

  const inline = (nodes: readonly ChalkLeeInlineNode[] | undefined): string => (nodes ?? []).map(node => {
    switch (node.type) {
      case "text": return escapeText(node.text);
      case "hardBreak": return "  \n";
      case "mathInline": return `$${node.attrs.latex}$`;
      case "imageInline": return picture(node.attrs.assetId, node.attrs.alt || "图片");
      case "blank": return "____";
      default: return "";
    }
  }).join("");

  /** Each block is one Markdown paragraph; blocks are set apart by an empty line. */
  const blocks = (nodes: readonly ChalkLeeBlockNode[] | undefined, depth = 0): string[] => (nodes ?? []).flatMap((node): string[] => {
    switch (node.type) {
      case "paragraph": { const text = inline(node.content); return text.trim() ? [text] : []; }
      case "heading": return [`${"#".repeat(Math.min(6, Math.max(1, node.attrs.level ?? 2)))} ${inline(node.content)}`];
      case "blockMath": return [`$$\n${node.attrs.latex}\n$$`];
      case "image": return [picture(node.attrs.assetId, node.attrs.alt || node.attrs.caption || "图片")];
      case "graphic": return [`![${escapeText(node.attrs.alt || "图形")}](${escapeLink(keep(`${node.attrs.id.replace(/[^\w-]/g, "_")}.svg`, new TextEncoder().encode(node.attrs.svg)))})`];
      case "divider": return ["---"];
      case "answerLines": {
        // Blank rows are only room to write in: words printed on them stay, the room does not.
        if (node.attrs.style !== "blank") return [(node.content ?? []).map(() => "____").join("  \n")];
        const words = (node.content ?? []).map(row => inline(row.content)).filter(text => text.trim());
        return words.length ? [words.join("  \n")] : [];
      }
      case "table": {
        const rows = node.content.map(row => `| ${row.content.map(cell => blocks(cell.content as ChalkLeeBlockNode[], depth).join(" ").replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|")).join(" | ")} |`);
        if (!rows.length) return [];
        const columns = node.content[0].content.length;
        return [[rows[0], `|${" --- |".repeat(columns)}`, ...rows.slice(1)].join("\n")];
      }
      case "question": case "questionGroup": return question(node, depth);
      case "pageBreak": return [];
      default: {
        // A box and the regions of a question hold the same blocks.
        const region = node as unknown as { content?: ChalkLeeBlockNode[] };
        return region.content ? blocks(region.content, depth) : [];
      }
    }
  });

  const label = (node: Question, depth: number) => {
    const number = node.attrs.number;
    const text = number.mode === "fixed" ? number.label : number.mode === "none" ? "" : String(places.get(node.attrs.id) ?? "");
    if (!text) return "";
    if (/[.．、)）\]】]$/.test(text)) return `${escapeText(text)} `;
    return depth ? `(${escapeText(text)}) ` : `${escapeText(text)}. `;
  };

  const solutions = (node: Question, depth: number): string[] => node.content.flatMap(part => {
    if (part.type === "questionAnswer" && options.answers !== false) return [`**${ANSWER}** ${blocks(part.content as ChalkLeeBlockNode[], depth).join("\n\n")}`.trim()];
    if (part.type === "questionAnalysis" && options.analysis !== false) return [`**${ANALYSIS}** ${blocks(part.content as ChalkLeeBlockNode[], depth).join("\n\n")}`.trim()];
    return [];
  });

  const question = (node: Question, depth: number): string[] => {
    const output: string[] = [];
    const opening = node.content.find(part => part.type === "questionStem" || part.type === "questionMaterial");
    const [first = "", ...rest] = opening ? blocks(opening.content as ChalkLeeBlockNode[], depth) : [];
    const citation = depth === 0 && !document.appearance.hideCitations ? questionCitation(node.attrs.citation) : null;
    // A label is its word, written as the words look writes it.
    const look = document.appearance.difficultyStyle?.look;
    const stars = depth === 0 && document.appearance.showDifficulty ? printedDifficulty(node.attrs.difficulty, look === "tag" ? "words" : look) : null;
    const head = `${label(node, depth)}${stars ? `${stars}${citation ? "" : " "}` : ""}${citation ? escapeText(printedCitation(citation, document.appearance.citationStyle?.look === "bracket" ? "bracket" : undefined)) : ""}${first}`.trim();
    if (head) output.push(head);
    output.push(...rest);
    for (const part of node.content) {
      if (part.type === "optionGroup") for (const option of part.content) output.push(`${escapeText(option.attrs.label)}. ${blocks(option.content as ChalkLeeBlockNode[], depth).join(" ")}`.trim());
      else if (part.type === "answerLines") output.push(...blocks([part], depth));
      else if (part.type === "subQuestionList") for (const child of part.content) output.push(...(child.type === "questionMaterial" ? blocks(child.content, depth) : question(child, depth + 1)));
    }
    if (!atEnd) output.push(...solutions(node, depth));
    // The teacher's note on a whole question, set apart as a quotation.
    const note = depth === 0 && options.notes !== false ? questionNote(node.attrs.note) : null;
    if (note) output.push(note.split(/\r?\n/).map((line, index) => `> ${index ? "" : "**备注：** "}${escapeText(line)}`.trimEnd()).join("\n"));
    return output;
  };

  const body = blocks(document.content.content);
  if (atEnd) {
    const entries = outputSolutionEntries(document, options);
    const solved = (node: Question, depth: number): string[] => [
      ...solutions(node, depth),
      ...node.content.flatMap(part => part.type === "subQuestionList" ? part.content.flatMap(child => {
        if (child.type !== "question") return [];
        const own = solved(child, depth + 1);
        return own.length ? [`${label(child as Question, depth + 1).trim()}`, ...own].filter(Boolean) : [];
      }) : [])
    ];
    if (entries.length) body.push(`## ${outputSolutionsTitle(options)}`, ...entries.flatMap(entry => [`**${entry.label}**`, ...solved(entry.question, 0)]));
  }
  return { markdown: `${body.join("\n\n")}\n`, assets };
}
