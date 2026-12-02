import { TikzError } from "./error";
import { evaluate, formatResult } from "./math";
import { parseOptions, readCommand, readGroup, skipSpace, splitTop, unbrace } from "./read";

interface Macro { params: number; optional?: string; body: string }

const CONDITIONALS = new Set("if ifcat ifnum ifdim ifodd ifvmode ifhmode ifmmode ifinner ifvoid ifhbox ifvbox ifx ifeof iftrue iffalse ifcase ifdefined ifcsname".split(" "));
const MAX_STEPS = 100_000;
/** How much text macros may add, and how much may be copied while they do. */
const MAX_EXPANDED = 1_000_000;
const MAX_COPIED = 200_000_000;
const MAX_ITEMS = 2_000;

const TAIL = 65;
/** Whether a command at the end of one text would swallow the letters the next one starts with; TeX keeps them apart. */
const clash = (before: string, after: string) => /^[A-Za-z]/.test(after) && /(?<!\\)(?:\\\\)*\\[A-Za-z]+$/.test(before.slice(-TAIL));
const glue = (before: string, after: string) => clash(before, after) ? `${before} ${after}` : before + after;

export interface Loop {
  /** One set of macro values per round. */
  rounds: Map<string, string>[];
  evaluate: { from: string; to: string; using: string }[];
  remember: { from: string; to: string; initially: string }[];
  body: string;
  end: number;
}

/**
 * The part of TeX that figures are written with: macros, conditionals and loops. Text is rewritten, never executed,
 * and how often and how far it may grow is limited.
 */
export class Tex {
  private scopes: Map<string, Macro>[] = [new Map([["empty", { params: 0, body: "" }]])];
  private steps = 0;
  private expanded = 0;
  private copied = 0;

  /** `em` gives the size of the surrounding text, for lengths in em and ex. */
  constructor(private readonly em: () => number) {}

  /** Counts work done, so no source can keep the engine busy. */
  step(added = 0, copied = 0): void {
    this.expanded += added;
    this.copied += copied;
    if (++this.steps > MAX_STEPS || this.expanded > MAX_EXPANDED || this.copied > MAX_COPIED) throw new TikzError("这张图的重复次数或展开后的内容太多。");
  }

  open(): void { this.scopes.push(new Map()); if (this.scopes.length > 200) throw new TikzError("嵌套太深。"); }
  close(): void { this.scopes.pop(); }
  has(name: string): boolean { return this.find(name) !== undefined; }
  isConditional(name: string): boolean { return CONDITIONALS.has(name); }
  set(name: string, body: string): void { this.define(name, { params: 0, body }); }

