import { describe, expect, it } from "vitest";
import { chalkLeeForgetKind, chalkLeeRememberedKinds, chalkLeeRememberKind } from "./kindMemory";

const memory = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
};

describe("kinds the teacher added", () => {
  it("are offered in every document afterwards, until taken off the list", () => {
    const storage = memory();
    chalkLeeRememberKind("question", "跟踪训练", storage);
    chalkLeeRememberKind("knowledge", "记忆口诀", storage);
    chalkLeeRememberKind("knowledge", "记忆口诀", storage);
    expect(chalkLeeRememberedKinds(storage)).toEqual({ question: ["跟踪训练"], knowledge: ["记忆口诀"] });
    chalkLeeForgetKind("knowledge", "记忆口诀", storage);
    expect(chalkLeeRememberedKinds(storage)).toEqual({ question: ["跟踪训练"], knowledge: [] });
  });

  it("are none where nothing readable is stored, or nothing can be stored", () => {
    expect(chalkLeeRememberedKinds(memory({ "chalklee.kinds": "{" }))).toEqual({ question: [], knowledge: [] });
    expect(chalkLeeRememberedKinds(memory({ "chalklee.kinds": JSON.stringify({ question: [3, "", "作业"] }) }))).toEqual({ question: ["作业"], knowledge: [] });
    expect(() => chalkLeeRememberKind("question", "作业", null)).not.toThrow();
  });
});
