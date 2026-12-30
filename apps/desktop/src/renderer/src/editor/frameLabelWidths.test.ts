import { expect, it } from "vitest";
import { measureFrameCaption, measureFrameLabel } from "./frameLabelWidths";

const label = (width: number, log: string[]) => ({ get offsetWidth() { log.push(`read ${width}`); return width; } }) as HTMLElement;

it("reads every title that came up together before any frame takes its width", async () => {
  const log: string[] = [], tell = (width: number) => { log.push(`told ${width}`); };
  for (const width of [30, 42, 55]) measureFrameLabel(label(width, log), tell);
  const gone = measureFrameLabel(label(99, log), tell);
  gone();
  expect(log).toEqual([]);
  await Promise.resolve();
  expect(log).toEqual(["read 30", "read 42", "read 55", "told 30", "told 42", "told 55"]);
});

it("measures those that come up later on their own", async () => {
  const log: string[] = [], tell = (width: number) => { log.push(`told ${width}`); };
  measureFrameLabel(label(30, log), () => { tell(30); measureFrameLabel(label(42, log), tell); });
  await Promise.resolve(); await Promise.resolve();
  expect(log).toEqual(["read 30", "told 30", "read 42", "told 42"]);
});

it("settles a row of captions before reporting the widths of the labels beside them", async () => {
  const log: string[] = [];
  const question = { querySelector: () => ({ getBoundingClientRect: () => ({ left: 80 }) }) } as unknown as HTMLElement;
  const caption = (right: number) => {
    let hangs = false;
    const element = {
      getBoundingClientRect() { log.push(`read ${right}`); return { right }; },
      get offsetWidth() { return hangs ? 24 : 96; }
    } as HTMLElement;
    const cancel = measureFrameCaption(element, question, next => { hangs = next; log.push(`hangs ${next}`); });
    const forget = measureFrameLabel(element, width => log.push(`width ${width}`));
    return () => { cancel(); forget(); };
  };
  caption(81);
  caption(120);
  caption(40)();
  await Promise.resolve();
  expect(log).toEqual(["read 81", "read 120", "hangs true", "hangs false", "width 24", "width 96"]);
});