  private find(name: string): Macro | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) { const macro = this.scopes[i].get(name); if (macro) return macro; }
    return undefined;
  }

  private define(name: string, macro: Macro, global = false): void {
    if (!global) { this.scopes[this.scopes.length - 1].set(name, macro); return; }
    for (const scope of this.scopes) scope.delete(name);
    this.scopes[0].set(name, macro);
  }

  /** Replaces the macro call whose name ends at `at` and returns the text from there on. */
  call(name: string, text: string, at: number): string {
    const macro = this.find(name)!;
    const args: string[] = [];
    at = skipSpace(text, at);
    if (macro.optional !== undefined) {
      const given = readGroup(text, at, "[");
      args.push(given?.body ?? macro.optional);
      if (given) at = given.end;
    }
    while (args.length < macro.params) {
      const group = readGroup(text, at, "{");
      if (group) { args.push(group.body); at = group.end; continue; }
      at = skipSpace(text, at);
      const command = readCommand(text, at), token = command ? text.slice(at, command.end) : text[at];
      if (!token) throw new TikzError(`\\${name} 少了参数。`);
      args.push(token);
      at += token.length;
    }
    let out = "", from = 0;
    for (const match of macro.body.matchAll(/#(#|\d)/g)) {
      out = glue(out, macro.body.slice(from, match.index));
      out = glue(out, match[1] === "#" ? "#" : args[Number(match[1]) - 1] ?? "");
      from = match.index + match[0].length;
    }
    out = glue(out, macro.body.slice(from));
    this.step(out.length, text.length);
    return glue(out, text.slice(at));
  }

  /** Replaces the conditional whose name ends at `at` with the branch it picks, and returns the text from there on. */
  choose(name: string, text: string, at: number): string {
    this.step(0, text.length);
    let rest = text.slice(at), result: boolean;
    const number = (): number => {
      let sign = 1;
      for (;;) {
        rest = rest.trimStart();
        if (rest[0] === "-") { sign = -sign; rest = rest.slice(1); continue; }
        if (rest[0] === "`") {
          const char = rest[1] === "\\" ? rest[2] : rest[1];
          if (!char) throw new TikzError(`\\${name} 的条件不完整。`);
          rest = rest.slice(rest[1] === "\\" ? 3 : 2).replace(/^\s/, "");
          return sign * char.codePointAt(0)!;
        }
        const digits = /^\d+/.exec(rest)?.[0];
        if (digits) { rest = rest.slice(digits.length).replace(/^\s/, ""); return sign * Number(digits); }
        const command = readCommand(rest, 0);
        if (!command || !this.has(command.name)) throw new TikzError(`\\${name} 里要比较的不是整数。`);
        rest = this.call(command.name, rest, command.end);
      }
    };
    const token = (): string => {
      rest = rest.trimStart();
      const command = readCommand(rest, 0), raw = command ? rest.slice(0, command.end) : rest[0] ?? "";
      rest = rest.slice(raw.length);
      const macro = command && this.find(command.name);
      return macro ? JSON.stringify([macro.params, macro.optional ?? null, macro.body]) : command ? raw : `char ${raw}`;
    };
    if (name === "ifnum") {
      const a = number();
      rest = rest.trimStart();
      const relation = rest[0];
      rest = rest.slice(1);
      const b = number();
      if (!["<", "=", ">"].includes(relation)) throw new TikzError("\\ifnum 里只能用 <、= 或 >。");
      result = relation === "<" ? a < b : relation === ">" ? a > b : a === b;
    } else if (name === "ifodd") result = Math.abs(number() % 2) === 1;
    else if (name === "ifx") result = token() === token();
    else if (name === "iftrue" || name === "iffalse") result = name === "iftrue";
    else throw new TikzError(`还不支持条件 \\${name}。`);

    let depth = 0, otherwise = -1;
    for (let i = rest.indexOf("\\"); i >= 0; i = rest.indexOf("\\", i)) {
      const command = readCommand(rest, i)!;
      if (CONDITIONALS.has(command.name)) depth++;
      else if (command.name === "else" && !depth) otherwise = i;
      else if (command.name === "fi" && --depth < 0) {
        const yes = rest.slice(0, otherwise < 0 ? i : otherwise), no = otherwise < 0 ? "" : rest.slice(otherwise + "\\else".length, i);
        return glue((result ? yes : no).trimEnd(), rest.slice(command.end).replace(/^[ \t]+/, " "));
      }
      i = command.end;
    }
    throw new TikzError(`\\${name} 没有对应的 \\fi。`);
  }

  /** Replaces every macro and conditional in `text`. */
  expand(text: string): string {
    const parts: string[] = [];
    let rest = text, tail = "";
    const write = (part: string) => {
      if (clash(tail, part)) parts.push(" ");
      parts.push(part);
      tail = part.length < TAIL ? (tail + part).slice(-TAIL) : part.slice(-TAIL);
    };
    for (;;) {
      const at = rest.indexOf("\\");
      if (at < 0) { write(rest); return parts.join(""); }
      const command = readCommand(rest, at)!;
      if (at) write(rest.slice(0, at));
      if (this.has(command.name)) rest = this.call(command.name, rest, command.end);
      else if (CONDITIONALS.has(command.name)) rest = this.choose(command.name, rest, command.end);
      else { write(rest.slice(at, command.end)); rest = rest.slice(command.end); }
    }
  }

  /** The name a definition gives, written as `\name` or `{\name}`. */
  private target(text: string, at: number): { name: string; end: number } {
    const group = readGroup(text, at, "{"), start = skipSpace(text, at);
    const command = group ? readCommand(group.body.trim(), 0) : readCommand(text, start);
    if (!command || group && command.end !== group.body.trim().length) throw new TikzError("定义里缺少命令名。");
    return { name: command.name, end: group?.end ?? command.end };
  }

  /** Carries out the definition command whose name ends at `at` and returns where it ends, or nothing if it is not one. */
  definition(name: string, text: string, at: number, global = false): number | undefined {
    if (name === "global" || name === "long" || name === "protected") {
      const next = readCommand(text, skipSpace(text, at));
      const end = next && this.definition(next.name, text, next.end, global || name === "global");
      if (end === undefined) throw new TikzError(`\\${name} 后面不是定义。`);
      return end;
    }
    if (/^[egx]?def$/.test(name)) {
      const { name: target, end } = this.target(text, at);
      const brace = text.indexOf("{", end), params = text.slice(end, brace).trim();
      const body = brace < 0 ? undefined : readGroup(text, brace, "{");
      if (!body || !/^(#\d)*$/.test(params)) throw new TikzError(`还不支持 \\${target} 的这种定义写法。`);
      this.define(target, { params: params.length / 2, body: name === "edef" || name === "xdef" ? this.expand(body.body) : body.body }, global || name === "gdef" || name === "xdef");
      return body.end;
    }
    if (name === "newcommand" || name === "renewcommand" || name === "providecommand" || name === "DeclareRobustCommand") {
      const { name: target, end } = this.target(text, text[at] === "*" ? at + 1 : at);
      const count = readGroup(text, end, "["), optional = count && readGroup(text, count.end, "[");
      const body = readGroup(text, optional?.end ?? count?.end ?? end, "{");
      if (!body || count && !/^\s*\d\s*$/.test(count.body)) throw new TikzError(`\\${target} 的定义不完整。`);
      if (name !== "providecommand" || !this.has(target)) this.define(target, { params: Number(count?.body ?? 0), optional: optional?.body, body: body.body }, global);
      return body.end;
    }
    if (name === "let") {
      const { name: target, end } = this.target(text, at);
      const value = this.target(text, skipSpace(text, end) + (text[skipSpace(text, end)] === "=" ? 1 : 0));
      const macro = this.find(value.name);
      if (!macro) throw new TikzError(`\\let 用到的 \\${value.name} 没有定义。`);
      this.define(target, macro, global);
      return value.end;
    }
    if (name === "pgfmathsetmacro" || name === "pgfmathtruncatemacro") {
      const { name: target, end } = this.target(text, at), value = readGroup(text, end, "{");
      if (!value) throw new TikzError(`\\${name} 缺少算式。`);
      const result = this.evaluate(value.body);
      this.define(target, { params: 0, body: name === "pgfmathsetmacro" ? result : String(Math.trunc(Number(result)) || 0) }, global);
      return value.end;
    }
    if (name === "pgfmathparse") {
      const value = readGroup(text, at, "{");
      if (!value) throw new TikzError("\\pgfmathparse 缺少算式。");
      this.define("pgfmathresult", { params: 0, body: this.evaluate(value.body) }, global);
      return value.end;
    }
    return undefined;
  }

  private evaluate(source: string): string {
    const text = this.expand(source);
    return formatResult(text, evaluate(text, this.em()));
  }

  /** Where the command at `at` ends, for a loop body without braces. */
  private commandEnd(text: string, at: number): number {
    const start = skipSpace(text, at), group = readGroup(text, start, "{");
    if (group) return group.end;
    if (readCommand(text, start)?.name === "foreach") return this.loopHeader(text, start + "\\foreach".length).end;
    let end = start;
    for (let depth = 0; end < text.length; end++) {
      if (text[end] === "\\") end++;
      else if (text[end] === "{") depth++;
      else if (text[end] === "}") depth--;
      else if (text[end] === ";" && !depth) return end + 1;
    }
    throw new TikzError("\\foreach 后面没有要重复的内容。");
  }

  private loopHeader(text: string, at: number) {
    const match = /^\s*((?:\\[A-Za-z]+\s*\/?\s*)*)/.exec(text.slice(at))!;
    const names = [...match[1].matchAll(/\\([A-Za-z]+)/g)].map(found => found[1]);
    let next = at + match[0].length;
    const options = readGroup(text, next, "[");
    if (options) next = options.end;
    const keyword = /^\s*in(?![A-Za-z])\s*/.exec(text.slice(next));
    if (!names.length || !keyword) throw new TikzError("看不懂这个 \\foreach。");
    next += keyword[0].length;
    const command = readCommand(text, next), group = readGroup(text, next, "{");
    if (!group && !command) throw new TikzError("\\foreach 缺少列表。");
    const list = group?.body ?? this.expand(text.slice(next, command!.end)), start = group?.end ?? command!.end;
    return { names, options: options?.body ?? "", list, start, end: this.commandEnd(text, start) };
  }

  /** Reads the `\foreach` whose name ends at `at`. */
  loop(text: string, at: number): Loop {
    const { names, options, list, start, end } = this.loopHeader(text, at);
    const raw = text.slice(start, end), group = readGroup(raw, 0, "{");
    const loop: Loop = { rounds: [], evaluate: [], remember: [], body: group ? group.body : raw, end };
    let counter: { name: string; from: number } | undefined;
    for (const { key, value = "" } of parseOptions(options)) {
      const count = /^\\([A-Za-z]+)(?:\s+from\s+(.+))?$/.exec(value);
      const computed = /^\\([A-Za-z]+)(?:\s+as\s+\\([A-Za-z]+))?(?:\s+using\s+([\s\S]+))?$/.exec(value);
      const assigned = /^\\([A-Za-z]+)\s*=\s*([\s\S]+?);?$/.exec(value);
      const kept = /^\\([A-Za-z]+)\s+as\s+\\([A-Za-z]+)(?:\s*\(initially\s+([\s\S]+)\))?$/.exec(value);
      if (key === "count" && count) counter = { name: count[1], from: count[2] ? evaluate(this.expand(count[2]), this.em()).value : 1 };
      else if (key === "evaluate" && assigned) loop.evaluate.push({ from: assigned[1], to: assigned[1], using: assigned[2] });
      else if (key === "evaluate" && computed) loop.evaluate.push({ from: computed[1], to: computed[2] ?? computed[1], using: computed[3] ?? `\\${computed[1]}` });
      else if (key === "remember" && kept) loop.remember.push({ from: kept[1], to: kept[2], initially: kept[3] ?? "" });
      else throw new TikzError(`还不支持 \\foreach 的选项“${key}”。`);
    }
    for (const item of listItems(splitTop(this.expand(list), ",", true).map(value => value.trim()), value => evaluate(value, this.em()).value)) {
      const parts = names.length > 1 ? splitTop(item, "/", true) : [item];
      const round = new Map(names.map((name, i) => [name, unbrace(parts[Math.min(i, parts.length - 1)])]));
      if (counter) round.set(counter.name, String(counter.from + loop.rounds.length));
      loop.rounds.push(round);
    }
    return loop;
  }

  /** Runs a loop, giving every round macros of its own. */
  repeat(loop: Loop, run: (body: string) => void): void {
    const kept = new Map(loop.remember.map(({ to, initially }) => [to, initially]));
    for (const round of loop.rounds) {
      this.step();
      this.open();
      for (const [name, value] of kept) this.set(name, value);
      for (const [name, value] of round) this.set(name, value);
      for (const { to, using } of loop.evaluate) this.set(to, this.evaluate(using));
      run(loop.body);
      for (const { from, to } of loop.remember) kept.set(to, this.expand(`\\${from}`));
      this.close();
    }
  }
}

const SCALED = 65536;
const clean = (value: number) => String(Number(value.toFixed(8)) || 0);

/** Writes out the `...` in a list. */
function listItems(items: string[], value: (item: string) => number): string[] {
  if (items.length === 1 && !items[0]) return [];
  const out: string[] = [];
  for (let i = 0; i < items.length; i++) {
    if (items[i] !== "...") {
      if (items[i].includes("...")) throw new TikzError(`还不支持列表里的“${items[i]}”。`);
      out.push(items[i]);
      continue;
    }
    const last = out.at(-1), before = out.at(-2), end = items[++i];
    if (!last || !end) throw new TikzError("列表里的“...”前后要有内容。");
    if (/^[A-Za-z]$/.test(last) && /^[A-Za-z]$/.test(end)) {
      const from = last.charCodeAt(0), to = end.charCodeAt(0);
      for (let code = from; code !== to;) out.push(String.fromCharCode(code += Math.sign(to - from)));
      continue;
    }
    // TeX counts in 1/65536 pt, so {0,0.1,...,1} stops at 0.9. Values stay exact; only where to stop follows TeX.
    const fixed = (n: number) => Math.round(n * 65536);
    const from = value(last), to = value(end), step = i > 2 && before !== undefined ? from - value(before) : Math.sign(to - from) || 1;
    const stride = i > 2 && before !== undefined ? fixed(from) - fixed(value(before)) : fixed(step);
    if (!stride) throw new TikzError("列表里的“...”步长是 0。");
    for (let n = 1; stride > 0 ? fixed(from) + n * stride <= fixed(to) : fixed(from) + n * stride >= fixed(to); n++) {
      if (n > MAX_ITEMS) throw new TikzError("列表里的项太多。");
      out.push(String(Number((from + n * step).toFixed(8)) || 0));
    }
  }
  return out;
}
