import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ChalkLeeBoxStyle } from "@chalklee/format";
import { chalkLeeBoxStyleProblem, normalizedChalkLeeBoxStyleName, type ChalkLeeNamedBoxStyle } from "../../shared/document/boxStyleCheck";

export const MAX_SAVED_BOX_STYLES = 60;

type Entry<T> = { id: string; name: string; style: T; savedAt: string };

/** Local to this computer. Serialize the read, edit and atomic replacement together, including across windows. */
export class LocalStyleLibrary<T> {
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private readonly file: string, private readonly problem: (style: T) => string | null,
    private readonly group: (style: T) => string = () => "", private readonly same?: (a: T, b: T) => boolean) {}

  private async read(): Promise<Entry<T>[]> {
    let data: string;
    try { data = await readFile(this.file, "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
    const value = JSON.parse(data);
    if (value?.version !== 1 || !Array.isArray(value.styles)) throw new Error("无法读取我的样式。");
    return value.styles;
  }

  private valid = (item: Entry<T>) => Boolean(item) && typeof item.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(item.id)
    && typeof item.name === "string" && Boolean(item.name.trim()) && this.problem(item.style) === null;

  async list(): Promise<Entry<T>[]> {
    await this.writes;
    return (await this.read()).filter(this.valid);
  }

  save({ name, style }: { name: string; style: T }): Promise<Entry<T>[]> {
    return this.edit(items => {
      const problem = this.problem(style);
      if (problem) throw new Error(`这个样式不能保存：${problem}`);
      const group = items.filter(item => this.group(item.style) === this.group(style));
      if (this.same && group.some(item => this.same!(item.style, style))) return;
      if (group.length >= MAX_SAVED_BOX_STYLES) throw new Error(`最多保存 ${MAX_SAVED_BOX_STYLES} 个样式，请先删除不再使用的。`);
      const wanted = normalizedChalkLeeBoxStyleName(name) || "我的样式";
      items.push({ id: randomUUID().slice(0, 8), name: freeName(group, wanted), style, savedAt: new Date().toISOString() });
    });
  }

  rename(id: string, name: string) {
    return this.edit(items => {
      const entry = items.find(item => item.id === id);
      if (!entry) throw new Error("这个样式已经不在我的样式中。");
      const wanted = normalizedChalkLeeBoxStyleName(name);
      if (!wanted) throw new Error("请给样式起一个名字。");
      if (items.some(item => item.id !== id && this.group(item.style) === this.group(entry.style) && item.name === wanted)) throw new Error(`已经有名为“${wanted}”的样式。`);
      entry.name = wanted;
    });
  }

  delete(id: string) {
    return this.edit(items => {
      const index = items.findIndex(item => item.id === id);
      if (index >= 0) items.splice(index, 1);
    });
  }

  private edit(change: (items: Entry<T>[]) => void) {
    const write = this.writes.then(async () => {
      const all = await this.read();
      const items: Entry<T>[] = [], preserved: Entry<T>[] = [];
      // Preserve entries from newer versions that this version cannot display.
      for (const item of all) (this.valid(item) ? items : preserved).push(item);
      change(items);
      const styles = [...preserved, ...items];
      await mkdir(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.${randomUUID()}.next`;
      try {
        await writeFile(temporary, JSON.stringify({ version: 1, styles }), { mode: 0o600 });
        await rename(temporary, this.file);
      } finally { await rm(temporary, { force: true }); }
      return items;
    });
    this.writes = write.catch(() => undefined);
    return write;
  }
}

export class BoxStyleLibrary extends LocalStyleLibrary<ChalkLeeBoxStyle> {
  constructor(file: string) { super(file, chalkLeeBoxStyleProblem); }
  override save({ name, style }: ChalkLeeNamedBoxStyle) {
    const { name: _inner, ...rest } = style;
    return super.save({ name, style: rest });
  }
}

function freeName(items: { name: string }[], wanted: string) {
  if (!items.some(item => item.name === wanted)) return wanted;
  for (let index = 2; ; index++) {
    const name = `${wanted.slice(0, 16)}（${index}）`;
    if (!items.some(item => item.name === name)) return name;
  }
}
