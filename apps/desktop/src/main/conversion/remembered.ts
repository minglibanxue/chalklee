/**
 * A text's value worked out once: the checks of a long paper ask the same of the same lines page after page. Once `most`
 * texts are kept, it starts over.
 */
export function remembered(work: (text: string) => string, most = 20000): (text: string) => string {
  const known = new Map<string, string>();
  return text => {
    let value = known.get(text);
    if (value === undefined) {
      value = work(text);
      if (known.size >= most) known.clear();
      known.set(text, value);
    }
    return value;
  };
}
