import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { findPresetProblem, MAX_FIND_PRESETS, MAX_FIND_PRESET_QUERY_LENGTH, type FindPreset, type FindPresetInput } from "../../shared/settings/findPresets";

/** 常用搜索: find-bar conditions the teacher saved, shared by every document and both editors. */
export class FindPresetLibrary {
  private items: FindPreset[] | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private readonly file: string, private readonly now = () => new Date()) {}

  async list(): Promise<FindPreset[]> {
    if (!this.items) {
      try {
        const value = JSON.parse(await readFile(this.file, "utf8"));
        this.items = Array.isArray(value?.presets) ? value.presets.filter(isPreset).slice(0, MAX_FIND_PRESETS) : [];
      } catch { this.items = []; }
    }
    return structuredClone(this.items!);
  }

  /** Keeps the condition first, once: the same words with the same regular-expression switch move up instead of doubling. */
  async save(input: FindPresetInput): Promise<FindPreset[]> {
    const problem = findPresetProblem(input);
    if (problem) throw new Error(problem);
    const entry: FindPreset = { id: randomUUID(), query: input.query, regexp: input.regexp === true, savedAt: this.now().toISOString() };
    const items = await this.list();
    return this.write([entry, ...items.filter(item => item.query !== entry.query || item.regexp !== entry.regexp)].slice(0, MAX_FIND_PRESETS));
  }

  async remove(id: string): Promise<FindPreset[]> {
    const items = await this.list();
    const kept = items.filter(item => item.id !== id);
    if (kept.length === items.length) return items;
    return this.write(kept);
  }

  private write(items: FindPreset[]): Promise<FindPreset[]> {
    this.items = items;
    const write = this.writes.then(async () => {
      await mkdir(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.${randomUUID()}.next`;
      await writeFile(temporary, JSON.stringify({ version: 1, presets: items }, null, 2), { mode: 0o600 });
      await rename(temporary, this.file);
    });
    this.writes = write.catch(() => undefined);
    return write.then(() => structuredClone(items));
  }
}

function isPreset(value: unknown): value is FindPreset {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<FindPreset>;
  return typeof item.id === "string" && Boolean(item.id) && typeof item.query === "string" && Boolean(item.query.trim())
    && item.query.length <= MAX_FIND_PRESET_QUERY_LENGTH && typeof item.regexp === "boolean" && typeof item.savedAt === "string";
}