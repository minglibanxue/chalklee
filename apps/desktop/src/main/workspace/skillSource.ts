import { createHash } from "node:crypto";
import { parse, stringify } from "yaml";
import { skillAt, skillDescription, type SkillDraft, type SkillInfo } from "../../shared/skills";
import { workspaceEntryName } from "../../shared/workspace/names";

const LABEL = "chalklee-display-name";
const identifier = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
const validName = (name: string) => name.length <= 64 && identifier.test(name) && !reserved.test(name);
const mapping = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

async function skillId(label: string) {
  if (validName(label)) return label;
  const { pinyin } = await import("pinyin-pro");
  const slug = pinyin(label.normalize("NFKC"), { toneType: "none", nonZh: "consecutive", v: true })
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (validName(slug)) return slug;
  const suffix = createHash("sha256").update(label).digest("hex").slice(0, 10);
  return `${slug.slice(0, 53).replace(/-$/, "") || "skill"}-${suffix}`;
}

function splitSkill(source: string) {
  const start = /^\uFEFF?---[ \t]*\r?\n/.exec(source);
  if (!start) return { fields: {} as Record<string, unknown>, body: source };
  const remaining = source.slice(start[0].length);
  const end = /^(?:---|\.\.\.)[ \t]*\r?$/m.exec(remaining);
  if (!end) throw new Error("技能开头缺少结束标记。");
  const fields: unknown = parse(remaining.slice(0, end.index), { maxAliasCount: 0, logLevel: "error" });
  if (!mapping(fields)) throw new Error("技能开头的名称和用途格式有误。");
  return { fields, body: remaining.slice(end.index + end[0].length).replace(/^(?:\r?\n)+/, "") };
}

/** Imported skills and older single pages remain readable even with missing or incomplete frontmatter. */
export function markdownSkillInfo(relative: string, source: string): SkillInfo {
  const fallback = /\/.+\/skill\.md$/i.test(relative) ? skillAt(relative)?.name : undefined;
  if (!fallback) return { description: skillDescription(source) };
  try {
    const { fields } = splitSkill(source);
    const label = mapping(fields.metadata) && fields.metadata[LABEL];
    const displayName = typeof label === "string" && label.trim() && !/[\r\n]/.test(label) ? label.trim().slice(0, 180) : fallback;
    const description = typeof fields.description === "string" && fields.description.trim()
      ? fields.description.trim().replace(/\s+/g, " ") : skillDescription(source);
    return { displayName, description };
  } catch {
    return { displayName: fallback, description: skillDescription(source) };
  }
}

/** Both the new-skill form and document_create produce the same portable Agent Skills layout. */
export async function skillSource(draft: SkillDraft | { name: string; markdown: string }) {
  const label = workspaceEntryName(draft.name, "skill");
  let fields: Record<string, unknown> = {}, description: string, body: string;
  if ("markdown" in draft) {
    try { ({ fields, body } = splitSkill(draft.markdown)); }
    catch { throw new Error("技能开头的 YAML 格式有误，请检查名称和用途。"); }
    description = typeof fields.description === "string" ? fields.description.trim() : skillDescription(body, 1024);
  } else {
    description = draft.description.trim();
    body = draft.instructions.trim() ? `# ${label}\n\n## 具体要求\n\n${draft.instructions.trim()}` : "";
  }
  if (!description || Array.from(description).length > 1024) throw new Error("请说明什么时候用这个技能，最多 1024 个字符。");
  const name = typeof fields.name === "string" && validName(fields.name) ? fields.name : await skillId(label);
  const metadata = fields.metadata ?? {};
  if (!mapping(metadata) || Object.values(metadata).some(value => typeof value !== "string")) throw new Error("技能的 metadata 请使用文字键值对。");
  const extra: Record<string, string> = {};
  for (const key of ["license", "compatibility", "allowed-tools"]) {
    const value = fields[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || (key === "compatibility" && (!value.trim() || Array.from(value).length > 500))) throw new Error(`请检查技能的 ${key}。`);
    extra[key] = value;
  }
  // Quote dates, numbers and words such as "yes" for readers using either YAML 1.1 or 1.2.
  const header = stringify({ name, description, ...extra, metadata: { ...metadata, [LABEL]: label } }, { lineWidth: 0, compat: "yaml-1.1" });
  const content = body.trim() ? body.trimEnd() : `# ${label}\n\n${description}`;
  return { name, label, source: `---\n${header}---\n\n${content}\n` };
}
