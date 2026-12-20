import { stripVTControlCharacters } from "node:util";
import { AI_API_THINKING_ORDER, type AiThinkingLevel } from "../../../shared/settings/aiProviders";

export interface CliModelThinking {
  levels: AiThinkingLevel[];
  /** Some tools select reasoning by choosing a different, explicitly listed model ID. */
  modelByLevel?: Partial<Record<AiThinkingLevel, string>>;
}

export interface CliCatalog {
  current?: string;
  models: Map<string, CliModelThinking>;
}

export function addModel(catalog: CliCatalog, id: unknown, options?: unknown, order: readonly AiThinkingLevel[] = AI_API_THINKING_ORDER) {
  if (typeof id !== "string" || id.length > 180 || !/^[^\s\p{Cc}-][^\s\p{Cc}]*$/u.test(id) || catalog.models.has(id)) return;
  const values = new Set(Array.isArray(options) ? options.map(item => item?.reasoningEffort ?? item?.value ?? item?.id ?? item) : []);
  catalog.models.set(id, { levels: order.filter(level => level !== "off" && values.has(level)) });
}

/**
 * CodeBuddy lists the efforts of a model that thinks, none among them: such a model stops thinking only through the
 * tool's own setting, which a run passes for 不思考.
 */
export function addCodeBuddyModel(catalog: CliCatalog, model: { modelId?: unknown; _meta?: { effortOptions?: unknown; supportsReasoning?: unknown } } | undefined, current?: unknown) {
  const id = model?.modelId;
  addModel(catalog, id, model?._meta?.effortOptions ?? (id === catalog.current ? current : undefined));
  const levels = typeof id === "string" ? catalog.models.get(id)?.levels : undefined;
  if (levels && (levels.length || model?._meta?.supportsReasoning === true) && !levels.includes("off")) levels.unshift("off");
}

/** OpenCode prints each provider/model followed by a pretty-printed JSON object in verbose mode. */
function openCode(catalog: CliCatalog, lines: string[]) {
  for (let i = 0; i < lines.length; i++) {
    const id = lines[i].trim();
    if (!/^[\w.-]+\/\S+$/.test(id)) continue;
    let variants: unknown;
    if (lines[i + 1]?.trimStart().startsWith("{")) {
      const start = ++i;
      if (!lines[start].endsWith("}")) {
        while (i + 1 < lines.length && lines[i] !== "}" && !/^[\w.-]+\/\S+$/.test(lines[i + 1])) i++;
      }
      try { variants = JSON.parse(lines.slice(start, i + 1).join("\n")).variants; } catch { /* keep the ID */ }
    }
    const names = Array.isArray(variants) ? variants.map(item => item?.id ?? item) : Object.keys(variants ?? {});
    addModel(catalog, id, names);
    const levels = catalog.models.get(id)?.levels;
    if (levels && names.includes("none") && !levels.includes("off")) levels.unshift("off");
  }
}

/** Match only siblings the tool actually lists, never synthesize a model name from a chosen level. */
function modelVariants(catalog: CliCatalog) {
  const families = new Map<string, Partial<Record<AiThinkingLevel, string>>>();
  for (const id of catalog.models.keys()) {
    // These clients take a model ID, so a level without a corresponding ID cannot be applied.
    catalog.models.set(id, { levels: [] });
    const split = id.lastIndexOf("-");
    if (split <= 0) continue;
    const level = AI_API_THINKING_ORDER.find(item => item !== "off" && id.slice(split + 1) === item);
    if (!level) continue;
    const family = id.slice(0, split);
    const variants = families.get(family) ?? {};
    variants[level] = id;
    families.set(family, variants);
  }
  for (const [base, modelByLevel] of families) {
    const ids = Object.values(modelByLevel);
    if (ids.length < 2) continue;
    const group = { levels: AI_API_THINKING_ORDER.filter(level => modelByLevel[level]), modelByLevel };
    if (catalog.models.has(base)) catalog.models.set(base, group);
    for (const id of ids) catalog.models.set(id, group);
  }
}

function parseRows(catalog: CliCatalog, lines: string[]) {
  // Some versions return JSON, others a table or one "id - display name" per line.
  const first = lines[0]?.trimStart();
  if (first?.startsWith("[") || first?.startsWith("{")) {
    try {
      const result = JSON.parse(lines.join("\n"));
      const models = result.models ?? result.data ?? result;
      if (Array.isArray(models)) {
        catalog.current = result.currentModelId ?? result.current_model;
        for (const model of models) {
          const id = typeof model === "string" ? model : model?.id ?? model?.modelId ?? model?.model_id;
          addModel(catalog, id, model?.supportedReasoningEfforts ?? model?.reasoning_efforts ?? model?.supportedEffortLevels ?? model?.effortOptions);
          if (model?.isCurrent || model?.is_current) catalog.current = id;
        }
        return;
      }
    } catch { /* a plain-text list can start with a label in brackets */ }
  }
  for (const raw of lines) {
    const line = raw.trim().replace(/^[│|]\s*/, "");
    const row = /^([*✓●]?\s*)([\w][\w./:+@-]*)(?:\s+(?:[-–—:]\s+|\s+|[│|]\s*|(?=\())(.*))?$/.exec(line);
    if (!row || /^(?:id|model|models|name|available|provider|tier|description|default|loading|warning|error)$/i.test(row[2])) continue;
    const [, marker, id, detail = ""] = row;
    const effort = detail.match(/(?:effort|推理强度|思考程度)\s*[:：=]?\s*([\w, /|]+)/i)?.[1] ?? detail.match(/\b(?:low|medium|high|xhigh|max)(?:\s*[,/]\s*(?:low|medium|high|xhigh|max))+\b/i)?.[0];
    addModel(catalog, id, effort?.toLowerCase().split(/[, /|]+/));
    if (marker.trim() || /\bcurrent\b|当前/i.test(detail)) catalog.current = id;
  }
}

export function parseModelList(catalog: CliCatalog, provider: "cursor" | "qoder" | "opencode" | "doubao-cli" | "antigravity", output: string[]) {
  const lines = output.map(stripVTControlCharacters);
  if (provider === "opencode") return openCode(catalog, lines);
  if (provider === "antigravity") {
    // agy models prints one tab-separated ID and label per row. Settings store the label.
    for (const line of lines) {
      const [id, label] = line.trim().split(/\t+/);
      if (!label) continue;
      addModel(catalog, id);
      if (catalog.current === label) catalog.current = id;
    }
    return modelVariants(catalog);
  }
  if (provider === "doubao-cli") {
    for (const line of lines) {
      let reply;
      try { reply = JSON.parse(line); } catch { continue; }
      const list = reply?.result;
      if (reply?.is_error || list?.type !== "model_list" || !Array.isArray(list.models)) continue;
      for (const model of list.models) {
        addModel(catalog, model?.id, model?.efforts);
        const levels = catalog.models.get(model?.id)?.levels;
        if (!levels) continue;
        if (model.is_default) catalog.current = model.id;
        if (Array.isArray(model.efforts) && model.efforts.includes("none") && !levels.includes("off")) levels.unshift("off");
      }
    }
    return;
  }
  parseRows(catalog, lines);
  if (provider === "cursor") modelVariants(catalog);
}
