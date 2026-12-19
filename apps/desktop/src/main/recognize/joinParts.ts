type Block = Record<string, unknown>;

const list = (value: unknown): unknown[] => Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
const isQuestion = (block: Block | undefined) => block?.type === "question" || block?.type === "questionGroup";

/** The last and first numbers a material says its questions have, as "完成 21～23 题". */
function statedNumbers(group: Block): [number, number] | null {
  const text = list(group.material).filter(item => typeof item === "string").join("\n");
  const found = /(\d{1,3})\s*(?:[-–—~～至到]|小?题[至到])\s*(\d{1,3})\s*(?:小|各)?题/.exec(text);
  return found ? [Number(found[1]), Number(found[2])] : null;
}

/** Adds what the next part of a picture began with to the question the part before it broke off in. */
function continueQuestion(question: Block, rest: Block) {
  const words = list(rest.stem), options = list(rest.options), written = list(question.options) as Block[];
  if (words.length) {
    // Words with no label of their own go on from wherever the question had got to.
    const at = (["analysis", "answer"] as const).find(key => list(question[key]).length);
    if (at) question[at] = [...list(question[at]), ...words];
    else if (written.length) question.options = [...written.slice(0, -1), { ...written.at(-1), content: [...list(written.at(-1)!.content), ...words] }];
    else question.stem = [...list(question.stem), ...words];
  }
  if (options.length) question.options = [...list(question.options), ...options];
  for (const key of ["answer", "analysis"] as const) if (list(rest[key]).length) question[key] = [...list(question[key]), ...list(rest[key])];
}

/** What a rest is where there is no question before it: its words, or a question without a number when it has more. */
function standalone(rest: Block): Block[] {
  const { type: _type, ...parts } = rest;
  if (["options", "answer", "analysis"].some(key => list(parts[key]).length)) return [{ ...parts, type: "question", given: true }];
  return list(parts.stem).map(item => typeof item === "string" ? { type: "paragraph", text: item } : item as Block);
}

/**
 * The parts of one picture, read apart, as one list of blocks: a question cut in two is made whole again, and
 * questions whose shared material ended the part before go under it.
 */
export function joinParts(parts: ReadonlyArray<ReadonlyArray<Block>>): Block[] {
  const joined: Block[] = [];
  for (const part of parts) {
    const blocks = [...part], last = joined.at(-1);
    while (blocks[0]?.type === "rest") {
      const rest = blocks.shift()!;
      if (!isQuestion(last)) { joined.push(...standalone(rest)); continue; }
      const questions = last!.type === "questionGroup" ? list(last!.questions) as Block[] : [last!];
      if (questions.length) continueQuestion(questions.at(-1)!, rest);
      else {
        last!.material = [...list(last!.material), ...list(rest.stem)];
        const more = standalone({ ...rest, stem: [] });
        if (more.length) last!.questions = more;
      }
    }
    if (last?.type === "questionGroup" && joined.at(-1) === last) {
      const stated = statedNumbers(last);
      while (blocks[0]?.type === "question") {
        const number = Number.parseInt(String(blocks[0].number ?? ""), 10);
        if (stated && !(number >= stated[0] && number <= stated[1])) break;
        last.questions = [...list(last.questions), blocks.shift()!];
      }
    }
    joined.push(...blocks);
  }
  return joined;
}
