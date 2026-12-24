import { useCallback, useMemo, useRef, useState } from "react";
import { changeTikz, TikzError, type TikzChange, type TikzOptions } from "@chalklee/tikz";
import { away, type Path } from "./geometry";
import { sheetOf, type Sheet } from "./sheet";

interface Entry { tikz: string; said: string; /** Steps with the same name right after each other become one. */ merge?: string; at: number; /** What was selected when the next step was made, and until then what this one left selected. */ selected: readonly string[] }
export interface Attempt { tikz: string; keys: string[] }

/** Steps closer together than this, in ms, can become one. */
const TOGETHER = 900;
/** Whether two lines are the same one, as after a change elsewhere in the drawing. */
const sameLine = (one: Path, other: Path) => one.length === other.length && one.every(({ type, to }, i) => type === other[i].type && away(to, other[i].to) < 0.1);
const NOT_HERE = "这里不能单独这样改，可以告诉 ChalkLee AI 怎么改";

/** The drawing while it is changed: every step can be taken back, and only what is left at the end is written down. */
export function useSession(first: string, options: TikzOptions) {
  const [{ entries, at }, setState] = useState<{ entries: Entry[]; at: number }>(() => ({ entries: [{ tikz: first, said: "", at: 0, selected: [] }], at: 0 }));
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [refused, setRefused] = useState<string | null>(null);
  const sheets = useRef(new Map<string, Sheet>()), own = useRef<Path[]>([]), now = entries[at];

  const read = useCallback((tikz: string): Sheet => {
    const known = sheets.current.get(tikz) ?? sheetOf(tikz, options);
    sheets.current.delete(tikz);
    sheets.current.set(tikz, known);
    if (sheets.current.size > 8) sheets.current.delete(sheets.current.keys().next().value!);
    return known;
  }, [options]);
  const sheet = useMemo(() => { try { return read(now.tikz); } catch { return null; } }, [read, now.tikz]);

  /** What the drawing would be after these changes, or nothing when they cannot be made without changing anything else. */
  const attempt = useCallback((changes: readonly TikzChange[]): Attempt | null => {
    try { const made = changeTikz(now.tikz, changes, options); return made && { tikz: made.source, keys: made.keys }; } catch (error) { if (error instanceof TikzError) return null; throw error; }
  }, [now.tikz, options]);

  const mark = useCallback((tikz: string, keys: readonly string[]) => { own.current = [...own.current, ...read(tikz).parts.filter(({ key, path }) => path.length && keys.includes(key)).map(({ path }) => path)]; }, [read]);
  /** Whether a line is as the teacher drew or changed it, so there is nothing to ask about it. */
  const isOwn = useCallback((path: Path) => own.current.some(other => sameLine(other, path)), []);

  const chosen = useRef(selected);
  chosen.current = selected;
  const put = useCallback((tikz: string, said: string, keys: readonly string[], merge?: string) => {
    const before = chosen.current;
    setRefused(null);
    setSelected(keys);
    const time = Date.now();
    setState(({ entries, at }) => {
      const last = entries[at];
      if (tikz === last.tikz) return { entries, at };
      const together = merge !== undefined && last.merge === merge && time - last.at < TOGETHER && at > 0;
      const kept = together ? entries.slice(0, at) : [...entries.slice(0, at), { ...last, selected: before }];
      return { entries: [...kept, { tikz, said, merge, at: time, selected: keys }], at: kept.length };
    });
  }, []);

  const change = useCallback((changes: readonly TikzChange[], said: string, { merge, select }: { merge?: string; select?: boolean } = {}): boolean => {
    let words: string | null = null;
    try {
      const made = changeTikz(now.tikz, changes, options);
      if (made) { mark(made.source, made.keys); put(made.source, said, select === false ? [] : made.keys, merge); return true; }
    } catch (error) { if (!(error instanceof TikzError)) throw error; words = error.message; }
    setRefused(words ?? NOT_HERE);
    return false;
  }, [now.tikz, options, mark, put]);

  const step = useCallback((by: 1 | -1) => {
    setRefused(null);
    setState(state => {
      const next = state.at + by;
      if (next < 0 || next >= state.entries.length) return state;
      setSelected(state.entries[next].selected);
      return { ...state, at: next };
    });
  }, []);

  /** What was done since a source, in a few words. */
  const said = (since: string) => {
    const from = entries.slice(0, at + 1).map(({ tikz }) => tikz).lastIndexOf(since), done = entries.slice(from + 1, at + 1).map(entry => entry.said).filter(Boolean);
    if (from < 0 || !done.length) return "手动撤回之前的修改";
    const counts = done.reduce((all, name) => all.set(name, (all.get(name) ?? 0) + 1), new Map<string, number>()), names = [...counts].map(([name, count]) => count > 1 ? `${name}（${count} 次）` : name);
    return `手动修改：${names.slice(0, 6).join("、")}${names.length > 6 ? "等" : ""}`;
  };

  return { tikz: now.tikz, sheet, read, selected, setSelected, refused, setRefused, attempt, change, put, isOwn, undo: () => step(-1), redo: () => step(1), canUndo: at > 0, canRedo: at < entries.length - 1, said };
}
export type Session = ReturnType<typeof useSession>;
