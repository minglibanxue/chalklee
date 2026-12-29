import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { findPresetProblem, MAX_FIND_PRESETS, type FindPreset, type FindPresetInput } from "../../shared/settings/findPresets";

/** 常用搜索: the desktop and connected editors share one library. */
export class FindPresetLibrary {
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private readonly file: string, private readonly now = () => new Date()) {}

  private async read(): Promise<FindPreset[]> {
    let data: string;
    try { data = await readFile(this.file, "utf8"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new Error("无法读取常用搜索，请检查文件权限。");
    }
    const invalid = new Error("常用搜索文件损坏或版本不兼容，原文件已保留。");
    let value;
    try { value = JSON.parse(data); } catch { throw invalid; }
    if (value?.version !== 1 || !Array.isArray(value.presets) || value.presets.length > MAX_FIND_PRESETS) throw invalid;
    const ids = new Set<string>();
    for (const item of value.presets) {
      if (typeof item?.id !== "string" || !item.id || ids.has(item.id) || typeof item.savedAt !== "string" || findPresetProblem(item)) throw invalid;
      ids.add(item.id);
    }
    return value.presets;
  }

  async list(): Promise<FindPreset[]> {
    await this.writes;
    return this.read();
  }

  async save(input: FindPresetInput): Promise<FindPreset[]> {
    const problem = findPresetProblem(input);
    if (problem) throw new Error(problem);
    const { query, regexp } = input;
    return this.edit(items => {
      const index = items.findIndex(item => item.query === query && item.regexp === regexp);
      if (index < 0 && items.length >= MAX_FIND_PRESETS) throw new Error(`最多保存 ${MAX_FIND_PRESETS} 条常用搜索，请先删除不再使用的。`);
      const id = index < 0 ? randomUUID() : items.splice(index, 1)[0].id;
      items.unshift({ id, query, regexp, savedAt: this.now().toISOString() });
      return true;
    });
  }

  remove(id: string): Promise<FindPreset[]> {
    return this.edit(items => {
      const index = items.findIndex(item => item.id === id);
      if (index < 0) return false;
      items.splice(index, 1);
      return true;
    });
  }

  /** Read after the preceding write succeeds or fails, so a failed change never leaks into the next save. */
  private edit(change: (items: FindPreset[]) => boolean): Promise<FindPreset[]> {
    const write = this.writes.then(async () => {
      const items = await this.read();
      if (!change(items)) return items;
      const temporary = `${this.file}.${randomUUID()}.next`;
      try {
        await mkdir(path.dirname(this.file), { recursive: true });
        await writeFile(temporary, JSON.stringify({ version: 1, presets: items }, null, 2), { mode: 0o600 });
        await rename(temporary, this.file);
      } catch {
        throw new Error("无法保存常用搜索，请检查磁盘空间和文件权限。");
      } finally { await rm(temporary, { force: true }); }
      return items;
    });
    this.writes = write.catch(() => undefined);
    return write;
  }
}
