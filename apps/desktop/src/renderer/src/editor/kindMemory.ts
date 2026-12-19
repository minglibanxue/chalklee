import { chalkLeeKindName, type ChalkLeeBoxGroup } from "../../../shared/document/blockKinds";

/**
 * The kinds a teacher added (跟踪训练, 记忆口诀), offered in every document afterwards. They are only names: a document
 * keeps the kinds it has itself, so taking one off this list changes none.
 */
const KEY = "chalklee.kinds";
const LIMIT = 30;

export type ChalkLeeKindGroup = "question" | ChalkLeeBoxGroup;
export type ChalkLeeRememberedKinds = Readonly<Record<"question" | "knowledge", readonly string[]>>;
type Stored = Pick<Storage, "getItem" | "setItem">;

const storageOf = (): Stored | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };

export function chalkLeeRememberedKinds(storage: Stored | null = storageOf()): ChalkLeeRememberedKinds {
  let value: Record<string, unknown> | null = null;
  try { value = JSON.parse(storage?.getItem(KEY) ?? "null") as Record<string, unknown> | null; } catch { /* Read as none. */ }
  const names = (list: unknown) => Array.isArray(list) ? [...new Set(list.flatMap(item => chalkLeeKindName(item) ?? []))].slice(0, LIMIT) : [];
  return { question: names(value?.question), knowledge: names(value?.knowledge) };
}

function keep(next: ChalkLeeRememberedKinds, storage: Stored | null) {
  try { storage?.setItem(KEY, JSON.stringify(next)); } catch { /* Offered only while storage is available. */ }
}

/** A kind the teacher added, offered from now on: the newest last, the oldest giving way past the limit. */
export function chalkLeeRememberKind(group: "question" | "knowledge", name: string, storage: Stored | null = storageOf()) {
  const kinds = chalkLeeRememberedKinds(storage);
  if (kinds[group].includes(name)) return;
  keep({ ...kinds, [group]: [...kinds[group], name].slice(-LIMIT) }, storage);
}

/** The kind is offered no longer in documents that have none of it. */
export function chalkLeeForgetKind(group: "question" | "knowledge", name: string, storage: Stored | null = storageOf()) {
  const kinds = chalkLeeRememberedKinds(storage);
  if (kinds[group].includes(name)) keep({ ...kinds, [group]: kinds[group].filter(item => item !== name) }, storage);
}
